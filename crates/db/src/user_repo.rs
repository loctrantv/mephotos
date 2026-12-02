use mephotos_core::error::AppError;
use mephotos_core::models::User;
use sqlx::PgPool;
use uuid::Uuid;

pub async fn create_user(
    pool: &PgPool,
    username: &str,
    email: &str,
    password_hash: &str,
    role: &str,
    storage_quota: i64,
) -> Result<User, AppError> {
    let id = Uuid::now_v7();
    sqlx::query_as::<_, User>(
        r#"
        INSERT INTO users (id, username, email, password_hash, role, storage_quota)
        VALUES ($1, $2, $3, $4, $5, $6)
        RETURNING *
        "#,
    )
    .bind(id)
    .bind(username.trim())
    .bind(email.trim().to_lowercase())
    .bind(password_hash)
    .bind(role)
    .bind(storage_quota)
    .fetch_one(pool)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db_err) if db_err.code().as_deref() == Some("23505") => {
            AppError::Conflict("Username or email already exists".to_string())
        }
        _ => AppError::Database(e),
    })
}

pub async fn find_by_identifier(pool: &PgPool, identifier: &str) -> Result<Option<User>, AppError> {
    let trimmed = identifier.trim();
    let lower = trimmed.to_lowercase();
    let user = sqlx::query_as::<_, User>(
        r#"
        SELECT * FROM users
        WHERE LOWER(email) = $1 OR username = $2
        LIMIT 1
        "#,
    )
    .bind(&lower)
    .bind(trimmed)
    .fetch_optional(pool)
    .await?;
    Ok(user)
}

pub async fn find_by_id(pool: &PgPool, id: Uuid) -> Result<Option<User>, AppError> {
    let user = sqlx::query_as::<_, User>("SELECT * FROM users WHERE id = $1")
        .bind(id)
        .fetch_optional(pool)
        .await?;
    Ok(user)
}

pub async fn count_users(pool: &PgPool) -> Result<i64, AppError> {
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users")
        .fetch_one(pool)
        .await?;
    Ok(count)
}
