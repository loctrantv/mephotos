use axum::extract::State;
use axum::routing::{get, post};
use axum::{Json, Router};
use mephotos_core::error::AppError;
use mephotos_core::models::{AppSettings, UserPublic};
use mephotos_db::settings_repo::{self, InitSystemInput, UpdateSettingsInput};
use mephotos_storage::{StorageBackend, StorageHealth};
use serde::{Deserialize, Serialize};

use crate::error::ApiResult;
use crate::middleware::auth::{AdminUser, hash_password, issue_jwt};
use crate::state::AppState;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/v1/setup/status", get(setup_status))
        .route("/api/v1/setup/init", post(setup_init))
        .route(
            "/api/v1/admin/settings",
            get(get_admin_settings).patch(update_admin_settings),
        )
}

#[derive(Debug, Serialize)]
struct SetupStatusResponse {
    initialized: bool,
    site_name: String,
    public_base_url: Option<String>,
    allow_registration: bool,
    default_quota_gb: i64,
    default_strip_gps: bool,
    db_ok: bool,
    storage: StorageHealth,
    version: &'static str,
}

#[derive(Debug, Deserialize)]
struct SetupInitRequest {
    username: String,
    email: String,
    password: String,
    site_name: Option<String>,
    public_base_url: Option<String>,
    allow_registration: Option<bool>,
    default_quota_gb: Option<i64>,
    default_strip_gps: Option<bool>,
}

#[derive(Debug, Serialize)]
struct SetupInitResponse {
    token: String,
    user: UserPublic,
    settings: AppSettings,
}

#[derive(Debug, Deserialize)]
struct UpdateAdminSettingsRequest {
    site_name: Option<String>,
    public_base_url: Option<String>,
    allow_registration: Option<bool>,
    default_quota_gb: Option<i64>,
    default_strip_gps: Option<bool>,
}

async fn setup_status(State(state): State<AppState>) -> ApiResult<Json<SetupStatusResponse>> {
    let db_ok = mephotos_db::health_check(&state.pool).await;
    let storage = state.storage.health_check().await;
    let settings = settings_repo::get_settings(&state.pool).await?;

    Ok(Json(SetupStatusResponse {
        initialized: settings.is_initialized,
        site_name: settings.site_name,
        public_base_url: settings.public_base_url,
        allow_registration: settings.allow_registration,
        default_quota_gb: settings.default_quota_bytes / (1024 * 1024 * 1024),
        default_strip_gps: settings.default_strip_gps,
        db_ok,
        storage,
        version: env!("CARGO_PKG_VERSION"),
    }))
}

async fn setup_init(
    State(state): State<AppState>,
    Json(req): Json<SetupInitRequest>,
) -> ApiResult<Json<SetupInitResponse>> {
    let username = req.username.trim();
    let email = req.email.trim();

    if username.len() < 3 || username.len() > 50 {
        return Err(AppError::BadRequest(
            "Username must be between 3 and 50 characters".to_string(),
        )
        .into());
    }
    if !email.contains('@') || email.len() < 5 {
        return Err(AppError::BadRequest("Invalid email address".to_string()).into());
    }
    if req.password.len() < 8 {
        return Err(AppError::BadRequest(
            "Password must be at least 8 characters".to_string(),
        )
        .into());
    }

    let quota_gb = req.default_quota_gb.unwrap_or(100).clamp(1, 100_000);
    let quota_bytes = quota_gb * 1024 * 1024 * 1024;
    let password_hash = hash_password(&req.password)?;

    let site_name = req
        .site_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("mephotos")
        .to_string();

    let (settings, admin) = settings_repo::initialize_system_tx(
        &state.pool,
        InitSystemInput {
            admin_username: username.to_string(),
            admin_email: email.to_string(),
            admin_password_hash: password_hash,
            site_name,
            public_base_url: req.public_base_url,
            allow_registration: req.allow_registration.unwrap_or(false),
            default_quota_bytes: quota_bytes,
            default_strip_gps: req.default_strip_gps.unwrap_or(true),
        },
    )
    .await?;

    let token = issue_jwt(admin.id, &admin.role, &state.jwt_secret)?;

    Ok(Json(SetupInitResponse {
        token,
        user: admin.into(),
        settings,
    }))
}

async fn get_admin_settings(
    _admin: AdminUser,
    State(state): State<AppState>,
) -> ApiResult<Json<AppSettings>> {
    let settings = settings_repo::get_settings(&state.pool).await?;
    Ok(Json(settings))
}

async fn update_admin_settings(
    _admin: AdminUser,
    State(state): State<AppState>,
    Json(req): Json<UpdateAdminSettingsRequest>,
) -> ApiResult<Json<AppSettings>> {
    let quota_bytes = req
        .default_quota_gb
        .map(|gb| gb.clamp(1, 100_000) * 1024 * 1024 * 1024);

    let updated = settings_repo::update_settings(
        &state.pool,
        UpdateSettingsInput {
            site_name: req.site_name,
            public_base_url: req.public_base_url,
            allow_registration: req.allow_registration,
            default_quota_bytes: quota_bytes,
            default_strip_gps: req.default_strip_gps,
        },
    )
    .await?;
    Ok(Json(updated))
}
