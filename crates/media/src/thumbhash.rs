use image::RgbaImage;
use mephotos_core::error::AppError;

use crate::resize::resize_rgba_fit;

/// Generate a compact (~25 byte) ThumbHash placeholder from an RGBA image.
/// ThumbHash requires dimensions <= 100x100.
pub fn generate_thumbhash(rgba: &RgbaImage) -> Result<Vec<u8>, AppError> {
    let (w, h, small_rgba) = resize_rgba_fit(rgba, 100)?;
    Ok(thumbhash::rgba_to_thumb_hash(
        w as usize,
        h as usize,
        &small_rgba,
    ))
}
