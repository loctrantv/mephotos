use std::io::Cursor;

use chrono::{DateTime, NaiveDateTime, Utc};
use exif::{In, Reader, Tag, Value};
use mephotos_core::models::ExtractedExif;
use serde_json::{Map, Value as JsonValue};

/// Extract EXIF metadata from raw image bytes. Never fails the pipeline if EXIF is absent.
pub fn extract_exif(raw_bytes: &[u8]) -> ExtractedExif {
    let mut cursor = Cursor::new(raw_bytes);
    let Ok(exif) = Reader::new().read_from_container(&mut cursor) else {
        return ExtractedExif {
            orientation: 1,
            ..Default::default()
        };
    };

    let orientation = exif
        .get_field(Tag::Orientation, In::PRIMARY)
        .and_then(|f| f.value.get_uint(0))
        .unwrap_or(1);

    let taken_at = get_ascii(&exif, Tag::DateTimeOriginal)
        .or_else(|| get_ascii(&exif, Tag::DateTimeDigitized))
        .or_else(|| get_ascii(&exif, Tag::DateTime))
        .and_then(|s| parse_exif_datetime(&s));

    let latitude = parse_gps_coord(&exif, Tag::GPSLatitude, Tag::GPSLatitudeRef, 'S');
    let longitude = parse_gps_coord(&exif, Tag::GPSLongitude, Tag::GPSLongitudeRef, 'W');

    let camera_make = get_ascii(&exif, Tag::Make);
    let camera_model = get_ascii(&exif, Tag::Model);
    let lens_model = get_ascii(&exif, Tag::LensModel);
    let focal_length = get_rational_f32(&exif, Tag::FocalLength);
    let aperture = get_rational_f32(&exif, Tag::FNumber);
    let shutter_speed = exif
        .get_field(Tag::ExposureTime, In::PRIMARY)
        .map(|f| f.display_value().to_string());
    let iso = exif
        .get_field(Tag::PhotographicSensitivity, In::PRIMARY)
        .and_then(|f| f.value.get_uint(0))
        .map(|v| v as i32);

    let mut raw_map = Map::new();
    for field in exif.fields() {
        let key = format!("{:?}", field.tag);
        let val = field.display_value().with_unit(&exif).to_string();
        raw_map.insert(key, JsonValue::String(val));
    }

    ExtractedExif {
        taken_at,
        latitude,
        longitude,
        camera_make,
        camera_model,
        lens_model,
        focal_length,
        aperture,
        shutter_speed,
        iso,
        orientation,
        exif_raw: if raw_map.is_empty() {
            None
        } else {
            Some(JsonValue::Object(raw_map))
        },
    }
}

fn get_ascii(exif: &exif::Exif, tag: Tag) -> Option<String> {
    let field = exif.get_field(tag, In::PRIMARY)?;
    match &field.value {
        Value::Ascii(vecs) => {
            let s = vecs
                .first()
                .map(|b| String::from_utf8_lossy(b).trim().trim_matches('\0').to_string())?;
            if s.is_empty() { None } else { Some(s) }
        }
        _ => {
            let s = field.display_value().to_string().trim().trim_matches('"').to_string();
            if s.is_empty() { None } else { Some(s) }
        }
    }
}

fn get_rational_f32(exif: &exif::Exif, tag: Tag) -> Option<f32> {
    let field = exif.get_field(tag, In::PRIMARY)?;
    match &field.value {
        Value::Rational(vals) => vals.first().and_then(|r| {
            if r.denom == 0 {
                None
            } else {
                Some((r.num as f64 / r.denom as f64) as f32)
            }
        }),
        _ => None,
    }
}

fn parse_gps_coord(
    exif: &exif::Exif,
    coord_tag: Tag,
    ref_tag: Tag,
    neg_ref: char,
) -> Option<f64> {
    let field = exif.get_field(coord_tag, In::PRIMARY)?;
    let rationals = match &field.value {
        Value::Rational(vals) if vals.len() >= 3 => vals,
        _ => return None,
    };
    if rationals[0].denom == 0 || rationals[1].denom == 0 || rationals[2].denom == 0 {
        return None;
    }

    let deg = rationals[0].to_f64();
    let min = rationals[1].to_f64();
    let sec = rationals[2].to_f64();
    let mut decimal = deg + min / 60.0 + sec / 3600.0;

    if let Some(ref_val) = get_ascii(exif, ref_tag)
        && ref_val.to_uppercase().starts_with(neg_ref)
    {
        decimal = -decimal;
    }

    if decimal.is_finite() {
        Some(decimal)
    } else {
        None
    }
}

fn parse_exif_datetime(raw: &str) -> Option<DateTime<Utc>> {
    let trimmed = raw.trim();
    for fmt in ["%Y:%m:%d %H:%M:%S", "%Y-%m-%d %H:%M:%S"] {
        if let Ok(naive) = NaiveDateTime::parse_from_str(trimmed, fmt) {
            return Some(DateTime::<Utc>::from_naive_utc_and_offset(naive, Utc));
        }
    }
    None
}
