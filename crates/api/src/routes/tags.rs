use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use mephotos_core::models::Tag;
use mephotos_db::tag_repo::{self, TagWithCount};
use serde::Deserialize;
use uuid::Uuid;

use crate::error::ApiResult;
use crate::middleware::auth::AuthUser;
use crate::state::AppState;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/v1/tags", get(list_tags))
        .route("/api/v1/media/{id}/tags", post(add_tag))
        .route("/api/v1/media/{id}/tags/{tag_id}", delete(remove_tag))
}

#[derive(Debug, Deserialize)]
struct AddTagRequest {
    name: String,
}

async fn list_tags(
    auth: AuthUser,
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<TagWithCount>>> {
    let tags = tag_repo::list_tags(&state.pool, auth.id).await?;
    Ok(Json(tags))
}

async fn add_tag(
    auth: AuthUser,
    State(state): State<AppState>,
    Path(media_id): Path<Uuid>,
    Json(req): Json<AddTagRequest>,
) -> ApiResult<(StatusCode, Json<Tag>)> {
    let tag = tag_repo::add_tag_to_media(&state.pool, auth.id, media_id, &req.name).await?;
    Ok((StatusCode::CREATED, Json(tag)))
}

async fn remove_tag(
    auth: AuthUser,
    State(state): State<AppState>,
    Path((media_id, tag_id)): Path<(Uuid, i32)>,
) -> ApiResult<StatusCode> {
    tag_repo::remove_tag_from_media(&state.pool, auth.id, media_id, tag_id).await?;
    Ok(StatusCode::NO_CONTENT)
}
