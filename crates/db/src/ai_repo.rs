use chrono::{DateTime, Utc};
use mephotos_core::error::AppError;
use mephotos_core::models::MediaItem;
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct PersonSummary {
    pub id: Uuid,
    pub name: Option<String>,
    pub cover_face_id: Option<Uuid>,
    pub is_hidden: bool,
    pub face_count: i64,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct MediaFaceView {
    pub id: Uuid,
    pub media_id: Uuid,
    pub person_id: Option<Uuid>,
    pub person_name: Option<String>,
    pub bbox_x: f32,
    pub bbox_y: f32,
    pub bbox_w: f32,
    pub bbox_h: f32,
    pub confidence: f32,
    pub crop_storage_key: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct PlaceGroup {
    pub location_name: String,
    pub city: Option<String>,
    pub country: Option<String>,
    pub media_count: i64,
    pub cover_media_id: Uuid,
    pub latitude: f64,
    pub longitude: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct MapPoint {
    pub id: Uuid,
    pub latitude: f64,
    pub longitude: f64,
    pub title: Option<String>,
    pub original_filename: String,
    pub location_name: Option<String>,
    pub taken_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SearchHit {
    pub media: MediaItem,
    pub score: f64,
    pub match_reason: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct AiStats {
    pub total_ready_media: i64,
    pub embedded_media: i64,
    pub detected_faces: i64,
    pub total_people: i64,
    pub geolocated_media: i64,
}

#[derive(Debug, Clone)]
pub struct NewFaceInput {
    pub face_id: Uuid,
    pub bbox_x: f32,
    pub bbox_y: f32,
    pub bbox_w: f32,
    pub bbox_h: f32,
    pub confidence: f32,
    pub crop_storage_key: String,
    pub embedding: Vec<f32>,
}

pub fn format_pgvector(vec: &[f32]) -> String {
    let mut s = String::with_capacity(vec.len() * 11 + 2);
    s.push('[');
    for (i, v) in vec.iter().enumerate() {
        if i > 0 {
            s.push(',');
        }
        let val = if v.is_finite() { *v } else { 0.0 };
        s.push_str(&format!("{val:.6}"));
    }
    s.push(']');
    s
}

pub async fn update_media_location(
    pool: &PgPool,
    media_id: Uuid,
    city: Option<&str>,
    state: Option<&str>,
    country: Option<&str>,
    location_name: Option<&str>,
) -> Result<(), AppError> {
    sqlx::query(
        r#"
        UPDATE media_items
        SET city = $1,
            state = $2,
            country = $3,
            location_name = $4,
            updated_at = NOW()
        WHERE id = $5
        "#,
    )
    .bind(city)
    .bind(state)
    .bind(country)
    .bind(location_name)
    .bind(media_id)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn upsert_media_embedding(
    pool: &PgPool,
    media_id: Uuid,
    model_name: &str,
    embedding: &[f32],
) -> Result<(), AppError> {
    let vec_str = format_pgvector(embedding);
    sqlx::query(
        r#"
        INSERT INTO media_embeddings (media_id, model_name, embedding)
        VALUES ($1, $2, $3::vector)
        ON CONFLICT (media_id)
        DO UPDATE SET
            model_name = EXCLUDED.model_name,
            embedding = EXCLUDED.embedding,
            created_at = NOW()
        "#,
    )
    .bind(media_id)
    .bind(model_name)
    .bind(&vec_str)
    .execute(pool)
    .await?;
    Ok(())
}

/// Replace detected faces for a media item and automatically cluster each face into existing
/// or new `people` records using pgvector cosine similarity.
pub async fn save_media_faces_and_cluster_tx(
    pool: &PgPool,
    user_id: Uuid,
    media_id: Uuid,
    faces: &[NewFaceInput],
    match_threshold: f64,
) -> Result<Vec<String>, AppError> {
    let mut tx = pool.begin().await?;

    // Collect old crop keys to clean up on re-analysis
    let old_keys: Vec<String> =
        sqlx::query_scalar("SELECT crop_storage_key FROM media_faces WHERE media_id = $1")
            .bind(media_id)
            .fetch_all(&mut *tx)
            .await?;

    sqlx::query("DELETE FROM media_faces WHERE media_id = $1")
        .bind(media_id)
        .execute(&mut *tx)
        .await?;

    for face in faces {
        let vec_str = format_pgvector(&face.embedding);

        // Find closest existing face for this user
        let best_match: Option<(Uuid, f64)> = sqlx::query_as(
            r#"
            SELECT person_id, (1.0 - (embedding <=> $2::vector))::double precision AS similarity
            FROM media_faces
            WHERE user_id = $1 AND person_id IS NOT NULL
            ORDER BY embedding <=> $2::vector ASC
            LIMIT 1
            "#,
        )
        .bind(user_id)
        .bind(&vec_str)
        .fetch_optional(&mut *tx)
        .await?;

        let person_id = match best_match {
            Some((pid, sim)) if sim >= match_threshold => pid,
            _ => {
                let new_person_id = Uuid::now_v7();
                sqlx::query(
                    r#"
                    INSERT INTO people (id, user_id, cover_face_id)
                    VALUES ($1, $2, $3)
                    "#,
                )
                .bind(new_person_id)
                .bind(user_id)
                .bind(face.face_id)
                .execute(&mut *tx)
                .await?;
                new_person_id
            }
        };

        sqlx::query(
            r#"
            INSERT INTO media_faces (
                id, media_id, user_id, person_id,
                bbox_x, bbox_y, bbox_w, bbox_h, confidence,
                crop_storage_key, embedding
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::vector)
            "#,
        )
        .bind(face.face_id)
        .bind(media_id)
        .bind(user_id)
        .bind(person_id)
        .bind(face.bbox_x)
        .bind(face.bbox_y)
        .bind(face.bbox_w)
        .bind(face.bbox_h)
        .bind(face.confidence)
        .bind(&face.crop_storage_key)
        .bind(&vec_str)
        .execute(&mut *tx)
        .await?;
    }

    // Clean up orphaned empty people rows after re-analysis
    sqlx::query(
        r#"
        DELETE FROM people p
        WHERE p.user_id = $1
          AND NOT EXISTS (SELECT 1 FROM media_faces mf WHERE mf.person_id = p.id)
        "#,
    )
    .bind(user_id)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(old_keys)
}

pub async fn list_media_faces(pool: &PgPool, media_id: Uuid) -> Result<Vec<MediaFaceView>, AppError> {
    let rows = sqlx::query_as::<_, MediaFaceView>(
        r#"
        SELECT mf.id, mf.media_id, mf.person_id, p.name AS person_name,
               mf.bbox_x, mf.bbox_y, mf.bbox_w, mf.bbox_h, mf.confidence,
               mf.crop_storage_key
        FROM media_faces mf
        LEFT JOIN people p ON p.id = mf.person_id
        WHERE mf.media_id = $1
        ORDER BY mf.confidence DESC
        "#,
    )
    .bind(media_id)
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

pub async fn get_face_crop_key(
    pool: &PgPool,
    user_id: Uuid,
    face_id: Uuid,
) -> Result<String, AppError> {
    sqlx::query_scalar("SELECT crop_storage_key FROM media_faces WHERE id = $1 AND user_id = $2")
        .bind(face_id)
        .bind(user_id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| AppError::NotFound("Face not found".to_string()))
}

pub async fn list_people(
    pool: &PgPool,
    user_id: Uuid,
    include_hidden: bool,
) -> Result<Vec<PersonSummary>, AppError> {
    let rows = sqlx::query_as::<_, PersonSummary>(
        r#"
        SELECT p.id, p.name,
               COALESCE(
                   CASE WHEN EXISTS (SELECT 1 FROM media_faces f0 WHERE f0.id = p.cover_face_id)
                        THEN p.cover_face_id ELSE NULL END,
                   (SELECT f1.id FROM media_faces f1 WHERE f1.person_id = p.id ORDER BY f1.confidence DESC LIMIT 1)
               ) AS cover_face_id,
               p.is_hidden,
               COUNT(DISTINCT mf.media_id) AS face_count,
               p.created_at, p.updated_at
        FROM people p
        JOIN media_faces mf ON mf.person_id = p.id
        JOIN media_items m ON m.id = mf.media_id AND m.deleted_at IS NULL
        WHERE p.user_id = $1 AND ($2 OR p.is_hidden = FALSE)
        GROUP BY p.id
        ORDER BY (p.name IS NOT NULL) DESC, face_count DESC, p.updated_at DESC
        "#,
    )
    .bind(user_id)
    .bind(include_hidden)
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

pub async fn get_person(
    pool: &PgPool,
    user_id: Uuid,
    person_id: Uuid,
) -> Result<(PersonSummary, Vec<MediaItem>), AppError> {
    let person = sqlx::query_as::<_, PersonSummary>(
        r#"
        SELECT p.id, p.name,
               COALESCE(
                   CASE WHEN EXISTS (SELECT 1 FROM media_faces f0 WHERE f0.id = p.cover_face_id)
                        THEN p.cover_face_id ELSE NULL END,
                   (SELECT f1.id FROM media_faces f1 WHERE f1.person_id = p.id ORDER BY f1.confidence DESC LIMIT 1)
               ) AS cover_face_id,
               p.is_hidden,
               COUNT(DISTINCT mf.media_id) AS face_count,
               p.created_at, p.updated_at
        FROM people p
        LEFT JOIN media_faces mf ON mf.person_id = p.id
        LEFT JOIN media_items m ON m.id = mf.media_id AND m.deleted_at IS NULL
        WHERE p.id = $1 AND p.user_id = $2
        GROUP BY p.id
        "#,
    )
    .bind(person_id)
    .bind(user_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::NotFound("Person not found".to_string()))?;

    let items = sqlx::query_as::<_, MediaItem>(
        r#"
        SELECT DISTINCT m.*
        FROM media_faces mf
        JOIN media_items m ON m.id = mf.media_id
        WHERE mf.person_id = $1 AND m.user_id = $2 AND m.deleted_at IS NULL
        ORDER BY m.taken_at DESC, m.id DESC
        "#,
    )
    .bind(person_id)
    .bind(user_id)
    .fetch_all(pool)
    .await?;

    Ok((person, items))
}

pub async fn update_person(
    pool: &PgPool,
    user_id: Uuid,
    person_id: Uuid,
    name: Option<String>,
    is_hidden: Option<bool>,
) -> Result<PersonSummary, AppError> {
    let clean_name = name.map(|n| n.trim().to_string()).filter(|n| !n.is_empty());
    let affected = sqlx::query(
        r#"
        UPDATE people
        SET name = COALESCE($1, name),
            is_hidden = COALESCE($2, is_hidden),
            updated_at = NOW()
        WHERE id = $3 AND user_id = $4
        "#,
    )
    .bind(clean_name)
    .bind(is_hidden)
    .bind(person_id)
    .bind(user_id)
    .execute(pool)
    .await?
    .rows_affected();

    if affected == 0 {
        return Err(AppError::NotFound("Person not found".to_string()));
    }

    let (summary, _) = get_person(pool, user_id, person_id).await?;
    Ok(summary)
}

/// Merge multiple source people into a single target person.
pub async fn merge_people_tx(
    pool: &PgPool,
    user_id: Uuid,
    target_id: Uuid,
    source_ids: &[Uuid],
) -> Result<PersonSummary, AppError> {
    let filtered: Vec<Uuid> = source_ids.iter().copied().filter(|&id| id != target_id).collect();
    if filtered.is_empty() {
        return Err(AppError::BadRequest("Select at least 2 different people to merge".to_string()));
    }

    let mut tx = pool.begin().await?;

    let target_exists: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM people WHERE id = $1 AND user_id = $2)")
            .bind(target_id)
            .bind(user_id)
            .fetch_one(&mut *tx)
            .await?;
    if !target_exists {
        return Err(AppError::NotFound("Target person not found".to_string()));
    }

    sqlx::query(
        r#"
        UPDATE media_faces
        SET person_id = $1
        WHERE user_id = $2 AND person_id = ANY($3)
        "#,
    )
    .bind(target_id)
    .bind(user_id)
    .bind(&filtered)
    .execute(&mut *tx)
    .await?;

    // Inherit a name if target was unnamed
    sqlx::query(
        r#"
        UPDATE people
        SET name = COALESCE(name, (
            SELECT name FROM people WHERE user_id = $1 AND id = ANY($2) AND name IS NOT NULL LIMIT 1
        )),
        updated_at = NOW()
        WHERE id = $3 AND user_id = $1
        "#,
    )
    .bind(user_id)
    .bind(&filtered)
    .bind(target_id)
    .execute(&mut *tx)
    .await?;

    sqlx::query("DELETE FROM people WHERE user_id = $1 AND id = ANY($2)")
        .bind(user_id)
        .bind(&filtered)
        .execute(&mut *tx)
        .await?;

    tx.commit().await?;

    let (summary, _) = get_person(pool, user_id, target_id).await?;
    Ok(summary)
}

pub async fn list_places(pool: &PgPool, user_id: Uuid) -> Result<Vec<PlaceGroup>, AppError> {
    let rows = sqlx::query_as::<_, PlaceGroup>(
        r#"
        SELECT
            COALESCE(location_name, CONCAT_WS(', ', city, country)) AS location_name,
            MAX(city) AS city,
            MAX(country) AS country,
            COUNT(*) AS media_count,
            (ARRAY_AGG(id ORDER BY taken_at DESC))[1] AS cover_media_id,
            AVG(latitude)::double precision AS latitude,
            AVG(longitude)::double precision AS longitude
        FROM media_items
        WHERE user_id = $1
          AND deleted_at IS NULL
          AND latitude IS NOT NULL
          AND longitude IS NOT NULL
          AND COALESCE(location_name, city, country) IS NOT NULL
        GROUP BY COALESCE(location_name, CONCAT_WS(', ', city, country))
        ORDER BY media_count DESC, location_name ASC
        LIMIT 100
        "#,
    )
    .bind(user_id)
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

pub async fn list_map_points(pool: &PgPool, user_id: Uuid) -> Result<Vec<MapPoint>, AppError> {
    let rows = sqlx::query_as::<_, MapPoint>(
        r#"
        SELECT id, latitude, longitude, title, original_filename, location_name, taken_at
        FROM media_items
        WHERE user_id = $1
          AND deleted_at IS NULL
          AND latitude IS NOT NULL
          AND longitude IS NOT NULL
        ORDER BY taken_at DESC
        LIMIT 2000
        "#,
    )
    .bind(user_id)
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

pub async fn search_by_location(
    pool: &PgPool,
    user_id: Uuid,
    query: &str,
    limit: i64,
) -> Result<Vec<MediaItem>, AppError> {
    let pattern = format!("%{}%", query.trim());
    let rows = sqlx::query_as::<_, MediaItem>(
        r#"
        SELECT *
        FROM media_items
        WHERE user_id = $1
          AND deleted_at IS NULL
          AND (
              location_name ILIKE $2
              OR city ILIKE $2
              OR state ILIKE $2
              OR country ILIKE $2
          )
        ORDER BY taken_at DESC, id DESC
        LIMIT $3
        "#,
    )
    .bind(user_id)
    .bind(&pattern)
    .bind(limit)
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

pub async fn search_by_metadata(
    pool: &PgPool,
    user_id: Uuid,
    query: &str,
    limit: i64,
) -> Result<Vec<(MediaItem, String)>, AppError> {
    let pattern = format!("%{}%", query.trim());

    let people_matches = sqlx::query_as::<_, MediaItem>(
        r#"
        SELECT DISTINCT m.*
        FROM media_items m
        JOIN media_faces mf ON mf.media_id = m.id
        JOIN people p ON p.id = mf.person_id
        WHERE m.user_id = $1 AND m.deleted_at IS NULL AND p.name ILIKE $2
        ORDER BY m.taken_at DESC
        LIMIT $3
        "#,
    )
    .bind(user_id)
    .bind(&pattern)
    .bind(limit)
    .fetch_all(pool)
    .await?;

    let location_matches = search_by_location(pool, user_id, query, limit).await?;

    let text_matches = sqlx::query_as::<_, MediaItem>(
        r#"
        SELECT DISTINCT m.*
        FROM media_items m
        LEFT JOIN media_tags mt ON mt.media_id = m.id
        LEFT JOIN tags t ON t.id = mt.tag_id
        WHERE m.user_id = $1
          AND m.deleted_at IS NULL
          AND (
              m.title ILIKE $2
              OR m.description ILIKE $2
              OR m.original_filename ILIKE $2
              OR m.camera_model ILIKE $2
              OR m.lens_model ILIKE $2
              OR t.name ILIKE $2
          )
        ORDER BY m.taken_at DESC
        LIMIT $3
        "#,
    )
    .bind(user_id)
    .bind(&pattern)
    .bind(limit)
    .fetch_all(pool)
    .await?;

    let mut out = Vec::new();
    for m in people_matches {
        out.push((m, "Người".to_string()));
    }
    for m in location_matches {
        out.push((m, "Vị trí".to_string()));
    }
    for m in text_matches {
        out.push((m, "Tên / Thẻ / EXIF".to_string()));
    }
    Ok(out)
}

pub async fn search_by_semantic_vector(
    pool: &PgPool,
    user_id: Uuid,
    query_vec: &[f32],
    min_score: f64,
    limit: i64,
) -> Result<Vec<(MediaItem, f64)>, AppError> {
    let vec_str = format_pgvector(query_vec);

    #[derive(sqlx::FromRow)]
    struct RowWithScore {
        #[sqlx(flatten)]
        media: MediaItem,
        score: f64,
    }

    let rows = sqlx::query_as::<_, RowWithScore>(
        r#"
        SELECT m.*, (1.0 - (me.embedding <=> $2::vector))::double precision AS score
        FROM media_embeddings me
        JOIN media_items m ON m.id = me.media_id
        WHERE m.user_id = $1
          AND m.deleted_at IS NULL
          AND (1.0 - (me.embedding <=> $2::vector)) >= $3
        ORDER BY me.embedding <=> $2::vector ASC
        LIMIT $4
        "#,
    )
    .bind(user_id)
    .bind(&vec_str)
    .bind(min_score)
    .bind(limit)
    .fetch_all(pool)
    .await?;

    Ok(rows.into_iter().map(|r| (r.media, r.score)).collect())
}

pub async fn get_ai_stats(pool: &PgPool, user_id: Uuid) -> Result<AiStats, AppError> {
    let total_ready_media: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM media_items WHERE user_id = $1 AND deleted_at IS NULL AND status = 'ready'",
    )
    .bind(user_id)
    .fetch_one(pool)
    .await?;

    let embedded_media: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*) FROM media_embeddings me
        JOIN media_items m ON m.id = me.media_id
        WHERE m.user_id = $1 AND m.deleted_at IS NULL
        "#,
    )
    .bind(user_id)
    .fetch_one(pool)
    .await?;

    let detected_faces: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM media_faces WHERE user_id = $1",
    )
    .bind(user_id)
    .fetch_one(pool)
    .await?;

    let total_people: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM people WHERE user_id = $1 AND is_hidden = FALSE",
    )
    .bind(user_id)
    .fetch_one(pool)
    .await?;

    let geolocated_media: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM media_items WHERE user_id = $1 AND deleted_at IS NULL AND latitude IS NOT NULL AND longitude IS NOT NULL",
    )
    .bind(user_id)
    .fetch_one(pool)
    .await?;

    Ok(AiStats {
        total_ready_media,
        embedded_media,
        detected_faces,
        total_people,
        geolocated_media,
    })
}

/// Queue `ai_analyze` jobs for all ready media items that don't yet have embeddings (or all if `force`).
pub async fn enqueue_ai_reindex(
    pool: &PgPool,
    force: bool,
) -> Result<u64, AppError> {
    let affected = if force {
        sqlx::query(
            r#"
            INSERT INTO processing_jobs (media_id, job_type, status, priority)
            SELECT m.id, 'ai_analyze', 'queued', -1
            FROM media_items m
            WHERE m.deleted_at IS NULL
              AND m.status = 'ready'
              AND NOT EXISTS (
                  SELECT 1 FROM processing_jobs j
                  WHERE j.media_id = m.id AND j.job_type = 'ai_analyze' AND j.status IN ('queued', 'running')
              )
            "#,
        )
        .execute(pool)
        .await?
        .rows_affected()
    } else {
        sqlx::query(
            r#"
            INSERT INTO processing_jobs (media_id, job_type, status, priority)
            SELECT m.id, 'ai_analyze', 'queued', -1
            FROM media_items m
            WHERE m.deleted_at IS NULL
              AND m.status = 'ready'
              AND NOT EXISTS (SELECT 1 FROM media_embeddings me WHERE me.media_id = m.id)
              AND NOT EXISTS (
                  SELECT 1 FROM processing_jobs j
                  WHERE j.media_id = m.id AND j.job_type = 'ai_analyze' AND j.status IN ('queued', 'running')
              )
            "#,
        )
        .execute(pool)
        .await?
        .rows_affected()
    };
    Ok(affected)
}
