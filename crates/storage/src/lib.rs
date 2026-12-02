pub mod local;
pub mod s3;

use async_trait::async_trait;
use bytes::Bytes;
use futures_util::TryStreamExt;
use futures_util::stream::BoxStream;
use mephotos_core::error::AppError;
use mephotos_core::models::VariantType;
use serde::Serialize;

pub use local::LocalStorage;
pub use s3::S3Storage;

#[derive(Debug, Clone)]
pub struct StoredObject {
    pub blake3_hash: String,
    pub storage_key: String,
    pub size_bytes: u64,
}

#[derive(Debug, Clone)]
pub enum DownloadTarget {
    NginxAccelPath(String),
    PresignedUrl(String),
}

#[derive(Debug, Clone, Serialize)]
pub struct StorageHealth {
    pub writable: bool,
    pub backend: String,
    pub path: String,
    pub error: Option<String>,
}

pub type ByteStream = BoxStream<'static, Result<Bytes, std::io::Error>>;

/// Validate a 64-char hex BLAKE3 hash and compute the 2-level sharded original key.
pub fn original_storage_key(blake3_hash: &str) -> Result<String, AppError> {
    validate_blake3_hash(blake3_hash)?;
    Ok(format!(
        "originals/{}/{}/{}",
        &blake3_hash[0..2],
        &blake3_hash[2..4],
        blake3_hash
    ))
}

/// Compute the 2-level sharded WebP variant key.
pub fn variant_storage_key(variant: VariantType, blake3_hash: &str) -> Result<String, AppError> {
    validate_blake3_hash(blake3_hash)?;
    Ok(format!(
        "variants/{}/{}/{}/{}.webp",
        variant.as_str(),
        &blake3_hash[0..2],
        &blake3_hash[2..4],
        blake3_hash
    ))
}

pub fn validate_blake3_hash(hash: &str) -> Result<(), AppError> {
    if hash.len() != 64 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(AppError::BadRequest(
            "Invalid BLAKE3 hash (expected 64 hex characters)".to_string(),
        ));
    }
    Ok(())
}

#[async_trait]
pub trait StorageBackend: Send + Sync {
    /// Stream data to storage while hashing BLAKE3 on-the-fly.
    /// Writes to a temporary file first and atomically renames into CAS path.
    async fn put_stream_cas(&self, stream: ByteStream) -> Result<StoredObject, AppError>;

    /// Write an object at an explicit storage key (used for worker-generated variants).
    async fn put_bytes(&self, key: &str, data: Bytes) -> Result<(), AppError>;

    /// Read an object as an async byte stream.
    async fn get_stream(&self, key: &str) -> Result<ByteStream, AppError>;

    /// Convenience helper to collect full object bytes (used by media worker).
    async fn get_bytes(&self, key: &str) -> Result<Bytes, AppError> {
        let mut stream = self.get_stream(key).await?;
        let mut buf = Vec::new();
        while let Some(chunk) = stream
            .try_next()
            .await
            .map_err(|e| AppError::Storage(format!("Stream read error: {e}")))?
        {
            buf.extend_from_slice(&chunk);
        }
        Ok(Bytes::from(buf))
    }

    /// Check whether a storage key exists.
    async fn exists(&self, key: &str) -> Result<bool, AppError>;

    /// Delete an object when ref_count reaches 0.
    async fn delete(&self, key: &str) -> Result<(), AppError>;

    /// Resolve internal Nginx X-Accel-Redirect path or S3 presigned URL.
    async fn resolve_download_target(&self, key: &str) -> Result<DownloadTarget, AppError>;

    /// Check whether the storage backend is reachable and writable (for Setup Wizard).
    async fn health_check(&self) -> StorageHealth;
}
