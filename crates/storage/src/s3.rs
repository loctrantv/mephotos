use async_trait::async_trait;
use bytes::Bytes;
use mephotos_core::error::AppError;

use crate::{ByteStream, DownloadTarget, StorageBackend, StorageHealth, StoredObject};

/// Placeholder S3/R2 storage backend for future multi-node / cloud deployments.
/// The current Ubuntu local deployment uses `LocalStorage` (CAS + Nginx X-Accel-Redirect).
#[derive(Debug, Clone)]
pub struct S3Storage {
    pub bucket: String,
    pub endpoint: Option<String>,
}

impl S3Storage {
    pub fn new(bucket: impl Into<String>, endpoint: Option<String>) -> Self {
        Self {
            bucket: bucket.into(),
            endpoint,
        }
    }
}

#[async_trait]
impl StorageBackend for S3Storage {
    async fn put_stream_cas(&self, _stream: ByteStream) -> Result<StoredObject, AppError> {
        Err(AppError::Internal(
            "S3Storage backend is not enabled in this build".to_string(),
        ))
    }

    async fn put_bytes(&self, _key: &str, _data: Bytes) -> Result<(), AppError> {
        Err(AppError::Internal(
            "S3Storage backend is not enabled in this build".to_string(),
        ))
    }

    async fn get_stream(&self, _key: &str) -> Result<ByteStream, AppError> {
        Err(AppError::Internal(
            "S3Storage backend is not enabled in this build".to_string(),
        ))
    }

    async fn exists(&self, _key: &str) -> Result<bool, AppError> {
        Err(AppError::Internal(
            "S3Storage backend is not enabled in this build".to_string(),
        ))
    }

    async fn delete(&self, _key: &str) -> Result<(), AppError> {
        Err(AppError::Internal(
            "S3Storage backend is not enabled in this build".to_string(),
        ))
    }

    async fn resolve_download_target(&self, _key: &str) -> Result<DownloadTarget, AppError> {
        Err(AppError::Internal(
            "S3Storage backend is not enabled in this build".to_string(),
        ))
    }

    async fn health_check(&self) -> StorageHealth {
        StorageHealth {
            writable: false,
            backend: "s3".to_string(),
            path: self.bucket.clone(),
            error: Some("S3Storage backend is not enabled".to_string()),
        }
    }
}
