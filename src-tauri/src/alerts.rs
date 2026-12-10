use std::{fs, path::Path, time::Duration};

use rusqlite::{params, Connection, OptionalExtension, Row, TransactionBehavior};
use serde::{Deserialize, Serialize};
use tauri::{async_runtime, AppHandle};
use time::OffsetDateTime;

use crate::market::symbols::market_symbol;

const EVENT_LIMIT: i64 = 200;
const RULE_COLUMNS: &str = "id, symbol, condition, price, once_only, expires_at, paused,
    created_at, updated_at, last_triggered_at, last_price";
const ACTIVE_RULE: &str = "paused = 0 AND (once_only = 0 OR last_triggered_at IS NULL)
    AND (expires_at IS NULL OR expires_at > ?1)";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[repr(i64)]
pub enum AlertCondition {
    CrossesAbove = 0,
    CrossesBelow = 1,
    Above = 2,
    Below = 3,
}

impl AlertCondition {
    pub(crate) fn from_row(row: &Row<'_>, column: usize) -> rusqlite::Result<Self> {
        match row.get(column)? {
            0 => Ok(Self::CrossesAbove),
            1 => Ok(Self::CrossesBelow),
            2 => Ok(Self::Above),
            3 => Ok(Self::Below),
            value => Err(rusqlite::Error::IntegralValueOutOfRange(column, value)),
        }
    }

    fn matches(self, price: f64, threshold: f64) -> bool {
        match self {
            Self::CrossesAbove | Self::Above => price > threshold,
            Self::CrossesBelow | Self::Below => price < threshold,
        }
    }

    pub(crate) fn enters(self, price: f64, previous: Option<f64>, threshold: f64) -> bool {
        self.matches(price, threshold)
            && previous.map_or(matches!(self, Self::Above | Self::Below), |old| {
                !self.matches(old, threshold)
            })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AlertFrequency {
    Once,
    Repeating,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AlertInput {
    symbol: String,
    condition: AlertCondition,
    price: f64,
    frequency: AlertFrequency,
    expires_at: Option<i64>,
}

impl AlertInput {
    fn validate(mut self, now: i64) -> Result<Self, String> {
        self.symbol = market_symbol(&self.symbol)?;
        if !self.price.is_finite() || self.price <= 0.0 {
            return Err("提醒价格必须大于零".into());
        }
        if self.expires_at.is_some_and(|expiry| {
            expiry <= now || OffsetDateTime::from_unix_timestamp(expiry).is_err()
        }) {
            return Err("到期时间必须晚于当前时间".into());
        }
        Ok(self)
    }

    fn once_only(&self) -> bool {
        self.frequency == AlertFrequency::Once
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum AlertStatus {
    Active,
    Paused,
    Triggered,
    Expired,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AlertRule {
    id: i64,
    #[serde(flatten)]
    input: AlertInput,
    status: AlertStatus,
    created_at: i64,
    updated_at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    last_triggered_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AlertEvent {
    id: i64,
    rule_id: i64,
    pub(crate) symbol: String,
    pub(crate) condition: AlertCondition,
    pub(crate) price: f64,
    pub(crate) target_price: f64,
    source_timestamp: i64,
    triggered_at: i64,
}

#[derive(Debug, Serialize)]
pub struct AlertSnapshot {
    rules: Vec<AlertRule>,
    events: Vec<AlertEvent>,
}

pub(crate) struct AlertQuote {
    pub(crate) symbol: String,
    pub(crate) price: f64,
    pub(crate) source_timestamp: i64,
}

struct AlertRecord {
    rule: AlertRule,
    last_price: Option<f64>,
}

impl AlertRecord {
    fn read(row: &Row<'_>, now: i64) -> rusqlite::Result<Self> {
        let once_only: bool = row.get(4)?;
        let expires_at: Option<i64> = row.get(5)?;
        let paused: bool = row.get(6)?;
        let last_triggered_at: Option<i64> = row.get(9)?;
        let status = if once_only && last_triggered_at.is_some() {
            AlertStatus::Triggered
        } else if expires_at.is_some_and(|expiry| expiry <= now) {
            AlertStatus::Expired
        } else if paused {
            AlertStatus::Paused
        } else {
            AlertStatus::Active
        };
        Ok(Self {
            rule: AlertRule {
                id: row.get(0)?,
                input: AlertInput {
                    symbol: row.get(1)?,
                    condition: AlertCondition::from_row(row, 2)?,
                    price: row.get(3)?,
                    frequency: if once_only {
                        AlertFrequency::Once
                    } else {
                        AlertFrequency::Repeating
                    },
                    expires_at,
                },
                status,
                created_at: row.get(7)?,
                updated_at: row.get(8)?,
                last_triggered_at,
            },
            last_price: row.get(10)?,
        })
    }
}

impl AlertEvent {
    fn read(row: &Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: row.get(0)?,
            rule_id: row.get(1)?,
            symbol: row.get(2)?,
            condition: AlertCondition::from_row(row, 3)?,
            price: row.get(4)?,
            target_price: row.get(5)?,
            source_timestamp: row.get(6)?,
            triggered_at: row.get(7)?,
        })
    }
}

pub(crate) struct AlertStore {
    db: Connection,
}

impl AlertStore {
    fn for_app(app: &AppHandle) -> Result<Self, String> {
        let path = crate::platform::app_directory(&app)
            .map_err(|_| "无法定位本地提醒目录")?;
        fs::create_dir_all(&path).map_err(|_| "无法创建本地提醒目录")?;
        Self::open(&path.join("alerts.sqlite3"))
    }

    fn open(path: &Path) -> Result<Self, String> {
        let db = Connection::open(path).map_err(store_error)?;
        db.busy_timeout(Duration::from_secs(3))
            .map_err(store_error)?;
        db.execute_batch(
            "PRAGMA journal_mode = WAL;
             CREATE TABLE IF NOT EXISTS alert_rule (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 symbol TEXT NOT NULL,
                 condition INTEGER NOT NULL CHECK (condition BETWEEN 0 AND 3),
                 price REAL NOT NULL CHECK (price > 0),
                 once_only INTEGER NOT NULL CHECK (once_only IN (0, 1)),
                 expires_at INTEGER,
                 paused INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0, 1)),
                 created_at INTEGER NOT NULL,
                 updated_at INTEGER NOT NULL,
                 armed_after INTEGER NOT NULL,
                 last_source_timestamp INTEGER,
                 last_price REAL,
                 last_triggered_at INTEGER
             );
             CREATE INDEX IF NOT EXISTS alert_rule_symbol ON alert_rule(symbol);
             CREATE TABLE IF NOT EXISTS alert_event (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 rule_id INTEGER NOT NULL,
                 symbol TEXT NOT NULL,
                 condition INTEGER NOT NULL CHECK (condition BETWEEN 0 AND 3),
                 price REAL NOT NULL,
                 target_price REAL NOT NULL,
                 source_timestamp INTEGER NOT NULL,
                 triggered_at INTEGER NOT NULL,
                 UNIQUE(rule_id, source_timestamp)
             );
             CREATE TABLE IF NOT EXISTS alert_preference (
                 singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
                 notifications_enabled INTEGER NOT NULL CHECK (notifications_enabled IN (0, 1))
             );
             CREATE TABLE IF NOT EXISTS alert_notification_delivery (
                 singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
                 preference_json TEXT NOT NULL
             );",
        )
        .map_err(store_error)?;
        Ok(Self { db })
    }

    fn get(db: &Connection, id: i64, now: i64) -> Result<AlertRule, String> {
        db.query_row(
            &format!("SELECT {RULE_COLUMNS} FROM alert_rule WHERE id = ?1"),
            [id],
            |row| AlertRecord::read(row, now).map(|record| record.rule),
        )
        .optional()
        .map_err(store_error)?
        .ok_or_else(|| "该提醒已不存在".into())
    }

    fn snapshot(&mut self, now: i64) -> Result<AlertSnapshot, String> {
        let read = self.db.transaction().map_err(store_error)?;
        let rules = {
            let mut statement = read
                .prepare(&format!(
                    "SELECT {RULE_COLUMNS} FROM alert_rule ORDER BY id DESC"
                ))
                .map_err(store_error)?;
            let rows = statement
                .query_map([], |row| {
                    AlertRecord::read(row, now).map(|record| record.rule)
                })
                .map_err(store_error)?;
            rows.collect::<rusqlite::Result<Vec<_>>>()
                .map_err(store_error)?
        };
        let events =
            {
                let mut statement = read.prepare(
                "SELECT id, rule_id, symbol, condition, price, target_price, source_timestamp,
                        triggered_at FROM alert_event ORDER BY id DESC LIMIT ?1",
            ).map_err(store_error)?;
                let rows = statement
                    .query_map([EVENT_LIMIT], AlertEvent::read)
                    .map_err(store_error)?;
                rows.collect::<rusqlite::Result<Vec<_>>>()
                    .map_err(store_error)?
            };
        read.commit().map_err(store_error)?;
        Ok(AlertSnapshot { rules, events })
    }

    fn create(&mut self, input: AlertInput, now: i64) -> Result<AlertRule, String> {
        let input = input.validate(now)?;
        let write = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(store_error)?;
        write
            .execute(
                "INSERT INTO alert_rule (symbol, condition, price, once_only, expires_at,
                created_at, updated_at, armed_after) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?6)",
                params![
                    input.symbol,
                    input.condition as i64,
                    input.price,
                    input.once_only(),
                    input.expires_at,
                    now
                ],
            )
            .map_err(store_error)?;
        let rule = Self::get(&write, write.last_insert_rowid(), now)?;
        write.commit().map_err(store_error)?;
        Ok(rule)
    }

    fn update(&mut self, id: i64, input: AlertInput, now: i64) -> Result<AlertRule, String> {
        let input = input.validate(now)?;
        let write = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(store_error)?;
        let current = Self::get(&write, id, now)?;
        if input == current.input {
            return Ok(current);
        }
        let rearm = current.status == AlertStatus::Expired
            || input.symbol != current.input.symbol
            || input.condition != current.input.condition
            || input.price != current.input.price
            || input.frequency != current.input.frequency;
        write
            .execute(
                "UPDATE alert_rule
             SET symbol = ?1, condition = ?2, price = ?3, once_only = ?4, expires_at = ?5,
                 updated_at = ?6, armed_after = CASE WHEN ?7 THEN ?6 ELSE armed_after END,
                 last_price = CASE WHEN ?7 THEN NULL ELSE last_price END,
                 last_source_timestamp = CASE WHEN ?7 THEN NULL ELSE last_source_timestamp END,
                 last_triggered_at = CASE WHEN ?7 THEN NULL ELSE last_triggered_at END
             WHERE id = ?8",
                params![
                    input.symbol,
                    input.condition as i64,
                    input.price,
                    input.once_only(),
                    input.expires_at,
                    now,
                    rearm,
                    id
                ],
            )
            .map_err(store_error)?;
        let rule = Self::get(&write, id, now)?;
        write.commit().map_err(store_error)?;
        Ok(rule)
    }

    fn set_paused(&mut self, id: i64, paused: bool, now: i64) -> Result<AlertRule, String> {
        let write = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(store_error)?;
        let current = Self::get(&write, id, now)?;
        match current.status {
            AlertStatus::Triggered => return Err("一次性提醒已触发，可编辑条件或创建新提醒".into()),
            AlertStatus::Expired => return Err("提醒已到期，请先编辑到期时间".into()),
            status if (status == AlertStatus::Paused) == paused => return Ok(current),
            _ => {}
        }
        write
            .execute(
                "UPDATE alert_rule SET paused = ?1, updated_at = ?2, armed_after = ?2,
                last_source_timestamp = NULL, last_price = NULL WHERE id = ?3",
                params![paused, now, id],
            )
            .map_err(store_error)?;
        let rule = Self::get(&write, id, now)?;
        write.commit().map_err(store_error)?;
        Ok(rule)
    }

    fn delete(&mut self, id: i64) -> Result<(), String> {
        let affected = self
            .db
            .execute("DELETE FROM alert_rule WHERE id = ?1", [id])
            .map_err(store_error)?;
        if affected == 0 {
            return Err("该提醒已不存在".into());
        }
        Ok(())
    }

    pub(crate) fn active_symbols(&self, now: i64) -> Result<Vec<String>, String> {
        let mut statement = self
            .db
            .prepare(&format!(
                "SELECT DISTINCT symbol FROM alert_rule WHERE {ACTIVE_RULE} ORDER BY symbol",
            ))
            .map_err(store_error)?;
        let rows = statement
            .query_map([now], |row| row.get(0))
            .map_err(store_error)?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(store_error)
    }

    pub(crate) fn notifications_enabled(&self) -> Result<bool, String> {
        self.db
            .query_row(
                "SELECT notifications_enabled FROM alert_preference WHERE singleton = 1",
                [],
                |row| row.get(0),
            )
            .optional()
            .map_err(store_error)
            .map(|enabled| enabled.unwrap_or(false))
    }

    pub(crate) fn set_notifications_enabled(&self, enabled: bool) -> Result<(), String> {
        self.db.execute(
            "INSERT INTO alert_preference (singleton, notifications_enabled) VALUES (1, ?1)
             ON CONFLICT (singleton) DO UPDATE SET notifications_enabled = excluded.notifications_enabled",
            [enabled],
        ).map_err(store_error)?;
        Ok(())
    }

    pub(crate) fn alert_delivery(&self) -> Result<Option<String>, String> {
        self.db
            .query_row("SELECT preference_json FROM alert_notification_delivery WHERE singleton = 1", [], |row| row.get(0))
            .optional()
            .map_err(store_error)
    }

    pub(crate) fn set_alert_delivery(&self, preference_json: String) -> Result<(), String> {
        self.db.execute(
            "INSERT INTO alert_notification_delivery VALUES (1, ?1)
             ON CONFLICT (singleton) DO UPDATE SET preference_json = excluded.preference_json",
            [preference_json],
        ).map_err(store_error)?;
        Ok(())
    }

    pub(crate) fn evaluate_quotes(
        &mut self,
        quotes: &[AlertQuote],
        now: i64,
        trigger_after: i64,
    ) -> Result<Vec<AlertEvent>, String> {
        let write = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(store_error)?;
        let mut events = Vec::new();
        for quote in quotes {
            if !quote.price.is_finite()
                || quote.price <= 0.0
                || quote.source_timestamp <= 0
                || quote.source_timestamp > now
            {
                continue;
            }
            let records = {
                let mut statement = write.prepare_cached(&format!(
                    "SELECT {RULE_COLUMNS} FROM alert_rule WHERE {ACTIVE_RULE} AND symbol = ?2
                     AND armed_after < ?3 AND (last_source_timestamp IS NULL OR last_source_timestamp < ?3)",
                )).map_err(store_error)?;
                let rows = statement
                    .query_map(params![now, quote.symbol, quote.source_timestamp], |row| {
                        AlertRecord::read(row, now)
                    })
                    .map_err(store_error)?;
                rows.collect::<rusqlite::Result<Vec<_>>>()
                    .map_err(store_error)?
            };
            for record in records {
                let rule = record.rule;
                let triggered = quote.source_timestamp > trigger_after
                    && rule.input.condition.enters(
                        quote.price,
                        record.last_price,
                        rule.input.price,
                    );
                write.execute(
                    "UPDATE alert_rule SET last_source_timestamp = ?1, last_price = ?2,
                     last_triggered_at = CASE WHEN ?3 THEN ?4 ELSE last_triggered_at END WHERE id = ?5",
                    params![quote.source_timestamp, quote.price, triggered, now, rule.id],
                ).map_err(store_error)?;
                if !triggered {
                    continue;
                }
                write
                    .execute(
                        "INSERT INTO alert_event (rule_id, symbol, condition, price, target_price,
                     source_timestamp, triggered_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                        params![
                            rule.id,
                            rule.input.symbol,
                            rule.input.condition as i64,
                            quote.price,
                            rule.input.price,
                            quote.source_timestamp,
                            now
                        ],
                    )
                    .map_err(store_error)?;
                events.push(AlertEvent {
                    id: write.last_insert_rowid(),
                    rule_id: rule.id,
                    symbol: rule.input.symbol,
                    condition: rule.input.condition,
                    price: quote.price,
                    target_price: rule.input.price,
                    source_timestamp: quote.source_timestamp,
                    triggered_at: now,
                });
            }
        }
        write.commit().map_err(store_error)?;
        Ok(events)
    }
}

fn store_error(_: rusqlite::Error) -> String {
    "无法读取或保存本地价格提醒".into()
}

pub(crate) async fn with_store<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce(&mut AlertStore, i64) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    async_runtime::spawn_blocking(move || {
        let mut store = AlertStore::for_app(&app)?;
        work(&mut store, OffsetDateTime::now_utc().unix_timestamp())
    })
    .await
    .map_err(|_| "本地价格提醒任务中断")?
}

#[tauri::command]
pub async fn list_alerts(app: AppHandle) -> Result<AlertSnapshot, String> {
    with_store(app, AlertStore::snapshot).await
}

#[tauri::command]
pub async fn create_alert(app: AppHandle, input: AlertInput) -> Result<AlertRule, String> {
    with_store(app, move |store, now| store.create(input, now)).await
}

#[tauri::command]
pub async fn update_alert(app: AppHandle, id: i64, input: AlertInput) -> Result<AlertRule, String> {
    with_store(app, move |store, now| store.update(id, input, now)).await
}

#[tauri::command]
pub async fn set_alert_paused(app: AppHandle, id: i64, paused: bool) -> Result<AlertRule, String> {
    with_store(app, move |store, now| store.set_paused(id, paused, now)).await
}

#[tauri::command]
pub async fn delete_alert(app: AppHandle, id: i64) -> Result<(), String> {
    with_store(app, move |store, _| store.delete(id)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn open() -> AlertStore {
        AlertStore::open(Path::new(":memory:")).unwrap()
    }

    fn input(condition: AlertCondition, frequency: AlertFrequency) -> AlertInput {
        AlertInput {
            symbol: " 00700.hk ".into(),
            condition,
            price: 100.0,
            frequency,
            expires_at: None,
        }
    }

    fn quote(price: f64, source_timestamp: i64) -> AlertQuote {
        AlertQuote {
            symbol: "700.HK".into(),
            price,
            source_timestamp,
        }
    }

    #[test]
    fn crosses_only_from_a_new_baseline_and_fires_once() {
        let mut store = open();
        let rule = store
            .create(
                input(AlertCondition::CrossesAbove, AlertFrequency::Once),
                100,
            )
            .unwrap();
        assert_eq!(rule.input.symbol, "700.HK");
        assert!(store
            .evaluate_quotes(
                &[quote(95.0, 99), quote(98.0, 100), quote(105.0, 101)],
                102,
                0
            )
            .unwrap()
            .is_empty());
        assert!(store
            .evaluate_quotes(
                &[quote(99.0, 101), quote(99.0, 98), quote(106.0, 102)],
                103,
                0
            )
            .unwrap()
            .is_empty());
        let events = store
            .evaluate_quotes(
                &[
                    quote(100.0, 104),
                    quote(101.0, 105),
                    quote(99.0, 106),
                    quote(102.0, 107),
                ],
                107,
                0,
            )
            .unwrap();
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].source_timestamp, 105);
        assert_eq!(events[0].triggered_at, 107);
        assert_eq!(
            store.snapshot(107).unwrap().rules[0].status,
            AlertStatus::Triggered
        );
        assert_eq!(store.snapshot(107).unwrap().events, events);
        assert!(store.active_symbols(107).unwrap().is_empty());
    }

    #[test]
    fn repeating_conditions_rearm_only_after_leaving_the_condition() {
        let mut store = open();
        store
            .create(input(AlertCondition::Below, AlertFrequency::Repeating), 100)
            .unwrap();
        store
            .create(
                input(AlertCondition::CrossesBelow, AlertFrequency::Repeating),
                100,
            )
            .unwrap();
        let events = store
            .evaluate_quotes(
                &[
                    quote(99.0, 101),
                    quote(99.0, 102),
                    quote(102.0, 102),
                    quote(f64::NAN, 103),
                    quote(100.0, 104),
                    quote(99.0, 105),
                    quote(98.0, 106),
                    quote(101.0, 200),
                ],
                110,
                0,
            )
            .unwrap();
        assert_eq!(
            events
                .iter()
                .filter(|event| event.condition == AlertCondition::Below)
                .count(),
            2
        );
        assert_eq!(
            events
                .iter()
                .filter(|event| event.condition == AlertCondition::CrossesBelow)
                .count(),
            1
        );
        assert!(events
            .iter()
            .all(|event| [101, 105].contains(&event.source_timestamp)));
        assert_eq!(store.active_symbols(110).unwrap(), ["700.HK"]);
    }

    #[test]
    fn pausing_resuming_and_editing_ignore_prior_quotes_and_keep_event_history() {
        let mut store = open();
        let mut setup = input(AlertCondition::Above, AlertFrequency::Repeating);
        setup.expires_at = Some(150);
        let id = store.create(setup.clone(), 100).unwrap().id;
        assert_eq!(
            store
                .evaluate_quotes(&[quote(101.0, 101)], 101, 0)
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            store.set_paused(id, true, 105).unwrap().status,
            AlertStatus::Paused
        );
        assert!(store
            .evaluate_quotes(&[quote(101.0, 106)], 106, 0)
            .unwrap()
            .is_empty());
        assert_eq!(
            store.set_paused(id, false, 109).unwrap().status,
            AlertStatus::Active
        );
        assert!(store
            .evaluate_quotes(&[quote(101.0, 106), quote(101.0, 109)], 109, 0)
            .unwrap()
            .is_empty());
        assert_eq!(
            store
                .evaluate_quotes(&[quote(101.0, 110)], 110, 0)
                .unwrap()
                .len(),
            1
        );
        setup.expires_at = Some(151);
        store.update(id, setup.clone(), 115).unwrap();
        assert!(store
            .evaluate_quotes(&[quote(101.0, 116)], 116, 0)
            .unwrap()
            .is_empty());
        assert!(store
            .evaluate_quotes(&[quote(99.0, 150), quote(101.0, 151)], 151, 0)
            .unwrap()
            .is_empty());
        assert_eq!(
            store.snapshot(151).unwrap().rules[0].status,
            AlertStatus::Expired
        );
        assert!(store.set_paused(id, false, 151).is_err());
        setup.expires_at = None;
        assert_eq!(
            store.update(id, setup, 152).unwrap().status,
            AlertStatus::Active
        );
        assert_eq!(
            store
                .evaluate_quotes(&[quote(101.0, 153)], 153, 0)
                .unwrap()
                .len(),
            1
        );
        store.delete(id).unwrap();
        let persisted = store.snapshot(155).unwrap();
        assert!(persisted.rules.is_empty());
        assert_eq!(persisted.events.len(), 3);
        assert!(persisted
            .events
            .into_iter()
            .all(|event| event.rule_id == id));
    }

    #[test]
    fn connection_resumption_records_a_baseline_without_playing_stale_alerts() {
        let mut store = open();
        store
            .create(
                input(AlertCondition::CrossesAbove, AlertFrequency::Repeating),
                100,
            )
            .unwrap();
        assert!(store
            .evaluate_quotes(&[quote(99.0, 101)], 101, 0)
            .unwrap()
            .is_empty());
        assert!(store
            .evaluate_quotes(&[quote(102.0, 111)], 120, 120)
            .unwrap()
            .is_empty());
        let events = store
            .evaluate_quotes(
                &[
                    quote(103.0, 119),
                    quote(104.0, 121),
                    quote(100.0, 122),
                    quote(101.0, 123),
                ],
                123,
                120,
            )
            .unwrap();
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].source_timestamp, 123);
    }

    #[test]
    fn failed_event_write_rolls_back_evaluation_and_survives_reopen_without_duplicates() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("alerts.sqlite3");
        let mut store = AlertStore::open(&path).unwrap();
        let id = store
            .create(input(AlertCondition::Above, AlertFrequency::Once), 100)
            .unwrap()
            .id;
        store
            .db
            .execute_batch(
                "CREATE TRIGGER simulate_write_failure BEFORE INSERT ON alert_event
             BEGIN SELECT RAISE(ABORT, 'test'); END;",
            )
            .unwrap();
        assert!(store.evaluate_quotes(&[quote(102.0, 101)], 101, 0).is_err());
        assert_eq!(
            store.snapshot(101).unwrap().rules[0].status,
            AlertStatus::Active
        );
        assert!(store.snapshot(101).unwrap().events.is_empty());
        store
            .db
            .execute_batch("DROP TRIGGER simulate_write_failure")
            .unwrap();
        assert_eq!(
            store
                .evaluate_quotes(&[quote(102.0, 101)], 101, 0)
                .unwrap()
                .len(),
            1
        );
        drop(store);
        let mut reopened = AlertStore::open(&path).unwrap();
        let state = reopened.snapshot(102).unwrap();
        assert_eq!(state.rules[0].id, id);
        assert_eq!(state.rules[0].status, AlertStatus::Triggered);
        assert_eq!(state.events.len(), 1);
        assert!(reopened
            .evaluate_quotes(&[quote(105.0, 101)], 102, 0)
            .unwrap()
            .is_empty());
        let wire = serde_json::to_value(state).unwrap();
        assert_eq!(wire["rules"][0]["condition"], "above");
        assert_eq!(wire["rules"][0]["lastTriggeredAt"], 101);
        assert_eq!(wire["events"][0]["sourceTimestamp"], 101);
    }

    #[test]
    fn desktop_notification_preference_starts_disabled_and_persists_changes() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("alerts.sqlite3");
        let store = AlertStore::open(&path).unwrap();
        assert!(!store.notifications_enabled().unwrap());
        store.set_notifications_enabled(true).unwrap();
        drop(store);
        let reopened = AlertStore::open(&path).unwrap();
        assert!(reopened.notifications_enabled().unwrap());
        reopened.set_notifications_enabled(false).unwrap();
        assert!(!AlertStore::open(&path)
            .unwrap()
            .notifications_enabled()
            .unwrap());
    }
}
