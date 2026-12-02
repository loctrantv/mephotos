use chrono::{DateTime, Utc};
use mephotos_core::error::AppError;
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct GoogleOAuthConfig {
    pub id: i16,
    pub client_id: String,
    pub client_secret: String,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct GoogleOAuthToken {
    pub user_id: Uuid,
    pub google_email: Option<String>,
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub expires_at: DateTime<Utc>,
    pub scope: String,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct ImportSession {
    pub id: Uuid,
    pub user_id: Uuid,
    pub source: String,
    pub status: String,
    pub label: String,
    pub source_path: Option<String>,
    pub picker_session_id: Option<String>,
    pub create_albums: bool,
    pub preserve_favorites: bool,
    pub total_files: i32,
    pub processed_files: i32,
    pub imported_count: i32,
    pub skipped_duplicate_count: i32,
    pub failed_count: i32,
    pub albums_created: i32,
    pub current_item: Option<String>,
    pub error_message: Option<String>,
    pub started_at: Option<DateTime<Utc>>,
    pub finished_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone)]
pub struct CreateImportSessionInput {
    pub id: Option<Uuid>,
    pub user_id: Uuid,
    pub source: String,
    pub label: String,
    pub source_path: Option<String>,
    pub picker_session_id: Option<String>,
    pub create_albums: bool,
    pub preserve_favorites: bool,
}

#[derive(Debug, Clone, Default)]
pub struct ImportProgressUpdate {
    pub total_files: Option<i32>,
    pub processed_files: i32,
    pub imported_count: i32,
    pub skipped_duplicate_count: i32,
    pub failed_count: i32,
    pub albums_created: i32,
    pub current_item: Option<String>,
}

pub async fn get_oauth_config(pool: &PgPool) -> Result<GoogleOAuthConfig, AppError> {
    let row = sqlx::query_as::<_, GoogleOAuthConfig>(
        "SELECT id, client_id, client_secret, updated_at FROM google_oauth_config WHERE id = 1",
    )
    .fetch_optional(pool)
    .await?;

    if let Some(cfg) = row {
        return Ok(cfg);
    }

    let created = sqlx::query_as::<_, GoogleOAuthConfig>(
        r#"
        INSERT INTO google_oauth_config (id, client_id, client_secret)
        VALUES (1, '', '')
        ON CONFLICT (id) DO UPDATE SET id = 1
        RETURNING id, client_id, client_secret, updated_at
        "#,
    )
    .fetch_one(pool)
    .await?;
    Ok(created)
}

pub async fn save_oauth_config(
    pool: &PgPool,
    client_id: &str,
    client_secret: Option<&str>,
) -> Result<GoogleOAuthConfig, AppError> {
    let existing = get_oauth_config(pool).await?;
    let next_secret = match client_secret {
        Some(s) if !s.trim().is_empty() => s.trim().to_string(),
        _ => existing.client_secret,
    };

    let row = sqlx::query_as::<_, GoogleOAuthConfig>(
        r#"
        UPDATE google_oauth_config
        SET client_id = $1,
            client_secret = $2,
            updated_at = NOW()
        WHERE id = 1
        RETURNING id, client_id, client_secret, updated_at
        "#,
    )
    .bind(client_id.trim())
    .bind(next_secret)
    .fetch_one(pool)
    .await?;
    Ok(row)
}

pub async fn get_user_oauth_token(
    pool: &PgPool,
    user_id: Uuid,
) -> Result<Option<GoogleOAuthToken>, AppError> {
    let row = sqlx::query_as::<_, GoogleOAuthToken>(
        r#"
        SELECT user_id, google_email, access_token, refresh_token, expires_at, scope, updated_at
        FROM google_oauth_tokens
        WHERE user_id = $1
        "#,
    )
    .bind(user_id)
    .fetch_optional(pool)
    .await?;
    Ok(row)
}

pub async fn upsert_user_oauth_token(
    pool: &PgPool,
    user_id: Uuid,
    google_email: Option<String>,
    access_token: &str,
    refresh_token: Option<String>,
    expires_at: DateTime<Utc>,
    scope: &str,
) -> Result<GoogleOAuthToken, AppError> {
    let row = sqlx::query_as::<_, GoogleOAuthToken>(
        r#"
        INSERT INTO google_oauth_tokens (
            user_id, google_email, access_token, refresh_token, expires_at, scope, updated_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, NOW())
        ON CONFLICT (user_id) DO UPDATE SET
            google_email = COALESCE(EXCLUDED.google_email, google_oauth_tokens.google_email),
            access_token = EXCLUDED.access_token,
            refresh_token = COALESCE(EXCLUDED.refresh_token, google_oauth_tokens.refresh_token),
            expires_at = EXCLUDED.expires_at,
            scope = CASE WHEN EXCLUDED.scope <> '' THEN EXCLUDED.scope ELSE google_oauth_tokens.scope END,
            updated_at = NOW()
        RETURNING user_id, google_email, access_token, refresh_token, expires_at, scope, updated_at
        "#,
    )
    .bind(user_id)
    .bind(google_email)
    .bind(access_token)
    .bind(refresh_token)
    .bind(expires_at)
    .bind(scope)
    .fetch_one(pool)
    .await?;
    Ok(row)
}

pub async fn delete_user_oauth_token(pool: &PgPool, user_id: Uuid) -> Result<(), AppError> {
    sqlx::query("DELETE FROM google_oauth_tokens WHERE user_id = $1")
        .bind(user_id)
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn create_import_session(
    pool: &PgPool,
    input: CreateImportSessionInput,
) -> Result<ImportSession, AppError> {
    let id = input.id.unwrap_or_else(Uuid::now_v7);
    let row = sqlx::query_as::<_, ImportSession>(
        r#"
        INSERT INTO import_sessions (
            id, user_id, source, status, label, source_path, picker_session_id,
            create_albums, preserve_favorites
        )
        VALUES ($1, $2, $3, 'queued', $4, $5, $6, $7, $8)
        RETURNING *
        "#,
    )
    .bind(id)
    .bind(input.user_id)
    .bind(&input.source)
    .bind(&input.label)
    .bind(&input.source_path)
    .bind(&input.picker_session_id)
    .bind(input.create_albums)
    .bind(input.preserve_favorites)
    .fetch_one(pool)
    .await?;
    Ok(row)
}

pub async fn list_import_sessions(
    pool: &PgPool,
    user_id: Uuid,
    limit: i64,
) -> Result<Vec<ImportSession>, AppError> {
    let rows = sqlx::query_as::<_, ImportSession>(
        r#"
        SELECT * FROM import_sessions
        WHERE user_id = $1
        ORDER BY created_at DESC
        LIMIT $2
        "#,
    )
    .bind(user_id)
    .bind(limit.clamp(1, 100))
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

pub async fn get_import_session(
    pool: &PgPool,
    user_id: Uuid,
    session_id: Uuid,
) -> Result<ImportSession, AppError> {
    sqlx::query_as::<_, ImportSession>(
        "SELECT * FROM import_sessions WHERE id = $1 AND user_id = $2",
    )
    .bind(session_id)
    .bind(user_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::NotFound("Import session not found".to_string()))
}

pub async fn delete_import_session(
    pool: &PgPool,
    user_id: Uuid,
    session_id: Uuid,
) -> Result<(), AppError> {
    let affected = sqlx::query(
        "DELETE FROM import_sessions WHERE id = $1 AND user_id = $2 AND status <> 'running'",
    )
    .bind(session_id)
    .bind(user_id)
    .execute(pool)
    .await?
    .rows_affected();
    if affected == 0 {
        return Err(AppError::BadRequest(
            "Không thể xóa phiên đang chạy hoặc không tồn tại".to_string(),
        ));
    }
    Ok(())
}

/// Atomically claim the next queued import session for `mephotos-worker`.
pub async fn claim_next_import_session(pool: &PgPool) -> Result<Option<ImportSession>, AppError> {
    let row = sqlx::query_as::<_, ImportSession>(
        r#"
        WITH next_session AS (
            SELECT id
            FROM import_sessions
            WHERE status = 'queued'
            ORDER BY created_at ASC
            FOR UPDATE SKIP LOCKED
            LIMIT 1
        )
        UPDATE import_sessions s
        SET status = 'running',
            started_at = COALESCE(s.started_at, NOW()),
            error_message = NULL,
            updated_at = NOW()
        FROM next_session
        WHERE s.id = next_session.id
        RETURNING s.*
        "#,
    )
    .fetch_optional(pool)
    .await?;
    Ok(row)
}

pub async fn update_import_progress(
    pool: &PgPool,
    session_id: Uuid,
    update: &ImportProgressUpdate,
) -> Result<(), AppError> {
    sqlx::query(
        r#"
        UPDATE import_sessions
        SET total_files = COALESCE($1, total_files),
            processed_files = $2,
            imported_count = $3,
            skipped_duplicate_count = $4,
            failed_count = $5,
            albums_created = $6,
            current_item = $7,
            updated_at = NOW()
        WHERE id = $8
        "#,
    )
    .bind(update.total_files)
    .bind(update.processed_files)
    .bind(update.imported_count)
    .bind(update.skipped_duplicate_count)
    .bind(update.failed_count)
    .bind(update.albums_created)
    .bind(&update.current_item)
    .bind(session_id)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn complete_import_session(
    pool: &PgPool,
    session_id: Uuid,
    update: &ImportProgressUpdate,
) -> Result<(), AppError> {
    sqlx::query(
        r#"
        UPDATE import_sessions
        SET status = 'completed',
            total_files = COALESCE($1, total_files),
            processed_files = $2,
            imported_count = $3,
            skipped_duplicate_count = $4,
            failed_count = $5,
            albums_created = $6,
            current_item = NULL,
            finished_at = NOW(),
            updated_at = NOW()
        WHERE id = $7
        "#,
    )
    .bind(update.total_files)
    .bind(update.processed_files)
    .bind(update.imported_count)
    .bind(update.skipped_duplicate_count)
    .bind(update.failed_count)
    .bind(update.albums_created)
    .bind(session_id)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn fail_import_session(
    pool: &PgPool,
    session_id: Uuid,
    error_message: &str,
) -> Result<(), AppError> {
    sqlx::query(
        r#"
        UPDATE import_sessions
        SET status = 'failed',
            current_item = NULL,
            error_message = $1,
            finished_at = NOW(),
            updated_at = NOW()
        WHERE id = $2
        "#,
    )
    .bind(error_message)
    .bind(session_id)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn reclaim_stale_import_sessions(
    pool: &PgPool,
    stale_after_secs: i64,
) -> Result<u64, AppError> {
    let affected = sqlx::query(
        r#"
        UPDATE import_sessions
        SET status = 'queued',
            current_item = NULL,
            updated_at = NOW()
        WHERE status = 'running'
          AND updated_at < NOW() - make_interval(secs => $1)
        "#,
    )
    .bind(stale_after_secs as f64)
    .execute(pool)
    .await?
    .rows_affected();
    Ok(affected)
}
