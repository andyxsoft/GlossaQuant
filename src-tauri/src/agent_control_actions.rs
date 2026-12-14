use super::{short_id, Market, ScreenerKind};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Scopes {
    pub watchlist: bool,
    pub screener: bool,
    pub alerts: bool,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Filter {
    key: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    min: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    max: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    signal: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Scan {
    kind: ScreenerKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    previous_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    scope_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    market: Option<Market>,
    #[serde(skip_serializing_if = "Option::is_none")]
    filters: Option<Vec<Filter>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    script_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    period: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    refresh: Option<bool>,
}
impl Scan {
    pub(super) fn valid(&self) -> bool {
        let no_stock = self.market.is_none() && self.filters.is_none();
        let no_pine = self.script_id.is_none() && self.period.is_none() && self.refresh.is_none();
        if let Some(id) = &self.previous_id {
            return short_id(id) && self.scope_id.is_none() && no_stock && no_pine;
        }
        if !self.scope_id.as_deref().is_some_and(short_id) {
            return false;
        }
        match self.kind {
            ScreenerKind::Stock => {
                no_pine
                    && matches!(self.market, Some(Market::Us | Market::Hk | Market::Cn))
                    && self.filters.as_ref().is_some_and(|filters| {
                        filters.len() <= 12
                            && filters.iter().all(|f| {
                                short_id(&f.key) && f.signal.as_deref().is_none_or(short_id)
                            })
                    })
            }
            ScreenerKind::Pine => {
                no_stock
                    && self.script_id.as_deref().is_some_and(short_id)
                    && self
                        .period
                        .as_ref()
                        .is_some_and(|p| (2..=6).contains(&p.len()))
            }
        }
    }
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub(super) enum Alert {
    Price {
        symbol: String,
        condition: String,
        threshold: f64,
    },
    Watchlist {
        scope_id: String,
        section_id: Option<String>,
        condition: String,
        threshold: f64,
    },
    Script {
        instance_id: String,
        plot: String,
        condition: String,
        threshold: f64,
    },
}

pub(super) fn code(symbol: &str) -> bool {
    (4..=28).contains(&symbol.len())
        && symbol
            .bytes()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b".-".contains(&b))
        && matches!(
            symbol.rsplit('.').next(),
            Some("HK" | "US" | "SH" | "SZ" | "SG")
        )
}

impl Alert {
    pub(super) fn valid(&self) -> bool {
        let (condition, ok) = match self {
            Self::Price {
                symbol,
                condition,
                threshold,
            } => (condition, code(symbol) && *threshold > 0.0),
            Self::Watchlist {
                scope_id,
                section_id,
                condition,
                ..
            } => (
                condition,
                short_id(scope_id) && section_id.as_deref().is_none_or(short_id),
            ),
            Self::Script {
                instance_id,
                plot,
                condition,
                ..
            } => (
                condition,
                short_id(instance_id) && (1..=128).contains(&plot.chars().count()),
            ),
        };
        ok && matches!(
            condition.as_str(),
            "crossesAbove" | "crossesBelow" | "above" | "below"
        )
    }
}
