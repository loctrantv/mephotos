use std::sync::Arc;

use chrono::{DateTime, Duration, Utc};
use futures_util::TryStreamExt;
use mephotos_core::error::AppError;
use mephotos_db::import_repo::{self, ImportProgressUpdate, ImportSession};
use mephotos_db::media_repo::{self, CommitImportedMediaInput, ImportCommitOutcome};
use mephotos_storage::{ByteStream, LocalStorage, StorageBackend};
use serde::Deserialize;
use sqlx::PgPool;
use tracing::{info, warn};

const GOOGLE_TOKEN_ENDPOINT: &str = "https://oauth2.googleapis.com/token";
const PICKER_MEDIA_ITEMS_ENDPOINT: &str = "https://photospicker.googleapis.com/v1/mediaItems";

#[derive(Debug, Deserialize)]
struct RefreshTokenResponse {
    access_token: String,
    #[serde(default = "default_expires_in")]
    expires_in: i64,
    #[serde(default)]
    scope: Option<String>,
}

fn default_expires_in() -> i64 {
    3600
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PickerMediaItemsResponse {
    #[serde(default)]
    media_items: Vec<PickedMediaItem>,
    #[serde(default)]
    next_page_token: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PickedMediaItem {
    id: String,
    #[serde(default)]
    create_time: Option<String>,
    #[serde(rename = "type", default)]
    item_type: Option<String>,
    media_file: PickedMediaFile,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PickedMediaFile {
    base_url: String,
    #[serde(default)]
    mime_type: Option<String>,
    #[serde(default)]
    filename: Option<String>,
}

async fn ensure_fresh_access_token(
    pool: &PgPool,
    http: &reqwest::Client,
    session: &ImportSession,
) -> Result<String, AppError> {
    let token = import_repo::get_user_oauth_token(pool, session.user_id)
        .await?
        .ok_or_else(|| {
            AppError::Unauthorized(
                "Tài khoản Google Photos chưa được kết nối hoặc đã ngắt kết nối".to_string(),
            )
        })?;

    if token.expires_at > Utc::now() + Duration::seconds(120) {
        return Ok(token.access_token);
    }

    let refresh_token = token.refresh_token.ok_or_else(|| {
        AppError::Unauthorized(
            "Phiên đăng nhập Google đã hết hạn. Vui lòng kết nối lại tài khoản Google.".to_string(),
        )
    })?;

    let oauth_cfg = import_repo::get_oauth_config(pool).await?;
    if oauth_cfg.client_id.is_empty() || oauth_cfg.client_secret.is_empty() {
        return Err(AppError::BadRequest(
            "Thiếu cấu hình Google OAuth Client ID / Secret".to_string(),
        ));
    }

    let resp = http
        .post(GOOGLE_TOKEN_ENDPOINT)
        .form(&[
            ("client_id", oauth_cfg.client_id.as_str()),
            ("client_secret", oauth_cfg.client_secret.as_str()),
            ("refresh_token", refresh_token.as_str()),
            ("grant_type", "refresh_token"),
        ])
        .send()
        .await
        .map_err(|e| AppError::Internal(format!("Không làm mới được token Google: {e}")))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(AppError::Unauthorized(format!(
            "Làm mới token Google thất bại ({status}): {body}"
        )));
    }

    let refreshed: RefreshTokenResponse = resp
        .json()
        .await
        .map_err(|e| AppError::Internal(format!("Lỗi đọc token mới từ Google: {e}")))?;

    let new_expiry = Utc::now() + Duration::seconds(refreshed.expires_in.max(60));
    import_repo::upsert_user_oauth_token(
        pool,
        session.user_id,
        token.google_email,
        &refreshed.access_token,
        Some(refresh_token),
        new_expiry,
        refreshed.scope.as_deref().unwrap_or(&token.scope),
    )
    .await?;

    Ok(refreshed.access_token)
}

pub async fn run_google_picker_import(
    pool: &PgPool,
    storage: &Arc<LocalStorage>,
    session: &ImportSession,
) -> Result<(), AppError> {
    let picker_session_id = session
        .picker_session_id
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| AppError::BadRequest("Thiếu mã phiên Google Photos Picker".to_string()))?;

    let http = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(300))
        .build()
        .map_err(|e| AppError::Internal(format!("HTTP client error: {e}")))?;

    let mut access_token = ensure_fresh_access_token(pool, &http, session).await?;

    // 1. Collect all picked media items across pages
    let mut items = Vec::<PickedMediaItem>::new();
    let mut page_token: Option<String> = None;

    loop {
        let mut req = http
            .get(PICKER_MEDIA_ITEMS_ENDPOINT)
            .bearer_auth(&access_token)
            .query(&[("sessionId", picker_session_id), ("pageSize", "100")]);
        if let Some(ref pt) = page_token {
            req = req.query(&[("pageToken", pt.as_str())]);
        }

        let resp = req
            .send()
            .await
            .map_err(|e| AppError::Internal(format!("Lỗi gọi Google Photos Picker API: {e}")))?;

        if !resp.status().is_success() {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            return Err(AppError::Internal(format!(
                "Google Photos Picker API trả lỗi {status}: {body}"
            )));
        }

        let parsed: PickerMediaItemsResponse = resp
            .json()
            .await
            .map_err(|e| AppError::Internal(format!("Lỗi đọc danh sách ảnh từ Google: {e}")))?;

        items.extend(parsed.media_items);
        page_token = parsed.next_page_token.filter(|s| !s.is_empty());
        if page_token.is_none() {
            break;
        }
    }

    let mut progress = ImportProgressUpdate {
        total_files: Some(items.len() as i32),
        ..Default::default()
    };
    import_repo::update_import_progress(pool, session.id, &progress).await?;

    // 2. Download each item streaming directly into CAS storage
    for item in items {
        // Periodically refresh token for large batches
        if progress.processed_files % 50 == 0
            && let Ok(fresh) = ensure_fresh_access_token(pool, &http, session).await
        {
            access_token = fresh;
        }

        let is_video = item
            .item_type
            .as_deref()
            .is_some_and(|t| t.eq_ignore_ascii_case("VIDEO"))
            || item
                .media_file
                .mime_type
                .as_deref()
                .is_some_and(|m| m.starts_with("video/"));

        let filename = item
            .media_file
            .filename
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| {
                if is_video {
                    format!("gphotos_{}.mp4", item.id)
                } else {
                    format!("gphotos_{}.jpg", item.id)
                }
            });

        let mime_type = item
            .media_file
            .mime_type
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| {
                mime_guess::from_path(&filename)
                    .first_or_octet_stream()
                    .to_string()
            });

        let taken_at = item
            .create_time
            .as_deref()
            .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
            .map(|dt| dt.with_timezone(&Utc));

        let download_url = if is_video {
            format!("{}=dv", item.media_file.base_url)
        } else {
            format!("{}=d", item.media_file.base_url)
        };

        progress.current_item = Some(filename.clone());

        let result: Result<bool, AppError> = async {
            let resp = http
                .get(&download_url)
                .bearer_auth(&access_token)
                .send()
                .await
                .map_err(|e| AppError::Storage(format!("Lỗi tải từ Google Photos: {e}")))?;

            if !resp.status().is_success() {
                return Err(AppError::Storage(format!(
                    "Google Photos trả mã lỗi {} khi tải {filename}",
                    resp.status()
                )));
            }

            let stream: ByteStream = Box::pin(
                resp.bytes_stream()
                    .map_err(|e| std::io::Error::other(format!("Google stream error: {e}"))),
            );
            let stored = storage.put_stream_cas(stream).await?;

            let outcome = media_repo::commit_imported_media_tx(
                pool,
                CommitImportedMediaInput {
                    user_id: session.user_id,
                    blake3_hash: stored.blake3_hash,
                    size_bytes: stored.size_bytes as i64,
                    mime_type,
                    storage_key: stored.storage_key,
                    original_filename: filename.clone(),
                    title: None,
                    description: None,
                    taken_at,
                    latitude: None,
                    longitude: None,
                    is_favorite: false,
                },
            )
            .await?;

            Ok(matches!(outcome, ImportCommitOutcome::Created(_)))
        }
        .await;

        match result {
            Ok(true) => progress.imported_count += 1,
            Ok(false) => progress.skipped_duplicate_count += 1,
            Err(err) => {
                warn!(file = %filename, error = %err, "Failed downloading Google Photos Picker item");
                progress.failed_count += 1;
            }
        }

        progress.processed_files += 1;
        if progress.processed_files % 3 == 0
            || progress.processed_files == progress.total_files.unwrap_or(0)
        {
            let _ = import_repo::update_import_progress(pool, session.id, &progress).await;
        }
    }

    import_repo::complete_import_session(pool, session.id, &progress).await?;
    info!(
        session_id = %session.id,
        imported = progress.imported_count,
        duplicates = progress.skipped_duplicate_count,
        failed = progress.failed_count,
        "Google Photos Picker import completed"
    );
    Ok(())
}
