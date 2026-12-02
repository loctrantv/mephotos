pub mod google_picker;
pub mod processor;
pub mod takeout;
pub mod video;

use std::future::Future;
use std::sync::Arc;
use std::time::Duration;

use mephotos_core::AppConfig;
use mephotos_db::{import_repo, job_repo};
use mephotos_ml::MlEngine;
use mephotos_storage::LocalStorage;
use sqlx::PgPool;
use tokio::sync::Semaphore;
use tracing::{error, info, warn};

/// Run the background media, AI, and Google Photos import worker until `shutdown` resolves.
/// Can be embedded directly inside `mephotos-api` (single unified container) or run standalone.
pub async fn run_background_worker<F>(
    pool: PgPool,
    storage: Arc<LocalStorage>,
    ml: Option<Arc<MlEngine>>,
    config: AppConfig,
    shutdown: F,
) where
    F: Future<Output = ()> + Send,
{
    info!(
        concurrency = config.worker_concurrency,
        poll_ms = config.worker_poll_interval_ms,
        ml_enabled = ml.is_some(),
        "Background worker started"
    );

    let face_match_threshold = config.face_match_threshold;
    let semaphore = Arc::new(Semaphore::new(config.worker_concurrency));
    let poll_interval = Duration::from_millis(config.worker_poll_interval_ms);

    // Periodic housekeeping: reclaim stuck jobs & remove abandoned tmp files
    let hk_pool = pool.clone();
    let hk_storage = storage.clone();
    let hk_handle = tokio::spawn(async move {
        let mut ticker = tokio::time::interval(Duration::from_secs(300));
        loop {
            ticker.tick().await;
            match job_repo::reclaim_stale_jobs(&hk_pool, 600).await {
                Ok(n) if n > 0 => warn!(reclaimed = n, "Reclaimed stale running jobs"),
                Err(e) => error!(error = %e, "Failed reclaiming stale jobs"),
                _ => {}
            }
            match import_repo::reclaim_stale_import_sessions(&hk_pool, 1800).await {
                Ok(n) if n > 0 => warn!(reclaimed = n, "Reclaimed stale import sessions"),
                Err(e) => error!(error = %e, "Failed reclaiming stale import sessions"),
                _ => {}
            }
            match hk_storage.cleanup_stale_tmp(Duration::from_secs(3600)).await {
                Ok(n) if n > 0 => info!(removed = n, "Cleaned stale temporary files"),
                Err(e) => error!(error = %e, "Failed cleaning stale tmp files"),
                _ => {}
            }
        }
    });

    // Dedicated background loop for Google Takeout & Google Photos Picker import sessions
    let imp_pool = pool.clone();
    let imp_storage = storage.clone();
    let imp_handle = tokio::spawn(async move {
        loop {
            match import_repo::claim_next_import_session(&imp_pool).await {
                Ok(Some(session)) => {
                    info!(
                        session_id = %session.id,
                        source = %session.source,
                        label = %session.label,
                        "Starting import session"
                    );
                    let res = match session.source.as_str() {
                        "takeout_zip" | "takeout_folder" => {
                            takeout::run_takeout_import(&imp_pool, &imp_storage, &session).await
                        }
                        "google_picker" => {
                            google_picker::run_google_picker_import(
                                &imp_pool,
                                &imp_storage,
                                &session,
                            )
                            .await
                        }
                        other => Err(mephotos_core::error::AppError::BadRequest(format!(
                            "Nguồn nhập không được hỗ trợ: {other}"
                        ))),
                    };
                    if let Err(err) = res {
                        let msg = err.to_string();
                        error!(session_id = %session.id, error = %msg, "Import session failed");
                        let _ = import_repo::fail_import_session(&imp_pool, session.id, &msg).await;
                    }
                }
                Ok(None) => {
                    tokio::time::sleep(Duration::from_secs(2)).await;
                }
                Err(err) => {
                    error!(error = %err, "Error polling import_sessions");
                    tokio::time::sleep(Duration::from_secs(5)).await;
                }
            }
        }
    });

    tokio::pin!(shutdown);

    loop {
        let permit = tokio::select! {
            _ = &mut shutdown => {
                info!("Worker received shutdown signal, draining in-flight jobs...");
                break;
            }
            p = semaphore.clone().acquire_owned() => {
                p.expect("semaphore closed unexpectedly")
            }
        };

        match job_repo::claim_next_job(&pool).await {
            Ok(Some(job)) => {
                let job_pool = pool.clone();
                let job_storage = storage.clone();
                let job_ml = ml.clone();
                tokio::spawn(async move {
                    let _permit = permit;
                    info!(
                        job_id = job.id,
                        media_id = %job.media_id,
                        job_type = %job.job_type,
                        "Processing job"
                    );
                    match processor::process_job(
                        &job_pool,
                        &job_storage,
                        job_ml.as_ref(),
                        face_match_threshold,
                        &job,
                    )
                    .await
                    {
                        Ok(()) => {
                            if let Err(e) = job_repo::complete_job(&job_pool, job.id).await {
                                error!(job_id = job.id, error = %e, "Failed marking job completed");
                            } else {
                                info!(job_id = job.id, media_id = %job.media_id, "Job completed");
                            }
                        }
                        Err(err) => {
                            let msg = err.to_string();
                            error!(job_id = job.id, media_id = %job.media_id, error = %msg, "Job failed");
                            if let Err(e) = job_repo::fail_job(&job_pool, &job, &msg).await {
                                error!(job_id = job.id, error = %e, "Failed updating failed job state");
                            }
                        }
                    }
                });
            }
            Ok(None) => {
                drop(permit);
                tokio::select! {
                    _ = &mut shutdown => {
                        info!("Worker received shutdown signal");
                        break;
                    }
                    _ = tokio::time::sleep(poll_interval) => {}
                }
            }
            Err(err) => {
                drop(permit);
                error!(error = %err, "Error polling processing_jobs");
                tokio::select! {
                    _ = &mut shutdown => break,
                    _ = tokio::time::sleep(Duration::from_secs(2)) => {}
                }
            }
        }
    }

    hk_handle.abort();
    imp_handle.abort();
    let _ = semaphore
        .acquire_many(config.worker_concurrency as u32)
        .await;
    info!("Background worker stopped cleanly");
}
