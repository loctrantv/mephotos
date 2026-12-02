use fast_image_resize::images::{Image, ImageRef};
use fast_image_resize::{FilterType, PixelType, ResizeAlg, ResizeOptions, Resizer};
use image::{DynamicImage, RgbaImage};
use mephotos_core::error::AppError;
use mephotos_core::models::{GeneratedVariant, VariantType};

/// Apply standard EXIF Orientation (1..=8) so resized variants render upright.
pub fn apply_orientation(img: DynamicImage, orientation: u32) -> DynamicImage {
    match orientation {
        2 => img.fliph(),
        3 => img.rotate180(),
        4 => img.flipv(),
        5 => img.rotate90().fliph(),
        6 => img.rotate90(),
        7 => img.rotate270().fliph(),
        8 => img.rotate270(),
        _ => img,
    }
}

/// Resize an RGBA image to fit within `max_edge` (maintaining aspect ratio, never upscaling).
pub fn resize_rgba_fit(rgba: &RgbaImage, max_edge: u32) -> Result<(u32, u32, Vec<u8>), AppError> {
    let src_w = rgba.width();
    let src_h = rgba.height();
    if src_w == 0 || src_h == 0 {
        return Err(AppError::MediaProcessing("Image has zero dimensions".to_string()));
    }

    let (dst_w, dst_h) = compute_fit_dimensions(src_w, src_h, max_edge);
    if dst_w == src_w && dst_h == src_h {
        return Ok((src_w, src_h, rgba.as_raw().clone()));
    }

    let src_image = ImageRef::new(src_w, src_h, rgba.as_raw(), PixelType::U8x4)
        .map_err(|e| AppError::MediaProcessing(format!("Source buffer error: {e}")))?;
    let mut dst_image = Image::new(dst_w, dst_h, PixelType::U8x4);

    let mut resizer = Resizer::new();
    let options = ResizeOptions::new().resize_alg(ResizeAlg::Convolution(FilterType::Lanczos3));
    resizer
        .resize(&src_image, &mut dst_image, Some(&options))
        .map_err(|e| AppError::MediaProcessing(format!("Resize failed: {e}")))?;

    Ok((dst_w, dst_h, dst_image.into_vec()))
}

pub fn encode_webp(rgba: &[u8], width: u32, height: u32, quality: f32) -> Result<Vec<u8>, AppError> {
    let encoder = webp::Encoder::from_rgba(rgba, width, height);
    let mem = encoder.encode(quality);
    Ok(mem.to_vec())
}

/// Generate `thumb_sm` (300px) and `preview` (1920px), plus `large` (3840px) if source > 2560px.
pub fn generate_variants(rgba: &RgbaImage) -> Result<Vec<GeneratedVariant>, AppError> {
    let mut variants = Vec::with_capacity(3);

    let specs: &[(VariantType, u32, f32, bool)] = &[
        (VariantType::ThumbSm, 300, 78.0, true),
        (VariantType::Preview, 1920, 84.0, true),
        (VariantType::Large, 3840, 88.0, false),
    ];

    let max_src = rgba.width().max(rgba.height());

    for &(variant_type, max_edge, quality, always_generate) in specs {
        if !always_generate && max_src <= 2560 {
            continue;
        }
        let (w, h, resized_rgba) = resize_rgba_fit(rgba, max_edge)?;
        let webp_bytes = encode_webp(&resized_rgba, w, h, quality)?;
        variants.push(GeneratedVariant {
            variant_type,
            mime_type: "image/webp".to_string(),
            width: w as i32,
            height: h as i32,
            bytes: webp_bytes,
        });
    }

    Ok(variants)
}

fn compute_fit_dimensions(w: u32, h: u32, max_edge: u32) -> (u32, u32) {
    let longest = w.max(h);
    if longest <= max_edge {
        return (w, h);
    }
    let scale = max_edge as f64 / longest as f64;
    let new_w = ((w as f64 * scale).round() as u32).max(1);
    let new_h = ((h as f64 * scale).round() as u32).max(1);
    (new_w, new_h)
}

/// Crop a square portrait avatar around a normalized face bounding box `(0..1)` with 35% padding,
/// resize to 256x256, and encode as WebP.
pub fn crop_face_webp(
    image_bytes: &[u8],
    bbox_x: f32,
    bbox_y: f32,
    bbox_w: f32,
    bbox_h: f32,
) -> Result<Vec<u8>, AppError> {
    let decoded = image::load_from_memory(image_bytes)
        .map_err(|e| AppError::MediaProcessing(format!("Failed decoding image for face crop: {e}")))?;
    let rgba = decoded.to_rgba8();
    let img_w = rgba.width() as f32;
    let img_h = rgba.height() as f32;

    let cx = (bbox_x + bbox_w * 0.5) * img_w;
    let cy = (bbox_y + bbox_h * 0.5) * img_h;
    let base_side = (bbox_w * img_w).max(bbox_h * img_h);
    let side = (base_side * 1.7).max(48.0).min(img_w.min(img_h));

    let x0 = (cx - side * 0.5).clamp(0.0, (img_w - side).max(0.0)).floor() as u32;
    let y0 = (cy - side * 0.5).clamp(0.0, (img_h - side).max(0.0)).floor() as u32;
    let crop_w = (side.round() as u32).min(rgba.width().saturating_sub(x0)).max(1);
    let crop_h = (side.round() as u32).min(rgba.height().saturating_sub(y0)).max(1);

    let cropped = image::imageops::crop_imm(&rgba, x0, y0, crop_w, crop_h).to_image();
    let (w, h, resized) = resize_rgba_fit(&cropped, 256)?;
    encode_webp(&resized, w, h, 82.0)
}
