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

/// Build the PostgreSQL connection URL from `POSTGRES_HOST`, `POSTGRES_PORT`,
/// `POSTGRES_USER`, `POSTGRES_PASSWORD` and `POSTGRES_DB`.
/// User, password and database name are percent-encoded, so any character is allowed.
pub fn database_url_from_env() -> Result<String, AppError> {
    let var = |name: &str, default: &str| {
        env::var(name)
            .ok()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| default.to_string())
    };

    let host = var("POSTGRES_HOST", "localhost");
    let port: u16 = var("POSTGRES_PORT", "5432")
        .parse()
        .map_err(|_| AppError::Internal("POSTGRES_PORT must be a number (1-65535)".to_string()))?;
    let user = var("POSTGRES_USER", "mephotos");
    let password = env::var("POSTGRES_PASSWORD").unwrap_or_default();
    let db = var("POSTGRES_DB", "mephotos");

    Ok(build_database_url(&host, port, &user, &password, &db))
}

fn build_database_url(host: &str, port: u16, user: &str, password: &str, db: &str) -> String {
    let user = percent_encode(user);
    let db = percent_encode(db);
    if password.is_empty() {
        format!("postgres://{user}@{host}:{port}/{db}")
    } else {
        let password = percent_encode(password);
        format!("postgres://{user}:{password}@{host}:{port}/{db}")
    }
}

fn percent_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for b in input.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

impl AppConfig {
    pub fn from_env() -> Result<Self, AppError> {
        let database_url = database_url_from_env()?;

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

        // API_BIND_ADDR (full "ip:port") overrides; otherwise listen on all interfaces at API_PORT.
        let api_bind_addr = match env::var("API_BIND_ADDR").ok().filter(|v| !v.trim().is_empty()) {
            Some(addr) => addr.trim().to_string(),
            None => {
                let port: u16 = env::var("API_PORT")
                    .ok()
                    .filter(|v| !v.trim().is_empty())
                    .map(|v| v.trim().parse())
                    .transpose()
                    .map_err(|_| {
                        AppError::Internal("API_PORT must be a number (1-65535)".to_string())
                    })?
                    .unwrap_or(3000);
                format!("0.0.0.0:{port}")
            }
        };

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

#[cfg(test)]
mod tests {
    use super::build_database_url;

    #[test]
    fn builds_url_and_encodes_special_characters() {
        assert_eq!(
            build_database_url("postgres", 5432, "mephotos", "secret", "mephotos"),
            "postgres://mephotos:secret@postgres:5432/mephotos"
        );
        assert_eq!(
            build_database_url("db.local", 6543, "me", "p@ss:w/rd#?", "photos"),
            "postgres://me:p%40ss%3Aw%2Frd%23%3F@db.local:6543/photos"
        );
        assert_eq!(
            build_database_url("localhost", 5432, "me", "", "photos"),
            "postgres://me@localhost:5432/photos"
        );
    }
}
