use std::sync::Arc;

use mephotos_core::AppConfig;
use mephotos_ml::MlEngine;
use mephotos_storage::LocalStorage;
use tracing::info;
use tracing_subscriber::{EnvFilter, fmt};

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let _ = dotenvy::dotenv();

    fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .init();

    let config = AppConfig::from_env()?;
    info!(
        concurrency = config.worker_concurrency,
        storage = %config.local_storage_path.display(),
        "Starting standalone mephotos-worker"
    );

    let pool = mephotos_db::create_pool(&config.database_url).await?;
    mephotos_db::run_migrations(&pool).await?;

    let storage = Arc::new(LocalStorage::new(
        &config.local_storage_path,
        &config.nginx_accel_prefix,
    ));
    storage.ensure_base_dirs().await?;

    let ml = config.ml_enabled.then(|| {
        let engine = MlEngine::new(config.ml_cache_dir.clone(), config.ml_threads);
        engine.spawn_preload();
        engine
    });

    mephotos_worker::run_background_worker(pool, storage, ml, config, shutdown_signal()).await;
    Ok(())
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };

    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut sig) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            sig.recv().await;
        }
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
}
