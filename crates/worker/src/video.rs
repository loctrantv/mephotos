use std::path::Path;

use chrono::{DateTime, Utc};
use mephotos_core::error::AppError;
use mephotos_core::models::{ExtractedExif, ProcessedMedia};
use tokio::process::Command;

pub struct ProcessedVideo {
    pub media: ProcessedMedia,
    pub duration_ms: i32,
}

pub fn is_video_media(mime_type: &str, filename: &str) -> bool {
    if mime_type.to_lowercase().starts_with("video/") {
        return true;
    }
    let lower = filename.to_lowercase();
    [".mp4", ".mov", ".webm", ".mkv", ".m4v", ".avi", ".3gp"]
        .iter()
        .any(|ext| lower.ends_with(ext))
}

/// Extract metadata via `ffprobe` and a sharp poster frame via `ffmpeg`, then run `mephotos-media`
/// to generate WebP `thumb_sm`, `preview`, and `ThumbHash`.
pub async fn process_video_file(file_path: &Path) -> Result<ProcessedVideo, AppError> {
    let probe_out = Command::new("ffprobe")
        .args([
            "-v",
            "quiet",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
        ])
        .arg(file_path)
        .output()
        .await
        .map_err(|e| AppError::MediaProcessing(format!("Failed running ffprobe: {e}")))?;

    if !probe_out.status.success() {
        let stderr = String::from_utf8_lossy(&probe_out.stderr);
        return Err(AppError::MediaProcessing(format!("ffprobe failed: {stderr}")));
    }

    let probe_json: serde_json::Value = serde_json::from_slice(&probe_out.stdout)
        .map_err(|e| AppError::MediaProcessing(format!("Invalid ffprobe JSON: {e}")))?;

    let duration_secs = probe_json
        .pointer("/format/duration")
        .and_then(|v| v.as_str())
        .and_then(|s| s.parse::<f64>().ok())
        .unwrap_or(0.0);
    let duration_ms = ((duration_secs * 1000.0).round() as i32).max(1);

    let tags = probe_json.pointer("/format/tags");
    let taken_at = tags
        .and_then(|t| t.get("creation_time"))
        .and_then(|v| v.as_str())
        .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
        .map(|dt| dt.with_timezone(&Utc));

    let (latitude, longitude) = tags
        .and_then(|t| {
            t.get("location")
                .or_else(|| t.get("com.apple.quicktime.location.ISO6709"))
        })
        .and_then(|v| v.as_str())
        .and_then(parse_iso6709_gps)
        .map(|(lat, lon)| (Some(lat), Some(lon)))
        .unwrap_or((None, None));

    let camera_make = tags
        .and_then(|t| t.get("com.apple.quicktime.make").or_else(|| t.get("make")))
        .and_then(|v| v.as_str())
        .map(ToString::to_string);
    let camera_model = tags
        .and_then(|t| t.get("com.apple.quicktime.model").or_else(|| t.get("model")))
        .and_then(|v| v.as_str())
        .map(ToString::to_string);

    // Seek slightly into video to avoid black opening frames
    let seek_secs = if duration_secs > 2.0 {
        1.0
    } else {
        (duration_secs * 0.25).max(0.0)
    };

    let frame_out = Command::new("ffmpeg")
        .args([
            "-v",
            "error",
            "-ss",
            &format!("{seek_secs:.2}"),
            "-i",
        ])
        .arg(file_path)
        .args([
            "-frames:v",
            "1",
            "-q:v",
            "2",
            "-f",
            "image2pipe",
            "-vcodec",
            "mjpeg",
            "pipe:1",
        ])
        .output()
        .await
        .map_err(|e| AppError::MediaProcessing(format!("Failed running ffmpeg: {e}")))?;

    if !frame_out.status.success() || frame_out.stdout.is_empty() {
        let stderr = String::from_utf8_lossy(&frame_out.stderr);
        return Err(AppError::MediaProcessing(format!(
            "ffmpeg poster frame extraction failed: {stderr}"
        )));
    }

    let frame_bytes = frame_out.stdout;
    let mut processed = tokio::task::spawn_blocking(move || mephotos_media::process_image(&frame_bytes))
        .await
        .map_err(|e| AppError::Internal(format!("Video frame task panicked: {e}")))??;

    processed.exif = ExtractedExif {
        taken_at,
        latitude,
        longitude,
        camera_make,
        camera_model,
        orientation: 1,
        exif_raw: Some(probe_json),
        ..Default::default()
    };

    Ok(ProcessedVideo {
        media: processed,
        duration_ms,
    })
}

/// Parse ISO 6709 GPS string such as `+11.9404+108.4583/` or `+37.7749-122.4194+015.000/`.
fn parse_iso6709_gps(raw: &str) -> Option<(f64, f64)> {
    let trimmed = raw.trim().trim_end_matches('/');
    let mut indices = Vec::new();
    for (idx, ch) in trimmed.char_indices() {
        if ch == '+' || ch == '-' {
            indices.push(idx);
        }
    }
    if indices.len() < 2 {
        return None;
    }
    let lat_str = &trimmed[indices[0]..indices[1]];
    let lon_end = indices.get(2).copied().unwrap_or(trimmed.len());
    let lon_str = &trimmed[indices[1]..lon_end];

    let lat: f64 = lat_str.parse().ok()?;
    let lon: f64 = lon_str.parse().ok()?;
    if lat.is_finite() && lon.is_finite() && (-90.0..=90.0).contains(&lat) && (-180.0..=180.0).contains(&lon) {
        Some((lat, lon))
    } else {
        None
    }
}
