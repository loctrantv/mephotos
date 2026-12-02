use axum::body::Body;
use axum::extract::{Path, Query, State};
use axum::http::header::{CACHE_CONTROL, CONTENT_DISPOSITION, CONTENT_TYPE};
use axum::http::{HeaderValue, Response, StatusCode};
use axum::routing::{get, post};
use axum::{Json, Router};
use mephotos_core::error::AppError;
use mephotos_core::models::{MediaItem, MediaVariant, Tag, TimeBucket, TimelineCursor, VariantType};
use mephotos_db::ai_repo::{self, MediaFaceView};
use mephotos_db::media_repo::{self, TimelineFilter, UpdateMediaInput};
use mephotos_db::tag_repo;
use mephotos_storage::{DownloadTarget, StorageBackend};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::error::ApiResult;
use crate::middleware::auth::AuthUser;
use crate::state::AppState;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/v1/media/timeline", get(get_timeline))
        .route("/api/v1/media/buckets", get(get_buckets))
        .route("/api/v1/media/filters", get(get_filters))
        .route(
            "/api/v1/media/{id}",
            get(get_media_detail)
                .patch(update_media)
                .delete(delete_media),
        )
        .route("/api/v1/media/{id}/restore", post(restore_media))
        .route("/api/v1/media/{id}/file", get(serve_media_file))
}

#[derive(Debug, Deserialize)]
struct TimelineQuery {
    cursor: Option<String>,
    limit: Option<i64>,
    favorite: Option<bool>,
    camera: Option<String>,
    lens: Option<String>,
    tag: Option<String>,
    #[serde(default)]
    archived: bool,
    #[serde(default)]
    trashed: bool,
}

#[derive(Debug, Serialize)]
struct TimelineResponse {
    items: Vec<MediaItem>,
    next_cursor: Option<String>,
}

#[derive(Debug, Serialize)]
struct BucketsResponse {
    buckets: Vec<TimeBucket>,
}

#[derive(Debug, Serialize)]
struct MediaDetailResponse {
    media: MediaItem,
    variants: Vec<MediaVariant>,
    tags: Vec<Tag>,
    faces: Vec<MediaFaceView>,
}

#[derive(Debug, Deserialize)]
struct UpdateMediaRequest {
    title: Option<String>,
    description: Option<String>,
    is_favorite: Option<bool>,
    is_archived: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct DeleteMediaQuery {
    #[serde(default)]
    permanent: bool,
}

#[derive(Debug, Deserialize)]
struct ServeFileQuery {
    variant: Option<String>,
    #[serde(default)]
    download: bool,
}

async fn get_timeline(
    auth: AuthUser,
    State(state): State<AppState>,
    Query(q): Query<TimelineQuery>,
) -> ApiResult<Json<TimelineResponse>> {
    let cursor = q
        .cursor
        .as_deref()
        .filter(|s| !s.is_empty())
        .map(TimelineCursor::decode)
        .transpose()?;

    let (items, next_cursor) = media_repo::get_timeline(
        &state.pool,
        auth.id,
        TimelineFilter {
            cursor,
            limit: q.limit.unwrap_or(50),
            is_favorite: q.favorite,
            camera_model: q.camera,
            lens_model: q.lens,
            tag_name: q.tag,
            archived: q.archived,
            trashed: q.trashed,
        },
    )
    .await?;

    Ok(Json(TimelineResponse { items, next_cursor }))
}

async fn get_buckets(
    auth: AuthUser,
    State(state): State<AppState>,
) -> ApiResult<Json<BucketsResponse>> {
    let buckets = media_repo::get_time_buckets(&state.pool, auth.id).await?;
    Ok(Json(BucketsResponse { buckets }))
}

async fn get_filters(
    auth: AuthUser,
    State(state): State<AppState>,
) -> ApiResult<Json<media_repo::MediaFilters>> {
    let filters = media_repo::get_media_filters(&state.pool, auth.id).await?;
    Ok(Json(filters))
}

async fn get_media_detail(
    auth: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<MediaDetailResponse>> {
    let (media, variants) = media_repo::get_media_by_id(&state.pool, auth.id, id).await?;
    let tags = tag_repo::list_media_tags(&state.pool, id).await?;
    let faces = ai_repo::list_media_faces(&state.pool, id).await?;
    Ok(Json(MediaDetailResponse {
        media,
        variants,
        tags,
        faces,
    }))
}

async fn update_media(
    auth: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Json(req): Json<UpdateMediaRequest>,
) -> ApiResult<Json<MediaItem>> {
    let updated = media_repo::update_media(
        &state.pool,
        auth.id,
        id,
        UpdateMediaInput {
            title: req.title,
            description: req.description,
            is_favorite: req.is_favorite,
            is_archived: req.is_archived,
        },
    )
    .await?;
    Ok(Json(updated))
}

async fn delete_media(
    auth: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Query(q): Query<DeleteMediaQuery>,
) -> ApiResult<StatusCode> {
    if q.permanent {
        let purge = media_repo::purge_media_tx(&state.pool, auth.id, id).await?;
        for key in purge.orphaned_storage_keys {
            let _ = state.storage.delete(&key).await;
        }
    } else {
        media_repo::soft_delete_media(&state.pool, auth.id, id).await?;
    }
    Ok(StatusCode::NO_CONTENT)
}

async fn restore_media(
    auth: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    media_repo::restore_media(&state.pool, auth.id, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn serve_media_file(
    auth: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Query(q): Query<ServeFileQuery>,
) -> ApiResult<Response<Body>> {
    let (media, variants) = media_repo::get_media_by_id(&state.pool, auth.id, id).await?;
    let requested = q.variant.as_deref().unwrap_or("preview");
    serve_resolved_file(&state, &media, &variants, requested, q.download).await
}

pub async fn serve_resolved_file(
    state: &AppState,
    media: &MediaItem,
    variants: &[MediaVariant],
    requested: &str,
    as_attachment: bool,
) -> ApiResult<Response<Body>> {
    let (storage_key, mime_type, download_name) = match requested {
        "original" => {
            let obj = media_repo::get_storage_object(&state.pool, &media.object_hash).await?;
            (obj.storage_key, obj.mime_type, media.original_filename.clone())
        }
        "thumb_sm" => pick_variant_or_original(state, media, variants, VariantType::ThumbSm).await?,
        "large" => pick_variant_or_original(state, media, variants, VariantType::Large).await?,
        "preview" => pick_variant_or_original(state, media, variants, VariantType::Preview).await?,
        _ => {
            return Err(AppError::BadRequest(
                "Invalid variant (expected thumb_sm, preview, large, or original)".to_string(),
            )
            .into());
        }
    };

    let mut builder = Response::builder()
        .status(StatusCode::OK)
        .header(CONTENT_TYPE, mime_type)
        .header(CACHE_CONTROL, "private, max-age=31536000, immutable");

    if as_attachment {
        let safe_name = download_name.replace(['"', '\r', '\n'], "_");
        if let Ok(val) = HeaderValue::from_str(&format!("attachment; filename=\"{safe_name}\"")) {
            builder = builder.header(CONTENT_DISPOSITION, val);
        }
    }

    if state.config.use_nginx_accel {
        match state.storage.resolve_download_target(&storage_key).await? {
            DownloadTarget::NginxAccelPath(accel_path) => {
                builder = builder.header("X-Accel-Redirect", accel_path);
                let resp = builder
                    .body(Body::empty())
                    .map_err(|e| AppError::Internal(e.to_string()))?;
                return Ok(resp);
            }
            DownloadTarget::PresignedUrl(url) => {
                let resp = Response::builder()
                    .status(StatusCode::TEMPORARY_REDIRECT)
                    .header(axum::http::header::LOCATION, url)
                    .body(Body::empty())
                    .map_err(|e| AppError::Internal(e.to_string()))?;
                return Ok(resp);
            }
        }
    }

    let stream = state.storage.get_stream(&storage_key).await?;
    let resp = builder
        .body(Body::from_stream(stream))
        .map_err(|e| AppError::Internal(e.to_string()))?;
    Ok(resp)
}

async fn pick_variant_or_original(
    state: &AppState,
    media: &MediaItem,
    variants: &[MediaVariant],
    target: VariantType,
) -> Result<(String, String, String), AppError> {
    if let Some(v) = variants.iter().find(|v| v.variant_type == target) {
        return Ok((
            v.storage_key.clone(),
            v.mime_type.clone(),
            format!("{}_{}.webp", media.id, target.as_str()),
        ));
    }
    // Fallback to preview if `large` wasn't needed (small source image)
    if target == VariantType::Large
        && let Some(v) = variants.iter().find(|v| v.variant_type == VariantType::Preview)
    {
        return Ok((
            v.storage_key.clone(),
            v.mime_type.clone(),
            format!("{}_preview.webp", media.id),
        ));
    }
    // Fallback to original while worker is still processing
    let obj = media_repo::get_storage_object(&state.pool, &media.object_hash).await?;
    Ok((obj.storage_key, obj.mime_type, media.original_filename.clone()))
}
