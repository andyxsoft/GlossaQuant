use std::{path::Path, time::Duration};

use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use sha2::{Digest, Sha256};

use super::{day_time, Candle, Provenance, Source, StockHistory};

const VERSION: i64 = 1;
const FRESH_MILLIS: i64 = 300_000;
const HISTORY_ERROR: &str = "无法读取或保存该来源的本机历史行情。";

impl Source {
    pub(super) fn name(self) -> &'static str {
        match self {
            Self::Tencent => "tencent",
            Self::Yahoo => "yahoo",
        }
    }

    pub(crate) const TENCENT_HISTORY_FILE: &str = "history-tencent.sqlite3";
    pub(crate) const YAHOO_HISTORY_FILE: &str = "history-yahoo.sqlite3";

    fn application_id(self) -> i64 {
        match self {
            Self::Tencent => 0x51485354,
            Self::Yahoo => 0x51485359,
        }
    }

    fn file(self) -> &'static str {
        match self {
            Self::Tencent => Self::TENCENT_HISTORY_FILE,
            Self::Yahoo => Self::YAHOO_HISTORY_FILE,
        }
    }
}

fn map_error(_: rusqlite::Error) -> String {
    HISTORY_ERROR.into()
}

pub(super) struct HistoryStore {
    db: Connection,
    source: Source,
}

impl HistoryStore {
    pub(super) fn open(root: &Path, source: Source) -> Result<Self, String> {
        crate::platform::private_directory(root).map_err(|_| HISTORY_ERROR)?;
        let path = root.join(source.file());
        if let Ok(metadata) = std::fs::symlink_metadata(&path) {
            if !metadata.is_file() {
                return Err(HISTORY_ERROR.into());
            }
        }
        let mut db = Connection::open(path).map_err(map_error)?;
        db.busy_timeout(Duration::from_secs(3)).map_err(map_error)?;
        db.execute_batch("PRAGMA foreign_keys=ON;")
            .map_err(map_error)?;
        let tx = db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(map_error)?;
        let (application_id, version, populated): (i64, i64, bool) = tx
            .query_row(
                "SELECT application_id, user_version, EXISTS(SELECT 1 FROM sqlite_schema)
             FROM pragma_application_id(), pragma_user_version()",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .map_err(map_error)?;
        if application_id == 0 && version == 0 && !populated {
            tx.execute_batch(include_str!("history-schema.sql"))
                .map_err(map_error)?;
            tx.pragma_update(None, "application_id", source.application_id())
                .map_err(map_error)?;
            tx.pragma_update(None, "user_version", VERSION)
                .map_err(map_error)?;
        } else if (application_id, version) != (source.application_id(), VERSION) {
            return Err("本机历史行情库版本不受支持。".into());
        }
        tx.commit().map_err(map_error)?;
        Ok(Self { db, source })
    }

    pub(super) fn put(
        &mut self,
        symbol: &str,
        from: time::Date,
        now: i64,
        history: &mut StockHistory,
    ) -> Result<(), String> {
        let Some(first) = history.candles.first() else {
            return Err(HISTORY_ERROR.into());
        };
        let Some(last) = history.candles.last() else {
            return Err(HISTORY_ERROR.into());
        };
        let request_start = day_time(from);
        let request_end = day_time(super::parse_day(&history.query_through)?);
        let provenance = &history.provenance;
        if provenance.source != self.source {
            return Err("行情批次与本机来源不一致。".into());
        }
        let identity = serde_json::to_vec(&(
            1,
            self.source.name(),
            "bars",
            symbol,
            &provenance.ticker,
            "1D",
            "intraday",
            &provenance.currency,
            &provenance.price_basis,
            request_start,
            request_end,
            history.has_volume,
            &history.candles,
        ))
        .map_err(|_| HISTORY_ERROR)?;
        let id = format!("{:x}", Sha256::digest(identity));

        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(map_error)?;
        let key = params![
            self.source.name(),
            symbol,
            &provenance.ticker,
            &provenance.currency,
            provenance.price_basis
        ];
        tx.execute(
            "INSERT INTO history_series(source,kind,symbol,ticker,period,sessions,currency,price_basis)
             VALUES (?1,'bars',?2,?3,'1D','intraday',?4,?5)
             ON CONFLICT(source,kind,symbol,ticker,period,sessions,currency,price_basis) DO NOTHING", key,
        ).map_err(map_error)?;
        let series_id: i64 = tx.query_row(
            "SELECT id FROM history_series WHERE source=?1 AND kind='bars' AND symbol=?2 AND ticker=?3
             AND period='1D' AND sessions='intraday' AND currency=?4 AND price_basis=?5", key, |row| row.get(0),
        ).map_err(map_error)?;
        let exists = tx.execute(
            "INSERT INTO history_batch(id,series_id,requested_from,requested_through,fetched_at,bars,has_volume,first_time,last_time)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9) ON CONFLICT(id) DO NOTHING",
            params![id, series_id, request_start, request_end, now, history.candles.len(), history.has_volume, first.time, last.time],
        ).map_err(map_error)? == 0;
        if exists {
            tx.execute(
                "UPDATE history_batch SET fetched_at = max(fetched_at, ?2) WHERE id=?1",
                params![id, now],
            )
            .map_err(map_error)?;
        } else {
            let mut insert = tx
                .prepare(
                    "INSERT INTO history_bar(batch_id,time,open,high,low,close,volume)
                                         VALUES (?1,?2,?3,?4,?5,?6,?7)",
                )
                .map_err(map_error)?;
            for bar in &history.candles {
                insert
                    .execute(params![
                        id,
                        bar.time,
                        bar.open,
                        bar.high,
                        bar.low,
                        bar.close,
                        history.has_volume.then_some(bar.volume)
                    ])
                    .map_err(map_error)?;
            }
        }
        tx.commit().map_err(map_error)?;
        history.provenance.batch_id = id;
        Ok(())
    }

    pub(super) fn read(
        &self,
        symbol: &str,
        from: time::Date,
        through: time::Date,
        fresh_at: Option<i64>,
    ) -> Result<Option<StockHistory>, String> {
        let start = day_time(from);
        let end = day_time(through);
        let batch = self.db.query_row(
            "SELECT b.id, s.ticker, s.currency, s.price_basis, b.has_volume
               FROM history_batch b JOIN history_series s ON s.id = b.series_id
              WHERE s.source = ?1 AND s.kind = 'bars' AND s.symbol = ?2 AND s.period = '1D' AND s.sessions = 'intraday'
                AND b.last_time >= ?3 AND b.first_time <= ?4
                AND (?5 IS NULL OR (b.fetched_at >= ?5 AND b.requested_from <= ?3 AND b.requested_through >= ?4))
                AND (SELECT count(*) FROM (SELECT 1 FROM history_bar c
                       WHERE c.batch_id = b.id AND c.time BETWEEN ?3 AND ?4 LIMIT 2)) = 2
              ORDER BY (b.requested_from <= ?3 AND b.requested_through >= ?4) DESC,
                       (min(b.last_time, ?4) - max(b.first_time, ?3)) DESC,
                       b.fetched_at DESC, b.id
              LIMIT 1",
            params![self.source.name(), symbol, start, end, fresh_at.map(|now| now - FRESH_MILLIS)],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, String>(2)?,
                 row.get::<_, String>(3)?, row.get::<_, bool>(4)?)),
        ).optional().map_err(map_error)?;
        let Some((id, ticker, currency, price_basis, has_volume)) = batch else {
            return Ok(None);
        };
        let mut bars = self
            .db
            .prepare(
                "SELECT time,open,high,low,close,COALESCE(volume, 0) FROM history_bar
              WHERE batch_id = ?1 AND time BETWEEN ?2 AND ?3 ORDER BY time",
            )
            .map_err(map_error)?;
        let candles = bars
            .query_map(params![&id, start, end], |row| {
                Ok(Candle {
                    time: row.get(0)?,
                    open: row.get(1)?,
                    high: row.get(2)?,
                    low: row.get(3)?,
                    close: row.get(4)?,
                    volume: row.get(5)?,
                })
            })
            .map_err(map_error)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(map_error)?;
        Ok(Some(StockHistory {
            candles,
            has_volume,
            query_through: through.to_string(),
            storage: "cache",
            warning: None,
            provenance: Provenance {
                source: self.source,
                ticker,
                currency,
                price_basis,
                batch_id: id,
            },
        }))
    }
}
