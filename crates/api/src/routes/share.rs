use axum::body::Body;
use axum::extract::{Path, Query, State};
use axum::http::header::{ACCEPT, CONTENT_TYPE};
use axum::http::{HeaderMap, Response, StatusCode};
use axum::response::IntoResponse;
use axum::routing::{delete, get};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use mephotos_core::error::AppError;
use mephotos_core::models::{Album, MediaItem, ShareLink, SharePrivacy, ShareTargetType};
use mephotos_db::share_repo::{self, CreateShareInput};
use mephotos_db::{album_repo, media_repo, settings_repo};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::error::ApiResult;
use crate::middleware::auth::{AuthUser, hash_password, verify_password};
use crate::routes::media::serve_resolved_file;
use crate::state::AppState;

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/v1/shares", get(list_shares).post(create_share))
        .route("/api/v1/shares/{id}", delete(delete_share))
        .route("/api/v1/public/shares/{token}", get(get_public_share))
        .route(
            "/api/v1/public/shares/{token}/file",
            get(serve_public_share_file),
        )
        .route("/s/{token}", get(get_public_share_or_html))
        .route("/s/{token}/file", get(serve_public_share_file))
}

#[derive(Debug, Deserialize)]
struct CreateShareRequest {
    target_type: ShareTargetType,
    media_id: Option<Uuid>,
    album_id: Option<Uuid>,
    privacy: Option<SharePrivacy>,
    password: Option<String>,
    expires_at: Option<DateTime<Utc>>,
    allow_download_original: Option<bool>,
    allow_download_resized: Option<bool>,
    show_camera_exif: Option<bool>,
    strip_gps: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct PublicShareQuery {
    password: Option<String>,
    media_id: Option<Uuid>,
    variant: Option<String>,
    #[serde(default)]
    download: bool,
}

#[derive(Debug, Serialize)]
struct PublicShareResponse {
    token: String,
    target_type: ShareTargetType,
    privacy: SharePrivacy,
    allow_download_original: bool,
    allow_download_resized: bool,
    show_camera_exif: bool,
    strip_gps: bool,
    view_count: i64,
    expires_at: Option<DateTime<Utc>>,
    album: Option<Album>,
    items: Vec<MediaItem>,
}

async fn create_share(
    auth: AuthUser,
    State(state): State<AppState>,
    Json(req): Json<CreateShareRequest>,
) -> ApiResult<(StatusCode, Json<ShareLink>)> {
    let settings = settings_repo::get_settings(&state.pool).await?;
    let privacy = req.privacy.unwrap_or(SharePrivacy::Unlisted);

    let password_hash = if privacy == SharePrivacy::Protected {
        let pwd = req
            .password
            .as_deref()
            .filter(|s| !s.is_empty())
            .ok_or_else(|| {
                AppError::BadRequest("Password is required for protected share links".to_string())
            })?;
        Some(hash_password(pwd)?)
    } else {
        None
    };

    let token = nanoid::nanoid!(12);
    let link = share_repo::create_share_link(
        &state.pool,
        CreateShareInput {
            user_id: auth.id,
            token,
            target_type: req.target_type,
            media_id: req.media_id,
            album_id: req.album_id,
            privacy,
            password_hash,
            expires_at: req.expires_at,
            allow_download_original: req.allow_download_original.unwrap_or(false),
            allow_download_resized: req.allow_download_resized.unwrap_or(true),
            show_camera_exif: req.show_camera_exif.unwrap_or(true),
            strip_gps: req.strip_gps.unwrap_or(settings.default_strip_gps),
        },
    )
    .await?;

    Ok((StatusCode::CREATED, Json(link)))
}

async fn list_shares(
    auth: AuthUser,
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<ShareLink>>> {
    let shares = share_repo::list_user_shares(&state.pool, auth.id).await?;
    Ok(Json(shares))
}

async fn delete_share(
    auth: AuthUser,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> ApiResult<StatusCode> {
    share_repo::delete_share(&state.pool, auth.id, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

fn validate_share_access(
    link: &ShareLink,
    headers: &HeaderMap,
    query_pwd: Option<&str>,
) -> Result<(), AppError> {
    if let Some(exp) = link.expires_at
        && exp <= Utc::now()
    {
        return Err(AppError::NotFound("Share link has expired".to_string()));
    }

    if link.privacy == SharePrivacy::Protected {
        let supplied = query_pwd
            .filter(|s| !s.is_empty())
            .or_else(|| headers.get("x-share-password").and_then(|v| v.to_str().ok()));

        let Some(pwd) = supplied else {
            return Err(AppError::Unauthorized("Password required for this share link".to_string()));
        };

        let hash = link
            .password_hash
            .as_deref()
            .ok_or_else(|| AppError::Internal("Protected share missing password hash".to_string()))?;

        if !verify_password(pwd, hash)? {
            return Err(AppError::Unauthorized("Incorrect share password".to_string()));
        }
    }

    Ok(())
}

/// Apply Flickr-style privacy scrubbing (strip GPS and/or hide camera EXIF).
fn sanitize_shared_media(mut item: MediaItem, link: &ShareLink) -> MediaItem {
    if link.strip_gps {
        item.latitude = None;
        item.longitude = None;
        item.location_name = None;
        if let Some(serde_json::Value::Object(ref mut map)) = item.exif_raw {
            map.retain(|k, _| !k.to_lowercase().contains("gps"));
        }
    }

    if !link.show_camera_exif {
        item.camera_make = None;
        item.camera_model = None;
        item.lens_model = None;
        item.focal_length = None;
        item.aperture = None;
        item.shutter_speed = None;
        item.iso = None;
        item.exif_raw = None;
    }

    item
}

fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// Content-negotiated `/s/{token}` endpoint:
/// - Browsers & social link crawlers (`Accept: text/html`) receive the SPA HTML with OpenGraph tags.
/// - API/CLI clients (`Accept: application/json`) receive the JSON payload directly.
async fn get_public_share_or_html(
    State(state): State<AppState>,
    Path(token): Path<String>,
    headers: HeaderMap,
    Query(q): Query<PublicShareQuery>,
) -> ApiResult<Response<Body>> {
    let accept = headers
        .get(ACCEPT)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let wants_html = accept.contains("text/html") || accept.contains("application/xhtml+xml");

    if !wants_html {
        let json = get_public_share(State(state), Path(token), headers, Query(q)).await?;
        return Ok(json.into_response());
    }

    let settings = settings_repo::get_settings(&state.pool).await.ok();
    let site_name = settings
        .as_ref()
        .map(|s| s.site_name.clone())
        .unwrap_or_else(|| "mephotos".to_string());
    let base_url = settings
        .as_ref()
        .and_then(|s| s.public_base_url.clone())
        .unwrap_or_default()
        .trim_end_matches('/')
        .to_string();

    let mut og_title = site_name.clone();
    let mut og_desc = format!("Shared via {site_name}");
    let mut og_image: Option<String> = None;

    if let Ok(Some(link)) = share_repo::find_by_token(&state.pool, &token).await {
        let expired = link.expires_at.is_some_and(|exp| exp <= Utc::now());
        if !expired && link.privacy != SharePrivacy::Protected {
            match link.target_type {
                ShareTargetType::Media => {
                    if let Some(mid) = link.media_id
                        && let Ok(item) = media_repo::get_media_unchecked(&state.pool, mid).await
                    {
                        og_title = item.title.unwrap_or(item.original_filename);
                        if link.show_camera_exif {
                            let specs: Vec<String> = [
                                item.camera_model,
                                item.focal_length.map(|v| format!("{v:.0}mm")),
                                item.aperture.map(|v| format!("f/{v:.1}")),
                                item.shutter_speed,
                                item.iso.map(|v| format!("ISO {v}")),
                            ]
                            .into_iter()
                            .flatten()
                            .collect();
                            if !specs.is_empty() {
                                og_desc = specs.join(" · ");
                            }
                        }
                        og_image = Some(format!("{base_url}/s/{token}/file?variant=preview"));
                    }
                }
                ShareTargetType::Album => {
                    if let Some(aid) = link.album_id
                        && let Ok(album) = album_repo::get_album_unchecked(&state.pool, aid).await
                    {
                        og_title = album.title;
                        if let Some(desc) = album.description {
                            og_desc = desc;
                        }
                        og_image = Some(format!("{base_url}/s/{token}/file?variant=preview"));
                    }
                }
            }
        }
    }

    let mut og_tags = format!(
        r#"<meta property="og:type" content="website" />
<meta property="og:site_name" content="{}" />
<meta property="og:title" content="{}" />
<meta property="og:description" content="{}" />
<meta name="twitter:card" content="summary_large_image" />"#,
        html_escape(&site_name),
        html_escape(&og_title),
        html_escape(&og_desc),
    );
    if let Some(img) = og_image {
        og_tags.push_str(&format!(
            "\n<meta property=\"og:image\" content=\"{}\" />",
            html_escape(&img)
        ));
    }

    let template = tokio::fs::read_to_string("/app/web/index.html")
        .await
        .unwrap_or_else(|_| {
            "<!doctype html><html><head><meta charset=\"UTF-8\"><!-- OG_META --></head><body><div id=\"root\"></div></body></html>".to_string()
        });

    let html = if template.contains("<!-- OG_META -->") {
        template.replace("<!-- OG_META -->", &og_tags)
    } else {
        template.replacen("</head>", &format!("{og_tags}\n</head>"), 1)
    };

    let resp = Response::builder()
        .status(StatusCode::OK)
        .header(CONTENT_TYPE, "text/html; charset=utf-8")
        .body(Body::from(html))
        .map_err(|e| AppError::Internal(e.to_string()))?;
    Ok(resp)
}

async fn get_public_share(
    State(state): State<AppState>,
    Path(token): Path<String>,
    headers: HeaderMap,
    Query(q): Query<PublicShareQuery>,
) -> ApiResult<Json<PublicShareResponse>> {
    let link = share_repo::find_by_token(&state.pool, &token)
        .await?
        .ok_or_else(|| AppError::NotFound("Share link not found".to_string()))?;

    validate_share_access(&link, &headers, q.password.as_deref())?;
    let _ = share_repo::increment_view_count(&state.pool, link.id).await;

    let (album, raw_items) = match link.target_type {
        ShareTargetType::Media => {
            let media_id = link
                .media_id
                .ok_or_else(|| AppError::Internal("Invalid media share link".to_string()))?;
            let item = media_repo::get_media_unchecked(&state.pool, media_id).await?;
            if item.deleted_at.is_some() {
                return Err(AppError::NotFound("Shared media is no longer available".to_string()).into());
            }
            (None, vec![item])
        }
        ShareTargetType::Album => {
            let album_id = link
                .album_id
                .ok_or_else(|| AppError::Internal("Invalid album share link".to_string()))?;
            let album = album_repo::get_album_unchecked(&state.pool, album_id).await?;
            let items = album_repo::list_album_items(&state.pool, album_id).await?;
            (Some(album), items)
        }
    };

    let items = raw_items
        .into_iter()
        .map(|item| sanitize_shared_media(item, &link))
        .collect();

    Ok(Json(PublicShareResponse {
        token: link.token,
        target_type: link.target_type,
        privacy: link.privacy,
        allow_download_original: link.allow_download_original,
        allow_download_resized: link.allow_download_resized,
        show_camera_exif: link.show_camera_exif,
        strip_gps: link.strip_gps,
        view_count: link.view_count + 1,
        expires_at: link.expires_at,
        album,
        items,
    }))
}

async fn serve_public_share_file(
    State(state): State<AppState>,
    Path(token): Path<String>,
    headers: HeaderMap,
    Query(q): Query<PublicShareQuery>,
) -> ApiResult<Response<Body>> {
    let link = share_repo::find_by_token(&state.pool, &token)
        .await?
        .ok_or_else(|| AppError::NotFound("Share link not found".to_string()))?;

    validate_share_access(&link, &headers, q.password.as_deref())?;

    let requested = q.variant.as_deref().unwrap_or("preview");
    if requested == "original" && !link.allow_download_original {
        return Err(AppError::Forbidden(
            "Original file download is disabled for this share link".to_string(),
        )
        .into());
    }
    if q.download && requested != "original" && !link.allow_download_resized {
        return Err(AppError::Forbidden(
            "Resized download is disabled for this share link".to_string(),
        )
        .into());
    }

    let media = match link.target_type {
        ShareTargetType::Media => {
            let media_id = link
                .media_id
                .ok_or_else(|| AppError::Internal("Invalid media share".to_string()))?;
            media_repo::get_media_unchecked(&state.pool, media_id).await?
        }
        ShareTargetType::Album => {
            let album_id = link
                .album_id
                .ok_or_else(|| AppError::Internal("Invalid album share".to_string()))?;
            let items = album_repo::list_album_items(&state.pool, album_id).await?;
            if let Some(req_id) = q.media_id {
                items
                    .into_iter()
                    .find(|i| i.id == req_id)
                    .ok_or_else(|| AppError::NotFound("Media not in shared album".to_string()))?
            } else {
                items
                    .into_iter()
                    .next()
                    .ok_or_else(|| AppError::NotFound("Shared album is empty".to_string()))?
            }
        }
    };

    let variants = media_repo::get_variants(&state.pool, media.id).await?;
    serve_resolved_file(&state, &media, &variants, requested, q.download).await
}
