pub mod exif;
pub mod resize;
pub mod thumbhash;

use mephotos_core::error::AppError;
use mephotos_core::models::ProcessedMedia;

/// Full CPU-bound image processing pipeline (run inside `tokio::task::spawn_blocking`):
/// 1. Extract EXIF metadata (taken_at, GPS, camera/lens, orientation)
/// 2. Decode image and normalize orientation
/// 3. Generate WebP variants (`thumb_sm`, `preview`, optional `large`)
/// 4. Generate compact ~25-byte ThumbHash placeholder
pub fn process_image(raw_bytes: &[u8]) -> Result<ProcessedMedia, AppError> {
    let extracted_exif = exif::extract_exif(raw_bytes);

    let decoded = image::load_from_memory(raw_bytes)
        .map_err(|e| AppError::MediaProcessing(format!("Failed to decode image: {e}")))?;

    let oriented = resize::apply_orientation(decoded, extracted_exif.orientation);
    let width = oriented.width() as i32;
    let height = oriented.height() as i32;

    let rgba = oriented.to_rgba8();
    let thumbhash_bytes = thumbhash::generate_thumbhash(&rgba)?;
    let variants = resize::generate_variants(&rgba)?;

    Ok(ProcessedMedia {
        width,
        height,
        thumbhash: thumbhash_bytes,
        exif: extracted_exif,
        variants,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageFormat, Rgb, RgbImage};
    use mephotos_core::models::VariantType;
    use std::io::Cursor;

    #[test]
    fn process_synthetic_jpeg_produces_webp_and_thumbhash() {
        let mut img = RgbImage::new(800, 600);
        for (x, y, pixel) in img.enumerate_pixels_mut() {
            *pixel = Rgb([(x % 256) as u8, (y % 256) as u8, 128]);
        }

        let mut buf = Cursor::new(Vec::new());
        img.write_to(&mut buf, ImageFormat::Jpeg)
            .expect("encode jpeg");

        let processed = process_image(buf.get_ref()).expect("process image");
        assert_eq!(processed.width, 800);
        assert_eq!(processed.height, 600);
        assert!(!processed.thumbhash.is_empty());
        assert!(processed.thumbhash.len() <= 40);

        // Expect thumb_sm (300x225) and preview (800x600 since <= 1920)
        assert!(processed
            .variants
            .iter()
            .any(|v| v.variant_type == VariantType::ThumbSm && v.width == 300 && v.height == 225));
        assert!(processed
            .variants
            .iter()
            .any(|v| v.variant_type == VariantType::Preview && v.width == 800 && v.height == 600));

        // Verify generated WebP header ("RIFF....WEBP")
        for v in &processed.variants {
            assert_eq!(v.mime_type, "image/webp");
            assert!(v.bytes.len() > 12);
            assert_eq!(&v.bytes[0..4], b"RIFF");
            assert_eq!(&v.bytes[8..12], b"WEBP");
        }
    }
}
