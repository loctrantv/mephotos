use mephotos_core::error::AppError;
use mephotos_core::models::ProcessingJob;
use sqlx::PgPool;
use uuid::Uuid;

pub async fn enqueue_job(
    pool: &PgPool,
    media_id: Uuid,
    job_type: &str,
    priority: i16,
) -> Result<ProcessingJob, AppError> {
    let job = sqlx::query_as::<_, ProcessingJob>(
        r#"
        INSERT INTO processing_jobs (media_id, job_type, status, priority)
        VALUES ($1, $2, 'queued', $3)
        RETURNING *
        "#,
    )
    .bind(media_id)
    .bind(job_type)
    .bind(priority)
    .fetch_one(pool)
    .await?;
    Ok(job)
}

/// Claim the next eligible job using `SELECT ... FOR UPDATE SKIP LOCKED`.
/// Safe across multiple concurrent worker instances.
pub async fn claim_next_job(pool: &PgPool) -> Result<Option<ProcessingJob>, AppError> {
    let job = sqlx::query_as::<_, ProcessingJob>(
        r#"
        WITH next_job AS (
            SELECT id
            FROM processing_jobs
            WHERE status = 'queued' AND run_at <= NOW()
            ORDER BY priority DESC, run_at ASC, id ASC
            FOR UPDATE SKIP LOCKED
            LIMIT 1
        )
        UPDATE processing_jobs j
        SET status = 'running',
            attempts = j.attempts + 1,
            locked_at = NOW(),
            updated_at = NOW()
        FROM next_job
        WHERE j.id = next_job.id
        RETURNING j.*
        "#,
    )
    .fetch_optional(pool)
    .await?;

    Ok(job)
}

pub async fn complete_job(pool: &PgPool, job_id: i64) -> Result<(), AppError> {
    sqlx::query(
        r#"
        UPDATE processing_jobs
        SET status = 'completed',
            locked_at = NULL,
            last_error = NULL,
            updated_at = NOW()
        WHERE id = $1
        "#,
    )
    .bind(job_id)
    .execute(pool)
    .await?;
    Ok(())
}

/// Mark a job failed. If attempts < max_attempts, requeue with exponential backoff.
/// Otherwise mark both the job and the associated media_item as `failed`.
pub async fn fail_job(
    pool: &PgPool,
    job: &ProcessingJob,
    error_message: &str,
) -> Result<(), AppError> {
    let mut tx = pool.begin().await?;

    if job.attempts < job.max_attempts {
        let backoff_secs = 5_i64.saturating_mul(1_i64 << (job.attempts.saturating_sub(1) as u32));
        sqlx::query(
            r#"
            UPDATE processing_jobs
            SET status = 'queued',
                run_at = NOW() + make_interval(secs => $1),
                locked_at = NULL,
                last_error = $2,
                updated_at = NOW()
            WHERE id = $3
            "#,
        )
        .bind(backoff_secs as f64)
        .bind(error_message)
        .bind(job.id)
        .execute(&mut *tx)
        .await?;
    } else {
        sqlx::query(
            r#"
            UPDATE processing_jobs
            SET status = 'failed',
                locked_at = NULL,
                last_error = $1,
                updated_at = NOW()
            WHERE id = $2
            "#,
        )
        .bind(error_message)
        .bind(job.id)
        .execute(&mut *tx)
        .await?;

        if job.job_type != "ai_analyze" {
            sqlx::query(
                "UPDATE media_items SET status = 'failed', updated_at = NOW() WHERE id = $1",
            )
            .bind(job.media_id)
            .execute(&mut *tx)
            .await?;
        }
    }

    tx.commit().await?;
    Ok(())
}

/// Requeue jobs stuck in `running` state beyond `stale_after_secs` (e.g., after worker crash).
pub async fn reclaim_stale_jobs(pool: &PgPool, stale_after_secs: i64) -> Result<u64, AppError> {
    let affected = sqlx::query(
        r#"
        UPDATE processing_jobs
        SET status = 'queued',
            locked_at = NULL,
            run_at = NOW(),
            last_error = COALESCE(last_error, 'Reclaimed after worker timeout'),
            updated_at = NOW()
        WHERE status = 'running'
          AND locked_at < NOW() - make_interval(secs => $1)
          AND attempts < max_attempts
        "#,
    )
    .bind(stale_after_secs as f64)
    .execute(pool)
    .await?
    .rows_affected();
    Ok(affected)
}
