use mephotos_core::error::AppError;
use mephotos_core::models::{Album, MediaItem};
use serde::Serialize;
use sqlx::PgPool;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct AlbumWithCount {
    pub id: Uuid,
    pub user_id: Uuid,
    pub title: String,
    pub description: Option<String>,
    pub cover_media_id: Option<Uuid>,
    pub item_count: i64,
    pub created_at: chrono::DateTime<chrono::Utc>,
    pub updated_at: chrono::DateTime<chrono::Utc>,
}

pub async fn create_album(
    pool: &PgPool,
    user_id: Uuid,
    title: &str,
    description: Option<String>,
) -> Result<Album, AppError> {
    let album = sqlx::query_as::<_, Album>(
        r#"
        INSERT INTO albums (id, user_id, title, description)
        VALUES ($1, $2, $3, $4)
        RETURNING *
        "#,
    )
    .bind(Uuid::now_v7())
    .bind(user_id)
    .bind(title.trim())
    .bind(description)
    .fetch_one(pool)
    .await?;
    Ok(album)
}

/// Find an existing album by case-insensitive title for the user, or create one.
/// Returns `(album, created)`.
pub async fn find_or_create_album(
    pool: &PgPool,
    user_id: Uuid,
    title: &str,
) -> Result<(Album, bool), AppError> {
    let clean = title.trim();
    if let Some(existing) = sqlx::query_as::<_, Album>(
        r#"
        SELECT * FROM albums
        WHERE user_id = $1 AND LOWER(title) = LOWER($2)
        ORDER BY created_at ASC
        LIMIT 1
        "#,
    )
    .bind(user_id)
    .bind(clean)
    .fetch_optional(pool)
    .await?
    {
        return Ok((existing, false));
    }

    let created = create_album(pool, user_id, clean, None).await?;
    Ok((created, true))
}

pub async fn list_albums(pool: &PgPool, user_id: Uuid) -> Result<Vec<AlbumWithCount>, AppError> {
    let rows = sqlx::query_as::<_, AlbumWithCount>(
        r#"
        SELECT a.id, a.user_id, a.title, a.description, a.cover_media_id,
               a.created_at, a.updated_at,
               COUNT(ai.media_id) AS item_count
        FROM albums a
        LEFT JOIN album_items ai ON ai.album_id = a.id
        WHERE a.user_id = $1
        GROUP BY a.id
        ORDER BY a.updated_at DESC
        "#,
    )
    .bind(user_id)
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

pub async fn get_album(pool: &PgPool, user_id: Uuid, album_id: Uuid) -> Result<Album, AppError> {
    sqlx::query_as::<_, Album>("SELECT * FROM albums WHERE id = $1 AND user_id = $2")
        .bind(album_id)
        .bind(user_id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| AppError::NotFound("Album not found".to_string()))
}

pub async fn get_album_unchecked(pool: &PgPool, album_id: Uuid) -> Result<Album, AppError> {
    sqlx::query_as::<_, Album>("SELECT * FROM albums WHERE id = $1")
        .bind(album_id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| AppError::NotFound("Album not found".to_string()))
}

pub async fn delete_album(pool: &PgPool, user_id: Uuid, album_id: Uuid) -> Result<(), AppError> {
    let affected = sqlx::query("DELETE FROM albums WHERE id = $1 AND user_id = $2")
        .bind(album_id)
        .bind(user_id)
        .execute(pool)
        .await?
        .rows_affected();
    if affected == 0 {
        return Err(AppError::NotFound("Album not found".to_string()));
    }
    Ok(())
}

pub async fn add_items_to_album(
    pool: &PgPool,
    user_id: Uuid,
    album_id: Uuid,
    media_ids: &[Uuid],
) -> Result<usize, AppError> {
    let _ = get_album(pool, user_id, album_id).await?;
    let mut added = 0usize;
    for (idx, media_id) in media_ids.iter().enumerate() {
        let owns_media: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM media_items WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL)",
        )
        .bind(media_id)
        .bind(user_id)
        .fetch_one(pool)
        .await?;

        if owns_media {
            let res = sqlx::query(
                r#"
                INSERT INTO album_items (album_id, media_id, sort_order)
                VALUES ($1, $2, $3)
                ON CONFLICT (album_id, media_id) DO NOTHING
                "#,
            )
            .bind(album_id)
            .bind(media_id)
            .bind(idx as i32)
            .execute(pool)
            .await?;
            added += res.rows_affected() as usize;
        }
    }

    if let Some(first_id) = media_ids.first() {
        sqlx::query(
            r#"
            UPDATE albums
            SET cover_media_id = COALESCE(cover_media_id, $1), updated_at = NOW()
            WHERE id = $2
            "#,
        )
        .bind(first_id)
        .bind(album_id)
        .execute(pool)
        .await?;
    }

    Ok(added)
}

pub async fn remove_item_from_album(
    pool: &PgPool,
    user_id: Uuid,
    album_id: Uuid,
    media_id: Uuid,
) -> Result<(), AppError> {
    let _ = get_album(pool, user_id, album_id).await?;
    sqlx::query("DELETE FROM album_items WHERE album_id = $1 AND media_id = $2")
        .bind(album_id)
        .bind(media_id)
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn list_album_items(pool: &PgPool, album_id: Uuid) -> Result<Vec<MediaItem>, AppError> {
    let items = sqlx::query_as::<_, MediaItem>(
        r#"
        SELECT m.*
        FROM album_items ai
        JOIN media_items m ON m.id = ai.media_id
        WHERE ai.album_id = $1 AND m.deleted_at IS NULL
        ORDER BY ai.sort_order ASC, m.taken_at DESC
        "#,
    )
    .bind(album_id)
    .fetch_all(pool)
    .await?;
    Ok(items)
}
