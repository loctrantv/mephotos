use std::path::{Component, Path, PathBuf};

use axum::extract::{DefaultBodyLimit, Multipart, Path as AxumPath, Query, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{Html, IntoResponse};
use axum::routing::{delete, get, post, put};
use axum::{Json, Router};
use chrono::{Duration, Utc};
use jsonwebtoken::{DecodingKey, EncodingKey, Header, Validation, decode, encode};
use mephotos_core::error::AppError;
use mephotos_db::import_repo::{self, CreateImportSessionInput, ImportSession};
use mephotos_db::settings_repo;
use serde::{Deserialize, Serialize};
use tokio::io::AsyncWriteExt;
use url::Url;
use uuid::Uuid;
use walkdir::WalkDir;

use crate::error::ApiResult;
use crate::middleware::auth::{AdminUser, AuthUser};
use crate::state::AppState;

const GOOGLE_AUTH_ENDPOINT: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_ENDPOINT: &str = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO_ENDPOINT: &str = "https://www.googleapis.com/oauth2/v2/userinfo";
const PICKER_SESSIONS_ENDPOINT: &str = "https://photospicker.googleapis.com/v1/sessions";
const GOOGLE_OAUTH_SCOPE: &str =
    "https://www.googleapis.com/auth/photospicker.mediaitems.readonly openid email";

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/v1/import/sessions", get(list_sessions))
        .route("/api/v1/import/sessions/{id}", delete(delete_session))
        .route(
            "/api/v1/import/takeout/upload",
            post(upload_takeout_zip).layer(DefaultBodyLimit::max(4 * 1024 * 1024 * 1024)),
        )
        .route(
            "/api/v1/import/server-folder/scan",
            get(scan_server_folder),
        )
        .route(
            "/api/v1/import/server-folder/start",
            post(start_server_folder_import),
        )
        .route("/api/v1/import/google/status", get(google_status))
        .route("/api/v1/import/google/config", put(save_google_config))
        .route("/api/v1/import/google/auth-url", post(create_google_auth_url))
        .route("/api/v1/import/google/callback", get(google_oauth_callback))
        .route(
            "/api/v1/import/google/disconnect",
            delete(disconnect_google),
        )
        .route(
            "/api/v1/import/google/picker/session",
            post(create_picker_session),
        )
        .route(
            "/api/v1/import/google/picker/session/{picker_session_id}",
            get(get_picker_session_status),
        )
        .route(
            "/api/v1/import/google/picker/session/{picker_session_id}/sync",
            post(start_picker_sync),
        )
}

#[derive(Debug, Serialize)]
struct ServerFolderEntry {
    name: String,
    kind: String, // "zip" | "folder"
    size_bytes: u64,
    item_count: usize,
}

#[derive(Debug, Serialize)]
struct ServerFolderScanResponse {
    import_dir: String,
    exists: bool,
    loose_media_count: usize,
    entries: Vec<ServerFolderEntry>,
}

#[derive(Debug, Deserialize)]
struct StartServerFolderRequest {
    target: Option<String>,
    #[serde(default = "default_true")]
    create_albums: bool,
    #[serde(default = "default_true")]
    preserve_favorites: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Serialize)]
struct GoogleStatusResponse {
    oauth_configured: bool,
    client_id: String,
    has_client_secret: bool,
    connected: bool,
    google_email: Option<String>,
    redirect_uri: String,
}

#[derive(Debug, Deserialize)]
struct SaveGoogleConfigRequest {
    client_id: String,
    client_secret: Option<String>,
}

#[derive(Debug, Serialize)]
struct GoogleAuthUrlResponse {
    auth_url: String,
    redirect_uri: String,
}

#[derive(Debug, Serialize, Deserialize)]
struct GoogleOAuthStateClaims {
    sub: String,
    purpose: String,
    redirect_uri: String,
    exp: usize,
}

#[derive(Debug, Deserialize)]
struct GoogleCallbackQuery {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GoogleTokenExchangeResponse {
    access_token: String,
    #[serde(default = "default_expires_in")]
    expires_in: i64,
    #[serde(default)]
    refresh_token: Option<String>,
    #[serde(default)]
    scope: Option<String>,
}

fn default_expires_in() -> i64 {
    3600
}

#[derive(Debug, Deserialize)]
struct GoogleUserInfo {
    email: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GooglePickerSessionApiResponse {
    id: String,
    #[serde(default)]
    picker_uri: Option<String>,
    #[serde(default)]
    media_items_set: bool,
}

#[derive(Debug, Serialize)]
struct PickerSessionResponse {
    session_id: String,
    picker_uri: String,
    media_items_set: bool,
}

#[derive(Debug, Serialize)]
struct PickerSessionStatusResponse {
    session_id: String,
    media_items_set: bool,
}

async fn list_sessions(
    auth: AuthUser,
    State(state): State<AppState>,
) -> ApiResult<Json<Vec<ImportSession>>> {
    let sessions = import_repo::list_import_sessions(&state.pool, auth.id, 30).await?;
    Ok(Json(sessions))
}

async fn delete_session(
    auth: AuthUser,
    State(state): State<AppState>,
    AxumPath(id): AxumPath<Uuid>,
) -> ApiResult<StatusCode> {
    import_repo::delete_import_session(&state.pool, auth.id, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Mode 1A: Stream a Google Takeout `.zip` archive uploaded from browser into `<storage>/tmp/imports/`
/// and queue an asynchronous background import session.
async fn upload_takeout_zip(
    auth: AuthUser,
    State(state): State<AppState>,
    mut multipart: Multipart,
) -> ApiResult<(StatusCode, Json<ImportSession>)> {
    let mut create_albums = true;
    let mut preserve_favorites = true;
    let mut saved_zip: Option<(Uuid, PathBuf, String)> = None;

    while let Some(mut field) = multipart
        .next_field()
        .await
        .map_err(|e| AppError::BadRequest(format!("Dữ liệu tải lên không hợp lệ: {e}")))?
    {
        let name = field.name().unwrap_or_default().to_string();
        if name == "create_albums" {
            if let Ok(v) = field.text().await {
                create_albums = !matches!(v.trim().to_lowercase().as_str(), "false" | "0" | "no");
            }
            continue;
        }
        if name == "preserve_favorites" {
            if let Ok(v) = field.text().await {
                preserve_favorites =
                    !matches!(v.trim().to_lowercase().as_str(), "false" | "0" | "no");
            }
            continue;
        }

        if name == "file" || field.file_name().is_some() {
            let filename = field
                .file_name()
                .map(ToString::to_string)
                .unwrap_or_else(|| "takeout.zip".to_string());
            if !filename.to_lowercase().ends_with(".zip") {
                return Err(AppError::BadRequest(
                    "Vui lòng chọn tệp nén .zip xuất từ Google Takeout".to_string(),
                )
                .into());
            }

            let session_id = Uuid::now_v7();
            let import_tmp_dir = state.storage.root().join("tmp").join("imports");
            tokio::fs::create_dir_all(&import_tmp_dir)
                .await
                .map_err(|e| AppError::Storage(format!("Không tạo được thư mục tạm: {e}")))?;

            let dest_path = import_tmp_dir.join(format!("{session_id}.zip"));
            let mut file = tokio::fs::File::create(&dest_path)
                .await
                .map_err(|e| AppError::Storage(format!("Không tạo được tệp tạm: {e}")))?;

            let write_res: Result<(), AppError> = async {
                while let Some(chunk) = field
                    .chunk()
                    .await
                    .map_err(|e| AppError::Storage(format!("Lỗi đọc dữ liệu tải lên: {e}")))?
                {
                    file.write_all(&chunk)
                        .await
                        .map_err(|e| AppError::Storage(format!("Lỗi ghi tệp tạm: {e}")))?;
                }
                file.flush()
                    .await
                    .map_err(|e| AppError::Storage(format!("Lỗi lưu tệp tạm: {e}")))?;
                Ok(())
            }
            .await;

            if let Err(err) = write_res {
                let _ = tokio::fs::remove_file(&dest_path).await;
                return Err(err.into());
            }

            saved_zip = Some((session_id, dest_path, filename));
        }
    }

    let Some((session_id, dest_path, filename)) = saved_zip else {
        return Err(AppError::BadRequest("Chưa chọn tệp .zip Google Takeout".to_string()).into());
    };

    let session = import_repo::create_import_session(
        &state.pool,
        CreateImportSessionInput {
            id: Some(session_id),
            user_id: auth.id,
            source: "takeout_zip".to_string(),
            label: filename,
            source_path: Some(dest_path.to_string_lossy().to_string()),
            picker_session_id: None,
            create_albums,
            preserve_favorites,
        },
    )
    .await?;

    Ok((StatusCode::ACCEPTED, Json(session)))
}

fn is_media_ext(path: &Path) -> bool {
    let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
        return false;
    };
    matches!(
        ext.to_lowercase().as_str(),
        "jpg"
            | "jpeg"
            | "png"
            | "webp"
            | "gif"
            | "bmp"
            | "tif"
            | "tiff"
            | "heic"
            | "heif"
            | "avif"
            | "dng"
            | "mp4"
            | "mov"
            | "m4v"
            | "webm"
            | "mkv"
            | "avi"
            | "3gp"
            | "mts"
            | "m2ts"
    )
}

/// Mode 1B: Inspect `/data/import` on Ubuntu server for Takeout `.zip` archives and folders.
async fn scan_server_folder(
    _auth: AuthUser,
    State(state): State<AppState>,
) -> ApiResult<Json<ServerFolderScanResponse>> {
    let import_dir = state.config.import_dir.clone();
    let display_dir = import_dir.to_string_lossy().to_string();

    let scan = tokio::task::spawn_blocking(move || -> ServerFolderScanResponse {
        if !import_dir.is_dir() {
            return ServerFolderScanResponse {
                import_dir: display_dir,
                exists: false,
                loose_media_count: 0,
                entries: vec![],
            };
        }

        let mut entries = Vec::new();
        let mut loose_media_count = 0usize;

        if let Ok(rd) = std::fs::read_dir(&import_dir) {
            for item in rd.filter_map(Result::ok) {
                let path = item.path();
                let name = item.file_name().to_string_lossy().to_string();
                if name.starts_with('.') || name == "__MACOSX" {
                    continue;
                }
                if path.is_file() {
                    let lower = name.to_lowercase();
                    if lower.ends_with(".zip") {
                        let size_bytes = item.metadata().map(|m| m.len()).unwrap_or(0);
                        entries.push(ServerFolderEntry {
                            name,
                            kind: "zip".to_string(),
                            size_bytes,
                            item_count: 1,
                        });
                    } else if is_media_ext(&path) {
                        loose_media_count += 1;
                    }
                } else if path.is_dir() {
                    let mut size_bytes = 0u64;
                    let mut item_count = 0usize;
                    for sub in WalkDir::new(&path)
                        .follow_links(false)
                        .max_depth(8)
                        .into_iter()
                        .filter_map(Result::ok)
                    {
                        if sub.file_type().is_file() {
                            let sp = sub.path();
                            let is_zip = sp
                                .extension()
                                .and_then(|e| e.to_str())
                                .is_some_and(|e| e.eq_ignore_ascii_case("zip"));
                            if is_media_ext(sp) || is_zip {
                                item_count += 1;
                                size_bytes = size_bytes
                                    .saturating_add(sub.metadata().map(|m| m.len()).unwrap_or(0));
                            }
                        }
                    }
                    entries.push(ServerFolderEntry {
                        name,
                        kind: "folder".to_string(),
                        size_bytes,
                        item_count,
                    });
                }
            }
        }

        entries.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        ServerFolderScanResponse {
            import_dir: display_dir,
            exists: true,
            loose_media_count,
            entries,
        }
    })
    .await
    .map_err(|e| AppError::Internal(format!("Lỗi quét thư mục nhập: {e}")))?;

    Ok(Json(scan))
}

fn resolve_safe_import_target(base: &Path, target: Option<&str>) -> Result<(PathBuf, String), AppError> {
    let Some(raw) = target.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok((base.to_path_buf(), "Toàn bộ thư mục nhập".to_string()));
    };

    let rel = Path::new(raw);
    if rel.is_absolute() {
        return Err(AppError::BadRequest("Đường dẫn nhập không hợp lệ".to_string()));
    }
    for comp in rel.components() {
        if !matches!(comp, Component::Normal(_)) {
            return Err(AppError::BadRequest("Đường dẫn nhập không hợp lệ".to_string()));
        }
    }
    Ok((base.join(rel), raw.to_string()))
}

async fn start_server_folder_import(
    auth: AuthUser,
    State(state): State<AppState>,
    Json(req): Json<StartServerFolderRequest>,
) -> ApiResult<(StatusCode, Json<ImportSession>)> {
    let (target_path, label) =
        resolve_safe_import_target(&state.config.import_dir, req.target.as_deref())?;

    if !target_path.exists() {
        return Err(AppError::NotFound(
            "Không tìm thấy thư mục hoặc tệp đã chọn trên máy chủ".to_string(),
        )
        .into());
    }

    let session = import_repo::create_import_session(
        &state.pool,
        CreateImportSessionInput {
            id: None,
            user_id: auth.id,
            source: "takeout_folder".to_string(),
            label,
            source_path: Some(target_path.to_string_lossy().to_string()),
            picker_session_id: None,
            create_albums: req.create_albums,
            preserve_favorites: req.preserve_favorites,
        },
    )
    .await?;

    Ok((StatusCode::ACCEPTED, Json(session)))
}

fn compute_redirect_uri(headers: &HeaderMap) -> String {
    let proto = headers
        .get("x-forwarded-proto")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("http");
    let host = headers
        .get(header::HOST)
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("127.0.0.1:3000");

    format!("{proto}://{host}/api/v1/import/google/callback")
}

async fn google_status(
    auth: AuthUser,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<Json<GoogleStatusResponse>> {
    let cfg = import_repo::get_oauth_config(&state.pool).await?;
    let token = import_repo::get_user_oauth_token(&state.pool, auth.id).await?;
    let redirect_uri = compute_redirect_uri(&headers);

    let oauth_configured = !cfg.client_id.trim().is_empty() && !cfg.client_secret.trim().is_empty();

    Ok(Json(GoogleStatusResponse {
        oauth_configured,
        client_id: cfg.client_id,
        has_client_secret: !cfg.client_secret.trim().is_empty(),
        connected: token.is_some(),
        google_email: token.and_then(|t| t.google_email),
        redirect_uri,
    }))
}

async fn save_google_config(
    _admin: AdminUser,
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<SaveGoogleConfigRequest>,
) -> ApiResult<Json<GoogleStatusResponse>> {
    if req.client_id.trim().is_empty() {
        return Err(AppError::BadRequest("Vui lòng nhập Google Client ID".to_string()).into());
    }
    let cfg = import_repo::save_oauth_config(
        &state.pool,
        &req.client_id,
        req.client_secret.as_deref(),
    )
    .await?;
    let redirect_uri = compute_redirect_uri(&headers);

    Ok(Json(GoogleStatusResponse {
        oauth_configured: !cfg.client_id.is_empty() && !cfg.client_secret.is_empty(),
        client_id: cfg.client_id,
        has_client_secret: !cfg.client_secret.is_empty(),
        connected: false,
        google_email: None,
        redirect_uri,
    }))
}

async fn create_google_auth_url(
    auth: AuthUser,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<Json<GoogleAuthUrlResponse>> {
    let cfg = import_repo::get_oauth_config(&state.pool).await?;
    if cfg.client_id.trim().is_empty() || cfg.client_secret.trim().is_empty() {
        return Err(AppError::BadRequest(
            "Vui lòng cấu hình Google Client ID và Client Secret trước khi kết nối".to_string(),
        )
        .into());
    }

    let redirect_uri = compute_redirect_uri(&headers);
    let exp = (Utc::now() + Duration::minutes(15)).timestamp() as usize;
    let claims = GoogleOAuthStateClaims {
        sub: auth.id.to_string(),
        purpose: "google_oauth".to_string(),
        redirect_uri: redirect_uri.clone(),
        exp,
    };
    let signed_state = encode(
        &Header::default(),
        &claims,
        &EncodingKey::from_secret(state.jwt_secret.as_bytes()),
    )
    .map_err(|e| AppError::Internal(format!("Lỗi ký trạng thái OAuth: {e}")))?;

    let mut url = Url::parse(GOOGLE_AUTH_ENDPOINT)
        .map_err(|e| AppError::Internal(format!("Invalid auth URL: {e}")))?;
    url.query_pairs_mut()
        .append_pair("client_id", &cfg.client_id)
        .append_pair("redirect_uri", &redirect_uri)
        .append_pair("response_type", "code")
        .append_pair("scope", GOOGLE_OAUTH_SCOPE)
        .append_pair("access_type", "offline")
        .append_pair("prompt", "consent")
        .append_pair("include_granted_scopes", "true")
        .append_pair("state", &signed_state);

    Ok(Json(GoogleAuthUrlResponse {
        auth_url: url.to_string(),
        redirect_uri,
    }))
}

fn oauth_popup_html(ok: bool, message: &str, return_url: &str) -> impl IntoResponse {
    let escaped_msg = message
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;");
    let safe_return = return_url.replace('"', "%22").replace('\'', "%27");
    let status_js = if ok { "true" } else { "false" };
    let title = if ok {
        "Đã kết nối Google Photos"
    } else {
        "Kết nối chưa thành công"
    };
    let html = format!(
        r#"<!doctype html>
<html lang="vi">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>{title}</title>
<style>
  body {{ font-family: system-ui, -apple-system, sans-serif; display: grid; place-items: center; min-height: 100vh; margin: 0; background: #0f172a; color: #f8fafc; text-align: center; padding: 24px; }}
  .card {{ max-width: 420px; background: #1e293b; border: 1px solid #334155; border-radius: 16px; padding: 28px; }}
  h1 {{ font-size: 18px; margin: 0 0 8px; }}
  p {{ font-size: 14px; color: #cbd5e1; margin: 0; }}
</style>
</head>
<body>
  <div class="card">
    <h1>{title}</h1>
    <p>{escaped_msg}</p>
  </div>
  <script>
    try {{
      if (window.opener) {{
        window.opener.postMessage({{ type: "mephotos-google-oauth-done", ok: {status_js}, message: "{escaped_msg}" }}, "*");
        setTimeout(() => window.close(), 700);
      }} else {{
        setTimeout(() => {{ window.location.href = "{safe_return}"; }}, 1200);
      }}
    }} catch (e) {{}}
  </script>
</body>
</html>"#
    );
    Html(html)
}

async fn google_oauth_callback(
    State(state): State<AppState>,
    Query(q): Query<GoogleCallbackQuery>,
) -> impl IntoResponse {
    let return_url = settings_repo::get_settings(&state.pool)
        .await
        .ok()
        .and_then(|s| s.public_base_url)
        .map(|s| s.trim().to_string())
        .filter(|s| s.starts_with("http://") || s.starts_with("https://"))
        .unwrap_or_else(|| "/".to_string());

    if let Some(err) = q.error {
        return oauth_popup_html(false, &format!("Google từ chối đăng nhập: {err}"), &return_url)
            .into_response();
    }

    let (Some(code), Some(raw_state)) = (q.code, q.state) else {
        return oauth_popup_html(false, "Thiếu mã xác thực từ Google.", &return_url).into_response();
    };

    let decoded = match decode::<GoogleOAuthStateClaims>(
        &raw_state,
        &DecodingKey::from_secret(state.jwt_secret.as_bytes()),
        &Validation::default(),
    ) {
        Ok(d) if d.claims.purpose == "google_oauth" => d.claims,
        _ => {
            return oauth_popup_html(
                false,
                "Phiên xác thực đã hết hạn, vui lòng thử lại.",
                &return_url,
            )
            .into_response();
        }
    };

    let Ok(user_id) = Uuid::parse_str(&decoded.sub) else {
        return oauth_popup_html(false, "Tài khoản không hợp lệ.", &return_url).into_response();
    };

    let Ok(cfg) = import_repo::get_oauth_config(&state.pool).await else {
        return oauth_popup_html(false, "Không đọc được cấu hình OAuth.", &return_url)
            .into_response();
    };

    let token_resp = match state
        .http
        .post(GOOGLE_TOKEN_ENDPOINT)
        .form(&[
            ("code", code.as_str()),
            ("client_id", cfg.client_id.as_str()),
            ("client_secret", cfg.client_secret.as_str()),
            ("redirect_uri", decoded.redirect_uri.as_str()),
            ("grant_type", "authorization_code"),
        ])
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => match r.json::<GoogleTokenExchangeResponse>().await {
            Ok(t) => t,
            Err(e) => {
                return oauth_popup_html(
                    false,
                    &format!("Lỗi đọc token từ Google: {e}"),
                    &return_url,
                )
                .into_response();
            }
        },
        Ok(r) => {
            let status = r.status();
            let text = r.text().await.unwrap_or_default();
            return oauth_popup_html(
                false,
                &format!("Đổi mã xác thực thất bại ({status}): {text}"),
                &return_url,
            )
            .into_response();
        }
        Err(e) => {
            return oauth_popup_html(false, &format!("Không kết nối được Google: {e}"), &return_url)
                .into_response();
        }
    };

    // Best-effort fetch Google account email
    let google_email = match state
        .http
        .get(GOOGLE_USERINFO_ENDPOINT)
        .bearer_auth(&token_resp.access_token)
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => r
            .json::<GoogleUserInfo>()
            .await
            .ok()
            .and_then(|u| u.email),
        _ => None,
    };

    let expires_at = Utc::now() + Duration::seconds(token_resp.expires_in.max(60));
    if let Err(e) = import_repo::upsert_user_oauth_token(
        &state.pool,
        user_id,
        google_email.clone(),
        &token_resp.access_token,
        token_resp.refresh_token,
        expires_at,
        token_resp.scope.as_deref().unwrap_or(GOOGLE_OAUTH_SCOPE),
    )
    .await
    {
        return oauth_popup_html(false, &format!("Không lưu được kết nối: {e}"), &return_url)
            .into_response();
    }

    let ok_msg = match google_email {
        Some(email) => format!("Đã kết nối thành công với {email}. Cửa sổ này sẽ tự đóng."),
        None => "Đã kết nối tài khoản Google Photos. Cửa sổ này sẽ tự đóng.".to_string(),
    };
    oauth_popup_html(true, &ok_msg, &return_url).into_response()
}

async fn disconnect_google(
    auth: AuthUser,
    State(state): State<AppState>,
) -> ApiResult<StatusCode> {
    import_repo::delete_user_oauth_token(&state.pool, auth.id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn get_fresh_google_access_token(
    state: &AppState,
    user_id: Uuid,
) -> Result<String, AppError> {
    let token = import_repo::get_user_oauth_token(&state.pool, user_id)
        .await?
        .ok_or_else(|| {
            AppError::Unauthorized("Bạn chưa kết nối tài khoản Google Photos".to_string())
        })?;

    if token.expires_at > Utc::now() + Duration::seconds(120) {
        return Ok(token.access_token);
    }

    let refresh_token = token.refresh_token.ok_or_else(|| {
        AppError::Unauthorized(
            "Phiên Google đã hết hạn. Vui lòng bấm Kết nối lại tài khoản Google.".to_string(),
        )
    })?;
    let cfg = import_repo::get_oauth_config(&state.pool).await?;

    let resp = state
        .http
        .post(GOOGLE_TOKEN_ENDPOINT)
        .form(&[
            ("client_id", cfg.client_id.as_str()),
            ("client_secret", cfg.client_secret.as_str()),
            ("refresh_token", refresh_token.as_str()),
            ("grant_type", "refresh_token"),
        ])
        .send()
        .await
        .map_err(|e| AppError::Internal(format!("Lỗi làm mới token Google: {e}")))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(AppError::Unauthorized(format!(
            "Làm mới phiên Google thất bại ({status}): {body}"
        )));
    }

    let refreshed: GoogleTokenExchangeResponse = resp
        .json()
        .await
        .map_err(|e| AppError::Internal(format!("Lỗi đọc token từ Google: {e}")))?;
    let new_expiry = Utc::now() + Duration::seconds(refreshed.expires_in.max(60));
    import_repo::upsert_user_oauth_token(
        &state.pool,
        user_id,
        token.google_email,
        &refreshed.access_token,
        Some(refresh_token),
        new_expiry,
        refreshed.scope.as_deref().unwrap_or(&token.scope),
    )
    .await?;

    Ok(refreshed.access_token)
}

async fn create_picker_session(
    auth: AuthUser,
    State(state): State<AppState>,
) -> ApiResult<Json<PickerSessionResponse>> {
    let access_token = get_fresh_google_access_token(&state, auth.id).await?;

    let resp = state
        .http
        .post(PICKER_SESSIONS_ENDPOINT)
        .bearer_auth(&access_token)
        .json(&serde_json::json!({}))
        .send()
        .await
        .map_err(|e| AppError::Internal(format!("Không tạo được phiên chọn ảnh Google: {e}")))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(AppError::BadRequest(format!(
            "Google Photos Picker API báo lỗi ({status}). Kiểm tra xem bạn đã bật 'Google Photos Picker API' trong Google Cloud Console chưa. Chi tiết: {body}"
        ))
        .into());
    }

    let parsed: GooglePickerSessionApiResponse = resp
        .json()
        .await
        .map_err(|e| AppError::Internal(format!("Lỗi đọc phản hồi Google Picker: {e}")))?;

    let picker_uri = parsed.picker_uri.ok_or_else(|| {
        AppError::Internal("Google không trả về đường dẫn chọn ảnh".to_string())
    })?;

    Ok(Json(PickerSessionResponse {
        session_id: parsed.id,
        picker_uri,
        media_items_set: parsed.media_items_set,
    }))
}

async fn get_picker_session_status(
    auth: AuthUser,
    State(state): State<AppState>,
    AxumPath(picker_session_id): AxumPath<String>,
) -> ApiResult<Json<PickerSessionStatusResponse>> {
    let access_token = get_fresh_google_access_token(&state, auth.id).await?;
    let url = format!("{PICKER_SESSIONS_ENDPOINT}/{picker_session_id}");

    let resp = state
        .http
        .get(&url)
        .bearer_auth(&access_token)
        .send()
        .await
        .map_err(|e| AppError::Internal(format!("Lỗi kiểm tra phiên chọn ảnh: {e}")))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(AppError::BadRequest(format!(
            "Không kiểm tra được phiên Google Picker ({status}): {body}"
        ))
        .into());
    }

    let parsed: GooglePickerSessionApiResponse = resp
        .json()
        .await
        .map_err(|e| AppError::Internal(format!("Lỗi đọc trạng thái phiên Picker: {e}")))?;

    Ok(Json(PickerSessionStatusResponse {
        session_id: parsed.id,
        media_items_set: parsed.media_items_set,
    }))
}

async fn start_picker_sync(
    auth: AuthUser,
    State(state): State<AppState>,
    AxumPath(picker_session_id): AxumPath<String>,
) -> ApiResult<(StatusCode, Json<ImportSession>)> {
    let access_token = get_fresh_google_access_token(&state, auth.id).await?;
    let url = format!("{PICKER_SESSIONS_ENDPOINT}/{picker_session_id}");

    let resp = state
        .http
        .get(&url)
        .bearer_auth(&access_token)
        .send()
        .await
        .map_err(|e| AppError::Internal(format!("Lỗi kiểm tra phiên chọn ảnh: {e}")))?;

    if !resp.status().is_success() {
        let status = resp.status();
        return Err(AppError::BadRequest(format!(
            "Phiên chọn ảnh Google không hợp lệ hoặc đã hết hạn ({status})"
        ))
        .into());
    }

    let parsed: GooglePickerSessionApiResponse = resp
        .json()
        .await
        .map_err(|e| AppError::Internal(format!("Lỗi đọc phiên Google Picker: {e}")))?;

    if !parsed.media_items_set {
        return Err(AppError::BadRequest(
            "Bạn chưa bấm Xong sau khi chọn ảnh trên Google Photos".to_string(),
        )
        .into());
    }

    let label = format!(
        "Google Photos ({})",
        Utc::now().format("%d/%m/%Y %H:%M")
    );
    let session = import_repo::create_import_session(
        &state.pool,
        CreateImportSessionInput {
            id: None,
            user_id: auth.id,
            source: "google_picker".to_string(),
            label,
            source_path: None,
            picker_session_id: Some(picker_session_id),
            create_albums: false,
            preserve_favorites: false,
        },
    )
    .await?;

    Ok((StatusCode::ACCEPTED, Json(session)))
}
