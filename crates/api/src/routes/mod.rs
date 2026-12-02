pub mod ai;
pub mod albums;
pub mod auth;
pub mod import;
pub mod media;
pub mod setup;
pub mod share;
pub mod tags;
pub mod upload;

use std::path::Path;

use axum::http::{HeaderValue, StatusCode, header};
use axum::routing::{any, get};
use axum::{Json, Router};
use serde_json::{Value, json};
use tower_http::services::{ServeDir, ServeFile};
use tower_http::set_header::SetResponseHeaderLayer;

use crate::state::AppState;

async fn health() -> Json<Value> {
    Json(json!({ "status": "ok" }))
}

async fn api_not_found() -> (StatusCode, Json<Value>) {
    (
        StatusCode::NOT_FOUND,
        Json(json!({ "error": "Endpoint not found" })),
    )
}

pub fn router(state: AppState) -> Router {
    let mut app = Router::new()
        .route("/api/v1/health", get(health))
        .merge(setup::routes())
        .merge(auth::routes())
        .merge(upload::routes())
        .merge(media::routes())
        .merge(albums::routes())
        .merge(tags::routes())
        .merge(share::routes())
        .merge(ai::routes())
        .merge(import::routes())
        .route("/api/{*path}", any(api_not_found))
        .with_state(state);

    // Serve bundled frontend SPA directly from mephotos-api (enables host Ubuntu Nginx without Docker nginx)
    let web_dir = Path::new("/app/web");
    if web_dir.is_dir() {
        let assets_service = ServeDir::new(web_dir.join("assets"));
        let spa_service = ServeDir::new(web_dir).fallback(ServeFile::new(web_dir.join("index.html")));

        app = app
            .nest_service(
                "/assets",
                tower::ServiceBuilder::new()
                    .layer(SetResponseHeaderLayer::if_not_present(
                        header::CACHE_CONTROL,
                        HeaderValue::from_static("public, max-age=31536000, immutable"),
                    ))
                    .service(assets_service),
            )
            .fallback_service(spa_service);
    }

    app
}
