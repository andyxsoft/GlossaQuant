use sha2::{Digest, Sha256};

use super::{Candle, MarketKey, MarketSnapshot, StoredCandle};

// Only compare raw, confirmed windows. A last timestamp or row count would
// miss corrections inside the window and allow reuse across session policies.
fn version<'a>(key: &MarketKey, rows: impl Iterator<Item = &'a Candle>) -> String {
    let mut hash = Sha256::new();
    for field in [
        &*key.symbol,
        key.period.id,
        key.trade_sessions.cache_policy(),
    ] {
        hash.update(field.as_bytes());
        hash.update([0]);
    }
    for row in rows {
        hash.update(row.time.to_le_bytes());
        for value in [row.open, row.high, row.low, row.close] {
            hash.update(value.to_le_bytes());
        }
        hash.update(row.volume.to_le_bytes());
        hash.update([row.trade_session as u8]);
    }
    format!("{:x}", hash.finalize())
}

impl MarketSnapshot {
    pub(super) fn for_chart(
        mut self,
        key: &MarketKey,
        base: Option<&str>,
        original: &[StoredCandle],
    ) -> Self {
        if self.candles.is_empty() {
            return self;
        }
        let current = version(key, self.candles.iter());
        if base == Some(current.as_str()) {
            self.reused = Some(self.candles.len());
            self.candles.clear();
        } else if let Some(base) = base {
            // A rolling window drops a prefix of the previous one. Compare
            // every retained value, including volume and trade session.
            let start = original.partition_point(|bar| bar.candle.time < self.candles[0].time);
            let overlap = &original[start..];
            if !overlap.is_empty()
                && self
                    .candles
                    .iter()
                    .take(overlap.len())
                    .eq(overlap.iter().map(|bar| &bar.candle))
                && version(key, original.iter().map(|bar| &bar.candle)) == base
            {
                self.reused = Some(overlap.len());
                self.candles.drain(..overlap.len());
            }
        }
        self.version = Some(current);
        self
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::market::{snapshot, CandleTradeSession, ChartTradeSessions};

    fn bar(time: i64) -> StoredCandle {
        StoredCandle {
            source_time: time,
            candle: Candle {
                time,
                open: 1.,
                high: 2.,
                low: 1.,
                close: 2.,
                volume: 5,
                trade_session: CandleTradeSession::Regular,
            },
        }
    }

    #[test]
    fn verified_windows_reuse_only_an_exact_suffix() {
        let key = MarketKey::parse("AAPL.US", "5m").unwrap();
        let original = [bar(300), bar(600), bar(900)];
        let make = |data: &[StoredCandle]| {
            snapshot(data.to_vec(), 3, 0, true, Some(bar(1500).candle), None)
        };
        let full = make(&original).for_chart(&key, None, &[]);
        let base = full.version.as_deref();
        let unchanged = make(&original).for_chart(&key, base, &original);
        assert_eq!(unchanged.reused, Some(3));
        assert!(
            unchanged.candles.is_empty() && unchanged.subscribed && unchanged.current.is_some()
        );
        let next = [bar(600), bar(900), bar(1200)];
        let rolling = make(&next).for_chart(&key, base, &original);
        assert_eq!(rolling.reused, Some(2));
        assert_eq!(rolling.candles.len(), 1);
        assert_eq!(rolling.candles[0].time, 1200);
        assert_ne!(rolling.version, full.version);
        let mut corrected = next;
        corrected[1].candle.volume += 1;
        assert_eq!(
            make(&corrected).for_chart(&key, base, &original).reused,
            None
        );
        assert_eq!(
            make(&next).for_chart(&key, Some("old"), &original).reused,
            None
        );
        for other in [
            MarketKey::parse("700.HK", "5m").unwrap(),
            MarketKey::parse("AAPL.US", "1m").unwrap(),
            MarketKey::parse_chart("AAPL.US", "5m", ChartTradeSessions::All).unwrap(),
        ] {
            assert_eq!(
                make(&original).for_chart(&other, base, &original).reused,
                None
            );
        }
    }
}
