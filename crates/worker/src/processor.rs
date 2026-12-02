use std::sync::Arc;

use bytes::Bytes;
use mephotos_core::error::AppError;
use mephotos_core::models::{MediaStatus, ProcessingJob, VariantType};
use mephotos_db::ai_repo::{self, NewFaceInput};
use mephotos_db::job_repo;
use mephotos_db::media_repo::{self, NewVariantRecord};
use mephotos_ml::MlEngine;
use mephotos_storage::{LocalStorage, StorageBackend, variant_storage_key};
use sqlx::PgPool;
use tracing::{info, warn};
use uuid::Uuid;

pub async fn process_job(
    pool: &PgPool,
    storage: &Arc<LocalStorage>,
    ml: Option<&Arc<MlEngine>>,
    face_match_threshold: f64,
    job: &ProcessingJob,
) -> Result<(), AppError> {
    match job.job_type.as_str() {
        "process_media" | "extract_metadata" | "generate_variants" => {
            process_media(pool, storage, ml.is_some(), job.media_id).await
        }
        "ai_analyze" => {
            if let Some(ml_engine) = ml {
                process_ai_analyze(pool, storage, ml_engine, face_match_threshold, job.media_id)
                    .await
            } else {
                warn!(media_id = %job.media_id, "Skipping ai_analyze: ML is disabled");
                Ok(())
            }
        }
        other => Err(AppError::BadRequest(format!("Unknown job_type: {other}"))),
    }
}

async fn process_media(
    pool: &PgPool,
    storage: &Arc<LocalStorage>,
    ml_enabled: bool,
    media_id: Uuid,
) -> Result<(), AppError> {
    media_repo::set_media_status(pool, media_id, MediaStatus::Processing).await?;

    let media = media_repo::get_media_unchecked(pool, media_id).await?;
    let object = media_repo::get_storage_object(pool, &media.object_hash).await?;

    let (processed, duration_ms) =
        if crate::video::is_video_media(&object.mime_type, &media.original_filename) {
            let local_path = storage.root().join(&object.storage_key);
            let pv = crate::video::process_video_file(&local_path).await?;
            (pv.media, Some(pv.duration_ms))
        } else {
            let raw_bytes = storage.get_bytes(&object.storage_key).await?;
            let p = tokio::task::spawn_blocking(move || mephotos_media::process_image(&raw_bytes))
                .await
                .map_err(|e| AppError::Internal(format!("Worker blocking task panicked: {e}")))??;
            (p, None)
        };

    let mut variant_records = Vec::with_capacity(processed.variants.len());
    for variant in processed.variants {
        let storage_key = variant_storage_key(variant.variant_type, &object.blake3_hash)?;
        let size_bytes = variant.bytes.len() as i64;
        storage
            .put_bytes(&storage_key, Bytes::from(variant.bytes))
            .await?;

        variant_records.push(NewVariantRecord {
            variant_type: variant.variant_type,
            storage_key,
            mime_type: variant.mime_type,
            width: variant.width,
            height: variant.height,
            size_bytes,
        });
    }

    media_repo::save_processed_media_tx(
        pool,
        media_id,
        processed.width,
        processed.height,
        duration_ms,
        &processed.thumbhash,
        &processed.exif,
        &variant_records,
    )
    .await?;

    // Queue AI analysis at lower priority (-1) so thumbnails always appear immediately
    if ml_enabled {
        let _ = job_repo::enqueue_job(pool, media_id, "ai_analyze", -1).await;
    }

    Ok(())
}

async fn process_ai_analyze(
    pool: &PgPool,
    storage: &Arc<LocalStorage>,
    ml: &Arc<MlEngine>,
    face_match_threshold: f64,
    media_id: Uuid,
) -> Result<(), AppError> {
    let media = media_repo::get_media_unchecked(pool, media_id).await?;
    if media.deleted_at.is_some() {
        return Ok(());
    }

    // 1. Offline reverse geocoding if GPS is present (microsecond in-process lookup)
    if let (Some(lat), Some(lon)) = (media.latitude, media.longitude)
        && media.location_name.is_none()
    {
        let geo = ml.reverse_geocode(lat, lon);
        ai_repo::update_media_location(
            pool,
            media_id,
            geo.city.as_deref(),
            geo.state.as_deref(),
            geo.country.as_deref(),
            Some(geo.display_name.as_str()),
        )
        .await?;
    }

    // 2. Load oriented preview WebP (or original fallback) for native Rust ONNX CLIP + Faces
    let variants = media_repo::get_variants(pool, media_id).await?;
    let image_key = if let Some(preview) = variants
        .iter()
        .find(|v| v.variant_type == VariantType::Preview)
    {
        preview.storage_key.clone()
    } else {
        let obj = media_repo::get_storage_object(pool, &media.object_hash).await?;
        obj.storage_key
    };

    let image_bytes = storage.get_bytes(&image_key).await?;
    let analysis = ml.analyze_image(image_bytes.to_vec()).await?;

    // 3. Store CLIP semantic embedding
    ai_repo::upsert_media_embedding(pool, media_id, &analysis.model_name, &analysis.clip_embedding)
        .await?;

    // 4. Crop face avatars and auto-cluster into People via pgvector
    let mut new_faces = Vec::with_capacity(analysis.faces.len());
    for face in analysis.faces {
        let face_id = Uuid::now_v7();
        let crop_key = format!("variants/faces/{face_id}.webp");
        let img_clone = image_bytes.clone();
        let bx = face.bbox_x;
        let by = face.bbox_y;
        let bw = face.bbox_w;
        let bh = face.bbox_h;

        let crop_webp = tokio::task::spawn_blocking(move || {
            mephotos_media::resize::crop_face_webp(&img_clone, bx, by, bw, bh)
        })
        .await
        .map_err(|e| AppError::Internal(format!("Face crop task panicked: {e}")))??;

        storage.put_bytes(&crop_key, Bytes::from(crop_webp)).await?;

        new_faces.push(NewFaceInput {
            face_id,
            bbox_x: face.bbox_x,
            bbox_y: face.bbox_y,
            bbox_w: face.bbox_w,
            bbox_h: face.bbox_h,
            confidence: face.confidence,
            crop_storage_key: crop_key,
            embedding: face.embedding,
        });
    }

    let face_count = new_faces.len();
    let old_crop_keys = ai_repo::save_media_faces_and_cluster_tx(
        pool,
        media.user_id,
        media_id,
        &new_faces,
        face_match_threshold,
    )
    .await?;

    for old_key in old_crop_keys {
        let _ = storage.delete(&old_key).await;
    }

    info!(
        media_id = %media_id,
        faces = face_count,
        "Native Rust AI analysis (CLIP + Faces + Geo) completed"
    );
    Ok(())
}
