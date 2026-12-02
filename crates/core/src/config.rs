use std::env;
use std::path::PathBuf;

use crate::error::AppError;

#[derive(Debug, Clone)]
pub struct AppConfig {
    pub database_url: String,
    pub local_storage_path: PathBuf,
    pub import_dir: PathBuf,
    pub nginx_accel_prefix: String,
    pub use_nginx_accel: bool,
    pub api_bind_addr: String,
    pub max_upload_bytes: u64,
    pub jwt_secret_override: Option<String>,
    pub worker_concurrency: usize,
    pub worker_poll_interval_ms: u64,
    pub embed_worker: bool,
    pub ml_enabled: bool,
    pub ml_cache_dir: PathBuf,
    pub ml_threads: usize,
    pub face_match_threshold: f64,
}

impl AppConfig {
    pub fn from_env() -> Result<Self, AppError> {
        let database_url = env::var("DATABASE_URL")
            .map_err(|_| AppError::Internal("DATABASE_URL is not set".to_string()))?;

        let local_storage_path = env::var("LOCAL_STORAGE_PATH")
            .unwrap_or_else(|_| "/data/storage".to_string())
            .into();

        let import_dir = env::var("IMPORT_DIR")
            .unwrap_or_else(|_| "/data/import".to_string())
            .into();

        let nginx_accel_prefix = env::var("NGINX_ACCEL_PREFIX")
            .unwrap_or_else(|_| "/internal-storage".to_string());

        let use_nginx_accel = env::var("USE_NGINX_ACCEL")
            .map(|v| matches!(v.to_lowercase().as_str(), "1" | "true" | "yes"))
            .unwrap_or(true);

        let api_bind_addr = env::var("API_BIND_ADDR")
            .unwrap_or_else(|_| "0.0.0.0:3000".to_string());

        let max_upload_bytes = env::var("MAX_UPLOAD_BYTES")
            .ok()
            .and_then(|v| v.parse::<u64>().ok())
            .unwrap_or(512 * 1024 * 1024);

        let jwt_secret_override = env::var("JWT_SECRET")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        let worker_concurrency = env::var("WORKER_CONCURRENCY")
            .ok()
            .and_then(|v| v.parse::<usize>().ok())
            .filter(|&v| v > 0)
            .unwrap_or(2);

        let worker_poll_interval_ms = env::var("WORKER_POLL_INTERVAL_MS")
            .ok()
            .and_then(|v| v.parse::<u64>().ok())
            .filter(|&v| v >= 50)
            .unwrap_or(500);

        let embed_worker = env::var("EMBED_WORKER")
            .map(|v| !matches!(v.to_lowercase().as_str(), "0" | "false" | "no"))
            .unwrap_or(true);

        let ml_enabled = env::var("ML_ENABLED")
            .map(|v| !matches!(v.to_lowercase().as_str(), "0" | "false" | "no"))
            .unwrap_or(true);

        let ml_cache_dir = env::var("ML_CACHE_DIR")
            .unwrap_or_else(|_| "/cache".to_string())
            .into();

        let ml_threads = env::var("ML_THREADS")
            .ok()
            .and_then(|v| v.parse::<usize>().ok())
            .filter(|&v| v > 0)
            .unwrap_or(2);

        let face_match_threshold = env::var("FACE_MATCH_THRESHOLD")
            .ok()
            .and_then(|v| v.parse::<f64>().ok())
            .filter(|&v| (0.2..=0.95).contains(&v))
            .unwrap_or(0.48);

        Ok(Self {
            database_url,
            local_storage_path,
            import_dir,
            nginx_accel_prefix,
            use_nginx_accel,
            api_bind_addr,
            max_upload_bytes,
            jwt_secret_override,
            worker_concurrency,
            worker_poll_interval_ms,
            embed_worker,
            ml_enabled,
            ml_cache_dir,
            ml_threads,
            face_match_threshold,
        })
    }
}
