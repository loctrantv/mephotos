use axum::extract::State;
use axum::routing::{get, post};
use axum::{Json, Router};
use mephotos_core::error::AppError;
use mephotos_core::models::UserPublic;
use mephotos_db::{settings_repo, user_repo};
use serde::{Deserialize, Serialize};

use crate::error::ApiResult;
use crate::middleware::auth::{AuthUser, hash_password, issue_jwt, verify_password};
use crate::state::AppState;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/v1/auth/register", post(register))
        .route("/api/v1/auth/login", post(login))
        .route("/api/v1/auth/me", get(me))
}

#[derive(Debug, Deserialize)]
struct RegisterRequest {
    username: String,
    email: String,
    password: String,
}

#[derive(Debug, Deserialize)]
struct LoginRequest {
    identifier: String, // email or username
    password: String,
}

#[derive(Debug, Serialize)]
struct AuthResponse {
    token: String,
    user: UserPublic,
}

async fn register(
    State(state): State<AppState>,
    Json(req): Json<RegisterRequest>,
) -> ApiResult<Json<AuthResponse>> {
    let settings = settings_repo::get_settings(&state.pool).await?;
    if !settings.is_initialized {
        return Err(AppError::Forbidden(
            "System is not initialized yet. Complete /setup first.".to_string(),
        )
        .into());
    }
    if !settings.allow_registration {
        return Err(AppError::Forbidden("Public registration is disabled".to_string()).into());
    }

    if req.username.trim().len() < 3 || req.username.trim().len() > 50 {
        return Err(AppError::BadRequest(
            "Username must be between 3 and 50 characters".to_string(),
        )
        .into());
    }
    if !req.email.contains('@') {
        return Err(AppError::BadRequest("Invalid email address".to_string()).into());
    }
    if req.password.len() < 8 {
        return Err(AppError::BadRequest(
            "Password must be at least 8 characters".to_string(),
        )
        .into());
    }

    let password_hash = hash_password(&req.password)?;
    let user = user_repo::create_user(
        &state.pool,
        &req.username,
        &req.email,
        &password_hash,
        "user",
        settings.default_quota_bytes,
    )
    .await?;

    let token = issue_jwt(user.id, &user.role, &state.jwt_secret)?;
    Ok(Json(AuthResponse {
        token,
        user: user.into(),
    }))
}

async fn login(
    State(state): State<AppState>,
    Json(req): Json<LoginRequest>,
) -> ApiResult<Json<AuthResponse>> {
    let user = user_repo::find_by_identifier(&state.pool, &req.identifier)
        .await?
        .ok_or_else(|| AppError::Unauthorized("Invalid credentials".to_string()))?;

    let valid = verify_password(&req.password, &user.password_hash)?;
    if !valid {
        return Err(AppError::Unauthorized("Invalid credentials".to_string()).into());
    }

    let token = issue_jwt(user.id, &user.role, &state.jwt_secret)?;
    Ok(Json(AuthResponse {
        token,
        user: user.into(),
    }))
}

async fn me(
    auth: AuthUser,
    State(state): State<AppState>,
) -> ApiResult<Json<UserPublic>> {
    let user = user_repo::find_by_id(&state.pool, auth.id)
        .await?
        .ok_or_else(|| AppError::Unauthorized("User no longer exists".to_string()))?;
    Ok(Json(user.into()))
}
