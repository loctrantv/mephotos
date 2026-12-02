use std::collections::HashMap;
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use bytes::Bytes;
use chrono::{DateTime, Utc};
use mephotos_core::error::AppError;
use mephotos_db::album_repo;
use mephotos_db::import_repo::{self, ImportProgressUpdate, ImportSession};
use mephotos_db::media_repo::{self, CommitImportedMediaInput, ImportCommitOutcome};
use mephotos_storage::{ByteStream, LocalStorage, StorageBackend};
use serde::Deserialize;
use sqlx::PgPool;
use tokio_util::io::ReaderStream;
use tracing::{info, warn};
use uuid::Uuid;
use walkdir::WalkDir;
use zip::ZipArchive;

#[derive(Debug, Clone, Default)]
pub struct TakeoutMetadata {
    pub title: Option<String>,
    pub description: Option<String>,
    pub taken_at: Option<DateTime<Utc>>,
    pub latitude: Option<f64>,
    pub longitude: Option<f64>,
    pub is_favorite: bool,
}

#[derive(Debug, Deserialize)]
struct RawTakeoutJson {
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    description: Option<String>,
    #[serde(rename = "photoTakenTime", default)]
    photo_taken_time: Option<RawTimestamp>,
    #[serde(rename = "creationTime", default)]
    creation_time: Option<RawTimestamp>,
    #[serde(rename = "geoData", default)]
    geo_data: Option<RawGeoData>,
    #[serde(rename = "geoDataExif", default)]
    geo_data_exif: Option<RawGeoData>,
    #[serde(default)]
    favorited: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct RawTimestamp {
    #[serde(default)]
    timestamp: Option<serde_json::Value>,
}

#[derive(Debug, Deserialize)]
struct RawGeoData {
    #[serde(default)]
    latitude: f64,
    #[serde(default)]
    longitude: f64,
}

fn parse_timestamp_value(v: &serde_json::Value) -> Option<DateTime<Utc>> {
    let secs = match v {
        serde_json::Value::Number(n) => n.as_i64(),
        serde_json::Value::String(s) => s.trim().parse::<i64>().ok(),
        _ => None,
    }?;
    if secs <= 0 {
        return None;
    }
    DateTime::from_timestamp(secs, 0)
}

fn valid_geo(geo: &RawGeoData) -> Option<(f64, f64)> {
    if !geo.latitude.is_finite() || !geo.longitude.is_finite() {
        return None;
    }
    if geo.latitude.abs() < 1e-6 && geo.longitude.abs() < 1e-6 {
        return None;
    }
    if !(-90.0..=90.0).contains(&geo.latitude) || !(-180.0..=180.0).contains(&geo.longitude) {
        return None;
    }
    Some((geo.latitude, geo.longitude))
}

pub fn parse_takeout_json(bytes: &[u8]) -> Option<TakeoutMetadata> {
    let raw: RawTakeoutJson = serde_json::from_slice(bytes).ok()?;

    let taken_at = raw
        .photo_taken_time
        .as_ref()
        .and_then(|t| t.timestamp.as_ref())
        .and_then(parse_timestamp_value)
        .or_else(|| {
            raw.creation_time
                .as_ref()
                .and_then(|t| t.timestamp.as_ref())
                .and_then(parse_timestamp_value)
        });

    let coords = raw
        .geo_data
        .as_ref()
        .and_then(valid_geo)
        .or_else(|| raw.geo_data_exif.as_ref().and_then(valid_geo));

    let description = raw
        .description
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let title = raw
        .title
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    Some(TakeoutMetadata {
        title,
        description,
        taken_at,
        latitude: coords.map(|(lat, _)| lat),
        longitude: coords.map(|(_, lon)| lon),
        is_favorite: raw.favorited.unwrap_or(false),
    })
}

pub fn is_supported_media_filename(filename: &str) -> bool {
    let lower = filename.to_lowercase();
    if lower.starts_with("._") || lower == ".ds_store" {
        return false;
    }
    let Some(ext) = Path::new(&lower).extension().and_then(|e| e.to_str()) else {
        return false;
    };
    matches!(
        ext,
        "jpg"
            | "jpeg"
            | "png"
            | "webp"
            | "gif"
            | "bmp"
            | "tif"
            | "tiff"
            | "heic"
            | "heif"
            | "avif"
            | "dng"
            | "mp4"
            | "mov"
            | "m4v"
            | "webm"
            | "mkv"
            | "avi"
            | "3gp"
            | "mts"
            | "m2ts"
    )
}

pub fn is_trash_or_ignored_path(rel_path: &str) -> bool {
    let normalized = rel_path.replace('\\', "/");
    for seg in normalized.split('/') {
        let lower = seg.trim().to_lowercase();
        if lower == "__macosx"
            || lower == "trash"
            || lower == "thùng rác"
            || lower == "bin"
            || lower.starts_with("._")
        {
            return true;
        }
    }
    false
}

/// Extract an Album title from a Google Takeout relative path if the item belongs
/// to a user album folder (skipping default year folders like `Photos from 2024` / `Ảnh từ năm 2024`).
pub fn extract_album_name(rel_path: &str) -> Option<String> {
    let normalized = rel_path.replace('\\', "/");
    let parts: Vec<&str> = normalized
        .split('/')
        .filter(|s| !s.is_empty())
        .collect();
    if parts.len() < 2 {
        return None;
    }
    let parent = parts[parts.len() - 2].trim();
    if parent.is_empty() {
        return None;
    }
    let lower = parent.to_lowercase();

    // Skip top-level Takeout wrapper directories and system/year folders
    if matches!(
        lower.as_str(),
        "takeout"
            | "google photos"
            | "google ảnh"
            | "archive"
            | "lưu trữ"
            | "trash"
            | "thùng rác"
            | "bin"
            | "untitled"
            | "import"
            | "photos"
    ) {
        return None;
    }

    if lower.starts_with("photos from ")
        || lower.starts_with("ảnh từ năm ")
        || lower.starts_with("ảnh từ ")
        || lower.starts_with("hangout:")
        || lower.starts_with("albums")
    {
        return None;
    }

    // Pure 4-digit year folder (e.g. "2024")
    if parent.len() == 4 && parent.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }

    Some(parent.to_string())
}

/// Normalize a media filename to candidate lookup keys for Takeout JSON sidecars.
fn lookup_metadata<'a>(
    index: &'a HashMap<(String, String), TakeoutMetadata>,
    dir_key: &str,
    filename: &str,
) -> Option<&'a TakeoutMetadata> {
    let lower = filename.to_lowercase();

    // 1. Direct match by `title` field or exact `<filename>.json`
    if let Some(m) = index.get(&(dir_key.to_string(), lower.clone())) {
        return Some(m);
    }

    // 2. Match `<filename>.json` or `<filename>.supplemental-metadata.json`
    for suffix in [".json", ".supplemental-metadata.json"] {
        if let Some(m) = index.get(&(dir_key.to_string(), format!("{lower}{suffix}"))) {
            return Some(m);
        }
    }

    // 3. Google Takeout edited suffix: `IMG_001-edited.jpg` -> `IMG_001.jpg`
    for edited_marker in ["-edited", "-đã chỉnh sửa"] {
        if let Some(pos) = lower.rfind(edited_marker) {
            let mut stripped = String::with_capacity(lower.len());
            stripped.push_str(&lower[..pos]);
            stripped.push_str(&lower[pos + edited_marker.len()..]);
            if let Some(m) = index.get(&(dir_key.to_string(), stripped)) {
                return Some(m);
            }
        }
    }

    // 4. Google Takeout numbered duplicates: `IMG_001(1).jpg` -> JSON named `IMG_001.jpg(1).json`
    if let Some(dot) = lower.rfind('.') {
        let stem = &lower[..dot];
        let ext = &lower[dot..];
        if stem.ends_with(')')
            && let Some(open) = stem.rfind('(')
        {
            let base = &stem[..open];
            let num = &stem[open..]; // "(1)"
            let reordered = format!("{base}{ext}{num}");
            if let Some(m) = index.get(&(dir_key.to_string(), format!("{reordered}.json"))) {
                return Some(m);
            }
            if let Some(m) = index.get(&(
                dir_key.to_string(),
                format!("{base}{ext}.supplemental-metadata{num}.json"),
            )) {
                return Some(m);
            }
            // Fallback to un-numbered original metadata
            if let Some(m) = index.get(&(dir_key.to_string(), format!("{base}{ext}"))) {
                return Some(m);
            }
        }
    }

    None
}

fn split_dir_and_name(rel_path: &str) -> (String, String) {
    let normalized = rel_path.replace('\\', "/");
    match normalized.rsplit_once('/') {
        Some((dir, name)) => (dir.to_lowercase(), name.to_string()),
        None => (String::new(), normalized),
    }
}

fn index_json_entry(
    index: &mut HashMap<(String, String), TakeoutMetadata>,
    rel_path: &str,
    bytes: &[u8],
) {
    let Some(meta) = parse_takeout_json(bytes) else {
        return;
    };
    let (dir_key, json_name) = split_dir_and_name(rel_path);
    let json_lower = json_name.to_lowercase();

    // Key by JSON filename itself
    index.insert((dir_key.clone(), json_lower.clone()), meta.clone());

    // Key by internal `title` field (solves Google's 46-char filename truncation!)
    if let Some(ref title) = meta.title {
        index
            .entry((dir_key.clone(), title.to_lowercase()))
            .or_insert_with(|| meta.clone());
    }

    // Also strip `.supplemental-metadata.json` / `.json` as a fallback key
    for suffix in [".supplemental-metadata.json", ".json"] {
        if let Some(stripped) = json_lower.strip_suffix(suffix) {
            index
                .entry((dir_key.clone(), stripped.to_string()))
                .or_insert_with(|| meta.clone());
        }
    }
}

struct AlbumCache {
    map: HashMap<String, Uuid>,
    created_count: i32,
}

impl AlbumCache {
    fn new() -> Self {
        Self {
            map: HashMap::new(),
            created_count: 0,
        }
    }

    async fn get_or_create(
        &mut self,
        pool: &PgPool,
        user_id: Uuid,
        title: &str,
    ) -> Result<Uuid, AppError> {
        let key = title.trim().to_lowercase();
        if let Some(&id) = self.map.get(&key) {
            return Ok(id);
        }
        let (album, created) = album_repo::find_or_create_album(pool, user_id, title).await?;
        if created {
            self.created_count += 1;
        }
        self.map.insert(key, album.id);
        Ok(album.id)
    }
}

pub async fn run_takeout_import(
    pool: &PgPool,
    storage: &Arc<LocalStorage>,
    session: &ImportSession,
) -> Result<(), AppError> {
    let source_path_str = session
        .source_path
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| AppError::BadRequest("Thiếu đường dẫn nguồn nhập".to_string()))?;
    let source_path = PathBuf::from(source_path_str);

    if !source_path.exists() {
        return Err(AppError::NotFound(format!(
            "Không tìm thấy nguồn nhập: {}",
            source_path.display()
        )));
    }

    let mut progress = ImportProgressUpdate::default();
    let mut album_cache = AlbumCache::new();

    if source_path.is_file() {
        import_zip_archive(
            pool,
            storage,
            session,
            &source_path,
            &mut progress,
            &mut album_cache,
            true,
        )
        .await?;
    } else if source_path.is_dir() {
        import_directory(
            pool,
            storage,
            session,
            &source_path,
            &mut progress,
            &mut album_cache,
        )
        .await?;
    } else {
        return Err(AppError::BadRequest("Nguồn nhập không hợp lệ".to_string()));
    }

    progress.albums_created = album_cache.created_count;
    import_repo::complete_import_session(pool, session.id, &progress).await?;

    // Clean up temporary uploaded zip file stored under `<storage>/tmp/imports/`
    if session.source == "takeout_zip" && source_path.starts_with(storage.root().join("tmp")) {
        let _ = tokio::fs::remove_file(&source_path).await;
    }

    info!(
        session_id = %session.id,
        imported = progress.imported_count,
        duplicates = progress.skipped_duplicate_count,
        failed = progress.failed_count,
        albums = progress.albums_created,
        "Takeout import completed"
    );
    Ok(())
}

async fn import_directory(
    pool: &PgPool,
    storage: &Arc<LocalStorage>,
    session: &ImportSession,
    root_dir: &Path,
    progress: &mut ImportProgressUpdate,
    album_cache: &mut AlbumCache,
) -> Result<(), AppError> {
    let root_owned = root_dir.to_path_buf();
    let (zip_files, loose_media, json_index) = tokio::task::spawn_blocking(move || {
        let mut zips = Vec::<PathBuf>::new();
        let mut media = Vec::<(PathBuf, String)>::new();
        let mut index = HashMap::<(String, String), TakeoutMetadata>::new();

        for entry in WalkDir::new(&root_owned)
            .follow_links(false)
            .into_iter()
            .filter_map(Result::ok)
        {
            if !entry.file_type().is_file() {
                continue;
            }
            let path = entry.path();
            let rel = path
                .strip_prefix(&root_owned)
                .unwrap_or(path)
                .to_string_lossy()
                .replace('\\', "/");

            if is_trash_or_ignored_path(&rel) {
                continue;
            }

            let name = entry.file_name().to_string_lossy();
            let lower = name.to_lowercase();
            if lower.ends_with(".zip") {
                zips.push(path.to_path_buf());
            } else if lower.ends_with(".json") {
                if let Ok(bytes) = std::fs::read(path) {
                    index_json_entry(&mut index, &rel, &bytes);
                }
            } else if is_supported_media_filename(&name) {
                media.push((path.to_path_buf(), rel));
            }
        }

        zips.sort();
        media.sort_by(|a, b| a.1.cmp(&b.1));
        (zips, media, index)
    })
    .await
    .map_err(|e| AppError::Internal(format!("Scan folder failed: {e}")))?;

    // Estimate total files: loose media + count inside zip archives
    let zips_for_count = zip_files.clone();
    let zip_media_count: usize = tokio::task::spawn_blocking(move || {
        let mut total = 0usize;
        for zp in zips_for_count {
            if let Ok(file) = File::open(&zp)
                && let Ok(mut archive) = ZipArchive::new(file)
            {
                for i in 0..archive.len() {
                    if let Ok(entry) = archive.by_index_raw(i) {
                        let name = entry.name().to_string();
                        if !entry.is_dir()
                            && !is_trash_or_ignored_path(&name)
                            && is_supported_media_filename(
                                name.rsplit('/').next().unwrap_or(&name),
                            )
                        {
                            total += 1;
                        }
                    }
                }
            }
        }
        total
    })
    .await
    .unwrap_or(0);

    progress.total_files = Some((loose_media.len() + zip_media_count) as i32);
    import_repo::update_import_progress(pool, session.id, progress).await?;

    // 1. Process loose extracted media files
    for (abs_path, rel_path) in loose_media {
        let (dir_key, filename) = split_dir_and_name(&rel_path);
        let meta = lookup_metadata(&json_index, &dir_key, &filename).cloned();
        let album_name = if session.create_albums {
            extract_album_name(&rel_path)
        } else {
            None
        };

        progress.current_item = Some(filename.clone());
        match import_single_disk_file(
            pool,
            storage,
            session,
            &abs_path,
            &filename,
            meta.as_ref(),
            album_name.as_deref(),
            album_cache,
        )
        .await
        {
            Ok(true) => progress.imported_count += 1,
            Ok(false) => progress.skipped_duplicate_count += 1,
            Err(err) => {
                warn!(file = %rel_path, error = %err, "Failed importing Takeout file");
                progress.failed_count += 1;
            }
        }
        progress.processed_files += 1;
        progress.albums_created = album_cache.created_count;
        if progress.processed_files % 5 == 0
            || progress.processed_files == progress.total_files.unwrap_or(0)
        {
            let _ = import_repo::update_import_progress(pool, session.id, progress).await;
        }
    }

    // 2. Process any `.zip` archives found inside the folder
    for zip_path in zip_files {
        import_zip_archive(
            pool,
            storage,
            session,
            &zip_path,
            progress,
            album_cache,
            false,
        )
        .await?;
    }

    Ok(())
}

async fn import_zip_archive(
    pool: &PgPool,
    storage: &Arc<LocalStorage>,
    session: &ImportSession,
    zip_path: &Path,
    progress: &mut ImportProgressUpdate,
    album_cache: &mut AlbumCache,
    set_total_from_zip: bool,
) -> Result<(), AppError> {
    let zip_owned = zip_path.to_path_buf();

    // Pass 1: Index all JSON metadata entries and collect media entry indices
    let (media_entries, json_index) = tokio::task::spawn_blocking(move || -> Result<_, AppError> {
        let file = File::open(&zip_owned)
            .map_err(|e| AppError::Storage(format!("Không mở được file zip: {e}")))?;
        let mut archive = ZipArchive::new(file)
            .map_err(|e| AppError::BadRequest(format!("File ZIP không hợp lệ: {e}")))?;

        let mut media_list = Vec::<(usize, String)>::new();
        let mut index = HashMap::<(String, String), TakeoutMetadata>::new();

        for i in 0..archive.len() {
            let mut entry = match archive.by_index(i) {
                Ok(e) => e,
                Err(_) => continue,
            };
            if entry.is_dir() {
                continue;
            }
            let rel_path = entry.name().replace('\\', "/");
            if is_trash_or_ignored_path(&rel_path) {
                continue;
            }
            let filename = rel_path.rsplit('/').next().unwrap_or(&rel_path);
            let lower = filename.to_lowercase();

            if lower.ends_with(".json") && entry.size() <= 512 * 1024 {
                let mut buf = Vec::with_capacity(entry.size() as usize);
                if entry.read_to_end(&mut buf).is_ok() {
                    index_json_entry(&mut index, &rel_path, &buf);
                }
            } else if is_supported_media_filename(filename) {
                media_list.push((i, rel_path));
            }
        }

        Ok((media_list, index))
    })
    .await
    .map_err(|e| AppError::Internal(format!("Zip scan task panicked: {e}")))??;

    if set_total_from_zip {
        progress.total_files = Some(media_entries.len() as i32);
        import_repo::update_import_progress(pool, session.id, progress).await?;
    }

    // Pass 2: Stream each media entry from zip into CAS storage (low RAM footprint)
    for (entry_idx, rel_path) in media_entries {
        let (dir_key, filename) = split_dir_and_name(&rel_path);
        let meta = lookup_metadata(&json_index, &dir_key, &filename).cloned();
        let album_name = if session.create_albums {
            extract_album_name(&rel_path)
        } else {
            None
        };

        progress.current_item = Some(filename.clone());
        match import_single_zip_entry(
            pool,
            storage,
            session,
            zip_path,
            entry_idx,
            &filename,
            meta.as_ref(),
            album_name.as_deref(),
            album_cache,
        )
        .await
        {
            Ok(true) => progress.imported_count += 1,
            Ok(false) => progress.skipped_duplicate_count += 1,
            Err(err) => {
                warn!(file = %rel_path, error = %err, "Failed importing zip entry");
                progress.failed_count += 1;
            }
        }

        progress.processed_files += 1;
        progress.albums_created = album_cache.created_count;
        if progress.processed_files % 5 == 0
            || progress.processed_files == progress.total_files.unwrap_or(0)
        {
            let _ = import_repo::update_import_progress(pool, session.id, progress).await;
        }
    }

    Ok(())
}

#[allow(clippy::too_many_arguments)]
async fn import_single_disk_file(
    pool: &PgPool,
    storage: &Arc<LocalStorage>,
    session: &ImportSession,
    abs_path: &Path,
    filename: &str,
    meta: Option<&TakeoutMetadata>,
    album_name: Option<&str>,
    album_cache: &mut AlbumCache,
) -> Result<bool, AppError> {
    let file = tokio::fs::File::open(abs_path)
        .await
        .map_err(|e| AppError::Storage(format!("Không đọc được file {}: {e}", abs_path.display())))?;
    let stream: ByteStream = Box::pin(ReaderStream::with_capacity(file, 256 * 1024));
    let stored = storage.put_stream_cas(stream).await?;

    commit_and_link_album(
        pool,
        session,
        stored.blake3_hash,
        stored.size_bytes as i64,
        stored.storage_key,
        filename,
        meta,
        album_name,
        album_cache,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
async fn import_single_zip_entry(
    pool: &PgPool,
    storage: &Arc<LocalStorage>,
    session: &ImportSession,
    zip_path: &Path,
    entry_idx: usize,
    filename: &str,
    meta: Option<&TakeoutMetadata>,
    album_name: Option<&str>,
    album_cache: &mut AlbumCache,
) -> Result<bool, AppError> {
    let (tx, rx) = tokio::sync::mpsc::channel::<Result<Bytes, std::io::Error>>(8);
    let zip_owned = zip_path.to_path_buf();

    let reader_handle = tokio::task::spawn_blocking(move || -> Result<(), AppError> {
        let file = File::open(&zip_owned)
            .map_err(|e| AppError::Storage(format!("Failed opening zip: {e}")))?;
        let mut archive = ZipArchive::new(file)
            .map_err(|e| AppError::Storage(format!("Failed reading zip: {e}")))?;
        let mut entry = archive
            .by_index(entry_idx)
            .map_err(|e| AppError::Storage(format!("Failed reading zip entry: {e}")))?;

        let mut buf = vec![0u8; 256 * 1024];
        loop {
            let n = entry
                .read(&mut buf)
                .map_err(|e| AppError::Storage(format!("Zip read error: {e}")))?;
            if n == 0 {
                break;
            }
            if tx.blocking_send(Ok(Bytes::copy_from_slice(&buf[..n]))).is_err() {
                break;
            }
        }
        Ok(())
    });

    let stream: ByteStream = Box::pin(futures_util::stream::unfold(rx, |mut rx| async {
        rx.recv().await.map(|item| (item, rx))
    }));
    let stored = storage.put_stream_cas(stream).await?;
    reader_handle
        .await
        .map_err(|e| AppError::Internal(format!("Zip reader panicked: {e}")))??;

    commit_and_link_album(
        pool,
        session,
        stored.blake3_hash,
        stored.size_bytes as i64,
        stored.storage_key,
        filename,
        meta,
        album_name,
        album_cache,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
async fn commit_and_link_album(
    pool: &PgPool,
    session: &ImportSession,
    blake3_hash: String,
    size_bytes: i64,
    storage_key: String,
    filename: &str,
    meta: Option<&TakeoutMetadata>,
    album_name: Option<&str>,
    album_cache: &mut AlbumCache,
) -> Result<bool, AppError> {
    let mime_type = mime_guess::from_path(filename)
        .first_or_octet_stream()
        .to_string();

    let is_favorite = session.preserve_favorites && meta.is_some_and(|m| m.is_favorite);
    let outcome = media_repo::commit_imported_media_tx(
        pool,
        CommitImportedMediaInput {
            user_id: session.user_id,
            blake3_hash,
            size_bytes,
            mime_type,
            storage_key,
            original_filename: filename.to_string(),
            title: None,
            description: meta.and_then(|m| m.description.clone()),
            taken_at: meta.and_then(|m| m.taken_at),
            latitude: meta.and_then(|m| m.latitude),
            longitude: meta.and_then(|m| m.longitude),
            is_favorite,
        },
    )
    .await?;

    let (media_id, created) = match outcome {
        ImportCommitOutcome::Created(m) => (m.id, true),
        ImportCommitOutcome::Duplicate(id) => (id, false),
    };

    if let Some(album_title) = album_name {
        let album_id = album_cache
            .get_or_create(pool, session.user_id, album_title)
            .await?;
        let _ = album_repo::add_items_to_album(pool, session.user_id, album_id, &[media_id]).await;
    }

    Ok(created)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_takeout_sidecar_json_with_gps_and_favorite() {
        let raw = br#"{
            "title": "IMG_20240501_123456.jpg",
            "description": "Hoang hon Da Lat",
            "photoTakenTime": { "timestamp": "1714566896" },
            "geoData": { "latitude": 11.9404, "longitude": 108.4583 },
            "favorited": true
        }"#;
        let meta = parse_takeout_json(raw).expect("should parse");
        assert_eq!(meta.title.as_deref(), Some("IMG_20240501_123456.jpg"));
        assert_eq!(meta.description.as_deref(), Some("Hoang hon Da Lat"));
        assert_eq!(meta.taken_at.unwrap().timestamp(), 1714566896);
        assert!((meta.latitude.unwrap() - 11.9404).abs() < 1e-6);
        assert!((meta.longitude.unwrap() - 108.4583).abs() < 1e-6);
        assert!(meta.is_favorite);
    }

    #[test]
    fn ignores_zero_gps_and_falls_back_to_geo_exif() {
        let raw = br#"{
            "title": "a.jpg",
            "geoData": { "latitude": 0.0, "longitude": 0.0 },
            "geoDataExif": { "latitude": 21.0285, "longitude": 105.8542 }
        }"#;
        let meta = parse_takeout_json(raw).unwrap();
        assert!((meta.latitude.unwrap() - 21.0285).abs() < 1e-6);
        assert!((meta.longitude.unwrap() - 105.8542).abs() < 1e-6);
    }

    #[test]
    fn matches_truncated_and_edited_and_numbered_sidecars() {
        let mut index = HashMap::new();
        index_json_entry(
            &mut index,
            "Takeout/Google Photos/Da Lat/very_long_filename_from_camera_2024.jpg.suppl.json",
            br#"{"title": "very_long_filename_from_camera_2024.jpg", "description": "OK"}"#,
        );
        index_json_entry(
            &mut index,
            "Takeout/Google Photos/Da Lat/IMG_001.jpg(1).json",
            br#"{"title": "IMG_001.jpg", "favorited": true}"#,
        );

        let dir = "takeout/google photos/da lat";
        let m1 = lookup_metadata(&index, dir, "very_long_filename_from_camera_2024.jpg").unwrap();
        assert_eq!(m1.description.as_deref(), Some("OK"));

        let m2 = lookup_metadata(&index, dir, "IMG_001(1).jpg").unwrap();
        assert!(m2.is_favorite);

        let m3 = lookup_metadata(&index, dir, "IMG_001-edited.jpg").unwrap();
        assert!(m3.is_favorite);
    }

    #[test]
    fn extracts_real_albums_and_skips_year_folders() {
        assert_eq!(
            extract_album_name("Takeout/Google Photos/Photos from 2024/IMG_1.jpg"),
            None
        );
        assert_eq!(
            extract_album_name("Takeout/Google Photos/Ảnh từ năm 2024/IMG_1.jpg"),
            None
        );
        assert_eq!(
            extract_album_name("Takeout/Google Photos/Chuyến đi Đà Lạt/IMG_1.jpg").as_deref(),
            Some("Chuyến đi Đà Lạt")
        );
        assert!(is_trash_or_ignored_path("Takeout/Google Photos/Trash/a.jpg"));
        assert!(is_trash_or_ignored_path("__MACOSX/._a.jpg"));
    }
}
