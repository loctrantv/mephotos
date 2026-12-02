use chrono::{DateTime, Utc};
use mephotos_core::error::AppError;
use mephotos_core::models::{ShareLink, SharePrivacy, ShareTargetType};
use sqlx::PgPool;
use uuid::Uuid;

#[derive(Debug, Clone)]
pub struct CreateShareInput {
    pub user_id: Uuid,
    pub token: String,
    pub target_type: ShareTargetType,
    pub media_id: Option<Uuid>,
    pub album_id: Option<Uuid>,
    pub privacy: SharePrivacy,
    pub password_hash: Option<String>,
    pub expires_at: Option<DateTime<Utc>>,
    pub allow_download_original: bool,
    pub allow_download_resized: bool,
    pub show_camera_exif: bool,
    pub strip_gps: bool,
}

pub async fn create_share_link(
    pool: &PgPool,
    input: CreateShareInput,
) -> Result<ShareLink, AppError> {
    match input.target_type {
        ShareTargetType::Media => {
            let media_id = input
                .media_id
                .ok_or_else(|| AppError::BadRequest("media_id is required".to_string()))?;
            let owns: bool = sqlx::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM media_items WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL)",
            )
            .bind(media_id)
            .bind(input.user_id)
            .fetch_one(pool)
            .await?;
            if !owns {
                return Err(AppError::NotFound("Media item not found".to_string()));
            }
        }
        ShareTargetType::Album => {
            let album_id = input
                .album_id
                .ok_or_else(|| AppError::BadRequest("album_id is required".to_string()))?;
            let owns: bool = sqlx::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM albums WHERE id = $1 AND user_id = $2)",
            )
            .bind(album_id)
            .bind(input.user_id)
            .fetch_one(pool)
            .await?;
            if !owns {
                return Err(AppError::NotFound("Album not found".to_string()));
            }
        }
    }

    let link = sqlx::query_as::<_, ShareLink>(
        r#"
        INSERT INTO share_links (
            id, user_id, token, target_type, media_id, album_id,
            privacy, password_hash, expires_at,
            allow_download_original, allow_download_resized,
            show_camera_exif, strip_gps
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
        RETURNING *
        "#,
    )
    .bind(Uuid::now_v7())
    .bind(input.user_id)
    .bind(&input.token)
    .bind(input.target_type)
    .bind(input.media_id)
    .bind(input.album_id)
    .bind(input.privacy)
    .bind(input.password_hash)
    .bind(input.expires_at)
    .bind(input.allow_download_original)
    .bind(input.allow_download_resized)
    .bind(input.show_camera_exif)
    .bind(input.strip_gps)
    .fetch_one(pool)
    .await?;

    Ok(link)
}

pub async fn list_user_shares(pool: &PgPool, user_id: Uuid) -> Result<Vec<ShareLink>, AppError> {
    let rows = sqlx::query_as::<_, ShareLink>(
        "SELECT * FROM share_links WHERE user_id = $1 ORDER BY created_at DESC",
    )
    .bind(user_id)
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

pub async fn delete_share(pool: &PgPool, user_id: Uuid, share_id: Uuid) -> Result<(), AppError> {
    let affected = sqlx::query("DELETE FROM share_links WHERE id = $1 AND user_id = $2")
        .bind(share_id)
        .bind(user_id)
        .execute(pool)
        .await?
        .rows_affected();
    if affected == 0 {
        return Err(AppError::NotFound("Share link not found".to_string()));
    }
    Ok(())
}

pub async fn find_by_token(pool: &PgPool, token: &str) -> Result<Option<ShareLink>, AppError> {
    let link = sqlx::query_as::<_, ShareLink>("SELECT * FROM share_links WHERE token = $1")
        .bind(token)
        .fetch_optional(pool)
        .await?;
    Ok(link)
}

pub async fn increment_view_count(pool: &PgPool, share_id: Uuid) -> Result<(), AppError> {
    sqlx::query("UPDATE share_links SET view_count = view_count + 1 WHERE id = $1")
        .bind(share_id)
        .execute(pool)
        .await?;
    Ok(())
}
