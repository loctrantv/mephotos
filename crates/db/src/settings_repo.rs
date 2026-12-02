use argon2::password_hash::rand_core::{OsRng, RngCore};
use mephotos_core::error::AppError;
use mephotos_core::models::{AppSettings, User};
use sqlx::PgPool;
use uuid::Uuid;

#[derive(Debug, Clone)]
pub struct InitSystemInput {
    pub admin_username: String,
    pub admin_email: String,
    pub admin_password_hash: String,
    pub site_name: String,
    pub public_base_url: Option<String>,
    pub allow_registration: bool,
    pub default_quota_bytes: i64,
    pub default_strip_gps: bool,
}

#[derive(Debug, Clone)]
pub struct UpdateSettingsInput {
    pub site_name: Option<String>,
    pub public_base_url: Option<String>,
    pub allow_registration: Option<bool>,
    pub default_quota_bytes: Option<i64>,
    pub default_strip_gps: Option<bool>,
}

fn generate_random_secret() -> String {
    let mut bytes = [0u8; 64];
    OsRng.fill_bytes(&mut bytes);
    hex::encode(bytes)
}

/// Ensure singleton `app_settings` row exists and auto-generate `jwt_secret` if not provided.
pub async fn ensure_default_settings(
    pool: &PgPool,
    jwt_secret_override: Option<&str>,
) -> Result<AppSettings, AppError> {
    let initial_secret = jwt_secret_override
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
        .unwrap_or_else(generate_random_secret);

    sqlx::query(
        r#"
        INSERT INTO app_settings (id, jwt_secret)
        VALUES (1, $1)
        ON CONFLICT (id) DO NOTHING
        "#,
    )
    .bind(&initial_secret)
    .execute(pool)
    .await?;

    let mut settings = get_settings(pool).await?;
    if let Some(override_secret) = jwt_secret_override.filter(|s| !s.is_empty()) {
        settings.jwt_secret = override_secret.to_string();
    }
    Ok(settings)
}

pub async fn get_settings(pool: &PgPool) -> Result<AppSettings, AppError> {
    sqlx::query_as::<_, AppSettings>("SELECT * FROM app_settings WHERE id = 1")
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| AppError::Internal("app_settings row missing".to_string()))
}

/// Atomically initialize the system once (creates the first Admin user and locks `/setup`).
pub async fn initialize_system_tx(
    pool: &PgPool,
    input: InitSystemInput,
) -> Result<(AppSettings, User), AppError> {
    let mut tx = pool.begin().await?;

    let existing = sqlx::query_as::<_, AppSettings>(
        "SELECT * FROM app_settings WHERE id = 1 FOR UPDATE",
    )
    .fetch_one(&mut *tx)
    .await?;

    if existing.is_initialized {
        return Err(AppError::Forbidden(
            "System is already initialized".to_string(),
        ));
    }

    let user_id = Uuid::now_v7();
    let admin = sqlx::query_as::<_, User>(
        r#"
        INSERT INTO users (id, username, email, password_hash, role, storage_quota)
        VALUES ($1, $2, $3, $4, 'admin', $5)
        RETURNING *
        "#,
    )
    .bind(user_id)
    .bind(input.admin_username.trim())
    .bind(input.admin_email.trim().to_lowercase())
    .bind(&input.admin_password_hash)
    .bind(input.default_quota_bytes)
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db_err) if db_err.code().as_deref() == Some("23505") => {
            AppError::Conflict("Username or email already exists".to_string())
        }
        _ => AppError::Database(e),
    })?;

    let settings = sqlx::query_as::<_, AppSettings>(
        r#"
        UPDATE app_settings
        SET is_initialized = TRUE,
            site_name = $1,
            public_base_url = $2,
            allow_registration = $3,
            default_quota_bytes = $4,
            default_strip_gps = $5,
            initialized_at = NOW(),
            updated_at = NOW()
        WHERE id = 1
        RETURNING *
        "#,
    )
    .bind(input.site_name.trim())
    .bind(
        input
            .public_base_url
            .map(|s| s.trim().trim_end_matches('/').to_string())
            .filter(|s| !s.is_empty()),
    )
    .bind(input.allow_registration)
    .bind(input.default_quota_bytes)
    .bind(input.default_strip_gps)
    .fetch_one(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok((settings, admin))
}

pub async fn update_settings(
    pool: &PgPool,
    input: UpdateSettingsInput,
) -> Result<AppSettings, AppError> {
    let settings = sqlx::query_as::<_, AppSettings>(
        r#"
        UPDATE app_settings
        SET site_name = COALESCE($1, site_name),
            public_base_url = COALESCE($2, public_base_url),
            allow_registration = COALESCE($3, allow_registration),
            default_quota_bytes = COALESCE($4, default_quota_bytes),
            default_strip_gps = COALESCE($5, default_strip_gps),
            updated_at = NOW()
        WHERE id = 1
        RETURNING *
        "#,
    )
    .bind(input.site_name.map(|s| s.trim().to_string()))
    .bind(
        input
            .public_base_url
            .map(|s| s.trim().trim_end_matches('/').to_string()),
    )
    .bind(input.allow_registration)
    .bind(input.default_quota_bytes)
    .bind(input.default_strip_gps)
    .fetch_one(pool)
    .await?;

    Ok(settings)
}
