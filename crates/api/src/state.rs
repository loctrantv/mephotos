use std::sync::Arc;

use mephotos_core::AppConfig;
use mephotos_ml::MlEngine;
use mephotos_storage::LocalStorage;
use sqlx::PgPool;

#[derive(Clone)]
pub struct AppState {
    pub pool: PgPool,
    pub storage: Arc<LocalStorage>,
    pub ml: Option<Arc<MlEngine>>,
    pub config: AppConfig,
    pub jwt_secret: Arc<String>,
    pub http: reqwest::Client,
}
