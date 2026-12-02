use std::path::Path;

use image::imageops::FilterType;
use image::{DynamicImage, RgbImage};
use ort::environment::Environment;
use ort::session::Session;
use ort::session::builder::GraphOptimizationLevel;
use ort::value::{DynValue, Tensor};
use mephotos_core::error::AppError;
use serde::{Deserialize, Serialize};

use crate::clip::l2_normalize;

const DET_INPUT_SIZE: u32 = 640;
const REC_INPUT_SIZE: u32 = 112;
const SCORE_THRESHOLD: f32 = 0.55;
const NMS_IOU_THRESHOLD: f32 = 0.40;
const MIN_FACE_PX: f32 = 24.0;
const FPN_STRIDES: [u32; 3] = [8, 16, 32];
const NUM_ANCHORS: usize = 2;

/// Canonical InsightFace ArcFace 112x112 5-point reference landmarks:
/// left eye, right eye, nose tip, left mouth corner, right mouth corner.
const ARCFACE_DST: [[f32; 2]; 5] = [
    [38.2946, 51.6963],
    [73.5318, 51.5014],
    [56.0252, 71.7366],
    [41.5493, 92.3655],
    [70.7299, 92.2041],
];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FaceDetection {
    pub bbox_x: f32,
    pub bbox_y: f32,
    pub bbox_w: f32,
    pub bbox_h: f32,
    pub confidence: f32,
    pub embedding: Vec<f32>,
}

#[derive(Debug, Clone)]
struct RawDetection {
    x1: f32,
    y1: f32,
    x2: f32,
    y2: f32,
    score: f32,
    kps: [[f32; 2]; 5],
}

pub struct FaceEngine {
    detector: Session,
    recognizer: Session,
    det_input_name: String,
    rec_input_name: String,
}

impl FaceEngine {
    pub fn load(
        env: &Environment,
        det_onnx: &Path,
        rec_onnx: &Path,
        intra_threads: usize,
    ) -> Result<Self, AppError> {
        let detector = Session::builder(env)
            .map_err(|e| AppError::Internal(format!("ORT det builder error: {e}")))?
            .with_optimization_level(GraphOptimizationLevel::Level3)
            .map_err(|e| AppError::Internal(format!("ORT opt error: {e}")))?
            .with_intra_threads(intra_threads)
            .map_err(|e| AppError::Internal(format!("ORT threads error: {e}")))?
            .commit_from_file(det_onnx)
            .map_err(|e| {
                AppError::Internal(format!(
                    "Failed loading face detector {}: {e}",
                    det_onnx.display()
                ))
            })?;

        let recognizer = Session::builder(env)
            .map_err(|e| AppError::Internal(format!("ORT rec builder error: {e}")))?
            .with_optimization_level(GraphOptimizationLevel::Level3)
            .map_err(|e| AppError::Internal(format!("ORT opt error: {e}")))?
            .with_intra_threads(intra_threads)
            .map_err(|e| AppError::Internal(format!("ORT threads error: {e}")))?
            .commit_from_file(rec_onnx)
            .map_err(|e| {
                AppError::Internal(format!(
                    "Failed loading face recognizer {}: {e}",
                    rec_onnx.display()
                ))
            })?;

        let det_input_name = detector
            .inputs()
            .first()
            .map(|i| i.name().to_string())
            .unwrap_or_else(|| "input.1".to_string());
        let rec_input_name = recognizer
            .inputs()
            .first()
            .map(|i| i.name().to_string())
            .unwrap_or_else(|| "input.1".to_string());

        Ok(Self {
            detector,
            recognizer,
            det_input_name,
            rec_input_name,
        })
    }

    pub fn detect_and_embed(&mut self, img: &DynamicImage) -> Result<Vec<FaceDetection>, AppError> {
        let rgb = img.to_rgb8();
        let orig_w = rgb.width() as f32;
        let orig_h = rgb.height() as f32;
        if orig_w < 16.0 || orig_h < 16.0 {
            return Ok(Vec::new());
        }

        // 1. Letterbox resize into 640x640 top-left padded canvas
        let scale = (DET_INPUT_SIZE as f32 / orig_w).min(DET_INPUT_SIZE as f32 / orig_h);
        let new_w = ((orig_w * scale).round() as u32).clamp(1, DET_INPUT_SIZE);
        let new_h = ((orig_h * scale).round() as u32).clamp(1, DET_INPUT_SIZE);
        let resized = image::imageops::resize(&rgb, new_w, new_h, FilterType::Triangle);

        let plane = (DET_INPUT_SIZE * DET_INPUT_SIZE) as usize;
        let mut det_input = vec![-127.5f32 / 128.0; 3 * plane];
        for y in 0..new_h {
            let row_off = (y * DET_INPUT_SIZE) as usize;
            for x in 0..new_w {
                let px = resized.get_pixel(x, y);
                let idx = row_off + x as usize;
                det_input[idx] = (px[0] as f32 - 127.5) / 128.0;
                det_input[plane + idx] = (px[1] as f32 - 127.5) / 128.0;
                det_input[2 * plane + idx] = (px[2] as f32 - 127.5) / 128.0;
            }
        }

        let det_tensor = Tensor::from_array((
            [1usize, 3, DET_INPUT_SIZE as usize, DET_INPUT_SIZE as usize],
            det_input,
        ))
        .map_err(|e| AppError::Internal(format!("SCRFD input tensor error: {e}")))?;

        let det_in_name = self.det_input_name.clone();
        let outputs = self
            .detector
            .run(vec![(det_in_name, DynValue::from(det_tensor))])
            .map_err(|e| AppError::Internal(format!("SCRFD inference failed: {e}")))?;

        // SCRFD exports 9 outputs: [scores_8, scores_16, scores_32, bboxes_8, bboxes_16, bboxes_32, kps_8, kps_16, kps_32]
        let fmc = FPN_STRIDES.len();
        if outputs.len() < fmc * 2 {
            return Err(AppError::Internal(format!(
                "Unexpected SCRFD output count: {}",
                outputs.len()
            )));
        }
        let has_kps = outputs.len() >= fmc * 3;

        let mut candidates = Vec::<RawDetection>::new();
        for (idx, &stride) in FPN_STRIDES.iter().enumerate() {
            let (_, scores) = outputs[idx]
                .try_extract_tensor::<f32>()
                .map_err(|e| AppError::Internal(format!("SCRFD score extract failed: {e}")))?;
            let (_, bboxes) = outputs[idx + fmc]
                .try_extract_tensor::<f32>()
                .map_err(|e| AppError::Internal(format!("SCRFD bbox extract failed: {e}")))?;
            let kps_data: Option<&[f32]> = if has_kps {
                outputs[idx + fmc * 2]
                    .try_extract_tensor::<f32>()
                    .ok()
                    .map(|(_, d)| d)
            } else {
                None
            };

            let grid_size = (DET_INPUT_SIZE / stride) as usize;
            let stride_f = stride as f32;
            let total_anchors = grid_size * grid_size * NUM_ANCHORS;
            let n = scores.len().min(total_anchors);

            for a_idx in 0..n {
                let score = scores[a_idx];
                if score < SCORE_THRESHOLD {
                    continue;
                }
                let cell = a_idx / NUM_ANCHORS;
                let gy = (cell / grid_size) as f32;
                let gx = (cell % grid_size) as f32;
                let cx = gx * stride_f;
                let cy = gy * stride_f;

                let b_off = a_idx * 4;
                if b_off + 3 >= bboxes.len() {
                    continue;
                }
                let x1 = ((cx - bboxes[b_off] * stride_f) / scale).clamp(0.0, orig_w);
                let y1 = ((cy - bboxes[b_off + 1] * stride_f) / scale).clamp(0.0, orig_h);
                let x2 = ((cx + bboxes[b_off + 2] * stride_f) / scale).clamp(0.0, orig_w);
                let y2 = ((cy + bboxes[b_off + 3] * stride_f) / scale).clamp(0.0, orig_h);

                if (x2 - x1) < MIN_FACE_PX || (y2 - y1) < MIN_FACE_PX {
                    continue;
                }

                let mut kps = [[0.0f32; 2]; 5];
                if let Some(kd) = kps_data {
                    let k_off = a_idx * 10;
                    if k_off + 9 < kd.len() {
                        for p in 0..5 {
                            kps[p][0] = (cx + kd[k_off + p * 2] * stride_f) / scale;
                            kps[p][1] = (cy + kd[k_off + p * 2 + 1] * stride_f) / scale;
                        }
                    }
                } else {
                    // Fallback synthetic landmarks from bbox
                    let bw = x2 - x1;
                    let bh = y2 - y1;
                    kps = [
                        [x1 + bw * 0.32, y1 + bh * 0.38],
                        [x1 + bw * 0.68, y1 + bh * 0.38],
                        [x1 + bw * 0.50, y1 + bh * 0.58],
                        [x1 + bw * 0.36, y1 + bh * 0.78],
                        [x1 + bw * 0.64, y1 + bh * 0.78],
                    ];
                }

                candidates.push(RawDetection {
                    x1,
                    y1,
                    x2,
                    y2,
                    score,
                    kps,
                });
            }
        }

        let kept = nms(candidates, NMS_IOU_THRESHOLD);
        let mut results = Vec::with_capacity(kept.len());

        // 2. Align each detected face to 112x112 and run ArcFace recognition
        for det in kept {
            let aligned = warp_face_112(&rgb, &det.kps);
            let rec_plane = (REC_INPUT_SIZE * REC_INPUT_SIZE) as usize;
            let mut rec_input = vec![0.0f32; 3 * rec_plane];
            for (idx, px) in aligned.pixels().enumerate() {
                rec_input[idx] = (px[0] as f32 - 127.5) / 127.5;
                rec_input[rec_plane + idx] = (px[1] as f32 - 127.5) / 127.5;
                rec_input[2 * rec_plane + idx] = (px[2] as f32 - 127.5) / 127.5;
            }

            let rec_tensor = Tensor::from_array((
                [1usize, 3, REC_INPUT_SIZE as usize, REC_INPUT_SIZE as usize],
                rec_input,
            ))
            .map_err(|e| AppError::Internal(format!("ArcFace input tensor error: {e}")))?;

            let rec_in_name = self.rec_input_name.clone();
            let rec_out = self
                .recognizer
                .run(vec![(rec_in_name, DynValue::from(rec_tensor))])
                .map_err(|e| AppError::Internal(format!("ArcFace inference failed: {e}")))?;

            let (_, emb) = rec_out[0]
                .try_extract_tensor::<f32>()
                .map_err(|e| AppError::Internal(format!("ArcFace output extract failed: {e}")))?;

            let norm_emb = l2_normalize(emb);
            if norm_emb.len() != 512 {
                continue;
            }

            results.push(FaceDetection {
                bbox_x: (det.x1 / orig_w).clamp(0.0, 1.0),
                bbox_y: (det.y1 / orig_h).clamp(0.0, 1.0),
                bbox_w: ((det.x2 - det.x1) / orig_w).clamp(0.0, 1.0),
                bbox_h: ((det.y2 - det.y1) / orig_h).clamp(0.0, 1.0),
                confidence: det.score,
                embedding: norm_emb,
            });
        }

        Ok(results)
    }
}

fn iou(a: &RawDetection, b: &RawDetection) -> f32 {
    let xx1 = a.x1.max(b.x1);
    let yy1 = a.y1.max(b.y1);
    let xx2 = a.x2.min(b.x2);
    let yy2 = a.y2.min(b.y2);
    let inter = (xx2 - xx1).max(0.0) * (yy2 - yy1).max(0.0);
    let area_a = (a.x2 - a.x1).max(0.0) * (a.y2 - a.y1).max(0.0);
    let area_b = (b.x2 - b.x1).max(0.0) * (b.y2 - b.y1).max(0.0);
    let denom = area_a + area_b - inter;
    if denom > 0.0 { inter / denom } else { 0.0 }
}

fn nms(mut dets: Vec<RawDetection>, thresh: f32) -> Vec<RawDetection> {
    dets.sort_by(|a, b| b.score.total_cmp(&a.score));
    let mut kept = Vec::new();
    let mut suppressed = vec![false; dets.len()];

    for i in 0..dets.len() {
        if suppressed[i] {
            continue;
        }
        kept.push(dets[i].clone());
        for j in (i + 1)..dets.len() {
            if !suppressed[j] && iou(&dets[i], &dets[j]) > thresh {
                suppressed[j] = true;
            }
        }
    }
    kept
}

/// Closed-form 2D similarity transform mapping destination (112x112) coordinates
/// directly into source image coordinates for inverse bilinear sampling:
///   src_x = a * dst_x - b * dst_y + tx
///   src_y = b * dst_x + a * dst_y + ty
fn estimate_inverse_similarity(src: &[[f32; 2]; 5], dst: &[[f32; 2]; 5]) -> (f32, f32, f32, f32) {
    let mut mean_dx = 0.0f32;
    let mut mean_dy = 0.0f32;
    let mut mean_sx = 0.0f32;
    let mut mean_sy = 0.0f32;
    for i in 0..5 {
        mean_dx += dst[i][0];
        mean_dy += dst[i][1];
        mean_sx += src[i][0];
        mean_sy += src[i][1];
    }
    mean_dx /= 5.0;
    mean_dy /= 5.0;
    mean_sx /= 5.0;
    mean_sy /= 5.0;

    let mut denom = 0.0f32;
    let mut num_a = 0.0f32;
    let mut num_b = 0.0f32;
    for i in 0..5 {
        let dx = dst[i][0] - mean_dx;
        let dy = dst[i][1] - mean_dy;
        let sx = src[i][0] - mean_sx;
        let sy = src[i][1] - mean_sy;
        denom += dx * dx + dy * dy;
        num_a += dx * sx + dy * sy;
        num_b += dx * sy - dy * sx;
    }

    if denom < 1e-6 {
        return (1.0, 0.0, mean_sx - mean_dx, mean_sy - mean_dy);
    }

    let a = num_a / denom;
    let b = num_b / denom;
    let tx = mean_sx - (a * mean_dx - b * mean_dy);
    let ty = mean_sy - (b * mean_dx + a * mean_dy);
    (a, b, tx, ty)
}

fn warp_face_112(src: &RgbImage, src_kps: &[[f32; 2]; 5]) -> RgbImage {
    let (a, b, tx, ty) = estimate_inverse_similarity(src_kps, &ARCFACE_DST);
    let sw = src.width() as i32;
    let sh = src.height() as i32;
    let mut out = RgbImage::new(REC_INPUT_SIZE, REC_INPUT_SIZE);

    for dy in 0..REC_INPUT_SIZE {
        let dy_f = dy as f32;
        for dx in 0..REC_INPUT_SIZE {
            let dx_f = dx as f32;
            let sx = a * dx_f - b * dy_f + tx;
            let sy = b * dx_f + a * dy_f + ty;

            let x0 = sx.floor() as i32;
            let y0 = sy.floor() as i32;
            let fx = sx - x0 as f32;
            let fy = sy - y0 as f32;

            let sample = |x: i32, y: i32| -> [f32; 3] {
                if x < 0 || y < 0 || x >= sw || y >= sh {
                    [0.0, 0.0, 0.0]
                } else {
                    let p = src.get_pixel(x as u32, y as u32);
                    [p[0] as f32, p[1] as f32, p[2] as f32]
                }
            };

            let p00 = sample(x0, y0);
            let p10 = sample(x0 + 1, y0);
            let p01 = sample(x0, y0 + 1);
            let p11 = sample(x0 + 1, y0 + 1);

            let w00 = (1.0 - fx) * (1.0 - fy);
            let w10 = fx * (1.0 - fy);
            let w01 = (1.0 - fx) * fy;
            let w11 = fx * fy;

            let mut rgb = [0u8; 3];
            for c in 0..3 {
                let v = p00[c] * w00 + p10[c] * w10 + p01[c] * w01 + p11[c] * w11;
                rgb[c] = v.round().clamp(0.0, 255.0) as u8;
            }
            out.put_pixel(dx, dy, image::Rgb(rgb));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn similarity_transform_recovers_exact_scale_and_translation() {
        let src = ARCFACE_DST.map(|[x, y]| [x * 2.0 + 30.0, y * 2.0 + 50.0]);
        let (a, b, tx, ty) = estimate_inverse_similarity(&src, &ARCFACE_DST);
        assert!((a - 2.0).abs() < 1e-4);
        assert!(b.abs() < 1e-4);
        assert!((tx - 30.0).abs() < 1e-3);
        assert!((ty - 50.0).abs() < 1e-3);
    }
}
