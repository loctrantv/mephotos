use chrono::{DateTime, Utc};
use mephotos_core::error::AppError;
use mephotos_core::models::{
    ExtractedExif, MediaItem, MediaStatus, MediaVariant, StorageObject, TimeBucket, TimelineCursor,
    VariantType,
};
use sqlx::{PgPool, Postgres, QueryBuilder};
use uuid::Uuid;

#[derive(Debug, Clone)]
pub struct CommitUploadInput {
    pub user_id: Uuid,
    pub blake3_hash: String,
    pub size_bytes: i64,
    pub mime_type: String,
    pub storage_key: String,
    pub original_filename: String,
    pub title: Option<String>,
    pub taken_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Default)]
pub struct TimelineFilter {
    pub cursor: Option<TimelineCursor>,
    pub limit: i64,
    pub is_favorite: Option<bool>,
    pub camera_model: Option<String>,
    pub lens_model: Option<String>,
    pub tag_name: Option<String>,
    pub archived: bool,
    pub trashed: bool,
}

#[derive(Debug, Clone, Default)]
pub struct UpdateMediaInput {
    pub title: Option<String>,
    pub description: Option<String>,
    pub is_favorite: Option<bool>,
    pub is_archived: Option<bool>,
}

#[derive(Debug, Clone)]
pub struct NewVariantRecord {
    pub variant_type: VariantType,
    pub storage_key: String,
    pub mime_type: String,
    pub width: i32,
    pub height: i32,
    pub size_bytes: i64,
}

#[derive(Debug, Clone)]
pub struct PurgeResult {
    pub deleted_media_id: Uuid,
    pub orphaned_storage_keys: Vec<String>,
}

#[derive(Debug, Clone, serde::Serialize, sqlx::FromRow)]
pub struct FilterCount {
    pub name: String,
    pub count: i64,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct MediaFilters {
    pub cameras: Vec<FilterCount>,
    pub lenses: Vec<FilterCount>,
}

pub async fn get_media_filters(pool: &PgPool, user_id: Uuid) -> Result<MediaFilters, AppError> {
    let cameras = sqlx::query_as::<_, FilterCount>(
        r#"
        SELECT camera_model AS name, COUNT(*) AS count
        FROM media_items
        WHERE user_id = $1 AND deleted_at IS NULL AND camera_model IS NOT NULL AND camera_model <> ''
        GROUP BY camera_model
        ORDER BY count DESC, camera_model ASC
        LIMIT 50
        "#,
    )
    .bind(user_id)
    .fetch_all(pool)
    .await?;

    let lenses = sqlx::query_as::<_, FilterCount>(
        r#"
        SELECT lens_model AS name, COUNT(*) AS count
        FROM media_items
        WHERE user_id = $1 AND deleted_at IS NULL AND lens_model IS NOT NULL AND lens_model <> ''
        GROUP BY lens_model
        ORDER BY count DESC, lens_model ASC
        LIMIT 50
        "#,
    )
    .bind(user_id)
    .fetch_all(pool)
    .await?;

    Ok(MediaFilters { cameras, lenses })
}

pub async fn check_existing_hashes(
    pool: &PgPool,
    hashes: &[String],
) -> Result<Vec<StorageObject>, AppError> {
    if hashes.is_empty() {
        return Ok(Vec::new());
    }
    let rows = sqlx::query_as::<_, StorageObject>(
        r#"
        SELECT blake3_hash, size_bytes, mime_type, storage_key, ref_count, created_at
        FROM storage_objects
        WHERE blake3_hash = ANY($1)
        "#,
    )
    .bind(hashes)
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

/// Atomic upload commit: checks user quota, upserts CAS object (`ref_count + 1`),
/// creates `media_items` (UUIDv7), updates `users.storage_used`, and enqueues `process_media`.
pub async fn commit_upload_tx(
    pool: &PgPool,
    input: CommitUploadInput,
) -> Result<MediaItem, AppError> {
    let mut tx = pool.begin().await?;

    let (quota, used): (i64, i64) =
        sqlx::query_as("SELECT storage_quota, storage_used FROM users WHERE id = $1 FOR UPDATE")
            .bind(input.user_id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| AppError::NotFound("User not found".to_string()))?;

    if used + input.size_bytes > quota {
        return Err(AppError::QuotaExceeded);
    }

    sqlx::query(
        r#"
        INSERT INTO storage_objects (blake3_hash, size_bytes, mime_type, storage_key, ref_count)
        VALUES ($1, $2, $3, $4, 1)
        ON CONFLICT (blake3_hash)
        DO UPDATE SET ref_count = storage_objects.ref_count + 1
        "#,
    )
    .bind(&input.blake3_hash)
    .bind(input.size_bytes)
    .bind(&input.mime_type)
    .bind(&input.storage_key)
    .execute(&mut *tx)
    .await?;

    let media_id = Uuid::now_v7();
    let taken_at = input.taken_at.unwrap_or_else(Utc::now);

    let media = sqlx::query_as::<_, MediaItem>(
        r#"
        INSERT INTO media_items (
            id, user_id, object_hash, original_filename, title, status, taken_at
        )
        VALUES ($1, $2, $3, $4, $5, 'pending', $6)
        RETURNING *
        "#,
    )
    .bind(media_id)
    .bind(input.user_id)
    .bind(&input.blake3_hash)
    .bind(&input.original_filename)
    .bind(&input.title)
    .bind(taken_at)
    .fetch_one(&mut *tx)
    .await?;

    sqlx::query(
        r#"
        UPDATE users
        SET storage_used = storage_used + $1, updated_at = NOW()
        WHERE id = $2
        "#,
    )
    .bind(input.size_bytes)
    .bind(input.user_id)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        r#"
        INSERT INTO processing_jobs (media_id, job_type, status, priority)
        VALUES ($1, 'process_media', 'queued', 0)
        "#,
    )
    .bind(media_id)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(media)
}

#[derive(Debug, Clone)]
pub struct CommitImportedMediaInput {
    pub user_id: Uuid,
    pub blake3_hash: String,
    pub size_bytes: i64,
    pub mime_type: String,
    pub storage_key: String,
    pub original_filename: String,
    pub title: Option<String>,
    pub description: Option<String>,
    pub taken_at: Option<DateTime<Utc>>,
    pub latitude: Option<f64>,
    pub longitude: Option<f64>,
    pub is_favorite: bool,
}

pub enum ImportCommitOutcome {
    Created(MediaItem),
    Duplicate(Uuid),
}

/// Atomic import commit with per-user deduplication (by BLAKE3 hash).
/// If the user already owns a non-deleted media item with the same `blake3_hash`,
/// returns `Duplicate(existing_media_id)` without creating a duplicate row or consuming quota.
/// Still enriches missing metadata (favorite/description/GPS) when newly supplied.
pub async fn commit_imported_media_tx(
    pool: &PgPool,
    input: CommitImportedMediaInput,
) -> Result<ImportCommitOutcome, AppError> {
    let mut tx = pool.begin().await?;

    let existing_id: Option<Uuid> = sqlx::query_scalar(
        r#"
        SELECT id FROM media_items
        WHERE user_id = $1 AND object_hash = $2 AND deleted_at IS NULL
        LIMIT 1
        "#,
    )
    .bind(input.user_id)
    .bind(&input.blake3_hash)
    .fetch_optional(&mut *tx)
    .await?;

    if let Some(media_id) = existing_id {
        if input.is_favorite || input.description.is_some() || input.latitude.is_some() {
            sqlx::query(
                r#"
                UPDATE media_items
                SET is_favorite = is_favorite OR $1,
                    description = COALESCE(NULLIF(description, ''), $2),
                    latitude = COALESCE(latitude, $3),
                    longitude = COALESCE(longitude, $4),
                    updated_at = NOW()
                WHERE id = $5
                "#,
            )
            .bind(input.is_favorite)
            .bind(&input.description)
            .bind(input.latitude)
            .bind(input.longitude)
            .bind(media_id)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        return Ok(ImportCommitOutcome::Duplicate(media_id));
    }

    let (quota, used): (i64, i64) =
        sqlx::query_as("SELECT storage_quota, storage_used FROM users WHERE id = $1 FOR UPDATE")
            .bind(input.user_id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| AppError::NotFound("User not found".to_string()))?;

    if used + input.size_bytes > quota {
        return Err(AppError::QuotaExceeded);
    }

    sqlx::query(
        r#"
        INSERT INTO storage_objects (blake3_hash, size_bytes, mime_type, storage_key, ref_count)
        VALUES ($1, $2, $3, $4, 1)
        ON CONFLICT (blake3_hash)
        DO UPDATE SET ref_count = storage_objects.ref_count + 1
        "#,
    )
    .bind(&input.blake3_hash)
    .bind(input.size_bytes)
    .bind(&input.mime_type)
    .bind(&input.storage_key)
    .execute(&mut *tx)
    .await?;

    let media_id = Uuid::now_v7();
    let taken_at = input.taken_at.unwrap_or_else(Utc::now);

    let media = sqlx::query_as::<_, MediaItem>(
        r#"
        INSERT INTO media_items (
            id, user_id, object_hash, original_filename, title, description,
            status, taken_at, latitude, longitude, is_favorite
        )
        VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7, $8, $9, $10)
        RETURNING *
        "#,
    )
    .bind(media_id)
    .bind(input.user_id)
    .bind(&input.blake3_hash)
    .bind(&input.original_filename)
    .bind(&input.title)
    .bind(&input.description)
    .bind(taken_at)
    .bind(input.latitude)
    .bind(input.longitude)
    .bind(input.is_favorite)
    .fetch_one(&mut *tx)
    .await?;

    sqlx::query(
        r#"
        UPDATE users
        SET storage_used = storage_used + $1, updated_at = NOW()
        WHERE id = $2
        "#,
    )
    .bind(input.size_bytes)
    .bind(input.user_id)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        r#"
        INSERT INTO processing_jobs (media_id, job_type, status, priority)
        VALUES ($1, 'process_media', 'queued', 0)
        "#,
    )
    .bind(media_id)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(ImportCommitOutcome::Created(media))
}

/// Create a deduplicated `media_items` entry when the `blake3_hash` already exists in `storage_objects`.
pub async fn commit_dedup_tx(
    pool: &PgPool,
    user_id: Uuid,
    blake3_hash: &str,
    original_filename: &str,
    title: Option<String>,
) -> Result<Option<MediaItem>, AppError> {
    let mut tx = pool.begin().await?;

    let obj = sqlx::query_as::<_, StorageObject>(
        "SELECT * FROM storage_objects WHERE blake3_hash = $1 FOR UPDATE",
    )
    .bind(blake3_hash)
    .fetch_optional(&mut *tx)
    .await?;

    let Some(obj) = obj else {
        return Ok(None);
    };

    let (quota, used): (i64, i64) =
        sqlx::query_as("SELECT storage_quota, storage_used FROM users WHERE id = $1 FOR UPDATE")
            .bind(user_id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| AppError::NotFound("User not found".to_string()))?;

    if used + obj.size_bytes > quota {
        return Err(AppError::QuotaExceeded);
    }

    sqlx::query("UPDATE storage_objects SET ref_count = ref_count + 1 WHERE blake3_hash = $1")
        .bind(blake3_hash)
        .execute(&mut *tx)
        .await?;

    let media_id = Uuid::now_v7();
    let media = sqlx::query_as::<_, MediaItem>(
        r#"
        INSERT INTO media_items (
            id, user_id, object_hash, original_filename, title, status
        )
        VALUES ($1, $2, $3, $4, $5, 'pending')
        RETURNING *
        "#,
    )
    .bind(media_id)
    .bind(user_id)
    .bind(blake3_hash)
    .bind(original_filename)
    .bind(title)
    .fetch_one(&mut *tx)
    .await?;

    sqlx::query(
        r#"
        UPDATE users
        SET storage_used = storage_used + $1, updated_at = NOW()
        WHERE id = $2
        "#,
    )
    .bind(obj.size_bytes)
    .bind(user_id)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        r#"
        INSERT INTO processing_jobs (media_id, job_type, status, priority)
        VALUES ($1, 'process_media', 'queued', 0)
        "#,
    )
    .bind(media_id)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(Some(media))
}

/// Keyset-paginated timeline query using `(taken_at DESC, id DESC)`.
pub async fn get_timeline(
    pool: &PgPool,
    user_id: Uuid,
    filter: TimelineFilter,
) -> Result<(Vec<MediaItem>, Option<String>), AppError> {
    let limit = filter.limit.clamp(1, 200);

    let mut qb: QueryBuilder<Postgres> =
        QueryBuilder::new("SELECT m.* FROM media_items m WHERE m.user_id = ");
    qb.push_bind(user_id);

    if filter.trashed {
        qb.push(" AND m.deleted_at IS NOT NULL");
    } else {
        qb.push(" AND m.deleted_at IS NULL AND m.is_archived = ");
        qb.push_bind(filter.archived);
    }

    if let Some(fav) = filter.is_favorite {
        qb.push(" AND m.is_favorite = ");
        qb.push_bind(fav);
    }

    if let Some(ref cam) = filter.camera_model {
        qb.push(" AND m.camera_model = ");
        qb.push_bind(cam);
    }

    if let Some(ref lens) = filter.lens_model {
        qb.push(" AND m.lens_model = ");
        qb.push_bind(lens);
    }

    if let Some(ref tag) = filter.tag_name {
        qb.push(
            " AND EXISTS (SELECT 1 FROM media_tags mt JOIN tags t ON t.id = mt.tag_id WHERE mt.media_id = m.id AND t.user_id = ",
        );
        qb.push_bind(user_id);
        qb.push(" AND LOWER(t.name) = LOWER(");
        qb.push_bind(tag);
        qb.push("))");
    }

    if let Some(ref cursor) = filter.cursor {
        qb.push(" AND (m.taken_at, m.id) < (");
        qb.push_bind(cursor.taken_at);
        qb.push(", ");
        qb.push_bind(cursor.id);
        qb.push(")");
    }

    qb.push(" ORDER BY m.taken_at DESC, m.id DESC LIMIT ");
    qb.push_bind(limit + 1);

    let mut rows = qb.build_query_as::<MediaItem>().fetch_all(pool).await?;
    let has_more = rows.len() as i64 > limit;
    if has_more {
        rows.truncate(limit as usize);
    }

    let next_cursor = if has_more {
        rows.last()
            .map(|item| {
                TimelineCursor {
                    taken_at: item.taken_at,
                    id: item.id,
                }
                .encode()
            })
            .transpose()?
    } else {
        None
    };

    Ok((rows, next_cursor))
}

pub async fn get_time_buckets(pool: &PgPool, user_id: Uuid) -> Result<Vec<TimeBucket>, AppError> {
    let rows = sqlx::query_as::<_, TimeBucket>(
        r#"
        SELECT TO_CHAR(taken_at AT TIME ZONE 'UTC', 'YYYY-MM') AS year_month,
               COUNT(*) AS count
        FROM media_items
        WHERE user_id = $1 AND deleted_at IS NULL AND is_archived = FALSE
        GROUP BY 1
        ORDER BY 1 DESC
        "#,
    )
    .bind(user_id)
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

pub async fn get_media_by_id(
    pool: &PgPool,
    user_id: Uuid,
    media_id: Uuid,
) -> Result<(MediaItem, Vec<MediaVariant>), AppError> {
    let item = sqlx::query_as::<_, MediaItem>(
        "SELECT * FROM media_items WHERE id = $1 AND user_id = $2",
    )
    .bind(media_id)
    .bind(user_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::NotFound("Media item not found".to_string()))?;

    let variants = get_variants(pool, media_id).await?;
    Ok((item, variants))
}

pub async fn get_media_unchecked(pool: &PgPool, media_id: Uuid) -> Result<MediaItem, AppError> {
    sqlx::query_as::<_, MediaItem>("SELECT * FROM media_items WHERE id = $1")
        .bind(media_id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| AppError::NotFound("Media item not found".to_string()))
}

pub async fn get_variants(pool: &PgPool, media_id: Uuid) -> Result<Vec<MediaVariant>, AppError> {
    let rows = sqlx::query_as::<_, MediaVariant>(
        "SELECT * FROM media_variants WHERE media_id = $1 ORDER BY variant_type",
    )
    .bind(media_id)
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

pub async fn get_storage_object(
    pool: &PgPool,
    blake3_hash: &str,
) -> Result<StorageObject, AppError> {
    sqlx::query_as::<_, StorageObject>("SELECT * FROM storage_objects WHERE blake3_hash = $1")
        .bind(blake3_hash)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| AppError::NotFound("Storage object not found".to_string()))
}

pub async fn update_media(
    pool: &PgPool,
    user_id: Uuid,
    media_id: Uuid,
    input: UpdateMediaInput,
) -> Result<MediaItem, AppError> {
    sqlx::query_as::<_, MediaItem>(
        r#"
        UPDATE media_items
        SET title = COALESCE($1, title),
            description = COALESCE($2, description),
            is_favorite = COALESCE($3, is_favorite),
            is_archived = COALESCE($4, is_archived),
            updated_at = NOW()
        WHERE id = $5 AND user_id = $6 AND deleted_at IS NULL
        RETURNING *
        "#,
    )
    .bind(input.title)
    .bind(input.description)
    .bind(input.is_favorite)
    .bind(input.is_archived)
    .bind(media_id)
    .bind(user_id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::NotFound("Media item not found".to_string()))
}

pub async fn soft_delete_media(
    pool: &PgPool,
    user_id: Uuid,
    media_id: Uuid,
) -> Result<(), AppError> {
    let affected = sqlx::query(
        r#"
        UPDATE media_items
        SET deleted_at = NOW(), updated_at = NOW()
        WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL
        "#,
    )
    .bind(media_id)
    .bind(user_id)
    .execute(pool)
    .await?
    .rows_affected();

    if affected == 0 {
        return Err(AppError::NotFound("Media item not found".to_string()));
    }
    Ok(())
}

pub async fn restore_media(pool: &PgPool, user_id: Uuid, media_id: Uuid) -> Result<(), AppError> {
    let affected = sqlx::query(
        r#"
        UPDATE media_items
        SET deleted_at = NULL, updated_at = NOW()
        WHERE id = $1 AND user_id = $2 AND deleted_at IS NOT NULL
        "#,
    )
    .bind(media_id)
    .bind(user_id)
    .execute(pool)
    .await?
    .rows_affected();

    if affected == 0 {
        return Err(AppError::NotFound("Trashed media item not found".to_string()));
    }
    Ok(())
}

/// Permanently delete a media item, decrement `ref_count` and user's `storage_used`,
/// and return physical keys that are safe to delete when `ref_count == 0`.
pub async fn purge_media_tx(
    pool: &PgPool,
    user_id: Uuid,
    media_id: Uuid,
) -> Result<PurgeResult, AppError> {
    let mut tx = pool.begin().await?;

    let item = sqlx::query_as::<_, MediaItem>(
        "SELECT * FROM media_items WHERE id = $1 AND user_id = $2 FOR UPDATE",
    )
    .bind(media_id)
    .bind(user_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::NotFound("Media item not found".to_string()))?;

    let variant_keys: Vec<String> =
        sqlx::query_scalar("SELECT storage_key FROM media_variants WHERE media_id = $1")
            .bind(media_id)
            .fetch_all(&mut *tx)
            .await?;

    let obj = sqlx::query_as::<_, StorageObject>(
        "SELECT * FROM storage_objects WHERE blake3_hash = $1 FOR UPDATE",
    )
    .bind(&item.object_hash)
    .fetch_one(&mut *tx)
    .await?;

    sqlx::query("DELETE FROM media_items WHERE id = $1")
        .bind(media_id)
        .execute(&mut *tx)
        .await?;

    sqlx::query(
        r#"
        UPDATE users
        SET storage_used = GREATEST(0, storage_used - $1), updated_at = NOW()
        WHERE id = $2
        "#,
    )
    .bind(obj.size_bytes)
    .bind(user_id)
    .execute(&mut *tx)
    .await?;

    let mut orphaned_storage_keys = Vec::new();
    if obj.ref_count <= 1 {
        sqlx::query("DELETE FROM storage_objects WHERE blake3_hash = $1")
            .bind(&obj.blake3_hash)
            .execute(&mut *tx)
            .await?;
        orphaned_storage_keys.push(obj.storage_key);
        orphaned_storage_keys.extend(variant_keys);
    } else {
        sqlx::query("UPDATE storage_objects SET ref_count = ref_count - 1 WHERE blake3_hash = $1")
            .bind(&obj.blake3_hash)
            .execute(&mut *tx)
            .await?;
    }

    tx.commit().await?;
    Ok(PurgeResult {
        deleted_media_id: media_id,
        orphaned_storage_keys,
    })
}

pub async fn set_media_status(
    pool: &PgPool,
    media_id: Uuid,
    status: MediaStatus,
) -> Result<(), AppError> {
    sqlx::query("UPDATE media_items SET status = $1, updated_at = NOW() WHERE id = $2")
        .bind(status)
        .bind(media_id)
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn save_processed_media_tx(
    pool: &PgPool,
    media_id: Uuid,
    width: i32,
    height: i32,
    duration_ms: Option<i32>,
    thumbhash: &[u8],
    exif: &ExtractedExif,
    variants: &[NewVariantRecord],
) -> Result<(), AppError> {
    let mut tx = pool.begin().await?;

    sqlx::query(
        r#"
        UPDATE media_items
        SET status = 'ready',
            width = $1,
            height = $2,
            duration_ms = $3,
            thumbhash = $4,
            taken_at = COALESCE($5, taken_at),
            latitude = COALESCE($6, latitude),
            longitude = COALESCE($7, longitude),
            camera_make = $8,
            camera_model = $9,
            lens_model = $10,
            focal_length = $11,
            aperture = $12,
            shutter_speed = $13,
            iso = $14,
            exif_raw = $15,
            updated_at = NOW()
        WHERE id = $16
        "#,
    )
    .bind(width)
    .bind(height)
    .bind(duration_ms)
    .bind(thumbhash)
    .bind(exif.taken_at)
    .bind(exif.latitude)
    .bind(exif.longitude)
    .bind(&exif.camera_make)
    .bind(&exif.camera_model)
    .bind(&exif.lens_model)
    .bind(exif.focal_length)
    .bind(exif.aperture)
    .bind(&exif.shutter_speed)
    .bind(exif.iso)
    .bind(&exif.exif_raw)
    .bind(media_id)
    .execute(&mut *tx)
    .await?;

    for v in variants {
        sqlx::query(
            r#"
            INSERT INTO media_variants (id, media_id, variant_type, storage_key, mime_type, width, height, size_bytes)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
            ON CONFLICT (media_id, variant_type)
            DO UPDATE SET
                storage_key = EXCLUDED.storage_key,
                mime_type = EXCLUDED.mime_type,
                width = EXCLUDED.width,
                height = EXCLUDED.height,
                size_bytes = EXCLUDED.size_bytes
            "#,
        )
        .bind(Uuid::now_v7())
        .bind(media_id)
        .bind(v.variant_type)
        .bind(&v.storage_key)
        .bind(&v.mime_type)
        .bind(v.width)
        .bind(v.height)
        .bind(v.size_bytes)
        .execute(&mut *tx)
        .await?;
    }

    tx.commit().await?;
    Ok(())
}
