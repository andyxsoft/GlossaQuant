use std::cmp::Reverse;

use longbridge::quote::{Depth, SecurityDepth, Trade, TradeDirection};
use serde::Serialize;
use tauri::State;
use tokio::time::{error::Elapsed, timeout};

use super::{
    existing_quote_context,
    symbols::{market_symbol, positive_quote_value},
    CandleTradeSession, MarketState, REQUEST_TIMEOUT,
};

const MAX_DEPTH_POSITION: i32 = 10;
const MAX_RECENT_TRADES: usize = 25;

#[derive(Serialize)]
#[serde(rename_all = "lowercase")]
enum MicrostructureStatus {
    Available,
    Empty,
    Unavailable,
    Error,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MarketDepthLevel {
    position: i32,
    price: f64,
    volume: Option<i64>,
    order_count: Option<i64>,
}

#[derive(Serialize)]
struct MarketDepthSnapshot {
    bids: Vec<MarketDepthLevel>,
    asks: Vec<MarketDepthLevel>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MarketTrade {
    price: f64,
    volume: Option<i64>,
    timestamp: i64,
    direction: &'static str,
    trade_session: CandleTradeSession,
    trade_type: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MarketMicrostructure {
    symbol: String,
    depth_status: MicrostructureStatus,
    trades_status: MicrostructureStatus,
    depth: Option<MarketDepthSnapshot>,
    trades: Option<Vec<MarketTrade>>,
}

fn reported_count(count: i64) -> Option<i64> {
    // Proto scalars cannot distinguish absent counts from zero, and larger
    // integers would lose precision crossing the JavaScript bridge.
    (1..=9_007_199_254_740_991)
        .contains(&count)
        .then_some(count)
}

fn depth_levels(levels: Vec<Depth>) -> Vec<MarketDepthLevel> {
    let mut levels = levels
        .into_iter()
        .filter_map(|level| {
            let price = positive_quote_value(level.price?)?;
            (1..=MAX_DEPTH_POSITION)
                .contains(&level.position)
                .then_some(MarketDepthLevel {
                    position: level.position,
                    price,
                    volume: reported_count(level.volume),
                    order_count: reported_count(level.order_num),
                })
        })
        .collect::<Vec<_>>();
    levels.sort_by_key(|level| level.position);
    levels.dedup_by_key(|level| level.position);
    levels
}

fn trade_rows(trades: Vec<Trade>) -> Vec<MarketTrade> {
    let mut rows = trades
        .into_iter()
        .filter_map(|trade| {
            let price = positive_quote_value(trade.price)?;
            let timestamp = trade.timestamp.unix_timestamp();
            if timestamp <= 0 {
                return None;
            }
            let trade_type = trade.trade_type.trim();
            let direction = match trade.direction {
                TradeDirection::Neutral => "neutral",
                TradeDirection::Down => "down",
                TradeDirection::Up => "up",
            };
            Some(MarketTrade {
                price,
                volume: reported_count(trade.volume),
                timestamp,
                direction,
                trade_session: trade.trade_session.into(),
                trade_type: (!trade_type.is_empty()).then(|| trade_type.to_owned()),
            })
        })
        .collect::<Vec<_>>();
    rows.sort_by_key(|trade| Reverse(trade.timestamp));
    rows.truncate(MAX_RECENT_TRADES);
    rows
}

fn section<T, U>(
    result: Result<longbridge::Result<T>, Elapsed>,
    prepare: impl FnOnce(T) -> (U, bool),
) -> (Option<U>, MicrostructureStatus) {
    match result {
        Ok(Ok(response)) => {
            let (data, empty) = prepare(response);
            let status = if empty {
                MicrostructureStatus::Empty
            } else {
                MicrostructureStatus::Available
            };
            (Some(data), status)
        }
        Ok(Err(error)) if matches!(error.openapi_error_code(), Some(301603 | 301604)) => {
            (None, MicrostructureStatus::Unavailable)
        }
        _ => (None, MicrostructureStatus::Error),
    }
}

#[tauri::command]
pub async fn read_market_microstructure(
    state: State<'_, MarketState>,
    symbol: String,
) -> Result<MarketMicrostructure, String> {
    let symbol = market_symbol(&symbol)?;
    let Some(quotes) = existing_quote_context(&state).await else {
        return Ok(MarketMicrostructure {
            symbol,
            depth_status: MicrostructureStatus::Unavailable,
            trades_status: MicrostructureStatus::Unavailable,
            depth: None,
            trades: None,
        });
    };
    // Both methods correlate their response to the request inside the SDK.
    // Do not query another symbol or substitute a quote when depth is missing.
    let (depth, trades) = tokio::join!(
        timeout(REQUEST_TIMEOUT, quotes.depth(symbol.as_str())),
        timeout(
            REQUEST_TIMEOUT,
            quotes.trades(symbol.as_str(), MAX_RECENT_TRADES)
        ),
    );
    let (depth, depth_status) = section(depth, |book: SecurityDepth| {
        let bids = depth_levels(book.bids);
        let asks = depth_levels(book.asks);
        let empty = bids.is_empty() && asks.is_empty();
        (MarketDepthSnapshot { bids, asks }, empty)
    });
    let (trades, trades_status) = section(trades, |trades| {
        let rows = trade_rows(trades);
        let empty = rows.is_empty();
        (rows, empty)
    });
    Ok(MarketMicrostructure {
        symbol,
        depth_status,
        trades_status,
        depth,
        trades,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use longbridge::{httpclient::HttpClientError, quote::TradeSession, Decimal, Error};
    use serde_json::json;
    use time::OffsetDateTime;

    #[test]
    fn only_reported_depth_positions_with_prices_are_exposed() {
        let depth = |position, price, volume, order_num| Depth {
            position,
            price,
            volume,
            order_num,
        };
        let price = Some(Decimal::new(335, 0));
        let rows = depth_levels(vec![
            depth(10, price, 0, 0),
            depth(11, price, 42, 1),
            depth(2, Some(Decimal::ZERO), 30, 1),
            depth(3, None, 30, 1),
            depth(1, price, 500, 13),
            depth(1, price, 100, 2),
            depth(0, price, 20, 1),
        ]);
        let wire = serde_json::to_value(rows).unwrap();
        assert_eq!(
            wire,
            json!([
                { "position": 1, "price": 335.0, "volume": 500, "orderCount": 13 },
                { "position": 10, "price": 335.0, "volume": null, "orderCount": null },
            ])
        );
    }

    #[test]
    fn recent_tape_retains_distinct_same_second_fills_and_reports_tick_direction() {
        let time = 1_797_000_000;
        let trade = |timestamp, volume| Trade {
            price: Decimal::new(15876, 2),
            volume,
            timestamp: OffsetDateTime::from_unix_timestamp(timestamp).unwrap(),
            trade_type: " I ".into(),
            direction: TradeDirection::Up,
            trade_session: TradeSession::Post,
        };
        let mut trades: Vec<_> = (0..50).map(|offset| trade(time + offset, 100)).collect();
        trades.push(trade(0, 400));
        trades.push(Trade {
            trade_type: " ".into(),
            direction: TradeDirection::Down,
            trade_session: TradeSession::Overnight,
            ..trade(time + 49, 9_007_199_254_740_992)
        });
        let rows = trade_rows(trades);
        assert_eq!(rows.len(), MAX_RECENT_TRADES);
        assert_eq!(rows[0].timestamp, rows[1].timestamp);
        assert_eq!(rows.last().unwrap().timestamp, time + 26);
        let wire = serde_json::to_value(rows).unwrap();
        assert_eq!(
            wire[0],
            json!({
                "price": 158.76, "volume": 100, "timestamp": time + 49,
                "direction": "up", "tradeSession": "post", "tradeType": "I",
            })
        );
        assert_eq!(
            wire[1],
            json!({
                "price": 158.76, "volume": null, "timestamp": time + 49,
                "direction": "down", "tradeSession": "overnight", "tradeType": null,
            })
        );
    }

    #[test]
    fn empty_denied_and_failed_responses_have_independent_wire_statuses() {
        let denied: longbridge::Result<SecurityDepth> =
            Err(Error::HttpClient(HttpClientError::OpenApi {
                code: 301604,
                message: "fixture".into(),
                trace_id: String::new(),
            }));
        let (depth, depth_status) = section(
            Ok(denied),
            |_: SecurityDepth| -> (MarketDepthSnapshot, bool) {
                panic!("a denied response must not be formatted as data")
            },
        );
        let (trades, trades_status) = section(Ok(Ok(Vec::<Trade>::new())), |response| {
            let rows = trade_rows(response);
            let empty = rows.is_empty();
            (rows, empty)
        });
        let wire = serde_json::to_value(MarketMicrostructure {
            symbol: market_symbol(" 00700.hk ").unwrap(),
            depth_status,
            trades_status,
            depth,
            trades,
        })
        .unwrap();
        assert_eq!(
            wire,
            json!({
                "symbol": "700.HK", "depthStatus": "unavailable", "tradesStatus": "empty",
                "depth": null, "trades": [],
            })
        );

        let failed: longbridge::Result<SecurityDepth> = Err(Error::UnknownCommand(0));
        let (_, status) = section(
            Ok(failed),
            |_: SecurityDepth| -> (MarketDepthSnapshot, bool) { unreachable!() },
        );
        assert_eq!(serde_json::to_value(status).unwrap(), "error");
    }
}
