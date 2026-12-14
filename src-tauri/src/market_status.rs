use std::{
    collections::BTreeMap,
    sync::atomic::{AtomicU64, Ordering},
    time::{Duration, Instant},
};

use longbridge::{
    httpclient::{HttpClient, Json, Method},
    market::TradeStatus,
};
use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, State};
use time::OffsetDateTime;
use tokio::{sync::Mutex, time::timeout};

use super::{cached_config, data_directory, MarketState, REQUEST_TIMEOUT};

const STATUS_ENDPOINT: &str = "/v1/quote/market-status";
const STATUS_TTL: Duration = Duration::from_secs(15);
const RETRY_TTL: Duration = Duration::from_secs(5);

#[derive(Clone, Copy, Debug, PartialOrd, Ord, PartialEq, Eq, Serialize)]
#[serde(rename_all = "UPPERCASE")]
enum Exchange {
    Us,
    Hk,
    Cn,
    Sh,
    Sz,
    Sg,
}

impl Exchange {
    fn parse(value: &str) -> Option<Self> {
        match value.to_ascii_uppercase().as_str() {
            "US" => Some(Self::Us),
            "HK" => Some(Self::Hk),
            "CN" => Some(Self::Cn),
            "SH" => Some(Self::Sh),
            "SZ" => Some(Self::Sz),
            "SG" => Some(Self::Sg),
            _ => None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Phase {
    Pre,
    Regular,
    Break,
    Post,
    Overnight,
    Auction,
    Halted,
    Closed,
    Unknown,
}

impl From<TradeStatus> for Phase {
    fn from(status: TradeStatus) -> Self {
        use TradeStatus as Status;
        match status.normalize() {
            Status::US_PREV => Self::Pre,
            Status::TRADING | Status::US_TRADING => Self::Regular,
            Status::MORNING_CLOSING | Status::NOON_CLOSING | Status::REALTIME_QUOTE => Self::Break,
            Status::US_AFTER | Status::AFTER_FIX => Self::Post,
            Status::US_NIGHT => Self::Overnight,
            Status::OPEN_BID | Status::CLOSE_BID => Self::Auction,
            Status::US_STOP | Status::STOP | Status::COMMON_SUSPEND | Status::FUSE => Self::Halted,
            Status::CLOSING | Status::HALF_CLOSING | Status::US_CLOSING | Status::NOT_OPENED => {
                Self::Closed
            }
            _ => Self::Unknown,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
struct Reading {
    phase: Phase,
    #[serde(skip_serializing_if = "Option::is_none")]
    timestamp: Option<i64>,
}

impl Reading {
    fn parse(row: &Value, phase: &str, timestamp: &str) -> Self {
        let phase = wire_integer(&row[phase])
            .and_then(|code| i32::try_from(code).ok())
            .map_or(Phase::Unknown, |code| TradeStatus::from(code).into());
        let timestamp =
            wire_integer(&row[timestamp]).filter(|seconds| (1..=253_402_300_799).contains(seconds));
        Self { phase, timestamp }
    }

    fn more_recent(self, other: Self) -> Self {
        // Prefer a usable status over an account placeholder. When both are
        // usable, prefer the provider's more recent status event.
        let rank = |sample: Self| (sample.phase != Phase::Unknown, sample.timestamp);
        if rank(other) > rank(self) {
            other
        } else {
            self
        }
    }
}

fn wire_integer(value: &Value) -> Option<i64> {
    value.as_i64().or_else(|| value.as_str()?.parse().ok())
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
struct ExchangeStatus {
    market: Exchange,
    #[serde(flatten)]
    current: Reading,
    #[serde(skip_serializing_if = "Option::is_none")]
    delayed: Option<Reading>,
}

fn decode_exchanges(data: &Value) -> Option<Vec<ExchangeStatus>> {
    let data = data.as_object()?;
    let Some(rows) = data.get("market_time").filter(|rows| !rows.is_null()) else {
        return Some(Vec::new());
    };
    let mut exchanges = BTreeMap::<Exchange, ExchangeStatus>::new();
    for row in rows.as_array()? {
        let Some(market) = row["market"].as_str().and_then(Exchange::parse) else {
            continue;
        };
        let current = Reading::parse(row, "trade_status", "timestamp");
        let delayed = Reading::parse(row, "delay_trade_status", "delay_timestamp");
        let delayed = (delayed.phase != Phase::Unknown).then_some(delayed);
        exchanges
            .entry(market)
            .and_modify(|old| {
                old.current = old.current.more_recent(current);
                if let Some(next) = delayed {
                    old.delayed = Some(
                        old.delayed
                            .map_or(next, |previous| previous.more_recent(next)),
                    );
                }
            })
            .or_insert(ExchangeStatus {
                market,
                current,
                delayed,
            });
    }
    Some(exchanges.into_values().collect())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
enum ReadStatus {
    Available,
    Unavailable,
    Error,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExchangeStatuses {
    status: ReadStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    fetched_at: Option<i64>,
    statuses: Vec<ExchangeStatus>,
}

impl ExchangeStatuses {
    fn empty(status: ReadStatus) -> Self {
        Self {
            status,
            fetched_at: None,
            statuses: Vec::new(),
        }
    }

    fn from_provider(data: &Value) -> Self {
        let Some(statuses) = decode_exchanges(data) else {
            return Self::empty(ReadStatus::Error);
        };
        Self {
            status: if statuses.is_empty() {
                ReadStatus::Unavailable
            } else {
                ReadStatus::Available
            },
            fetched_at: i64::try_from(OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000)
                .ok(),
            statuses,
        }
    }
}

struct CachedStatuses {
    response: ExchangeStatuses,
    generation: u64,
    expires: Instant,
}

#[derive(Default)]
pub(super) struct StatusCache {
    generation: AtomicU64,
    cached: Mutex<Option<CachedStatuses>>,
}

impl StatusCache {
    pub(super) fn invalidate(&self) {
        self.generation.fetch_add(1, Ordering::AcqRel);
    }
}

async fn status_client(app: &AppHandle, state: &MarketState) -> Option<HttpClient> {
    let existing = {
        let session = state.session().await;
        session
            .as_ref()
            .and_then(|session| session.screener_http.clone())
    };
    if existing.is_some() {
        return existing;
    }
    cached_config(&data_directory(app).ok()?, state.routes.active())
        .await
        .ok()?
        .screener_http
}

async fn fetch_statuses(http: HttpClient) -> ExchangeStatuses {
    // The SDK's MarketStatusResponse requires live and delayed fields on every
    // row. Decode the documented optional fields through the same HTTP client.
    let request = http
        .request(Method::GET, STATUS_ENDPOINT)
        .response::<Json<Value>>()
        .send();
    match timeout(REQUEST_TIMEOUT, request).await {
        Ok(Ok(Json(data))) => ExchangeStatuses::from_provider(&data),
        Ok(Err(error)) => {
            let status = if longbridge::Error::from(error).openapi_error_code() == Some(301604) {
                ReadStatus::Unavailable
            } else {
                ReadStatus::Error
            };
            ExchangeStatuses::empty(status)
        }
        Err(_) => ExchangeStatuses::empty(ReadStatus::Error),
    }
}

#[tauri::command]
pub async fn read_market_exchange_statuses(
    app: AppHandle,
    state: State<'_, MarketState>,
) -> Result<ExchangeStatuses, String> {
    let cache = &state.exchange_status;
    // Serialize the one all-exchange pull. Other callers share this result.
    let mut cached = cache.cached.lock().await;
    let generation = cache.generation.load(Ordering::Acquire);
    if let Some(entry) = cached
        .as_ref()
        .filter(|entry| entry.generation == generation && entry.expires > Instant::now())
    {
        return Ok(entry.response.clone());
    }
    let response = if let Some(http) = status_client(&app, &state).await {
        fetch_statuses(http).await
    } else {
        ExchangeStatuses::empty(ReadStatus::Unavailable)
    };
    if cache.generation.load(Ordering::Acquire) != generation {
        return Ok(ExchangeStatuses::empty(ReadStatus::Unavailable));
    }
    let ttl = if response.status == ReadStatus::Available {
        STATUS_TTL
    } else {
        RETRY_TTL
    };
    *cached = Some(CachedStatuses {
        response: response.clone(),
        generation,
        expires: Instant::now() + ttl,
    });
    Ok(response)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn reports_live_and_delayed_readings_independently() {
        let response = ExchangeStatuses::from_provider(&json!({
            "market_time": [
                {
                    "market": "US",
                    "trade_status": 202,
                    "timestamp": "1796781600",
                    "delay_trade_status": 201,
                    "delay_timestamp": 1796780700
                },
                {
                    "market": "HK",
                    "delay_trade_status": 106,
                    "delay_timestamp": 1796780400
                },
                {
                    "market": "SG",
                    "delay_trade_status": 0,
                    "delay_timestamp": 0
                }
            ]
        }));

        let wire = serde_json::to_value(response).unwrap();
        assert_eq!(wire["status"], "available");
        assert!(wire["fetchedAt"].as_i64().unwrap() > 1_700_000_000_000);
        assert_eq!(
            wire["statuses"],
            json!([
                {
                    "market": "US",
                    "phase": "regular",
                    "timestamp": 1796781600,
                    "delayed": {"phase": "pre", "timestamp": 1796780700}
                },
                {
                    "market": "HK",
                    "phase": "unknown",
                    "delayed": {"phase": "break", "timestamp": 1796780400}
                },
                {"market": "SG", "phase": "unknown"}
            ])
        );
    }

    #[test]
    fn leaves_unsupported_or_absent_statuses_unavailable() {
        for data in [
            json!({}),
            json!({"market_time": null}),
            json!({"market_time": []}),
            json!({"market_time": [{"market": "Crypto", "trade_status": 105}]}),
        ] {
            let response = ExchangeStatuses::from_provider(&data);
            assert_eq!(response.status, ReadStatus::Unavailable);
            assert!(response.statuses.is_empty());
            assert!(response.fetched_at.is_some());
        }

        let malformed = ExchangeStatuses::from_provider(&json!({"market_time": {}}));
        assert_eq!(malformed.status, ReadStatus::Error);
        assert!(malformed.fetched_at.is_none());
    }

    #[test]
    fn keeps_exact_exchanges_and_preferred_readings() {
        let statuses = decode_exchanges(&json!({
            "market_time": [
                {"market": "CN", "trade_status": 108, "timestamp": 1796780600},
                {"market": "SH", "trade_status": 105, "timestamp": 1796780500},
                {"market": "SZ", "trade_status": 107, "timestamp": 1796781600000_i64},
                {"market": "US", "trade_status": 210, "timestamp": 1796781800},
                {
                    "market": "US",
                    "trade_status": 99,
                    "timestamp": 1796781900,
                    "delay_trade_status": 206
                },
                {"market": "US", "trade_status": 204, "timestamp": 1796781700}
            ]
        }))
        .unwrap();
        let wire = serde_json::to_value(statuses).unwrap();
        assert_eq!(
            wire,
            json!([
                {
                    "market": "US",
                    "phase": "regular",
                    "timestamp": 1796781800,
                    "delayed": {"phase": "pre"}
                },
                {"market": "CN", "phase": "closed", "timestamp": 1796780600},
                {"market": "SH", "phase": "regular", "timestamp": 1796780500},
                {"market": "SZ", "phase": "auction"}
            ])
        );
    }

    #[test]
    fn respects_provider_phase_aliases_and_unknown_codes() {
        let phases = [
            (102, Phase::Auction),
            (103, Phase::Break),
            (105, Phase::Regular),
            (108, Phase::Closed),
            (123, Phase::Break),
            (201, Phase::Pre),
            (203, Phase::Post),
            (205, Phase::Halted),
            (207, Phase::Overnight),
            (209, Phase::Closed),
            (2001, Phase::Halted),
            (0, Phase::Unknown),
            (9999, Phase::Unknown),
        ];
        for (code, phase) in phases {
            assert_eq!(Phase::from(TradeStatus::from(code)), phase, "{code}");
        }
    }

    #[tokio::test]
    #[ignore = "uses the locally authorized Longbridge SDK HTTP client"]
    async fn live_exchange_statuses_using_cached_authorization() {
        let Some(http) = cached_config(&std::env::temp_dir(), Default::default())
            .await
            .ok()
            .and_then(|config| config.screener_http)
        else {
            panic!("Longbridge authorization is unavailable");
        };
        let response = fetch_statuses(http).await;
        assert_eq!(response.status, ReadStatus::Available);
        assert!(response.fetched_at.is_some());
        assert!(response
            .statuses
            .iter()
            .any(|row| row.current.phase != Phase::Unknown));
        println!(
            "Longbridge returned {} exchange status rows",
            response.statuses.len()
        );
    }
}
