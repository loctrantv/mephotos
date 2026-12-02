use std::collections::HashMap;

use axum::body::Body;
use axum::extract::{Path, Query, State};
use axum::http::header::{CACHE_CONTROL, CONTENT_TYPE};
use axum::http::{Response, StatusCode};
use axum::routing::{get, post};
use axum::{Json, Router};
use mephotos_core::error::AppError;
use mephotos_core::models::MediaItem;
use mephotos_db::ai_repo::{self, AiStats, MapPoint, PersonSummary, PlaceGroup, SearchHit};
use mephotos_storage::{DownloadTarget, StorageBackend};
use serde::{Deserialize, Serialize};
use tracing::warn;
use uuid::Uuid;

use crate::error::ApiResult;
use crate::middleware::auth::{AdminUser, AuthUser};
use crate::state::AppState;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/v1/search", get(smart_search))
        .route("/api/v1/people", get(list_people))
        .route("/api/v1/people/merge", post(merge_people))
        .route("/api/v1/people/{id}", get(get_person).patch(update_person))
        .route("/api/v1/faces/{id}/crop", get(serve_face_crop))
        .route("/api/v1/places", get(list_places))
        .route("/api/v1/places/map", get(list_map_points))
        .route("/api/v1/admin/ai/status", get(ai_status))
        .route("/api/v1/admin/ai/reindex", post(ai_reindex))
}

#[derive(Debug, Deserialize)]
struct SearchQuery {
    q: String,
    mode: Option<String>, // all | semantic | location | metadata
    limit: Option<i64>,
}

#[derive(Debug, Serialize)]
struct SearchResponse {
    query: String,
    semantic_used: bool,
    hits: Vec<SearchHit>,
}

#[derive(Debug, Deserialize)]
struct ListPeopleQuery {
    #[serde(default)]
    include_hidden: bool,
}

#[derive(Debug, Serialize)]
struct PersonDetailResponse {
    person: PersonSummary,
    items: Vec<MediaItem>,
}

#[derive(Debug, Deserialize)]
struct UpdatePersonRequest {
    name: Option<String>,
    is_hidden: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct MergePeopleRequest {
    target_id: Uuid,
    source_ids: Vec<Uuid>,
}

#[derive(Debug, Serialize)]
struct AiStatusResponse {
    ml_enabled: bool,
    ml_online: bool,
    models_ready: bool,
    ml_error: Option<String>,
    stats: AiStats,
}

#[derive(Debug, Deserialize)]
struct ReindexRequest {
    #[serde(default)]
    force: bool,
}

async fn smart_search(
    auth: AuthUser,
    State(state): State<AppState>,
    Query(q): Query<SearchQuery>,
) -> ApiResult<Json<SearchResponse>> {
    let query = q.q.trim().to_string();
    if query.is_empty() {
        return Ok(Json(SearchResponse {
            query,
            semantic_used: false,
            hits: vec![],
        }));
    }

    let mode = q.mode.as_deref().unwrap_or("all");
    let limit = q.limit.unwrap_or(60).clamp(1, 150);

    let mut combined: HashMap<Uuid, SearchHit> = HashMap::new();
    let mut semantic_used = false;

    if mode == "location" {
        let items = ai_repo::search_by_location(&state.pool, auth.id, &query, limit).await?;
        for media in items {
            combined.insert(
                media.id,
                SearchHit {
                    media,
                    score: 1.0,
                    match_reason: "Vị trí".to_string(),
                },
            );
        }
    } else {
        if mode == "all" || mode == "metadata" {
            let meta_hits = ai_repo::search_by_metadata(&state.pool, auth.id, &query, limit).await?;
            for (media, reason) in meta_hits {
                combined.entry(media.id).or_insert(SearchHit {
                    media,
                    score: 0.92,
                    match_reason: reason,
                });
            }
        }

        if (mode == "all" || mode == "semantic")
            && let Some(ref ml_engine) = state.ml
        {
            match ml_engine.embed_text(query.clone()).await {
                Ok(embedding) => {
                    semantic_used = true;
                    let vec_hits = ai_repo::search_by_semantic_vector(
                        &state.pool,
                        auth.id,
                        &embedding,
                        0.20,
                        limit,
                    )
                    .await?;

                    for (media, score) in vec_hits {
                        combined
                            .entry(media.id)
                            .and_modify(|existing| {
                                existing.score = (existing.score + score * 0.5).min(1.5);
                            })
                            .or_insert(SearchHit {
                                media,
                                score,
                                match_reason: "Nội dung AI".to_string(),
                            });
                    }
                }
                Err(err) => {
                    warn!(error = %err, "In-process ML embed_text failed");
                }
            }
        }
    }

    let mut hits: Vec<SearchHit> = combined.into_values().collect();
    hits.sort_by(|a, b| {
        b.score
            .partial_cmp(&a.score)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| b.media.taken_at.cmp(&a.media.taken_at))
    });
    hits.truncate(limit as usize);

    Ok(Json(SearchResponse {
        query,
        semantic_used,
        hits,
    }))
}

async fn list_people(
    auth: AuthUser,
    State(state): State<AppState>,
    Query(q): Query<ListPeopleQuery>,
) -> ApiResult<Json<Vec<PersonSummary>>> {
    let people = ai_repo::list_people(&state.pool, auth.id, q.include_hidden).await?;
    Ok(Json(people))
}

async fn get_person(
    auth: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> ApiResult<Json<PersonDetailResponse>> {
    let (person, items) = ai_repo::get_person(&state.pool, auth.id, id).await?;
    Ok(Json(PersonDetailResponse { person, items }))
}

async fn update_person(
    auth: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Json(req): Json<UpdatePersonRequest>,
) -> ApiResult<Json<PersonSummary>> {
    let updated =
        ai_repo::update_person(&state.pool, auth.id, id, req.name, req.is_hidden).await?;
    Ok(Json(updated))
}

async fn merge_people(
    auth: AuthUser,
    State(state): State<AppState>,
    Json(req): Json<MergePeopleRequest>,
) -> ApiResult<Json<PersonSummary>> {
    let merged =
        ai_repo::merge_people_tx(&state.pool, auth.id, req.target_id, &req.source_ids).await?;
    Ok(Json(merged))
}

async fn serve_face_crop(
    auth: AuthUser,
    State(state): State<AppState>,
    Path(face_id): Path<Uuid>,
) -> ApiResult<Response<Body>> {
    let storage_key = ai_repo::get_face_crop_key(&state.pool, auth.id, face_id).await?;

    let mut builder = Response::builder()
        .status(StatusCode::OK)
        .header(CONTENT_TYPE, "image/webp")
        .header(CACHE_CONTROL, "private, max-age=31536000, immutable");

    if state.config.use_nginx_accel
        && let DownloadTarget::NginxAccelPath(accel_path) =
            state.storage.resolve_download_target(&storage_key).await?
    {
        builder = builder.header("X-Accel-Redirect", accel_path);
        let resp = builder
            .body(Body::empty())
            .map_err(|e| AppError::Internal(e.to_string()))?;
        return Ok(resp);
    }

    let stream = state.storage.get_stream(&storage_key).await?;
    let resp = builder
        .body(Body::from_stream(stream))
        .map_err(|e| AppError::Internal(e.to_string()))?;
    Ok(resp)
}

async fn list_places(
    auth: AuthUser,
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<PlaceGroup>>> {
    let places = ai_repo::list_places(&state.pool, auth.id).await?;
    Ok(Json(places))
}

async fn list_map_points(
    auth: AuthUser,
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<MapPoint>>> {
    let points = ai_repo::list_map_points(&state.pool, auth.id).await?;
    Ok(Json(points))
}

async fn ai_status(
    admin: AdminUser,
    State(state): State<AppState>,
) -> ApiResult<Json<AiStatusResponse>> {
    let stats = ai_repo::get_ai_stats(&state.pool, admin.0.id).await?;
    let (ml_enabled, ml_online, models_ready, ml_error) = match &state.ml {
        Some(engine) => {
            let st = engine.status();
            (st.ml_enabled, st.ml_online, st.models_ready, st.ml_error)
        }
        None => (false, false, false, None),
    };

    Ok(Json(AiStatusResponse {
        ml_enabled,
        ml_online,
        models_ready,
        ml_error,
        stats,
    }))
}

async fn ai_reindex(
    _admin: AdminUser,
    State(state): State<AppState>,
    Json(req): Json<ReindexRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    let queued = ai_repo::enqueue_ai_reindex(&state.pool, req.force).await?;
    Ok(Json(serde_json::json!({ "queued": queued })))
}
