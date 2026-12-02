use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use mephotos_core::error::AppError;
use mephotos_core::models::{Album, MediaItem};
use mephotos_db::album_repo::{self, AlbumWithCount};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::error::ApiResult;
use crate::middleware::auth::AuthUser;
use crate::state::AppState;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/v1/albums", get(list_albums).post(create_album))
        .route("/api/v1/albums/{id}", get(get_album_detail).delete(delete_album))
        .route("/api/v1/albums/{id}/items", post(add_items))
        .route(
            "/api/v1/albums/{id}/items/{media_id}",
            delete(remove_item),
        )
}

#[derive(Debug, Deserialize)]
struct CreateAlbumRequest {
    title: String,
    description: Option<String>,
}

#[derive(Debug, Deserialize)]
struct AddItemsRequest {
    media_ids: Vec<Uuid>,
}

#[derive(Debug, Serialize)]
struct AlbumDetailResponse {
    album: Album,
    items: Vec<MediaItem>,
}

async fn list_albums(
    auth: AuthUser,
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<AlbumWithCount>>> {
    let albums = album_repo::list_albums(&state.pool, auth.id).await?;
    Ok(Json(albums))
}

async fn create_album(
    auth: AuthUser,
    State(state): State<AppState>,
    Json(req): Json<CreateAlbumRequest>,
) -> ApiResult<(StatusCode, Json<Album>)> {
    if req.title.trim().is_empty() {
        return Err(AppError::BadRequest("Album title is required".to_string()).into());
    }
    let album = album_repo::create_album(&state.pool, auth.id, &req.title, req.description).await?;
    Ok((StatusCode::CREATED, Json(album)))
}

async fn get_album_detail(
    auth: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<AlbumDetailResponse>> {
    let album = album_repo::get_album(&state.pool, auth.id, id).await?;
    let items = album_repo::list_album_items(&state.pool, id).await?;
    Ok(Json(AlbumDetailResponse { album, items }))
}

async fn delete_album(
    auth: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    album_repo::delete_album(&state.pool, auth.id, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn add_items(
    auth: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Json(req): Json<AddItemsRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    let added = album_repo::add_items_to_album(&state.pool, auth.id, id, &req.media_ids).await?;
    Ok(Json(serde_json::json!({ "added": added })))
}

async fn remove_item(
    auth: AuthUser,
    State(state): State<AppState>,
    Path((id, media_id)): Path<(Uuid, Uuid)>,
) -> ApiResult<StatusCode> {
    album_repo::remove_item_from_album(&state.pool, auth.id, id, media_id).await?;
    Ok(StatusCode::NO_CONTENT)
}
