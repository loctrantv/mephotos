use reverse_geocoder::ReverseGeocoder;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReverseGeocodeResult {
    pub country: Option<String>,
    pub state: Option<String>,
    pub city: Option<String>,
    pub display_name: String,
}

pub struct OfflineGeocoder {
    inner: ReverseGeocoder,
}

impl OfflineGeocoder {
    pub fn new() -> Self {
        Self {
            inner: ReverseGeocoder::new(),
        }
    }

    pub fn lookup(&self, latitude: f64, longitude: f64) -> ReverseGeocodeResult {
        let hit = self.inner.search((latitude, longitude));
        let rec = hit.record;

        let city = non_empty(&rec.name);
        let state = non_empty(&rec.admin1);
        let country = country_name_from_cc(&rec.cc);

        let mut parts: Vec<String> = Vec::new();
        if let Some(ref c) = city {
            parts.push(c.clone());
        }
        if let Some(ref s) = state
            && Some(s.as_str()) != city.as_deref()
        {
            parts.push(s.clone());
        }
        if let Some(ref co) = country {
            parts.push(co.clone());
        }

        let display_name = if parts.is_empty() {
            format!("{latitude:.3}, {longitude:.3}")
        } else {
            parts.join(", ")
        };

        ReverseGeocodeResult {
            country,
            state,
            city,
            display_name,
        }
    }
}

impl Default for OfflineGeocoder {
    fn default() -> Self {
        Self::new()
    }
}

fn non_empty(s: &str) -> Option<String> {
    let trimmed = s.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_string())
    }
}

fn country_name_from_cc(cc: &str) -> Option<String> {
    let upper = cc.trim().to_uppercase();
    if upper.is_empty() {
        return None;
    }
    let name = match upper.as_str() {
        "VN" => "Vietnam",
        "US" => "United States",
        "GB" => "United Kingdom",
        "JP" => "Japan",
        "KR" => "South Korea",
        "CN" => "China",
        "TW" => "Taiwan",
        "HK" => "Hong Kong",
        "TH" => "Thailand",
        "SG" => "Singapore",
        "MY" => "Malaysia",
        "ID" => "Indonesia",
        "PH" => "Philippines",
        "KH" => "Cambodia",
        "LA" => "Laos",
        "AU" => "Australia",
        "NZ" => "New Zealand",
        "CA" => "Canada",
        "FR" => "France",
        "DE" => "Germany",
        "IT" => "Italy",
        "ES" => "Spain",
        "CH" => "Switzerland",
        "NL" => "Netherlands",
        "BE" => "Belgium",
        "AT" => "Austria",
        "SE" => "Sweden",
        "NO" => "Norway",
        "FI" => "Finland",
        "DK" => "Denmark",
        "PT" => "Portugal",
        "GR" => "Greece",
        "RU" => "Russia",
        "IN" => "India",
        "AE" => "United Arab Emirates",
        "TR" => "Turkey",
        "BR" => "Brazil",
        "MX" => "Mexico",
        _ => return Some(upper),
    };
    Some(name.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_vietnam_cities_offline() {
        let geo = OfflineGeocoder::new();
        let hanoi = geo.lookup(21.0285, 105.8542);
        assert_eq!(hanoi.country.as_deref(), Some("Vietnam"));
        assert!(!hanoi.display_name.is_empty());

        let dalat = geo.lookup(11.9404, 108.4583);
        assert_eq!(dalat.country.as_deref(), Some("Vietnam"));
    }
}
