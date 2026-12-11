use std::path::Path;

use serde::{Deserialize, Serialize};
use tauri::{async_runtime, AppHandle, State};

use crate::{market::MarketState, workspace_preferences};

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum MarketRegion {
    #[default]
    Global,
    Mainland,
}

impl MarketRegion {
    fn preference(self) -> &'static str {
        match self {
            Self::Global => "global",
            Self::Mainland => "mainland",
        }
    }

    pub(crate) fn sdk_region(self) -> &'static str {
        match self {
            Self::Global => "hk",
            Self::Mainland => "cn",
        }
    }

    pub(crate) fn api_url(self) -> &'static str {
        match self {
            Self::Global => "https://openapi.longbridge.com",
            Self::Mainland => "https://openapi.longbridge.cn",
        }
    }

    pub(crate) fn quote_url(self) -> &'static str {
        match self {
            Self::Global => "wss://openapi-quote.longbridge.com/v2",
            Self::Mainland => "wss://openapi-quote.longbridge.cn/v2",
        }
    }

    pub(crate) fn load(directory: &Path) -> rusqlite::Result<Self> {
        let value = workspace_preferences::read_market_region(directory)?;
        Ok(match value.as_deref() {
            Some("mainland") => Self::Mainland,
            _ => Self::Global,
        })
    }
}

#[derive(Serialize)]
pub(crate) struct MarketRegionSettings {
    selected: MarketRegion,
    active: MarketRegion,
}

const SETTINGS_ERROR: &str = "无法访问长桥域名设置。";

#[tauri::command]
pub(crate) async fn get_market_region(
    app: AppHandle,
    state: State<'_, MarketState>,
) -> Result<MarketRegionSettings, String> {
    let directory = crate::platform::app_directory(&app).map_err(|_| SETTINGS_ERROR)?;
    let active = state.region;
    async_runtime::spawn_blocking(move || {
        let selected = MarketRegion::load(&directory).map_err(|_| SETTINGS_ERROR)?;
        Ok(MarketRegionSettings { selected, active })
    })
    .await
    .map_err(|_| SETTINGS_ERROR)?
}

#[tauri::command]
pub(crate) async fn set_market_region(
    app: AppHandle,
    state: State<'_, MarketState>,
    region: MarketRegion,
) -> Result<MarketRegionSettings, String> {
    let directory = crate::platform::app_directory(&app).map_err(|_| SETTINGS_ERROR)?;
    let active = state.region;
    async_runtime::spawn_blocking(move || {
        workspace_preferences::write_market_region(&directory, region.preference())
            .map_err(|_| SETTINGS_ERROR)?;
        Ok(MarketRegionSettings { selected: region, active })
    })
    .await
    .map_err(|_| SETTINGS_ERROR)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stored_region_selects_matching_rest_quote_and_oauth_hosts() {
        let root = tempfile::tempdir().unwrap();
        for (saved, expected, tld, sdk) in [
            (None, MarketRegion::Global, "com", "hk"),
            (Some("mainland"), MarketRegion::Mainland, "cn", "cn"),
            (Some("other"), MarketRegion::Global, "com", "hk"),
        ] {
            if let Some(saved) = saved {
                workspace_preferences::write_market_region(root.path(), saved).unwrap();
            }
            let region = MarketRegion::load(root.path()).unwrap();
            assert_eq!(region, expected);
            assert_eq!(region.api_url(), format!("https://openapi.longbridge.{tld}"));
            assert_eq!(region.quote_url(), format!("wss://openapi-quote.longbridge.{tld}/v2"));
            assert_eq!(region.sdk_region(), sdk);
        }
    }
}
