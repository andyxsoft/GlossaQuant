use std::{fs, ops::Range, path::Path, time::Duration};

use rusqlite::{params, Connection, OptionalExtension, Params, TransactionBehavior};

use super::{Candle, CandleTradeSession, MarketKey};

#[derive(Clone, Copy)]
pub(super) struct StoredCandle {
    pub candle: Candle,
    pub source_time: i64,
}

pub(super) struct Cache {
    db: Connection,
}

pub(super) struct HistoryWindow {
    pub before: Vec<StoredCandle>,
    pub after: Vec<StoredCandle>,
    pub start: i64,
    pub end: i64,
}

impl Cache {
    pub fn open(path: &Path) -> Result<Self, String> {
        let parent = path.parent().ok_or("无法定位行情缓存目录")?;
        fs::create_dir_all(parent).map_err(|_| "无法创建行情缓存目录")?;
        let mut db = Connection::open(path).map_err(|_| "无法打开行情缓存 SQLite")?;
        db.busy_timeout(Duration::from_secs(3))
            .map_err(cache_error)?;
        // Concurrent WAL conversions on a fresh database can fail immediately
        // despite busy_timeout. Only serialize the journal-mode transition.
        {
            static JOURNAL_MODE: std::sync::Mutex<()> = std::sync::Mutex::new(());
            let _guard = JOURNAL_MODE.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
            db.execute_batch("PRAGMA journal_mode = WAL;").map_err(cache_error)?;
        }
        db.execute_batch(
            "CREATE TABLE IF NOT EXISTS candle (
                policy TEXT NOT NULL, symbol TEXT NOT NULL, period TEXT NOT NULL,
                time INTEGER NOT NULL, source_time INTEGER NOT NULL,
                open REAL NOT NULL, high REAL NOT NULL, low REAL NOT NULL,
                close REAL NOT NULL, volume INTEGER NOT NULL,
                trade_session TEXT NOT NULL DEFAULT 'regular',
                PRIMARY KEY (policy, symbol, period, time)
             ) WITHOUT ROWID;
             CREATE TABLE IF NOT EXISTS market_sync (
                policy TEXT NOT NULL, symbol TEXT NOT NULL, period TEXT NOT NULL,
                checked_at INTEGER NOT NULL, checked_limit INTEGER NOT NULL,
                PRIMARY KEY (policy, symbol, period)
             ) WITHOUT ROWID;
             CREATE TABLE IF NOT EXISTS archive_only (
                policy TEXT NOT NULL, symbol TEXT NOT NULL, period TEXT NOT NULL,
                time INTEGER NOT NULL, PRIMARY KEY (policy, symbol, period, time)
             ) WITHOUT ROWID;
             CREATE TABLE IF NOT EXISTS history_span (
                policy TEXT NOT NULL, symbol TEXT NOT NULL, period TEXT NOT NULL,
                start INTEGER NOT NULL, end INTEGER NOT NULL,
                PRIMARY KEY (policy, symbol, period, start)
             ) WITHOUT ROWID;",
        )
        .map_err(cache_error)?;
        if !has_trade_session(&db)? {
            let transaction = db
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(cache_error)?;
            if !has_trade_session(&transaction)? {
                transaction
                    .execute(
                        "ALTER TABLE candle ADD COLUMN trade_session TEXT NOT NULL DEFAULT 'regular'",
                        [],
                    )
                    .map_err(cache_error)?;
            }
            transaction.commit().map_err(cache_error)?;
        }
        Ok(Self { db })
    }

    pub fn read(&self, key: &MarketKey, limit: usize) -> Result<Vec<StoredCandle>, String> {
        let mut rows = self.read_rows(
            "SELECT time, source_time, open, high, low, close, volume, trade_session FROM candle
             WHERE policy = ?1 AND symbol = ?2 AND period = ?3
             AND NOT EXISTS (SELECT 1 FROM archive_only WHERE policy = ?1 AND symbol = ?2
                             AND period = ?3 AND time = candle.time)
             ORDER BY time DESC LIMIT ?4",
            params![
                key.trade_sessions.cache_policy(),
                key.symbol,
                key.period.id,
                limit
            ],
        )?;
        rows.reverse();
        Ok(rows)
    }

    pub fn latest_stored(&self, key: &MarketKey) -> Result<Option<StoredCandle>, String> {
        Ok(self
            .read_rows(
                "SELECT time, source_time, open, high, low, close, volume, trade_session FROM candle
                 WHERE policy = ?1 AND symbol = ?2 AND period = ?3 ORDER BY time DESC LIMIT 1",
                params![key.trade_sessions.cache_policy(), key.symbol, key.period.id],
            )?
            .pop())
    }

    pub fn read_verified_history(
        &self,
        key: &MarketKey,
        head: i64,
        from: Option<i64>,
        limit: usize,
    ) -> Result<(Vec<StoredCandle>, i64), String> {
        let (start, _) = span_bounds(&self.db, key, head, head)?;
        let order = if from.is_some() { "ASC" } else { "DESC" };
        let mut rows = self.read_rows(
            &format!(
                "SELECT time, source_time, open, high, low, close, volume, trade_session
                 FROM candle WHERE policy = ?1 AND symbol = ?2 AND period = ?3
                 AND time >= ?4 AND time <= ?5 ORDER BY time {order} LIMIT ?6"
            ),
            params![
                key.trade_sessions.cache_policy(),
                key.symbol,
                key.period.id,
                from.unwrap_or(start).max(start),
                head,
                limit
            ],
        )?;
        if from.is_none() {
            rows.reverse();
        }
        Ok((rows, start))
    }

    pub fn history_count(&self, key: &MarketKey, range: &Range<i64>) -> Result<usize, String> {
        self.db
            .query_row(
                "SELECT COUNT(*) FROM candle WHERE policy = ?1 AND symbol = ?2 AND period = ?3
                 AND time >= ?4 AND time < ?5",
                params![
                    key.trade_sessions.cache_policy(),
                    key.symbol,
                    key.period.id,
                    range.start,
                    range.end
                ],
                |row| row.get(0),
            )
            .map_err(cache_error)
    }

    pub fn history_gaps(
        &self,
        key: &MarketKey,
        range: &Range<i64>,
    ) -> Result<Vec<Range<i64>>, String> {
        let mut statement = self.db.prepare(
            "SELECT start, end FROM history_span WHERE policy = ?1 AND symbol = ?2 AND period = ?3
             AND end >= ?4 AND start < ?5 AND end >= start ORDER BY start",
        ).map_err(cache_error)?;
        let mut spans = statement
            .query(params![
                key.trade_sessions.cache_policy(),
                key.symbol,
                key.period.id,
                range.start,
                range.end
            ])
            .map_err(cache_error)?;
        let mut gaps = Vec::new();
        let mut next = range.start;
        while let Some(span) = spans.next().map_err(cache_error)? {
            let start: i64 = span.get(0).map_err(cache_error)?;
            let end: i64 = span.get(1).map_err(cache_error)?;
            if next < start {
                gaps.push(next..start);
            }
            next = next.max(end.saturating_add(1));
            if next >= range.end {
                return Ok(gaps);
            }
        }
        gaps.push(next..range.end);
        Ok(gaps)
    }

    fn read_rows(&self, sql: &str, bindings: impl Params) -> Result<Vec<StoredCandle>, String> {
        let mut stmt = self.db.prepare(sql).map_err(cache_error)?;
        let rows = stmt
            .query_map(bindings, |row| {
                Ok(StoredCandle {
                    candle: Candle {
                        time: row.get(0)?,
                        open: row.get(2)?,
                        high: row.get(3)?,
                        low: row.get(4)?,
                        close: row.get(5)?,
                        volume: row.get(6)?,
                        trade_session: match row.get::<_, String>(7)?.as_str() {
                            "pre" => CandleTradeSession::Pre,
                            "post" => CandleTradeSession::Post,
                            "overnight" => CandleTradeSession::Overnight,
                            _ => CandleTradeSession::Regular,
                        },
                    },
                    source_time: row.get(1)?,
                })
            })
            .map_err(cache_error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(cache_error)?;
        Ok(rows)
    }

    pub fn read_window(
        &self,
        key: &MarketKey,
        anchor: i64,
        before: usize,
        after: usize,
    ) -> Result<HistoryWindow, String> {
        let latest: (Option<i64>, Option<i64>) = self
            .db
            .query_row(
                "SELECT MIN(time), MAX(time) FROM candle
             WHERE policy = ?1 AND symbol = ?2 AND period = ?3
             AND NOT EXISTS (SELECT 1 FROM archive_only WHERE policy = ?1 AND symbol = ?2
                             AND period = ?3 AND time = candle.time)",
                params![key.trade_sessions.cache_policy(), key.symbol, key.period.id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(cache_error)?;

        // The latest segment can bridge more than one verified historical span.
        let (mut start, mut end) = (anchor, anchor);
        loop {
            let expanded = span_bounds(&self.db, key, start, end)?;
            let expanded = match latest {
                (Some(first), Some(last)) if first <= expanded.1 && last >= expanded.0 => {
                    (first.min(expanded.0), last.max(expanded.1))
                }
                _ => expanded,
            };
            if expanded == (start, end) {
                break;
            }
            (start, end) = expanded;
        }

        let mut before = self.read_rows(
            "SELECT time, source_time, open, high, low, close, volume, trade_session FROM candle
             WHERE policy = ?1 AND symbol = ?2 AND period = ?3 AND time >= ?4 AND time < ?5
             ORDER BY time DESC LIMIT ?6",
            params![
                key.trade_sessions.cache_policy(),
                key.symbol,
                key.period.id,
                start,
                anchor,
                before
            ],
        )?;
        before.reverse();
        let after = self.read_rows(
            "SELECT time, source_time, open, high, low, close, volume, trade_session FROM candle
             WHERE policy = ?1 AND symbol = ?2 AND period = ?3 AND time >= ?4 AND time <= ?5
             ORDER BY time LIMIT ?6",
            params![
                key.trade_sessions.cache_policy(),
                key.symbol,
                key.period.id,
                anchor,
                end,
                after
            ],
        )?;
        Ok(HistoryWindow {
            before,
            after,
            start,
            end,
        })
    }

    pub fn save(&mut self, key: &MarketKey, rows: &[StoredCandle]) -> Result<usize, String> {
        self.save_rows(key, rows, None)
    }

    pub fn save_window(
        &mut self,
        key: &MarketKey,
        rows: &[StoredCandle],
        bounds: (i64, i64),
    ) -> Result<usize, String> {
        self.save_rows(key, rows, Some(bounds))
    }

    fn save_rows(
        &mut self,
        key: &MarketKey,
        rows: &[StoredCandle],
        history_span: Option<(i64, i64)>,
    ) -> Result<usize, String> {
        let tx = self.db.transaction().map_err(cache_error)?;
        let added = {
            let mut stmt = tx
                .prepare(
                    "INSERT OR IGNORE INTO candle
                 (policy, symbol, period, time, source_time, open, high, low, close, volume, trade_session)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                )
                .map_err(cache_error)?;
            let mut mark_archive = tx
                .prepare("INSERT INTO archive_only (policy, symbol, period, time) VALUES (?1, ?2, ?3, ?4)")
                .map_err(cache_error)?;
            let mut promote = tx
                .prepare("DELETE FROM archive_only WHERE policy = ?1 AND symbol = ?2 AND period = ?3 AND time = ?4")
                .map_err(cache_error)?;
            let mut added = 0;
            for bar in rows {
                let c = &bar.candle;
                let inserted = stmt
                    .execute(params![
                        key.trade_sessions.cache_policy(),
                        key.symbol,
                        key.period.id,
                        c.time,
                        bar.source_time,
                        c.open,
                        c.high,
                        c.low,
                        c.close,
                        c.volume,
                        match c.trade_session {
                            CandleTradeSession::Regular => "regular",
                            CandleTradeSession::Pre => "pre",
                            CandleTradeSession::Post => "post",
                            CandleTradeSession::Overnight => "overnight",
                        },
                    ])
                    .map_err(cache_error)?;
                added += inserted;
                if history_span.is_none() {
                    added += promote
                        .execute(params![
                            key.trade_sessions.cache_policy(),
                            key.symbol,
                            key.period.id,
                            c.time
                        ])
                        .map_err(cache_error)?;
                } else if inserted != 0 {
                    mark_archive
                        .execute(params![
                            key.trade_sessions.cache_policy(),
                            key.symbol,
                            key.period.id,
                            c.time
                        ])
                        .map_err(cache_error)?;
                }
            }
            added
        };
        if let Some((start, end)) = history_span {
            let (start, end) = span_bounds(&tx, key, start, end)?;
            tx.execute(
                "DELETE FROM history_span WHERE policy = ?1 AND symbol = ?2 AND period = ?3
                 AND start <= ?5 AND end >= ?4",
                params![
                    key.trade_sessions.cache_policy(),
                    key.symbol,
                    key.period.id,
                    start,
                    end
                ],
            )
            .map_err(cache_error)?;
            tx.execute(
                "INSERT INTO history_span (policy, symbol, period, start, end) VALUES (?1, ?2, ?3, ?4, ?5)",
                params![key.trade_sessions.cache_policy(), key.symbol, key.period.id, start, end],
            ).map_err(cache_error)?;
        }
        tx.commit().map_err(cache_error)?;
        Ok(added)
    }

    pub fn last_sync(&self, key: &MarketKey) -> Result<Option<(i64, usize)>, String> {
        self.db
            .query_row(
                "SELECT checked_at, checked_limit FROM market_sync
             WHERE policy = ?1 AND symbol = ?2 AND period = ?3",
                params![key.trade_sessions.cache_policy(), key.symbol, key.period.id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .map_err(cache_error)
    }

    pub fn mark_sync(&self, key: &MarketKey, now: i64, limit: usize) -> Result<(), String> {
        self.db
            .execute(
                "INSERT INTO market_sync (policy, symbol, period, checked_at, checked_limit)
             VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (policy, symbol, period) DO UPDATE SET
             checked_at = excluded.checked_at, checked_limit = excluded.checked_limit",
                params![
                    key.trade_sessions.cache_policy(),
                    key.symbol,
                    key.period.id,
                    now,
                    limit
                ],
            )
            .map_err(cache_error)?;
        Ok(())
    }
}

fn has_trade_session(db: &Connection) -> Result<bool, String> {
    db.query_row(
        "SELECT EXISTS(SELECT 1 FROM pragma_table_info('candle') WHERE name = 'trade_session')",
        [],
        |row| row.get(0),
    )
    .map_err(cache_error)
}

fn span_bounds(
    db: &Connection,
    key: &MarketKey,
    start: i64,
    end: i64,
) -> Result<(i64, i64), String> {
    db.query_row(
        "SELECT MIN(start), MAX(end) FROM history_span
         WHERE policy = ?1 AND symbol = ?2 AND period = ?3 AND start <= ?5 AND end >= ?4",
        params![
            key.trade_sessions.cache_policy(),
            key.symbol,
            key.period.id,
            start,
            end
        ],
        |row| {
            let first: Option<i64> = row.get(0)?;
            let last: Option<i64> = row.get(1)?;
            Ok((
                start.min(first.unwrap_or(start)),
                end.max(last.unwrap_or(end)),
            ))
        },
    )
    .map_err(cache_error)
}

fn cache_error(_: rusqlite::Error) -> String {
    "行情缓存读写失败，请检查本机存储权限和剩余空间".into()
}

#[cfg(test)]
mod open_tests {
    use super::*;

    #[test]
    fn four_views_can_initialize_a_new_market_database_together() {
        let directory = tempfile::tempdir().unwrap();
        for index in 0..10 {
            let path = directory.path().join(format!("market-{index}.sqlite3"));
            let start = std::sync::Barrier::new(4);
            std::thread::scope(|scope| {
                for _ in 0..4 {
                    scope.spawn(|| {
                        start.wait();
                        Cache::open(&path).unwrap();
                    });
                }
            });
        }
    }
}
