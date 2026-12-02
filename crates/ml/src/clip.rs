use std::path::Path;

use image::imageops::FilterType;
use image::DynamicImage;
use ort::environment::Environment;
use ort::session::Session;
use ort::session::builder::GraphOptimizationLevel;
use ort::value::{DynValue, Tensor};
use mephotos_core::error::AppError;
use tokenizers::Tokenizer;

const CLIP_IMAGE_SIZE: u32 = 224;
const CLIP_MEAN: [f32; 3] = [0.48145466, 0.4578275, 0.40821073];
const CLIP_STD: [f32; 3] = [0.26862954, 0.26130258, 0.27577711];
const MAX_TEXT_TOKENS: usize = 77;

pub struct ClipEngine {
    visual: Session,
    textual: Session,
    tokenizer: Tokenizer,
    visual_input_name: String,
    text_input_names: Vec<String>,
}

impl ClipEngine {
    pub fn load(
        env: &Environment,
        visual_onnx: &Path,
        textual_onnx: &Path,
        tokenizer_json: &Path,
        intra_threads: usize,
    ) -> Result<Self, AppError> {
        let visual = Session::builder(env)
            .map_err(|e| AppError::Internal(format!("ORT session builder error: {e}")))?
            .with_optimization_level(GraphOptimizationLevel::Level3)
            .map_err(|e| AppError::Internal(format!("ORT opt level error: {e}")))?
            .with_intra_threads(intra_threads)
            .map_err(|e| AppError::Internal(format!("ORT thread config error: {e}")))?
            .commit_from_file(visual_onnx)
            .map_err(|e| {
                AppError::Internal(format!(
                    "Failed loading CLIP visual model {}: {e}",
                    visual_onnx.display()
                ))
            })?;

        let textual = Session::builder(env)
            .map_err(|e| AppError::Internal(format!("ORT session builder error: {e}")))?
            .with_optimization_level(GraphOptimizationLevel::Level3)
            .map_err(|e| AppError::Internal(format!("ORT opt level error: {e}")))?
            .with_intra_threads(intra_threads)
            .map_err(|e| AppError::Internal(format!("ORT thread config error: {e}")))?
            .commit_from_file(textual_onnx)
            .map_err(|e| {
                AppError::Internal(format!(
                    "Failed loading CLIP textual model {}: {e}",
                    textual_onnx.display()
                ))
            })?;

        let tokenizer = Tokenizer::from_file(tokenizer_json).map_err(|e| {
            AppError::Internal(format!(
                "Failed loading CLIP tokenizer {}: {e}",
                tokenizer_json.display()
            ))
        })?;

        let visual_input_name = visual
            .inputs()
            .first()
            .map(|i| i.name().to_string())
            .unwrap_or_else(|| "image".to_string());
        let text_input_names = textual
            .inputs()
            .iter()
            .map(|i| i.name().to_string())
            .collect();

        Ok(Self {
            visual,
            textual,
            tokenizer,
            visual_input_name,
            text_input_names,
        })
    }

    pub fn encode_image(&mut self, img: &DynamicImage) -> Result<Vec<f32>, AppError> {
        let chw = preprocess_clip_image(img);
        let tensor = Tensor::from_array(([1usize, 3, 224, 224], chw))
            .map_err(|e| AppError::Internal(format!("CLIP image tensor error: {e}")))?;

        let input_name = self.visual_input_name.clone();
        let outputs = self
            .visual
            .run(vec![(input_name, DynValue::from(tensor))])
            .map_err(|e| AppError::Internal(format!("CLIP visual inference failed: {e}")))?;

        let (_, data) = outputs[0]
            .try_extract_tensor::<f32>()
            .map_err(|e| AppError::Internal(format!("CLIP visual output extract failed: {e}")))?;

        Ok(l2_normalize(data))
    }

    pub fn encode_text(&mut self, query: &str) -> Result<Vec<f32>, AppError> {
        let encoding = self
            .tokenizer
            .encode(query.trim(), true)
            .map_err(|e| AppError::Internal(format!("Tokenizer error: {e}")))?;

        let mut ids: Vec<i64> = encoding
            .get_ids()
            .iter()
            .take(MAX_TEXT_TOKENS)
            .map(|&v| v as i64)
            .collect();
        let mut mask: Vec<i64> = encoding
            .get_attention_mask()
            .iter()
            .take(MAX_TEXT_TOKENS)
            .map(|&v| v as i64)
            .collect();

        if ids.is_empty() {
            ids.push(0); // <s>
            ids.push(2); // </s>
            mask.push(1);
            mask.push(1);
        }

        let seq_len = ids.len();
        let mut feed: Vec<(String, DynValue)> = Vec::with_capacity(self.text_input_names.len());
        for name in &self.text_input_names {
            let lower = name.to_lowercase();
            if lower.contains("mask") {
                let t = Tensor::from_array(([1usize, seq_len], mask.clone()))
                    .map_err(|e| AppError::Internal(format!("Text mask tensor error: {e}")))?;
                feed.push((name.clone(), DynValue::from(t)));
            } else {
                let t = Tensor::from_array(([1usize, seq_len], ids.clone()))
                    .map_err(|e| AppError::Internal(format!("Text ids tensor error: {e}")))?;
                feed.push((name.clone(), DynValue::from(t)));
            }
        }

        let outputs = self
            .textual
            .run(feed)
            .map_err(|e| AppError::Internal(format!("CLIP text inference failed: {e}")))?;

        let (shape, data) = outputs[0]
            .try_extract_tensor::<f32>()
            .map_err(|e| AppError::Internal(format!("CLIP text output extract failed: {e}")))?;

        // Handle standard 2D [1, 512] or 3D [1, seq_len, 512] mean pooling fallback
        if shape.len() == 3 {
            let s_len = shape[1] as usize;
            let dim = shape[2] as usize;
            let mut pooled = vec![0.0f32; dim];
            let mut count = 0.0f32;
            for t in 0..s_len.min(mask.len()) {
                if mask[t] > 0 {
                    let row = &data[t * dim..(t + 1) * dim];
                    for (p, &v) in pooled.iter_mut().zip(row.iter()) {
                        *p += v;
                    }
                    count += 1.0;
                }
            }
            if count > 0.0 {
                for p in &mut pooled {
                    *p /= count;
                }
            }
            Ok(l2_normalize(&pooled))
        } else {
            Ok(l2_normalize(data))
        }
    }
}

/// Shortest-edge resize to 224 + center crop 224x224 + RGB CHW normalization.
fn preprocess_clip_image(img: &DynamicImage) -> Vec<f32> {
    let (w, h) = (img.width().max(1), img.height().max(1));
    let scale = CLIP_IMAGE_SIZE as f32 / w.min(h) as f32;
    let new_w = ((w as f32 * scale).round() as u32).max(CLIP_IMAGE_SIZE);
    let new_h = ((h as f32 * scale).round() as u32).max(CLIP_IMAGE_SIZE);

    let resized = img.resize_exact(new_w, new_h, FilterType::CatmullRom);
    let crop_x = (new_w - CLIP_IMAGE_SIZE) / 2;
    let crop_y = (new_h - CLIP_IMAGE_SIZE) / 2;
    let cropped = resized
        .crop_imm(crop_x, crop_y, CLIP_IMAGE_SIZE, CLIP_IMAGE_SIZE)
        .to_rgb8();

    let plane = (CLIP_IMAGE_SIZE * CLIP_IMAGE_SIZE) as usize;
    let mut out = vec![0.0f32; 3 * plane];

    for (idx, px) in cropped.pixels().enumerate() {
        out[idx] = (px[0] as f32 / 255.0 - CLIP_MEAN[0]) / CLIP_STD[0];
        out[plane + idx] = (px[1] as f32 / 255.0 - CLIP_MEAN[1]) / CLIP_STD[1];
        out[2 * plane + idx] = (px[2] as f32 / 255.0 - CLIP_MEAN[2]) / CLIP_STD[2];
    }

    out
}

pub fn l2_normalize(vec: &[f32]) -> Vec<f32> {
    let norm = vec.iter().map(|&v| v * v).sum::<f32>().sqrt();
    if norm > 1e-12 {
        vec.iter().map(|&v| v / norm).collect()
    } else {
        vec.to_vec()
    }
}
