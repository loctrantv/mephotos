use std::collections::HashSet;

use axum::body::Body;
use axum::extract::{Multipart, State};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::post;
use axum::{Json, Router};
use futures_util::TryStreamExt;
use mephotos_core::error::AppError;
use mephotos_core::models::MediaStatus;
use mephotos_db::media_repo::{self, CommitUploadInput};
use mephotos_storage::{ByteStream, StorageBackend, validate_blake3_hash};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::error::ApiResult;
use crate::middleware::auth::AuthUser;
use crate::state::AppState;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/v1/uploads/check", post(check_hashes))
        .route("/api/v1/uploads", post(upload_multipart))
        .route("/api/v1/uploads/raw", post(upload_raw_stream))
}

#[derive(Debug, Deserialize)]
struct CheckHashItem {
    blake3_hash: String,
    filename: Option<String>,
    title: Option<String>,
}

#[derive(Debug, Deserialize)]
struct CheckHashesRequest {
    items: Vec<CheckHashItem>,
    #[serde(default)]
    commit_existing: bool,
}

#[derive(Debug, Serialize)]
struct DedupCreatedItem {
    blake3_hash: String,
    media_id: Uuid,
    status: MediaStatus,
}

#[derive(Debug, Serialize)]
struct CheckHashesResponse {
    existing_hashes: Vec<String>,
    missing_hashes: Vec<String>,
    created_media: Vec<DedupCreatedItem>,
}

#[derive(Debug, Serialize)]
struct UploadAcceptedResponse {
    media_id: Uuid,
    blake3_hash: String,
    size_bytes: u64,
    status: MediaStatus,
}

/// Step 1 of Upload Flow: Pre-check BLAKE3 hashes for instant deduplication.
async fn check_hashes(
    auth: AuthUser,
    State(state): State<AppState>,
    Json(req): Json<CheckHashesRequest>,
) -> ApiResult<Json<CheckHashesResponse>> {
    if req.items.is_empty() {
        return Ok(Json(CheckHashesResponse {
            existing_hashes: vec![],
            missing_hashes: vec![],
            created_media: vec![],
        }));
    }

    let mut normalized_hashes = Vec::with_capacity(req.items.len());
    for item in &req.items {
        let h = item.blake3_hash.trim().to_lowercase();
        validate_blake3_hash(&h)?;
        normalized_hashes.push(h);
    }

    let found = media_repo::check_existing_hashes(&state.pool, &normalized_hashes).await?;
    let existing_set: HashSet<String> = found.into_iter().map(|o| o.blake3_hash).collect();

    let mut existing_hashes = Vec::new();
    let mut missing_hashes = Vec::new();
    let mut created_media = Vec::new();

    for (item, hash) in req.items.into_iter().zip(normalized_hashes.into_iter()) {
        if existing_set.contains(&hash) {
            existing_hashes.push(hash.clone());
            if req.commit_existing {
                let filename = item
                    .filename
                    .filter(|f| !f.trim().is_empty())
                    .unwrap_or_else(|| format!("{}.bin", &hash[..12]));
                if let Some(media) = media_repo::commit_dedup_tx(
                    &state.pool,
                    auth.id,
                    &hash,
                    &filename,
                    item.title,
                )
                .await?
                {
                    created_media.push(DedupCreatedItem {
                        blake3_hash: hash,
                        media_id: media.id,
                        status: media.status,
                    });
                }
            }
        } else {
            missing_hashes.push(hash);
        }
    }

    Ok(Json(CheckHashesResponse {
        existing_hashes,
        missing_hashes,
        created_media,
    }))
}

/// Step 2 & 3 (Multipart): Stream uploaded file directly into CAS storage (single-pass BLAKE3)
/// and commit DB transaction + enqueue background processing job.
async fn upload_multipart(
    auth: AuthUser,
    State(state): State<AppState>,
    mut multipart: Multipart,
) -> ApiResult<(StatusCode, Json<UploadAcceptedResponse>)> {
    let mut title: Option<String> = None;

    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| AppError::BadRequest(format!("Invalid multipart payload: {e}")))?
    {
        let name = field.name().unwrap_or_default().to_string();
        if name == "title" {
            if let Ok(val) = field.text().await {
                let t = val.trim().to_string();
                if !t.is_empty() {
                    title = Some(t);
                }
            }
            continue;
        }

        if name == "file" || field.file_name().is_some() {
            let filename = field
                .file_name()
                .map(ToString::to_string)
                .unwrap_or_else(|| "upload.jpg".to_string());
            let content_type = field
                .content_type()
                .map(ToString::to_string)
                .unwrap_or_else(|| {
                    mime_guess::from_path(&filename)
                        .first_or_octet_stream()
                        .to_string()
                });

            let (tx, rx) = tokio::sync::mpsc::channel::<Result<bytes::Bytes, std::io::Error>>(8);
            let stream: ByteStream = Box::pin(futures_util::stream::unfold(rx, |mut rx| async {
                rx.recv().await.map(|item| (item, rx))
            }));

            let storage = state.storage.clone();
            let pump_fut = async move {
                let mut field = field;
                while let Some(chunk) = field
                    .chunk()
                    .await
                    .map_err(|e| AppError::Storage(format!("Multipart chunk error: {e}")))?
                {
                    if tx.send(Ok(chunk)).await.is_err() {
                        break;
                    }
                }
                Ok::<(), AppError>(())
            };
            let store_fut = storage.put_stream_cas(stream);

            let ((), stored) = tokio::try_join!(pump_fut, store_fut)?;

            let media = media_repo::commit_upload_tx(
                &state.pool,
                CommitUploadInput {
                    user_id: auth.id,
                    blake3_hash: stored.blake3_hash.clone(),
                    size_bytes: stored.size_bytes as i64,
                    mime_type: content_type,
                    storage_key: stored.storage_key,
                    original_filename: filename,
                    title,
                    taken_at: None,
                },
            )
            .await?;

            return Ok((
                StatusCode::ACCEPTED,
                Json(UploadAcceptedResponse {
                    media_id: media.id,
                    blake3_hash: stored.blake3_hash,
                    size_bytes: stored.size_bytes,
                    status: media.status,
                }),
            ));
        }
    }

    Err(AppError::BadRequest("Missing 'file' field in multipart upload".to_string()).into())
}

/// Step 2 & 3 (Raw BodyStream): Stream raw request body directly into CAS storage.
async fn upload_raw_stream(
    auth: AuthUser,
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Body,
) -> ApiResult<(StatusCode, Json<UploadAcceptedResponse>)> {
    let filename = headers
        .get("x-filename")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("upload.jpg")
        .to_string();

    let content_type = headers
        .get(axum::http::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
        .unwrap_or_else(|| {
            mime_guess::from_path(&filename)
                .first_or_octet_stream()
                .to_string()
        });

    let stream: ByteStream = Box::pin(
        body.into_data_stream()
            .map_err(|e| std::io::Error::other(format!("Body stream error: {e}"))),
    );
    let stored = state.storage.put_stream_cas(stream).await?;

    let media = media_repo::commit_upload_tx(
        &state.pool,
        CommitUploadInput {
            user_id: auth.id,
            blake3_hash: stored.blake3_hash.clone(),
            size_bytes: stored.size_bytes as i64,
            mime_type: content_type,
            storage_key: stored.storage_key,
            original_filename: filename,
            title: None,
            taken_at: None,
        },
    )
    .await?;

    Ok((
        StatusCode::ACCEPTED,
        Json(UploadAcceptedResponse {
            media_id: media.id,
            blake3_hash: stored.blake3_hash,
            size_bytes: stored.size_bytes,
            status: media.status,
        }),
    ))
}
