pub mod clip;
pub mod face;
pub mod geo;

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};

use futures_util::StreamExt;
use ort::environment::Environment;
use mephotos_core::error::AppError;
use serde::{Deserialize, Serialize};
use tokio::io::AsyncWriteExt;
use tracing::{error, info};

use crate::clip::ClipEngine;
use crate::face::{FaceDetection, FaceEngine};
use crate::geo::{OfflineGeocoder, ReverseGeocodeResult};

pub const CLIP_MODEL_NAME: &str = "XLM-Roberta-Base-ViT-B-32";

const CLIP_REPO_BASE: &str =
    "https://huggingface.co/immich-app/XLM-Roberta-Base-ViT-B-32__laion5b_s13b_b90k/resolve/main";
const BUFFALO_REPO_BASE: &str = "https://huggingface.co/immich-app/buffalo_s/resolve/main";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MlHealthStatus {
    pub ml_enabled: bool,
    pub ml_online: bool,
    pub models_ready: bool,
    pub ml_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AnalyzeImageOutput {
    pub model_name: String,
    pub clip_embedding: Vec<f32>,
    pub faces: Vec<FaceDetection>,
}

struct LoadedModels {
    _env: Environment,
    clip: Mutex<ClipEngine>,
    face: Mutex<FaceEngine>,
}

pub struct MlEngine {
    cache_dir: PathBuf,
    threads: usize,
    geocoder: Arc<OfflineGeocoder>,
    models: RwLock<Option<Arc<LoadedModels>>>,
    error: RwLock<Option<String>>,
    init_lock: tokio::sync::Mutex<()>,
}

impl MlEngine {
    pub fn new(cache_dir: PathBuf, threads: usize) -> Arc<Self> {
        let geocoder = Arc::new(OfflineGeocoder::new());
        Arc::new(Self {
            cache_dir,
            threads: threads.max(1),
            geocoder,
            models: RwLock::new(None),
            error: RwLock::new(None),
            init_lock: tokio::sync::Mutex::new(()),
        })
    }

    /// Spawn asynchronous model download & ONNX session warm-up in the background
    /// so HTTP API starts immediately while models prepare on first boot.
    pub fn spawn_preload(self: &Arc<Self>) {
        let engine = Arc::clone(self);
        tokio::spawn(async move {
            if let Err(err) = engine.ensure_loaded().await {
                error!(error = %err, "Failed preloading native Rust ONNX ML models");
            }
        });
    }

    pub fn status(&self) -> MlHealthStatus {
        let ready = self.models.read().map(|g| g.is_some()).unwrap_or(false);
        let err = self.error.read().ok().and_then(|g| g.clone());
        MlHealthStatus {
            ml_enabled: true,
            ml_online: true,
            models_ready: ready,
            ml_error: err,
        }
    }

    pub fn reverse_geocode(&self, latitude: f64, longitude: f64) -> ReverseGeocodeResult {
        self.geocoder.lookup(latitude, longitude)
    }

    async fn ensure_loaded(&self) -> Result<Arc<LoadedModels>, AppError> {
        if let Some(loaded) = self.models.read().ok().and_then(|g| g.clone()) {
            return Ok(loaded);
        }

        let _guard = self.init_lock.lock().await;
        if let Some(loaded) = self.models.read().ok().and_then(|g| g.clone()) {
            return Ok(loaded);
        }

        let res = self.download_and_load_models().await;
        match res {
            Ok(loaded) => {
                if let Ok(mut w) = self.models.write() {
                    *w = Some(Arc::clone(&loaded));
                }
                if let Ok(mut e) = self.error.write() {
                    *e = None;
                }
                Ok(loaded)
            }
            Err(err) => {
                if let Ok(mut e) = self.error.write() {
                    *e = Some(err.to_string());
                }
                Err(err)
            }
        }
    }

    async fn download_and_load_models(&self) -> Result<Arc<LoadedModels>, AppError> {
        let onnx_root = self.cache_dir.join("onnx");
        let clip_dir = onnx_root.join("xlm-roberta-base-vit-b-32");
        let face_dir = onnx_root.join("buffalo_s");

        tokio::fs::create_dir_all(&clip_dir)
            .await
            .map_err(|e| AppError::Storage(format!("Failed creating ML cache dir: {e}")))?;
        tokio::fs::create_dir_all(&face_dir)
            .await
            .map_err(|e| AppError::Storage(format!("Failed creating face cache dir: {e}")))?;

        let visual_path = clip_dir.join("visual.onnx");
        let textual_path = clip_dir.join("textual.onnx");
        let tokenizer_path = clip_dir.join("tokenizer.json");

        // Reuse previously cached InsightFace buffalo_s ONNX models if they exist
        let legacy_det = self
            .cache_dir
            .join("insightface/models/buffalo_s/det_500m.onnx");
        let legacy_rec = self
            .cache_dir
            .join("insightface/models/buffalo_s/w600k_mbf.onnx");

        let det_path = if legacy_det.is_file() {
            legacy_det
        } else {
            face_dir.join("detection.onnx")
        };
        let rec_path = if legacy_rec.is_file() {
            legacy_rec
        } else {
            face_dir.join("recognition.onnx")
        };

        let http = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(600))
            .build()
            .map_err(|e| AppError::Internal(format!("HTTP client error: {e}")))?;

        ensure_file_downloaded(
            &http,
            &format!("{CLIP_REPO_BASE}/visual/model.onnx"),
            &visual_path,
            "CLIP visual ONNX (~350MB)",
        )
        .await?;
        ensure_file_downloaded(
            &http,
            &format!("{CLIP_REPO_BASE}/textual/model.onnx"),
            &textual_path,
            "CLIP multilingual text ONNX (~1.1GB)",
        )
        .await?;
        ensure_file_downloaded(
            &http,
            &format!("{CLIP_REPO_BASE}/textual/tokenizer.json"),
            &tokenizer_path,
            "CLIP multilingual tokenizer",
        )
        .await?;
        ensure_file_downloaded(
            &http,
            &format!("{BUFFALO_REPO_BASE}/detection/model.onnx"),
            &det_path,
            "Face detection ONNX (SCRFD)",
        )
        .await?;
        ensure_file_downloaded(
            &http,
            &format!("{BUFFALO_REPO_BASE}/recognition/model.onnx"),
            &rec_path,
            "Face recognition ONNX (ArcFace)",
        )
        .await?;

        let threads = self.threads;
        info!(threads, "Loading native Rust ONNX Runtime models...");
        let loaded = tokio::task::spawn_blocking(move || -> Result<LoadedModels, AppError> {
            let env = ort::init()
                .with_name("mephotos-ml")
                .build()
                .map_err(|e| AppError::Internal(format!("ORT environment init failed: {e}")))?;
            let clip = ClipEngine::load(&env, &visual_path, &textual_path, &tokenizer_path, threads)?;
            let face = FaceEngine::load(&env, &det_path, &rec_path, threads)?;
            Ok(LoadedModels {
                _env: env,
                clip: Mutex::new(clip),
                face: Mutex::new(face),
            })
        })
        .await
        .map_err(|e| AppError::Internal(format!("ML loader thread panicked: {e}")))??;

        info!("Native Rust ONNX Runtime models loaded and ready");
        Ok(Arc::new(loaded))
    }

    pub async fn analyze_image(&self, image_bytes: Vec<u8>) -> Result<AnalyzeImageOutput, AppError> {
        let models = self.ensure_loaded().await?;
        tokio::task::spawn_blocking(move || -> Result<AnalyzeImageOutput, AppError> {
            let img = image::load_from_memory(&image_bytes)
                .map_err(|e| AppError::MediaProcessing(format!("Invalid image for ML: {e}")))?;

            let clip_embedding = {
                let mut clip = models
                    .clip
                    .lock()
                    .map_err(|_| AppError::Internal("CLIP mutex poisoned".to_string()))?;
                clip.encode_image(&img)?
            };

            let faces = {
                let mut face = models
                    .face
                    .lock()
                    .map_err(|_| AppError::Internal("Face mutex poisoned".to_string()))?;
                face.detect_and_embed(&img)?
            };

            Ok(AnalyzeImageOutput {
                model_name: CLIP_MODEL_NAME.to_string(),
                clip_embedding,
                faces,
            })
        })
        .await
        .map_err(|e| AppError::Internal(format!("ML analyze task panicked: {e}")))?
    }

    pub async fn embed_text(&self, query: String) -> Result<Vec<f32>, AppError> {
        let models = self.ensure_loaded().await?;
        tokio::task::spawn_blocking(move || -> Result<Vec<f32>, AppError> {
            let mut clip = models
                .clip
                .lock()
                .map_err(|_| AppError::Internal("CLIP mutex poisoned".to_string()))?;
            clip.encode_text(&query)
        })
        .await
        .map_err(|e| AppError::Internal(format!("ML text task panicked: {e}")))?
    }
}

async fn ensure_file_downloaded(
    http: &reqwest::Client,
    url: &str,
    dest: &Path,
    label: &str,
) -> Result<(), AppError> {
    if dest.is_file() && dest.metadata().map(|m| m.len() > 1024).unwrap_or(false) {
        return Ok(());
    }

    info!(label, url, dest = %dest.display(), "Downloading ONNX model asset");
    let resp = http
        .get(url)
        .send()
        .await
        .map_err(|e| AppError::Internal(format!("Failed downloading {label}: {e}")))?;

    if !resp.status().is_success() {
        return Err(AppError::Internal(format!(
            "Failed downloading {label}: HTTP {}",
            resp.status()
        )));
    }

    let tmp_path = dest.with_extension("part");
    let mut file = tokio::fs::File::create(&tmp_path)
        .await
        .map_err(|e| AppError::Storage(format!("Failed creating temp model file: {e}")))?;

    let mut stream = resp.bytes_stream();
    let write_res: Result<(), AppError> = async {
        while let Some(chunk) = stream.next().await {
            let bytes = chunk
                .map_err(|e| AppError::Internal(format!("Error reading {label} stream: {e}")))?;
            file.write_all(&bytes)
                .await
                .map_err(|e| AppError::Storage(format!("Error writing {label}: {e}")))?;
        }
        file.flush()
            .await
            .map_err(|e| AppError::Storage(format!("Error flushing {label}: {e}")))?;
        Ok(())
    }
    .await;

    if let Err(err) = write_res {
        let _ = tokio::fs::remove_file(&tmp_path).await;
        return Err(err);
    }

    tokio::fs::rename(&tmp_path, dest)
        .await
        .map_err(|e| AppError::Storage(format!("Failed finalizing {label}: {e}")))?;
    info!(label, "Downloaded ONNX model asset successfully");
    Ok(())
}
