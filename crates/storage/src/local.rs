use std::path::{Component, Path, PathBuf};
use std::time::{Duration, SystemTime};

use async_trait::async_trait;
use bytes::Bytes;
use futures_util::TryStreamExt;
use mephotos_core::error::AppError;
use tokio::fs;
use tokio::io::AsyncWriteExt;
use tokio_util::io::ReaderStream;
use uuid::Uuid;

use crate::{
    ByteStream, DownloadTarget, StorageBackend, StorageHealth, StoredObject, original_storage_key,
};

#[derive(Debug, Clone)]
pub struct LocalStorage {
    root: PathBuf,
    nginx_accel_prefix: String,
}

impl LocalStorage {
    pub fn new(root: impl Into<PathBuf>, nginx_accel_prefix: impl Into<String>) -> Self {
        let prefix = nginx_accel_prefix.into();
        let normalized_prefix = if prefix.ends_with('/') {
            prefix.trim_end_matches('/').to_string()
        } else {
            prefix
        };
        Self {
            root: root.into(),
            nginx_accel_prefix: normalized_prefix,
        }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub async fn ensure_base_dirs(&self) -> Result<(), AppError> {
        for sub in ["tmp", "originals", "variants"] {
            fs::create_dir_all(self.root.join(sub))
                .await
                .map_err(|e| AppError::Storage(format!("Failed to create dir {sub}: {e}")))?;
        }
        Ok(())
    }

    /// Resolve a relative storage key safely inside `self.root` (prevents path traversal).
    fn resolve_path(&self, key: &str) -> Result<PathBuf, AppError> {
        let rel = Path::new(key);
        if rel.is_absolute() {
            return Err(AppError::BadRequest("Absolute storage key not allowed".to_string()));
        }
        for comp in rel.components() {
            if matches!(comp, Component::ParentDir | Component::RootDir | Component::Prefix(_)) {
                return Err(AppError::BadRequest("Invalid storage key path".to_string()));
            }
        }
        Ok(self.root.join(rel))
    }

    /// Remove stale upload temp files older than `max_age`.
    pub async fn cleanup_stale_tmp(&self, max_age: Duration) -> Result<usize, AppError> {
        let tmp_dir = self.root.join("tmp");
        if !fs::try_exists(&tmp_dir).await.unwrap_or(false) {
            return Ok(0);
        }
        let mut entries = fs::read_dir(&tmp_dir)
            .await
            .map_err(|e| AppError::Storage(format!("Failed reading tmp dir: {e}")))?;
        let now = SystemTime::now();
        let mut removed = 0usize;
        while let Some(entry) = entries
            .next_entry()
            .await
            .map_err(|e| AppError::Storage(format!("Failed iterating tmp dir: {e}")))?
        {
            if let Ok(meta) = entry.metadata().await
                && meta.is_file()
                && let Ok(modified) = meta.modified()
                && let Ok(age) = now.duration_since(modified)
                && age >= max_age
                && fs::remove_file(entry.path()).await.is_ok()
            {
                removed += 1;
            }
        }
        Ok(removed)
    }
}

#[async_trait]
impl StorageBackend for LocalStorage {
    async fn put_stream_cas(&self, mut stream: ByteStream) -> Result<StoredObject, AppError> {
        self.ensure_base_dirs().await?;

        let tmp_name = format!("upload-{}", Uuid::new_v4());
        let tmp_path = self.root.join("tmp").join(tmp_name);

        let mut file = fs::File::create(&tmp_path)
            .await
            .map_err(|e| AppError::Storage(format!("Failed to create tmp file: {e}")))?;

        let mut hasher = blake3::Hasher::new();
        let mut size_bytes: u64 = 0;

        let write_result: Result<(), AppError> = async {
            while let Some(chunk) = stream
                .try_next()
                .await
                .map_err(|e| AppError::Storage(format!("Upload stream read failed: {e}")))?
            {
                hasher.update(&chunk);
                size_bytes += chunk.len() as u64;
                file.write_all(&chunk)
                    .await
                    .map_err(|e| AppError::Storage(format!("Failed writing tmp file: {e}")))?;
            }
            file.flush()
                .await
                .map_err(|e| AppError::Storage(format!("Failed flushing tmp file: {e}")))?;
            file.sync_data()
                .await
                .map_err(|e| AppError::Storage(format!("Failed syncing tmp file: {e}")))?;
            Ok(())
        }
        .await;

        drop(file);

        if let Err(err) = write_result {
            let _ = fs::remove_file(&tmp_path).await;
            return Err(err);
        }

        if size_bytes == 0 {
            let _ = fs::remove_file(&tmp_path).await;
            return Err(AppError::BadRequest("Empty file upload is not allowed".to_string()));
        }

        let blake3_hash = hasher.finalize().to_hex().to_string();
        let storage_key = original_storage_key(&blake3_hash)?;
        let final_path = self.resolve_path(&storage_key)?;

        if let Some(parent) = final_path.parent() {
            fs::create_dir_all(parent)
                .await
                .map_err(|e| AppError::Storage(format!("Failed creating CAS directory: {e}")))?;
        }

        // Content-addressable: identical hash means identical bytes
        if fs::try_exists(&final_path).await.unwrap_or(false) {
            let _ = fs::remove_file(&tmp_path).await;
        } else if let Err(e) = fs::rename(&tmp_path, &final_path).await {
            let _ = fs::remove_file(&tmp_path).await;
            // Re-check in case another concurrent upload placed the exact same hash simultaneously
            if !fs::try_exists(&final_path).await.unwrap_or(false) {
                return Err(AppError::Storage(format!(
                    "Failed atomic rename into CAS path: {e}"
                )));
            }
        }

        Ok(StoredObject {
            blake3_hash,
            storage_key,
            size_bytes,
        })
    }

    async fn put_bytes(&self, key: &str, data: Bytes) -> Result<(), AppError> {
        self.ensure_base_dirs().await?;
        let final_path = self.resolve_path(key)?;
        if let Some(parent) = final_path.parent() {
            fs::create_dir_all(parent)
                .await
                .map_err(|e| AppError::Storage(format!("Failed creating target dir: {e}")))?;
        }

        let tmp_path = self.root.join("tmp").join(format!("obj-{}", Uuid::new_v4()));
        let write_res: Result<(), AppError> = async {
            let mut file = fs::File::create(&tmp_path)
                .await
                .map_err(|e| AppError::Storage(format!("Failed creating tmp file: {e}")))?;
            file.write_all(&data)
                .await
                .map_err(|e| AppError::Storage(format!("Failed writing bytes: {e}")))?;
            file.flush()
                .await
                .map_err(|e| AppError::Storage(format!("Failed flushing bytes: {e}")))?;
            Ok(())
        }
        .await;

        if let Err(e) = write_res {
            let _ = fs::remove_file(&tmp_path).await;
            return Err(e);
        }

        if let Err(e) = fs::rename(&tmp_path, &final_path).await {
            let _ = fs::remove_file(&tmp_path).await;
            return Err(AppError::Storage(format!(
                "Failed moving bytes to final key: {e}"
            )));
        }
        Ok(())
    }

    async fn get_stream(&self, key: &str) -> Result<ByteStream, AppError> {
        let path = self.resolve_path(key)?;
        let file = fs::File::open(&path).await.map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                AppError::NotFound(format!("Storage object not found: {key}"))
            } else {
                AppError::Storage(format!("Failed opening storage object: {e}"))
            }
        })?;
        Ok(Box::pin(ReaderStream::new(file)))
    }

    async fn exists(&self, key: &str) -> Result<bool, AppError> {
        let path = self.resolve_path(key)?;
        fs::try_exists(&path)
            .await
            .map_err(|e| AppError::Storage(format!("Failed checking existence: {e}")))
    }

    async fn delete(&self, key: &str) -> Result<(), AppError> {
        let path = self.resolve_path(key)?;
        match fs::remove_file(&path).await {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(AppError::Storage(format!("Failed deleting object: {e}"))),
        }
    }

    async fn resolve_download_target(&self, key: &str) -> Result<DownloadTarget, AppError> {
        let _ = self.resolve_path(key)?;
        let normalized_key = key.trim_start_matches('/');
        Ok(DownloadTarget::NginxAccelPath(format!(
            "{}/{}",
            self.nginx_accel_prefix, normalized_key
        )))
    }

    async fn health_check(&self) -> StorageHealth {
        let path_str = self.root.display().to_string();
        if let Err(e) = self.ensure_base_dirs().await {
            return StorageHealth {
                writable: false,
                backend: "local_cas".to_string(),
                path: path_str,
                error: Some(e.to_string()),
            };
        }

        let probe_path = self
            .root
            .join("tmp")
            .join(format!(".healthcheck-{}", Uuid::new_v4()));
        match fs::write(&probe_path, b"ok").await {
            Ok(()) => {
                let _ = fs::remove_file(&probe_path).await;
                StorageHealth {
                    writable: true,
                    backend: "local_cas".to_string(),
                    path: path_str,
                    error: None,
                }
            }
            Err(e) => StorageHealth {
                writable: false,
                backend: "local_cas".to_string(),
                path: path_str,
                error: Some(e.to_string()),
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use futures_util::stream;
    use mephotos_core::models::VariantType;

    #[tokio::test]
    async fn put_stream_cas_dedup_and_read() {
        let dir = std::env::temp_dir().join(format!("mephotos-storage-test-{}", Uuid::new_v4()));
        let storage = LocalStorage::new(&dir, "/internal-storage");

        let payload = b"hello mephotos CAS streaming test".to_vec();
        let expected_hash = blake3::hash(&payload).to_hex().to_string();

        let chunks: Vec<Result<Bytes, std::io::Error>> = payload
            .chunks(7)
            .map(|c| Ok(Bytes::copy_from_slice(c)))
            .collect();
        let stored1 = storage
            .put_stream_cas(Box::pin(stream::iter(chunks)))
            .await
            .expect("first upload");

        assert_eq!(stored1.blake3_hash, expected_hash);
        assert_eq!(stored1.size_bytes, payload.len() as u64);
        assert_eq!(
            stored1.storage_key,
            format!(
                "originals/{}/{}/{}",
                &expected_hash[0..2],
                &expected_hash[2..4],
                expected_hash
            )
        );
        assert!(storage.exists(&stored1.storage_key).await.unwrap());

        // Duplicate upload should succeed cleanly and return identical hash
        let dup_stream: ByteStream =
            Box::pin(stream::iter(vec![Ok(Bytes::from(payload.clone()))]));
        let stored2 = storage.put_stream_cas(dup_stream).await.expect("dup upload");
        assert_eq!(stored2.blake3_hash, stored1.blake3_hash);

        // Read back bytes
        let read_back = storage.get_bytes(&stored1.storage_key).await.unwrap();
        assert_eq!(read_back.as_ref(), payload.as_slice());

        // Variant write & Nginx X-Accel target
        let vkey = crate::variant_storage_key(VariantType::ThumbSm, &expected_hash).unwrap();
        storage
            .put_bytes(&vkey, Bytes::from_static(b"fake-webp"))
            .await
            .unwrap();
        let target = storage.resolve_download_target(&vkey).await.unwrap();
        match target {
            DownloadTarget::NginxAccelPath(p) => {
                assert!(p.starts_with("/internal-storage/variants/thumb_sm/"));
            }
            _ => panic!("expected NginxAccelPath"),
        }

        // Health check
        let health = storage.health_check().await;
        assert!(health.writable);

        let _ = fs::remove_dir_all(&dir).await;
    }
}
