use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};

use rusqlite::{params, Connection, OptionalExtension, Row, TransactionBehavior};
use serde::{Deserialize, Serialize};
use tauri::{async_runtime, AppHandle};
use time::OffsetDateTime;
use tokio::sync::Mutex;

use crate::{
    alerts::{AlertCondition, AlertFrequency},
    market::symbols::market_symbol,
};

const MAX_RULES: usize = 256;
const MAX_TARGET_SYMBOLS: usize = 1_000;
const MAX_TARGETS: usize = 4_096;
const MAX_SYNC_SYMBOLS: usize = 50_000;
const MAX_THRESHOLD: f64 = 10_000.0;
const EVENT_LIMIT: i64 = 200;
const RULE_COLUMNS: &str = "r.id, r.list_id, r.section_id, r.name, r.condition, r.threshold,
    r.once_only, r.expires_at, r.paused, r.orphaned, r.created_at, r.updated_at, r.last_triggered_at,
    (SELECT COUNT(*) FROM watchlist_alert_member m WHERE m.rule_id = r.id AND m.enrolled = 1),
    (SELECT COUNT(*) FROM watchlist_alert_member m WHERE m.rule_id = r.id AND m.enrolled = 1
      AND m.last_triggered_at IS NOT NULL)";
const ACTIVE: &str = "r.paused = 0 AND r.orphaned = 0
  AND (r.expires_at IS NULL OR r.expires_at > ?1)
  AND m.enrolled = 1 AND (r.once_only = 0 OR m.last_triggered_at IS NULL)";
static MEMBERSHIPS_READY: AtomicBool = AtomicBool::new(false);
static MEMBERSHIP_SYNC: Mutex<()> = Mutex::const_new(());

pub(crate) fn memberships_ready() -> bool {
    MEMBERSHIPS_READY.load(Ordering::Acquire)
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchlistAlertInput {
    list_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    section_id: Option<String>,
    name: String,
    condition: AlertCondition,
    threshold: f64,
    frequency: AlertFrequency,
    #[serde(skip_serializing_if = "Option::is_none")]
    expires_at: Option<i64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchlistAlertTarget {
    list_id: String,
    section_id: Option<String>,
    name: String,
    symbols: Vec<String>,
}

type TargetKey = (String, Option<String>);
type Memberships = BTreeMap<TargetKey, (String, BTreeSet<String>)>;

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 120
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

fn target_name(list: &str, section: Option<&str>, name: String) -> Result<String, String> {
    let name = name.trim();
    if !valid_id(list)
        || section.is_some_and(|id| !valid_id(id))
        || name.is_empty()
        || name.chars().any(char::is_control)
        || name.encode_utf16().count() > 160
    {
        return Err("自选提醒的范围或名称无效".into());
    }
    Ok(name.to_owned())
}

fn normalize_symbols(symbols: Vec<String>) -> Result<BTreeSet<String>, String> {
    let normalized: BTreeSet<_> = symbols
        .into_iter()
        .map(|symbol| market_symbol(&symbol))
        .collect::<Result<_, _>>()?;
    if normalized.len() > MAX_TARGET_SYMBOLS {
        return Err(format!(
            "每个自选提醒范围最多支持 {MAX_TARGET_SYMBOLS} 个标的"
        ));
    }
    Ok(normalized)
}

fn checked_targets(targets: Vec<WatchlistAlertTarget>) -> Result<Memberships, String> {
    if targets.len() > MAX_TARGETS {
        return Err("自选提醒的列表或分组数量超出上限".into());
    }
    let mut result = BTreeMap::new();
    let mut total = 0;
    for target in targets {
        let name = target_name(&target.list_id, target.section_id.as_deref(), target.name)?;
        let symbols = normalize_symbols(target.symbols)?;
        total += symbols.len();
        if total > MAX_SYNC_SYMBOLS {
            return Err("自选提醒同步的标的数量超出上限".into());
        }
        if result
            .insert((target.list_id, target.section_id), (name, symbols))
            .is_some()
        {
            return Err("自选提醒同步包含重复的列表或分组".into());
        }
    }
    Ok(result)
}

impl WatchlistAlertInput {
    fn validate(mut self, now: i64) -> Result<Self, String> {
        self.name = target_name(&self.list_id, self.section_id.as_deref(), self.name)?;
        if !(-100.0..=MAX_THRESHOLD).contains(&self.threshold) {
            return Err("涨跌幅须介于 -100% 和 10000%".into());
        }
        if self.expires_at.is_some_and(|expiry| {
            expiry <= now || OffsetDateTime::from_unix_timestamp(expiry).is_err()
        }) {
            return Err("到期时间必须晚于当前时间".into());
        }
        Ok(self)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum WatchlistAlertStatus {
    Active,
    Paused,
    Expired,
    Orphaned,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchlistAlertRule {
    id: i64,
    #[serde(flatten)]
    input: WatchlistAlertInput,
    status: WatchlistAlertStatus,
    created_at: i64,
    updated_at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    last_triggered_at: Option<i64>,
    member_count: usize,
    triggered_member_count: usize,
}

impl WatchlistAlertRule {
    fn read(row: &Row<'_>, now: i64) -> rusqlite::Result<Self> {
        let expiry: Option<i64> = row.get(7)?;
        let status = if row.get::<_, bool>(9)? {
            WatchlistAlertStatus::Orphaned
        } else if expiry.is_some_and(|value| value <= now) {
            WatchlistAlertStatus::Expired
        } else if row.get::<_, bool>(8)? {
            WatchlistAlertStatus::Paused
        } else {
            WatchlistAlertStatus::Active
        };
        Ok(Self {
            id: row.get(0)?,
            input: WatchlistAlertInput {
                list_id: row.get(1)?,
                section_id: row.get(2)?,
                name: row.get(3)?,
                condition: AlertCondition::from_row(row, 4)?,
                threshold: row.get(5)?,
                frequency: if row.get(6)? {
                    AlertFrequency::Once
                } else {
                    AlertFrequency::Repeating
                },
                expires_at: expiry,
            },
            status,
            created_at: row.get(10)?,
            updated_at: row.get(11)?,
            last_triggered_at: row.get(12)?,
            member_count: row.get(13)?,
            triggered_member_count: row.get(14)?,
        })
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchlistAlertEvent {
    id: i64,
    rule_id: i64,
    list_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    section_id: Option<String>,
    pub(crate) name: String,
    pub(crate) symbol: String,
    pub(crate) condition: AlertCondition,
    pub(crate) change_percent: f64,
    pub(crate) threshold: f64,
    source_timestamp: i64,
    triggered_at: i64,
}

impl WatchlistAlertEvent {
    fn read(row: &Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: row.get(0)?,
            rule_id: row.get(1)?,
            list_id: row.get(2)?,
            section_id: row.get(3)?,
            name: row.get(4)?,
            symbol: row.get(5)?,
            condition: AlertCondition::from_row(row, 6)?,
            change_percent: row.get(7)?,
            threshold: row.get(8)?,
            source_timestamp: row.get(9)?,
            triggered_at: row.get(10)?,
        })
    }
}

#[derive(Debug, Serialize)]
pub struct WatchlistAlertSnapshot {
    rules: Vec<WatchlistAlertRule>,
    events: Vec<WatchlistAlertEvent>,
}

pub(crate) struct WatchlistAlertQuote {
    pub(crate) symbol: String,
    pub(crate) change_percent: f64,
    pub(crate) source_timestamp: i64,
}

pub(crate) struct WatchlistAlertStore {
    db: Connection,
}

fn store_error(_: rusqlite::Error) -> String {
    "无法读取或保存本地自选提醒".into()
}

impl WatchlistAlertStore {
    fn open(path: &Path) -> Result<Self, String> {
        let db = Connection::open(path).map_err(store_error)?;
        db.busy_timeout(Duration::from_secs(3))
            .map_err(store_error)?;
        db.execute_batch(
            "PRAGMA foreign_keys = ON;
             PRAGMA synchronous = FULL;
             CREATE TABLE IF NOT EXISTS watchlist_alert_rule (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 list_id TEXT NOT NULL,
                 section_id TEXT,
                 name TEXT NOT NULL,
                 condition INTEGER NOT NULL CHECK (condition BETWEEN 0 AND 3),
                 threshold REAL NOT NULL CHECK (threshold BETWEEN -100 AND 10000),
                 once_only INTEGER NOT NULL CHECK (once_only IN (0, 1)),
                 expires_at INTEGER,
                 paused INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0, 1)),
                 orphaned INTEGER NOT NULL DEFAULT 0 CHECK (orphaned IN (0, 1)),
                 created_at INTEGER NOT NULL,
                 updated_at INTEGER NOT NULL,
                 last_triggered_at INTEGER
             );
             CREATE TABLE IF NOT EXISTS watchlist_alert_member (
                 rule_id INTEGER NOT NULL REFERENCES watchlist_alert_rule(id) ON DELETE CASCADE,
                 symbol TEXT NOT NULL,
                 enrolled INTEGER NOT NULL DEFAULT 1 CHECK (enrolled IN (0, 1)),
                 armed_after INTEGER NOT NULL,
                 last_source_timestamp INTEGER,
                 last_change_percent REAL,
                 last_triggered_at INTEGER,
                 PRIMARY KEY (rule_id, symbol)
             ) WITHOUT ROWID;
             CREATE INDEX IF NOT EXISTS watchlist_alert_member_symbol ON watchlist_alert_member(symbol) WHERE enrolled = 1;
             CREATE TABLE IF NOT EXISTS watchlist_alert_event (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 rule_id INTEGER NOT NULL,
                 list_id TEXT NOT NULL,
                 section_id TEXT,
                 name TEXT NOT NULL,
                 symbol TEXT NOT NULL,
                 condition INTEGER NOT NULL CHECK (condition BETWEEN 0 AND 3),
                 change_percent REAL NOT NULL,
                 threshold REAL NOT NULL,
                 source_timestamp INTEGER NOT NULL,
                 triggered_at INTEGER NOT NULL,
                 UNIQUE (rule_id, symbol, source_timestamp)
             );",
        ).map_err(store_error)?;
        Ok(Self { db })
    }

    fn rule(db: &Connection, id: i64, now: i64) -> Result<WatchlistAlertRule, String> {
        db.query_row(
            &format!("SELECT {RULE_COLUMNS} FROM watchlist_alert_rule r WHERE r.id = ?1"),
            [id],
            |row| WatchlistAlertRule::read(row, now),
        )
        .optional()
        .map_err(store_error)?
        .ok_or_else(|| "该自选提醒已不存在".into())
    }

    fn snapshot(&mut self, now: i64) -> Result<WatchlistAlertSnapshot, String> {
        let tx = self.db.transaction().map_err(store_error)?;
        let snapshot = Self::read_snapshot(&tx, now)?;
        tx.commit().map_err(store_error)?;
        Ok(snapshot)
    }

    fn read_snapshot(db: &Connection, now: i64) -> Result<WatchlistAlertSnapshot, String> {
        let mut rules = db
            .prepare(&format!(
                "SELECT {RULE_COLUMNS} FROM watchlist_alert_rule r ORDER BY r.id DESC",
            ))
            .map_err(store_error)?;
        let rules = rules
            .query_map([], |row| WatchlistAlertRule::read(row, now))
            .map_err(store_error)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(store_error)?;
        let mut events = db
            .prepare(
                "SELECT id, rule_id, list_id, section_id, name, symbol, condition, change_percent,
                    threshold, source_timestamp, triggered_at
             FROM watchlist_alert_event ORDER BY id DESC LIMIT ?1",
            )
            .map_err(store_error)?;
        let events = events
            .query_map([EVENT_LIMIT], WatchlistAlertEvent::read)
            .map_err(store_error)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(store_error)?;
        Ok(WatchlistAlertSnapshot { rules, events })
    }

    fn create(
        &mut self,
        input: WatchlistAlertInput,
        symbols: Vec<String>,
        now: i64,
    ) -> Result<WatchlistAlertRule, String> {
        let input = input.validate(now)?;
        let symbols = normalize_symbols(symbols)?;
        if symbols.is_empty() {
            return Err("请选择至少有一个标的的自选范围".into());
        }
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(store_error)?;
        let rules = tx
            .query_row("SELECT COUNT(*) FROM watchlist_alert_rule", [], |row| {
                row.get::<_, usize>(0)
            })
            .map_err(store_error)?;
        if rules >= MAX_RULES {
            return Err("已达到自选提醒数量上限".into());
        }
        tx.execute(
            "INSERT INTO watchlist_alert_rule (list_id, section_id, name, condition, threshold,
             once_only, expires_at, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)",
            params![input.list_id, input.section_id, input.name, input.condition as i64, input.threshold,
                input.frequency == AlertFrequency::Once, input.expires_at, now],
        ).map_err(store_error)?;
        let id = tx.last_insert_rowid();
        enroll(&tx, id, symbols.iter(), now)?;
        let rule = Self::rule(&tx, id, now)?;
        tx.commit().map_err(store_error)?;
        Ok(rule)
    }

    fn sync(
        &mut self,
        targets: Vec<WatchlistAlertTarget>,
        now: i64,
    ) -> Result<WatchlistAlertSnapshot, String> {
        let targets = checked_targets(targets)?;
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(store_error)?;
        let rules = {
            let mut statement = tx
                .prepare("SELECT id, list_id, section_id, name, orphaned FROM watchlist_alert_rule")
                .map_err(store_error)?;
            let rows = statement
                .query_map([], |row| {
                    Ok((
                        row.get::<_, i64>(0)?,
                        (row.get::<_, String>(1)?, row.get::<_, Option<String>>(2)?),
                        row.get::<_, String>(3)?,
                        row.get::<_, bool>(4)?,
                    ))
                })
                .map_err(store_error)?;
            rows.collect::<rusqlite::Result<Vec<_>>>()
                .map_err(store_error)?
        };
        for (id, key, previous_name, orphaned) in rules {
            let Some((name, desired)) = targets.get(&key) else {
                if !orphaned {
                    tx.execute("UPDATE watchlist_alert_rule SET orphaned = 1, updated_at = ?2 WHERE id = ?1", params![id, now])
                        .map_err(store_error)?;
                    tx.execute("UPDATE watchlist_alert_member SET enrolled = 0 WHERE rule_id = ?1 AND enrolled = 1", [id])
                        .map_err(store_error)?;
                }
                continue;
            };
            let existing = enrolled(&tx, id)?;
            if orphaned || name != &previous_name || desired != &existing {
                tx.execute("UPDATE watchlist_alert_rule SET orphaned = 0, name = ?2, updated_at = ?3 WHERE id = ?1",
                    params![id, name, now]).map_err(store_error)?;
                let mut remove = tx.prepare_cached("UPDATE watchlist_alert_member SET enrolled = 0 WHERE rule_id = ?1 AND symbol = ?2")
                    .map_err(store_error)?;
                for symbol in existing.difference(desired) {
                    remove.execute(params![id, symbol]).map_err(store_error)?;
                }
                enroll(&tx, id, desired.difference(&existing), now)?;
            }
        }
        let snapshot = Self::read_snapshot(&tx, now)?;
        tx.commit().map_err(store_error)?;
        Ok(snapshot)
    }

    fn set_paused(
        &mut self,
        id: i64,
        paused: bool,
        now: i64,
    ) -> Result<WatchlistAlertRule, String> {
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(store_error)?;
        match Self::rule(&tx, id, now)? {
            rule if (rule.status == WatchlistAlertStatus::Paused) == paused
                && matches!(
                    rule.status,
                    WatchlistAlertStatus::Active | WatchlistAlertStatus::Paused
                ) =>
            {
                return Ok(rule)
            }
            rule if rule.status == WatchlistAlertStatus::Expired => {
                return Err("自选提醒已到期，请创建新提醒".into())
            }
            rule if rule.status == WatchlistAlertStatus::Orphaned => {
                return Err("这个自选提醒的范围已删除".into())
            }
            _ => {}
        }
        tx.execute(
            "UPDATE watchlist_alert_rule SET paused = ?2, updated_at = ?3 WHERE id = ?1",
            params![id, paused, now],
        )
        .map_err(store_error)?;
        tx.execute("UPDATE watchlist_alert_member SET armed_after = ?2, last_source_timestamp = NULL, last_change_percent = NULL
            WHERE rule_id = ?1 AND enrolled = 1", params![id, now]).map_err(store_error)?;
        let rule = Self::rule(&tx, id, now)?;
        tx.commit().map_err(store_error)?;
        Ok(rule)
    }

    fn delete(&mut self, id: i64) -> Result<(), String> {
        let changed = self
            .db
            .execute("DELETE FROM watchlist_alert_rule WHERE id = ?1", [id])
            .map_err(store_error)?;
        if changed == 0 {
            return Err("该自选提醒已不存在".into());
        }
        Ok(())
    }

    pub(crate) fn active_symbols(&self, now: i64) -> Result<Vec<String>, String> {
        let mut query = self.db.prepare(&format!(
            "SELECT DISTINCT m.symbol FROM watchlist_alert_member m JOIN watchlist_alert_rule r ON r.id = m.rule_id
             WHERE {ACTIVE} ORDER BY m.symbol",
        )).map_err(store_error)?;
        let rows = query
            .query_map([now], |row| row.get(0))
            .map_err(store_error)?;
        rows.collect::<rusqlite::Result<Vec<_>>>()
            .map_err(store_error)
    }

    pub(crate) fn evaluate_quotes(
        &mut self,
        quotes: &[WatchlistAlertQuote],
        now: i64,
        trigger_after: i64,
    ) -> Result<Vec<WatchlistAlertEvent>, String> {
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(store_error)?;
        let mut events = Vec::new();
        for quote in quotes {
            if !quote.change_percent.is_finite()
                || quote.change_percent < -100.0
                || quote.source_timestamp <= 0
                || quote.source_timestamp > now
            {
                continue;
            }
            let records = {
                let mut statement = tx.prepare_cached(&format!(
                    "SELECT r.id, r.list_id, r.section_id, r.name, r.condition, r.threshold, m.last_change_percent
                     FROM watchlist_alert_member m JOIN watchlist_alert_rule r ON r.id = m.rule_id
                     WHERE {ACTIVE} AND m.symbol = ?2 AND m.armed_after < ?3
                     AND (m.last_source_timestamp IS NULL OR m.last_source_timestamp < ?3) ORDER BY r.id",
                )).map_err(store_error)?;
                let rows = statement
                    .query_map(params![now, quote.symbol, quote.source_timestamp], |row| {
                        Ok((
                            WatchlistAlertEvent {
                                id: 0,
                                rule_id: row.get(0)?,
                                list_id: row.get(1)?,
                                section_id: row.get(2)?,
                                name: row.get(3)?,
                                symbol: quote.symbol.clone(),
                                condition: AlertCondition::from_row(row, 4)?,
                                change_percent: quote.change_percent,
                                threshold: row.get(5)?,
                                source_timestamp: quote.source_timestamp,
                                triggered_at: now,
                            },
                            row.get::<_, Option<f64>>(6)?,
                        ))
                    })
                    .map_err(store_error)?;
                rows.collect::<rusqlite::Result<Vec<_>>>()
                    .map_err(store_error)?
            };
            for (mut event, previous) in records {
                let should_trigger = quote.source_timestamp > trigger_after
                    && previous.is_some()
                    && event
                        .condition
                        .enters(event.change_percent, previous, event.threshold);
                save_cursor(&tx, event.rule_id, quote)?;
                if should_trigger && insert_event(&tx, &event)? {
                    event.id = tx.last_insert_rowid();
                    tx.execute(
                        "UPDATE watchlist_alert_rule SET last_triggered_at = ?2 WHERE id = ?1",
                        params![event.rule_id, now],
                    )
                    .map_err(store_error)?;
                    tx.execute("UPDATE watchlist_alert_member SET last_triggered_at = ?3 WHERE rule_id = ?1 AND symbol = ?2",
                        params![event.rule_id, quote.symbol, now]).map_err(store_error)?;
                    events.push(event);
                }
            }
        }
        tx.commit().map_err(store_error)?;
        Ok(events)
    }
}

fn save_cursor(db: &Connection, rule: i64, quote: &WatchlistAlertQuote) -> Result<(), String> {
    db.execute(
        "UPDATE watchlist_alert_member SET last_source_timestamp = ?3, last_change_percent = ?4
        WHERE rule_id = ?1 AND symbol = ?2",
        params![
            rule,
            quote.symbol,
            quote.source_timestamp,
            quote.change_percent
        ],
    )
    .map_err(store_error)?;
    Ok(())
}

fn insert_event(db: &Connection, event: &WatchlistAlertEvent) -> Result<bool, String> {
    db.execute(
        "INSERT INTO watchlist_alert_event (rule_id, list_id, section_id, name, symbol, condition,
         change_percent, threshold, source_timestamp, triggered_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
         ON CONFLICT(rule_id, symbol, source_timestamp) DO NOTHING",
        params![event.rule_id, event.list_id, event.section_id, event.name, event.symbol, event.condition as i64,
            event.change_percent, event.threshold, event.source_timestamp, event.triggered_at],
    ).map(|changed| changed != 0).map_err(store_error)
}

fn enrolled(db: &Connection, rule: i64) -> Result<BTreeSet<String>, String> {
    let mut query = db
        .prepare_cached(
            "SELECT symbol FROM watchlist_alert_member WHERE rule_id = ?1 AND enrolled = 1",
        )
        .map_err(store_error)?;
    let rows = query
        .query_map([rule], |row| row.get(0))
        .map_err(store_error)?;
    rows.collect::<rusqlite::Result<_>>().map_err(store_error)
}

fn enroll<'a>(
    db: &Connection,
    rule: i64,
    symbols: impl Iterator<Item = &'a String>,
    now: i64,
) -> Result<(), String> {
    let mut query = db.prepare_cached(
        "INSERT INTO watchlist_alert_member (rule_id, symbol, armed_after) VALUES (?1, ?2, ?3)
         ON CONFLICT (rule_id, symbol) DO UPDATE SET enrolled = 1, armed_after = excluded.armed_after,
             last_source_timestamp = NULL, last_change_percent = NULL",
    ).map_err(store_error)?;
    for symbol in symbols {
        query
            .execute(params![rule, symbol, now])
            .map_err(store_error)?;
    }
    Ok(())
}

pub(crate) async fn with_store<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce(&mut WatchlistAlertStore, i64) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    async_runtime::spawn_blocking(move || {
        let path = crate::platform::app_directory(&app)
            .map_err(|_| "无法定位本地提醒目录")?;
        fs::create_dir_all(&path).map_err(|_| "无法创建本地提醒目录")?;
        work(
            &mut WatchlistAlertStore::open(&path.join("alerts.sqlite3"))?,
            OffsetDateTime::now_utc().unix_timestamp(),
        )
    })
    .await
    .map_err(|_| "本地自选提醒任务中断")?
}

#[tauri::command]
pub async fn list_watchlist_alerts(app: AppHandle) -> Result<WatchlistAlertSnapshot, String> {
    with_store(app, WatchlistAlertStore::snapshot).await
}

#[tauri::command]
pub async fn create_watchlist_alert(
    app: AppHandle,
    input: WatchlistAlertInput,
    symbols: Vec<String>,
) -> Result<WatchlistAlertRule, String> {
    with_store(app, move |store, now| store.create(input, symbols, now)).await
}

#[tauri::command]
pub async fn set_watchlist_alert_paused(
    app: AppHandle,
    id: i64,
    paused: bool,
) -> Result<WatchlistAlertRule, String> {
    with_store(app, move |store, now| store.set_paused(id, paused, now)).await
}

#[tauri::command]
pub async fn delete_watchlist_alert(app: AppHandle, id: i64) -> Result<(), String> {
    with_store(app, move |store, _| store.delete(id)).await
}

#[tauri::command]
pub async fn sync_watchlist_alert_memberships(
    app: AppHandle,
    targets: Vec<WatchlistAlertTarget>,
) -> Result<WatchlistAlertSnapshot, String> {
    let _guard = MEMBERSHIP_SYNC.lock().await;
    MEMBERSHIPS_READY.store(false, Ordering::Release);
    let snapshot = with_store(app, move |store, now| store.sync(targets, now)).await?;
    MEMBERSHIPS_READY.store(true, Ordering::Release);
    Ok(snapshot)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(condition: AlertCondition, frequency: AlertFrequency) -> WatchlistAlertInput {
        WatchlistAlertInput {
            list_id: "list-2".into(),
            section_id: Some("legacy-section".into()),
            name: "Tech".into(),
            condition,
            threshold: 0.0,
            frequency,
            expires_at: None,
        }
    }

    fn symbols(values: &[&str]) -> Vec<String> {
        values.iter().map(|value| (*value).into()).collect()
    }

    fn target(name: &str, values: &[&str]) -> WatchlistAlertTarget {
        WatchlistAlertTarget {
            list_id: "list-2".into(),
            section_id: Some("legacy-section".into()),
            name: name.into(),
            symbols: symbols(values),
        }
    }

    fn quote(symbol: &str, change_percent: f64, source_timestamp: i64) -> WatchlistAlertQuote {
        WatchlistAlertQuote {
            symbol: symbol.into(),
            change_percent,
            source_timestamp,
        }
    }

    #[test]
    fn once_fires_per_symbol_and_survives_sync_restart_and_removal() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("alerts.sqlite3");
        let mut store = WatchlistAlertStore::open(&path).unwrap();
        let rule = store
            .create(
                input(AlertCondition::Above, AlertFrequency::Once),
                symbols(&["00700.hk", "700.HK", "AAPL.US"]),
                100,
            )
            .unwrap();
        assert_eq!(rule.member_count, 2);
        assert_eq!(store.active_symbols(100).unwrap(), ["700.HK", "AAPL.US"]);

        let events = store
            .evaluate_quotes(
                &[
                    quote("700.HK", -1.0, 100),
                    quote("700.HK", 1.0, 101),
                    quote("AAPL.US", -1.0, 101),
                ],
                101,
                0,
            )
            .unwrap();
        assert!(events.is_empty());
        let events = store
            .evaluate_quotes(
                &[
                    quote("700.HK", 0.0, 102),
                    quote("700.HK", 1.0, 103),
                    quote("700.HK", -1.0, 104),
                    quote("700.HK", 1.0, 105),
                ],
                105,
                0,
            )
            .unwrap();
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].source_timestamp, 103);
        assert_eq!(events[0].name, "Tech");

        let snapshot = store
            .sync(vec![target("Growth", &["AAPL.US", "MSFT.US"])], 110)
            .unwrap();
        assert_eq!(snapshot.rules[0].input.name, "Growth");
        assert_eq!(snapshot.rules[0].triggered_member_count, 0);
        drop(store);

        let mut store = WatchlistAlertStore::open(&path).unwrap();
        let snapshot = store
            .sync(
                vec![target("Growth", &["700.HK", "AAPL.US", "MSFT.US"])],
                120,
            )
            .unwrap();
        assert_eq!(snapshot.rules[0].triggered_member_count, 1);
        assert_eq!(store.active_symbols(120).unwrap(), ["AAPL.US", "MSFT.US"]);
        let events = store
            .evaluate_quotes(
                &[
                    quote("700.HK", -1.0, 121),
                    quote("700.HK", 1.0, 122),
                    quote("AAPL.US", 1.0, 122),
                    quote("MSFT.US", 1.0, 121),
                    quote("MSFT.US", -1.0, 122),
                    quote("MSFT.US", 1.0, 123),
                ],
                123,
                0,
            )
            .unwrap();
        assert_eq!(
            events
                .iter()
                .map(|event| event.symbol.as_str())
                .collect::<Vec<_>>(),
            ["AAPL.US", "MSFT.US"]
        );
        assert!(events.iter().all(|event| event.name == "Growth"));
        assert_eq!(
            store.snapshot(123).unwrap().rules[0].triggered_member_count,
            3
        );
        assert!(store.active_symbols(123).unwrap().is_empty());

        store.delete(rule.id).unwrap();
        let snapshot = store.snapshot(124).unwrap();
        assert!(snapshot.rules.is_empty());
        assert_eq!(snapshot.events.len(), 3);
        assert_eq!(snapshot.events[2].name, "Tech");
        assert!(snapshot.events.iter().all(|event| event.rule_id == rule.id));
    }

    #[test]
    fn repeating_crossings_are_monotonic_and_rebaseline_after_recovery() {
        let mut store = WatchlistAlertStore::open(Path::new(":memory:")).unwrap();
        let mut input = input(AlertCondition::CrossesBelow, AlertFrequency::Repeating);
        input.expires_at = Some(158);
        let rule = store.create(input, symbols(&["AAPL.US"]), 100).unwrap();
        let samples = |quotes: &[(f64, i64)]| {
            quotes
                .iter()
                .map(|(v, t)| quote("AAPL.US", *v, *t))
                .collect::<Vec<_>>()
        };
        assert!(store
            .evaluate_quotes(&samples(&[(1.0, 101), (-1.0, 102)]), 105, 105)
            .unwrap()
            .is_empty());
        let events = store
            .evaluate_quotes(
                &samples(&[
                    (1.0, 102),
                    (1.0, 103),
                    (1.0, 200),
                    (-1.0, 106),
                    (-2.0, 106),
                    (0.0, 107),
                    (-3.0, 108),
                ]),
                110,
                105,
            )
            .unwrap();
        assert_eq!(
            events
                .iter()
                .map(|event| event.source_timestamp)
                .collect::<Vec<_>>(),
            [106, 108]
        );

        assert_eq!(
            store.set_paused(rule.id, true, 111).unwrap().status,
            WatchlistAlertStatus::Paused
        );
        let removed = store.sync(vec![], 120).unwrap();
        assert_eq!(removed.rules[0].status, WatchlistAlertStatus::Orphaned);
        assert_eq!(removed.rules[0].member_count, 0);
        assert!(store.active_symbols(120).unwrap().is_empty());
        let restored = store
            .sync(vec![target("Tech Again", &["AAPL.US"])], 130)
            .unwrap();
        assert_eq!(restored.rules[0].status, WatchlistAlertStatus::Paused);
        assert_eq!(restored.rules[0].last_triggered_at, Some(110));
        assert_eq!(restored.rules[0].triggered_member_count, 1);
        assert_eq!(
            store.set_paused(rule.id, false, 132).unwrap().status,
            WatchlistAlertStatus::Active
        );
        assert!(store
            .evaluate_quotes(&samples(&[(1.0, 132), (-1.0, 133)]), 135, 0)
            .unwrap()
            .is_empty());
        let events = store
            .evaluate_quotes(&samples(&[(0.5, 136), (-0.5, 137)]), 137, 0)
            .unwrap();
        assert_eq!(events[0].source_timestamp, 137);
        assert_eq!(events[0].name, "Tech Again");

        let emptied = store.sync(vec![target("Tech Again", &[])], 145).unwrap();
        assert_eq!(emptied.rules[0].status, WatchlistAlertStatus::Active);
        assert_eq!(emptied.rules[0].member_count, 0);
        assert!(store.active_symbols(145).unwrap().is_empty());
        store
            .sync(vec![target("Tech Again", &["AAPL.US"])], 155)
            .unwrap();
        assert!(store
            .evaluate_quotes(&samples(&[(1.0, 156), (-1.0, 158)]), 158, 0)
            .unwrap()
            .is_empty());
        assert_eq!(
            store.snapshot(158).unwrap().rules[0].status,
            WatchlistAlertStatus::Expired
        );
    }

    #[test]
    fn validation_does_not_mutate_a_valid_snapshot_or_price_alert_schema() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("alerts.sqlite3");
        let legacy = Connection::open(&path).unwrap();
        legacy
            .execute_batch(
                "CREATE TABLE alert_rule(id INTEGER PRIMARY KEY, symbol TEXT);
            INSERT INTO alert_rule VALUES (1, '700.HK');",
            )
            .unwrap();
        let mut store = WatchlistAlertStore::open(&path).unwrap();
        assert!(store
            .create(
                input(AlertCondition::Below, AlertFrequency::Repeating),
                vec![],
                100
            )
            .is_err());
        let rule = store
            .create(
                input(AlertCondition::Below, AlertFrequency::Repeating),
                symbols(&["AAPL.US"]),
                101,
            )
            .unwrap();
        assert!(store
            .sync(
                vec![target("Rename", &["MSFT.US"]), target("Duplicate", &[])],
                105
            )
            .is_err());
        assert!(store
            .sync(vec![target("Rename", &["=not a symbol"])], 106)
            .is_err());
        assert_eq!(store.snapshot(107).unwrap().rules[0], rule);
        assert_eq!(store.active_symbols(107).unwrap(), ["AAPL.US"]);
        assert_eq!(
            legacy
                .query_row("SELECT symbol FROM alert_rule WHERE id = 1", [], |row| {
                    row.get::<_, String>(0)
                })
                .unwrap(),
            "700.HK"
        );
    }
}
