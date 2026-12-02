mod error;
mod middleware;
mod routes;
mod state;

use std::sync::Arc;

use axum::extract::DefaultBodyLimit;
use mephotos_core::AppConfig;
use mephotos_db::settings_repo;
use mephotos_ml::MlEngine;
use mephotos_storage::LocalStorage;
use tokio::sync::oneshot;
use tower_http::compression::CompressionLayer;
use tower_http::cors::{Any, CorsLayer};
use tower_http::trace::TraceLayer;
use tracing::info;
use tracing_subscriber::{EnvFilter, fmt};

use crate::state::AppState;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let _ = dotenvy::dotenv();

    fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .init();

    let config = AppConfig::from_env()?;
    let pool = mephotos_db::create_pool(&config.database_url).await?;
    mephotos_db::run_migrations(&pool).await?;

    let settings =
        settings_repo::ensure_default_settings(&pool, config.jwt_secret_override.as_deref())
            .await?;

    let storage = Arc::new(LocalStorage::new(
        &config.local_storage_path,
        &config.nginx_accel_prefix,
    ));
    storage.ensure_base_dirs().await?;

    // Single shared in-process Rust ONNX ML Engine (CLIP + Faces + Offline Geocoder)
    let ml = config.ml_enabled.then(|| {
        let engine = MlEngine::new(config.ml_cache_dir.clone(), config.ml_threads);
        engine.spawn_preload();
        info!(
            cache_dir = %config.ml_cache_dir.display(),
            threads = config.ml_threads,
            "Native Rust ONNX ML engine enabled (preloading in background)"
        );
        engine
    });

    // Optional embedded background worker sharing the same ML engine & DB pool
    let (worker_stop_tx, worker_handle) = if config.embed_worker {
        let (tx, rx) = oneshot::channel::<()>();
        let w_pool = pool.clone();
        let w_storage = storage.clone();
        let w_ml = ml.clone();
        let w_config = config.clone();
        let handle = tokio::spawn(async move {
            mephotos_worker::run_background_worker(w_pool, w_storage, w_ml, w_config, async move {
                let _ = rx.await;
            })
            .await;
        });
        (Some(tx), Some(handle))
    } else {
        (None, None)
    };

    let http = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .build()?;

    let state = AppState {
        pool,
        storage,
        ml,
        jwt_secret: Arc::new(settings.jwt_secret),
        config: config.clone(),
        http,
    };

    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);

    let app = routes::router(state)
        .layer(DefaultBodyLimit::max(config.max_upload_bytes as usize))
        .layer(CompressionLayer::new())
        .layer(cors)
        .layer(TraceLayer::new_for_http());

    let listener = tokio::net::TcpListener::bind(&config.api_bind_addr).await?;
    info!(
        addr = %config.api_bind_addr,
        initialized = settings.is_initialized,
        embedded_worker = config.embed_worker,
        ml_enabled = config.ml_enabled,
        "mephotos unified Rust server listening"
    );

    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await?;

    if let Some(tx) = worker_stop_tx {
        let _ = tx.send(());
    }
    if let Some(handle) = worker_handle {
        let _ = handle.await;
    }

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
