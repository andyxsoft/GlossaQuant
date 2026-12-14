use super::short_id;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct ViewTarget {
    page_id: String,
    expected_view_revision: u64,
}

impl ViewTarget {
    pub(super) fn valid(&self) -> bool {
        short_id(&self.page_id) && self.expected_view_revision > 0
    }
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub(super) enum ViewAction {
    Focus {
        slot: u8,
    },
    Pane {
        slot: u8,
        pane_id: String,
        state: String,
    },
    Layout {
        mode: String,
    },
    Link {
        symbol: Option<bool>,
        period: Option<bool>,
        range: Option<bool>,
        crosshair: Option<bool>,
    },
    Panel {
        panel: String,
        visible: bool,
        position: Option<String>,
        fraction: Option<f64>,
    },
    Report {
        tab: Option<String>,
    },
    Range {
        slot: u8,
        bars: u32,
    },
}

impl ViewAction {
    pub(super) fn valid(&self) -> bool {
        match self {
            Self::Focus { slot } => *slot <= 3,
            Self::Pane {
                slot,
                pane_id,
                state,
            } => {
                *slot <= 3
                    && short_id(pane_id)
                    && matches!(state.as_str(), "focused" | "collapsed" | "expanded")
            }
            Self::Layout { mode } => {
                matches!(mode.as_str(), "single" | "columns" | "rows" | "grid")
            }
            Self::Link {
                symbol,
                period,
                range,
                crosshair,
            } => symbol.is_some() || period.is_some() || range.is_some() || crosshair.is_some(),
            Self::Panel {
                panel,
                visible,
                position,
                fraction,
            } => {
                matches!(
                    panel.as_str(),
                    "watchlist" | "pine" | "indicators" | "backtest"
                ) && (*visible || (position.is_none() && fraction.is_none()))
                    && position.as_deref().is_none_or(|side| {
                        panel == "backtest" && matches!(side, "left" | "right" | "bottom")
                    })
                    && fraction.is_none_or(|v| (0.1..=0.9).contains(&v))
            }
            Self::Report { tab } => tab
                .as_deref()
                .is_none_or(|t| matches!(t, "performance" | "trades" | "details")),
            Self::Range { slot, bars } => *slot <= 3 && (1..=30_000).contains(bars),
        }
    }
}
