use mephotos_core::error::AppError;
use mephotos_core::models::Tag;
use serde::Serialize;
use sqlx::PgPool;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct TagWithCount {
    pub id: i32,
    pub name: String,
    pub media_count: i64,
}

pub async fn list_tags(pool: &PgPool, user_id: Uuid) -> Result<Vec<TagWithCount>, AppError> {
    let rows = sqlx::query_as::<_, TagWithCount>(
        r#"
        SELECT t.id, t.name, COUNT(mt.media_id) AS media_count
        FROM tags t
        LEFT JOIN media_tags mt ON mt.tag_id = t.id
        WHERE t.user_id = $1
        GROUP BY t.id, t.name
        ORDER BY t.name ASC
        "#,
    )
    .bind(user_id)
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

pub async fn add_tag_to_media(
    pool: &PgPool,
    user_id: Uuid,
    media_id: Uuid,
    tag_name: &str,
) -> Result<Tag, AppError> {
    let normalized = tag_name.trim();
    if normalized.is_empty() {
        return Err(AppError::BadRequest("Tag name cannot be empty".to_string()));
    }

    let owns_media: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM media_items WHERE id = $1 AND user_id = $2)",
    )
    .bind(media_id)
    .bind(user_id)
    .fetch_one(pool)
    .await?;

    if !owns_media {
        return Err(AppError::NotFound("Media item not found".to_string()));
    }

    let tag = sqlx::query_as::<_, Tag>(
        r#"
        INSERT INTO tags (user_id, name)
        VALUES ($1, $2)
        ON CONFLICT (user_id, name) DO UPDATE SET name = EXCLUDED.name
        RETURNING *
        "#,
    )
    .bind(user_id)
    .bind(normalized)
    .fetch_one(pool)
    .await?;

    sqlx::query(
        r#"
        INSERT INTO media_tags (media_id, tag_id)
        VALUES ($1, $2)
        ON CONFLICT (media_id, tag_id) DO NOTHING
        "#,
    )
    .bind(media_id)
    .bind(tag.id)
    .execute(pool)
    .await?;

    Ok(tag)
}

pub async fn remove_tag_from_media(
    pool: &PgPool,
    user_id: Uuid,
    media_id: Uuid,
    tag_id: i32,
) -> Result<(), AppError> {
    sqlx::query(
        r#"
        DELETE FROM media_tags mt
        USING tags t
        WHERE mt.tag_id = t.id
          AND mt.media_id = $1
          AND mt.tag_id = $2
          AND t.user_id = $3
        "#,
    )
    .bind(media_id)
    .bind(tag_id)
    .bind(user_id)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn list_media_tags(pool: &PgPool, media_id: Uuid) -> Result<Vec<Tag>, AppError> {
    let rows = sqlx::query_as::<_, Tag>(
        r#"
        SELECT t.*
        FROM media_tags mt
        JOIN tags t ON t.id = mt.tag_id
        WHERE mt.media_id = $1
        ORDER BY t.name ASC
        "#,
    )
    .bind(media_id)
    .fetch_all(pool)
    .await?;
    Ok(rows)
}
