use std::{collections::BTreeMap, fs, path::Path, sync::Mutex, time::Duration};

use rusqlite::{params, Connection, OptionalExtension, Row, TransactionBehavior};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::Value;
use tauri::{async_runtime, AppHandle, Emitter, State};
use tauri_plugin_notification::NotificationExt;
use time::OffsetDateTime;

use crate::{
    alert_notifications::get_alert_notifications_enabled,
    alerts::{AlertCondition, AlertFrequency},
    market::{symbols::market_symbol, ChartTradeSessions},
};

const MAX_SOURCE: usize = 160_000;
const MAX_INPUTS: usize = 512;
const MAX_OBSERVATIONS: usize = 2_048;
const MAX_FILLS: usize = 200;
const MAX_MESSAGES: usize = 200;
const EVENT_LIMIT: i64 = 200;
const DRAFT_INTEGRITY_ERROR: &str = "draftObservationIntegrity";

#[derive(Clone, Copy, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) enum ScriptMonitorStatus {
    #[default]
    Idle,
    Watching,
    Unavailable,
}

#[derive(Default)]
pub(crate) struct ScriptAlertMonitor(Mutex<ScriptMonitorStatus>);

impl ScriptAlertMonitor {
    pub(crate) fn update(&self, app: &AppHandle, status: ScriptMonitorStatus) {
        if let Ok(mut current) = self.0.lock() {
            if *current != status {
                *current = status;
                let _ = app.emit("script-alert-monitor-status", status);
            }
        }
    }
}

#[tauri::command]
pub(crate) fn get_script_alert_monitor_status(state: State<'_, ScriptAlertMonitor>) -> ScriptMonitorStatus {
    state.0.lock().map(|current| *current).unwrap_or(ScriptMonitorStatus::Unavailable)
}
const RULE_COLUMNS: &str = "id, definition, revision, paused, needs_baseline, created_at,
    updated_at, history_from, last_bar_time, last_triggered_at, draft_origin";
const EVENT_COLUMNS: &str = "id, rule_id, market, script_name, condition, bar_time,
    value, fills, triggered_at, messages, draft_origin, realtime";
const DRAFT_ORIGIN_INDEX: &str = "CREATE UNIQUE INDEX IF NOT EXISTS script_alert_rule_draft_run
    ON script_alert_rule (json_extract(draft_origin, '$.runId')) WHERE draft_origin IS NOT NULL";
const COLUMN_MIGRATIONS: [(&str, &str, &str); 4] = [
    (
        "script_alert_event",
        "realtime",
        "ALTER TABLE script_alert_event ADD COLUMN realtime INTEGER NOT NULL DEFAULT 0",
    ),
    (
        "script_alert_event",
        "messages",
        "ALTER TABLE script_alert_event ADD COLUMN messages TEXT NOT NULL DEFAULT '[]'",
    ),
    (
        "script_alert_rule",
        "draft_origin",
        "ALTER TABLE script_alert_rule ADD COLUMN draft_origin TEXT",
    ),
    (
        "script_alert_event",
        "draft_origin",
        "ALTER TABLE script_alert_event ADD COLUMN draft_origin TEXT",
    ),
];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DraftOrigin {
    run_id: String,
    draft_id: String,
    draft_revision: i64,
}

impl DraftOrigin {
    fn valid(&self) -> bool {
        valid_archive_id(&self.run_id, "run_")
            && valid_archive_id(&self.draft_id, "draft_")
            && (1..=9_007_199_254_740_991).contains(&self.draft_revision)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DraftObservationCandidate {
    #[serde(flatten)]
    origin: DraftOrigin,
    name: String,
    source: String,
    inputs: BTreeMap<String, Value>,
    symbol: String,
    period: String,
    trade_sessions: ChartTradeSessions,
}

impl DraftObservationCandidate {
    fn into_observation(
        self,
        confirmed: &DraftOrigin,
    ) -> Result<(ScriptAlertInput, DraftOrigin), String> {
        if &self.origin != confirmed || !self.origin.valid() {
            return Err(DRAFT_INTEGRITY_ERROR.into());
        }
        Ok((
            ScriptAlertInput {
                market: ScriptAlertMarket {
                    symbol: self.symbol,
                    period: self.period,
                    trade_sessions: self.trade_sessions,
                },
                script_name: self.name,
                source: self.source,
                inputs: self.inputs,
                condition: ScriptAlertCondition::Fills {
                    action: FillAction::Any,
                },
                frequency: AlertFrequency::Repeating,
                realtime: false,
                expires_at: None,
            },
            self.origin,
        ))
    }
}

fn valid_archive_id(id: &str, prefix: &str) -> bool {
    let Some((timestamp, uuid)) = id
        .strip_prefix(prefix)
        .and_then(|tail| tail.split_once('_'))
    else {
        return false;
    };
    timestamp.len() == 13
        && timestamp.bytes().all(|byte| byte.is_ascii_digit())
        && uuid.len() == 36
        && uuid.bytes().enumerate().all(|(index, byte)| match index {
            8 | 13 | 18 | 23 => byte == b'-',
            14 => byte == b'4',
            19 => matches!(byte, b'8' | b'9' | b'a' | b'b'),
            _ => byte.is_ascii_digit() || matches!(byte, b'a'..=b'f'),
        })
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ScriptAlertMarket {
    symbol: String,
    period: String,
    #[serde(default)]
    trade_sessions: ChartTradeSessions,
}

impl ScriptAlertMarket {
    fn validate(mut self) -> Result<Self, String> {
        self.symbol = market_symbol(&self.symbol)?;
        let intraday = match self.period.as_str() {
            "1D" | "1W" | "1M" | "1Q" | "1Y" => false,
            "1h" | "2h" | "3h" | "4h" => true,
            interval => {
                let minutes = interval
                    .strip_suffix('m')
                    .and_then(|parts| parts.parse::<u16>().ok())
                    .filter(|minutes| (1..=240).contains(minutes))
                    .ok_or_else(|| "不支持该脚本提醒周期".to_owned())?;
                self.period = if minutes % 60 == 0 {
                    format!("{}h", minutes / 60)
                } else {
                    format!("{minutes}m")
                };
                true
            }
        };
        if self.trade_sessions == ChartTradeSessions::All
            && (!intraday || !self.symbol.ends_with(".US"))
        {
            return Err("全时段脚本提醒仅支持美股分钟和小时周期".into());
        }
        Ok(self)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
enum FillAction {
    Any,
    Entry,
    Exit,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum ScriptAlertCondition {
    Plot {
        plot: String,
        comparison: AlertCondition,
        threshold: f64,
    },
    Fills {
        action: FillAction,
    },
    #[serde(rename = "alertcondition")]
    AlertCondition {
        #[serde(rename = "conditionId")]
        condition_id: String,
        title: String,
    },
    AlertCalls {
        #[serde(default, rename = "includeFills")]
        include_fills: bool,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScriptAlertInput {
    market: ScriptAlertMarket,
    script_name: String,
    source: String,
    #[serde(default)]
    inputs: BTreeMap<String, Value>,
    condition: ScriptAlertCondition,
    frequency: AlertFrequency,
    #[serde(default)]
    realtime: bool,
    expires_at: Option<i64>,
}

fn bounded_text(text: &str, limit: usize) -> bool {
    !text.contains('\0') && text.encode_utf16().count() <= limit
}

fn label(text: &str) -> bool {
    !text.trim().is_empty() && bounded_text(text, 240)
}

fn valid_timespec(timestamp: i64) -> bool {
    timestamp > 0 && OffsetDateTime::from_unix_timestamp(timestamp).is_ok()
}

impl ScriptAlertInput {
    fn validate(mut self, now: i64) -> Result<Self, String> {
        self.market = self.market.validate()?;
        if self.realtime
            && (!crate::market::script_alerts::supports_realtime(&self.market.period)
                || matches!(&self.condition, ScriptAlertCondition::Fills { .. }
                    | ScriptAlertCondition::AlertCalls { include_fills: true }))
        {
            return Err("盘中实时提醒需要长桥分钟或小时周期，并使用指标数值或 Pine 信号。".into());
        }
        if !label(&self.script_name)
            || self.source.trim().is_empty()
            || !bounded_text(&self.source, MAX_SOURCE)
        {
            return Err("脚本提醒的名称或源码无效".into());
        }
        if self.inputs.len() > MAX_INPUTS
            || self.inputs.iter().any(|(name, value)| {
                let valid_name = name.strip_prefix("in_").is_some_and(|index| {
                    !index.is_empty()
                        && index.len() <= 12
                        && index.bytes().all(|b| b.is_ascii_digit())
                });
                let valid_value = match value {
                    Value::Bool(_) => true,
                    Value::Number(number) => number.as_f64().is_some_and(f64::is_finite),
                    Value::String(text) => bounded_text(text, MAX_SOURCE),
                    _ => false,
                };
                !valid_name || !valid_value
            })
        {
            return Err("脚本提醒只接受有效的 Pine 标量参数".into());
        }
        match &self.condition {
            ScriptAlertCondition::Plot {
                plot, threshold, ..
            } if !label(plot) || !threshold.is_finite() => {
                return Err("绘图提醒的输出名称或阈值无效".into());
            }
            ScriptAlertCondition::AlertCondition {
                condition_id,
                title,
            } if !label(condition_id) || !bounded_text(title, MAX_SOURCE) => {
                return Err("Pine alertcondition() 的标识或标题无效".into());
            }
            _ => {}
        }
        if self
            .expires_at
            .is_some_and(|expiry| !valid_timespec(expiry) || expiry <= now)
        {
            return Err("到期时间必须晚于当前时间".into());
        }
        Ok(self)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum ScriptAlertStatus {
    Active,
    Paused,
    Triggered,
    Expired,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScriptAlertRule {
    id: i64,
    #[serde(flatten)]
    input: ScriptAlertInput,
    revision: i64,
    status: ScriptAlertStatus,
    created_at: i64,
    updated_at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    history_from: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    last_bar_time: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    last_triggered_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    draft_origin: Option<DraftOrigin>,
}

struct ScriptAlertRecord {
    rule: ScriptAlertRule,
    needs_baseline: bool,
}

impl ScriptAlertRecord {
    fn read(row: &Row<'_>, now: i64) -> rusqlite::Result<Self> {
        let input: ScriptAlertInput = read_json(row, 1)?;
        let paused: bool = row.get(3)?;
        let last_triggered_at: Option<i64> = row.get(9)?;
        let status = if input.frequency == AlertFrequency::Once && last_triggered_at.is_some() {
            ScriptAlertStatus::Triggered
        } else if input.expires_at.is_some_and(|expiry| expiry <= now) {
            ScriptAlertStatus::Expired
        } else if paused {
            ScriptAlertStatus::Paused
        } else {
            ScriptAlertStatus::Active
        };
        Ok(Self {
            rule: ScriptAlertRule {
                id: row.get(0)?,
                input,
                revision: row.get(2)?,
                status,
                created_at: row.get(5)?,
                updated_at: row.get(6)?,
                history_from: row.get(7)?,
                last_bar_time: row.get(8)?,
                last_triggered_at,
                draft_origin: read_optional_json(row, 10)?,
            },
            needs_baseline: row.get(4)?,
        })
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScriptAlertEvent {
    id: i64,
    rule_id: i64,
    market: ScriptAlertMarket,
    script_name: String,
    condition: ScriptAlertCondition,
    bar_time: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    value: Option<f64>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    fills: Vec<String>,
    triggered_at: i64,
    realtime: bool,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    messages: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    draft_origin: Option<DraftOrigin>,
}

impl ScriptAlertEvent {
    fn read(row: &Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: row.get(0)?,
            rule_id: row.get(1)?,
            market: read_json(row, 2)?,
            script_name: row.get(3)?,
            condition: read_json(row, 4)?,
            bar_time: row.get(5)?,
            value: row.get(6)?,
            fills: read_json(row, 7)?,
            triggered_at: row.get(8)?,
            messages: read_json(row, 9)?,
            draft_origin: read_optional_json(row, 10)?,
            realtime: row.get(11)?,
        })
    }

    fn notification_detail(&self) -> String {
        let (include_fills, fallback) = match &self.condition {
            ScriptAlertCondition::Plot { plot, .. } => {
                return self
                    .value
                    .map_or_else(|| plot.clone(), |value| format!("{plot} · {value}"));
            }
            ScriptAlertCondition::Fills { .. } => return self.fills.join(" · "),
            ScriptAlertCondition::AlertCondition {
                condition_id,
                title,
            } => {
                let fallback = if title.trim().is_empty() {
                    condition_id
                } else {
                    title
                };
                (false, fallback.as_str())
            }
            ScriptAlertCondition::AlertCalls { include_fills } => (*include_fills, "Pine alert()"),
        };
        let fills = if include_fills {
            self.fills.as_slice()
        } else {
            &[]
        };
        let details: Vec<&str> = self
            .messages
            .iter()
            .chain(fills)
            .map(String::as_str)
            .filter(|text| !text.trim().is_empty())
            .collect();
        if details.is_empty() {
            fallback.to_owned()
        } else {
            details.join("\n")
        }
    }
}

#[derive(Debug, Serialize)]
pub struct ScriptAlertSnapshot {
    rules: Vec<ScriptAlertRule>,
    events: Vec<ScriptAlertEvent>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScriptAlertObservation {
    bar_time: i64,
    matched: bool,
    value: Option<f64>,
    #[serde(default)]
    fills: Vec<String>,
    #[serde(default)]
    messages: Vec<String>,
}

impl ScriptAlertObservation {
    fn validate(&self, now: i64) -> bool {
        valid_timespec(self.bar_time)
            && self.bar_time <= now
            && self.value.is_none_or(f64::is_finite)
            && self.fills.len() <= MAX_FILLS
            && self.fills.iter().all(|text| label(text))
            && self.messages.len() <= MAX_MESSAGES
            && self.messages.iter().all(|text| !text.contains('\0'))
            && self
                .messages
                .iter()
                .flat_map(|text| text.encode_utf16())
                .take(MAX_SOURCE + 1)
                .count()
                <= MAX_SOURCE
    }
}

#[derive(Debug, Serialize)]
pub struct ScriptAlertCommit {
    rule: Option<ScriptAlertRule>,
    events: Vec<ScriptAlertEvent>,
}

fn parse_json<T: DeserializeOwned>(text: &str, column: usize) -> rusqlite::Result<T> {
    serde_json::from_str(text).map_err(|error| {
        rusqlite::Error::FromSqlConversionFailure(
            column,
            rusqlite::types::Type::Text,
            Box::new(error),
        )
    })
}

fn read_json<T: DeserializeOwned>(row: &Row<'_>, column: usize) -> rusqlite::Result<T> {
    parse_json(&row.get::<_, String>(column)?, column)
}

fn read_optional_json<T: DeserializeOwned>(
    row: &Row<'_>,
    column: usize,
) -> rusqlite::Result<Option<T>> {
    row.get::<_, Option<String>>(column)?
        .map(|text| parse_json(&text, column))
        .transpose()
}

fn json_text<T: Serialize>(value: &T) -> Result<String, String> {
    serde_json::to_string(value).map_err(|_| "脚本提醒数据无效".into())
}

fn store_error(_: rusqlite::Error) -> String {
    "无法读取或保存本地脚本提醒".into()
}

struct ScriptAlertStore {
    db: Connection,
}

impl ScriptAlertStore {
    fn for_app(app: &AppHandle) -> Result<Self, String> {
        let directory = crate::platform::app_directory(&app)
            .map_err(|_| "无法定位本地提醒目录")?;
        fs::create_dir_all(&directory).map_err(|_| "无法创建本地提醒目录")?;
        Self::open(&directory.join("alerts.sqlite3"))
    }

    fn open(path: &Path) -> Result<Self, String> {
        let mut db = Connection::open(path).map_err(store_error)?;
        db.busy_timeout(Duration::from_secs(3))
            .map_err(store_error)?;
        db.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = FULL;
             CREATE TABLE IF NOT EXISTS script_alert_rule (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 definition TEXT NOT NULL,
                 revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
                 paused INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0, 1)),
                 needs_baseline INTEGER NOT NULL DEFAULT 1 CHECK (needs_baseline IN (0, 1)),
                 created_at INTEGER NOT NULL,
                 updated_at INTEGER NOT NULL,
                 history_from INTEGER,
                 last_bar_time INTEGER,
                 last_triggered_at INTEGER,
                 draft_origin TEXT
             );
             CREATE TABLE IF NOT EXISTS script_alert_event (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 rule_id INTEGER NOT NULL,
                 market TEXT NOT NULL,
                 script_name TEXT NOT NULL,
                 condition TEXT NOT NULL,
                 bar_time INTEGER NOT NULL,
                 value REAL,
                 fills TEXT NOT NULL,
                 triggered_at INTEGER NOT NULL,
                 messages TEXT NOT NULL DEFAULT '[]',
                 draft_origin TEXT,
                 realtime INTEGER NOT NULL DEFAULT 0,
                 UNIQUE (rule_id, bar_time)
             );",
        )
        .map_err(store_error)?;
        let mut missing = Vec::new();
        for migration @ (table, column, _) in COLUMN_MIGRATIONS {
            if !Self::has_column(&db, table, column).map_err(store_error)? {
                missing.push(migration);
            }
        }
        if missing.is_empty() {
            db.execute_batch(DRAFT_ORIGIN_INDEX).map_err(store_error)?;
        } else {
            let tx = db
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(store_error)?;
            for (table, column, statement) in missing {
                if !Self::has_column(&tx, table, column).map_err(store_error)? {
                    tx.execute_batch(statement).map_err(store_error)?;
                }
            }
            tx.execute_batch(DRAFT_ORIGIN_INDEX).map_err(store_error)?;
            tx.commit().map_err(store_error)?;
        }
        Ok(Self { db })
    }

    fn has_column(db: &Connection, table: &str, column: &str) -> rusqlite::Result<bool> {
        db.query_row(
            "SELECT EXISTS(SELECT 1 FROM pragma_table_info(?1) WHERE name = ?2)",
            params![table, column],
            |row| row.get(0),
        )
    }

    fn get(db: &Connection, id: i64, now: i64) -> Result<Option<ScriptAlertRecord>, String> {
        db.query_row(
            &format!("SELECT {RULE_COLUMNS} FROM script_alert_rule WHERE id = ?1"),
            [id],
            |row| ScriptAlertRecord::read(row, now),
        )
        .optional()
        .map_err(store_error)
    }

    fn has_active_rules(&mut self, now: i64) -> Result<bool, String> {
        let mut query = self.db
            .prepare(&format!("SELECT {RULE_COLUMNS} FROM script_alert_rule WHERE paused = 0"))
            .map_err(store_error)?;
        let mut rows = query.query([]).map_err(store_error)?;
        while let Some(row) = rows.next().map_err(store_error)? {
            if ScriptAlertRecord::read(row, now).map_err(store_error)?.rule.status
                == ScriptAlertStatus::Active
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    fn snapshot(&mut self, now: i64) -> Result<ScriptAlertSnapshot, String> {
        let tx = self.db.transaction().map_err(store_error)?;
        let rules = {
            let mut statement = tx
                .prepare(&format!(
                    "SELECT {RULE_COLUMNS} FROM script_alert_rule ORDER BY id DESC"
                ))
                .map_err(store_error)?;
            let rows = statement
                .query_map([], |row| {
                    ScriptAlertRecord::read(row, now).map(|entry| entry.rule)
                })
                .map_err(store_error)?;
            rows.collect::<rusqlite::Result<Vec<_>>>()
                .map_err(store_error)?
        };
        let events = {
            let mut statement = tx
                .prepare(&format!(
                    "SELECT {EVENT_COLUMNS} FROM script_alert_event ORDER BY id DESC LIMIT ?1"
                ))
                .map_err(store_error)?;
            let rows = statement
                .query_map([EVENT_LIMIT], ScriptAlertEvent::read)
                .map_err(store_error)?;
            rows.collect::<rusqlite::Result<Vec<_>>>()
                .map_err(store_error)?
        };
        tx.commit().map_err(store_error)?;
        Ok(ScriptAlertSnapshot { rules, events })
    }

    fn create(&mut self, input: ScriptAlertInput, now: i64) -> Result<ScriptAlertRule, String> {
        self.create_with_origin(input, None, now)
    }

    fn create_with_origin(
        &mut self,
        input: ScriptAlertInput,
        origin: Option<DraftOrigin>,
        now: i64,
    ) -> Result<ScriptAlertRule, String> {
        let input = input.validate(now)?;
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(store_error)?;
        if let Some(origin) = &origin {
            let id: Option<i64> = tx
                .query_row(
                    "SELECT id FROM script_alert_rule WHERE draft_origin IS NOT NULL
                       AND json_extract(draft_origin, '$.runId') = ?1",
                    [&origin.run_id],
                    |row| row.get(0),
                )
                .optional()
                .map_err(store_error)?;
            if let Some(id) = id {
                let existing = Self::get(&tx, id, now)?.ok_or("无法读取现有草稿观察")?;
                if existing.rule.draft_origin.as_ref() != Some(origin)
                    || existing.rule.input != input
                {
                    return Err(DRAFT_INTEGRITY_ERROR.into());
                }
                return Ok(existing.rule);
            }
        }
        tx.execute(
            "INSERT INTO script_alert_rule (definition, created_at, updated_at, draft_origin)
             VALUES (?1, ?2, ?2, ?3)",
            params![
                json_text(&input)?,
                now,
                origin.as_ref().map(json_text).transpose()?
            ],
        )
        .map_err(store_error)?;
        let record = Self::get(&tx, tx.last_insert_rowid(), now)?.ok_or("无法保存脚本提醒")?;
        tx.commit().map_err(store_error)?;
        Ok(record.rule)
    }

    fn set_paused(&mut self, id: i64, paused: bool, now: i64) -> Result<ScriptAlertRule, String> {
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(store_error)?;
        let record = Self::get(&tx, id, now)?.ok_or("该脚本提醒已不存在")?;
        match record.rule.status {
            ScriptAlertStatus::Triggered => return Err("一次性脚本提醒已触发，请创建新提醒".into()),
            ScriptAlertStatus::Expired => return Err("脚本提醒已到期，请创建新提醒".into()),
            status if (status == ScriptAlertStatus::Paused) == paused => return Ok(record.rule),
            _ => {}
        }
        tx.execute(
            "UPDATE script_alert_rule SET paused = ?1, needs_baseline = 1, updated_at = ?2,
                revision = revision + 1 WHERE id = ?3",
            params![paused, now, id],
        )
        .map_err(store_error)?;
        let record = Self::get(&tx, id, now)?.ok_or("该脚本提醒已不存在")?;
        tx.commit().map_err(store_error)?;
        Ok(record.rule)
    }

    fn delete(&self, id: i64) -> Result<(), String> {
        let affected = self
            .db
            .execute("DELETE FROM script_alert_rule WHERE id = ?1", [id])
            .map_err(store_error)?;
        if affected == 0 {
            return Err("该脚本提醒已不存在".into());
        }
        Ok(())
    }

    fn commit(
        &mut self,
        id: i64,
        revision: i64,
        baseline: bool,
        history_from: i64,
        observations: Vec<ScriptAlertObservation>,
        now: i64,
    ) -> Result<ScriptAlertCommit, String> {
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(store_error)?;
        let Some(record) = Self::get(&tx, id, now)? else {
            return Ok(ScriptAlertCommit {
                rule: None,
                events: Vec::new(),
            });
        };
        let rule = record.rule;
        if rule.revision != revision
            || rule.status != ScriptAlertStatus::Active
            || (!rule.input.realtime && rule.history_from.is_some_and(|prior| prior != history_from))
            || observations.is_empty()
        {
            return Ok(ScriptAlertCommit {
                rule: Some(rule),
                events: Vec::new(),
            });
        }
        if observations.len() > MAX_OBSERVATIONS
            || !valid_timespec(history_from)
            || history_from > now
            || observations
                .iter()
                .any(|observation| !observation.validate(now))
        {
            return Err("脚本提醒的已收盘数据无效".into());
        }

        let observations: BTreeMap<_, _> = observations
            .into_iter()
            .map(|row| (row.bar_time, row))
            .collect();
        let mut cursor = rule.last_bar_time;
        let mut last_triggered_at = rule.last_triggered_at;
        let mut events = Vec::new();
        let warming = baseline || record.needs_baseline || rule.history_from.is_none();
        if warming {
            let newest = observations.last_key_value().map(|(time, _)| *time);
            if newest < cursor {
                return Ok(ScriptAlertCommit {
                    rule: Some(rule),
                    events,
                });
            }
            cursor = cursor.max(newest);
        } else {
            for (bar_time, observation) in observations {
                if cursor.is_some_and(|previous| {
                    bar_time < previous || (bar_time == previous && !rule.input.realtime)
                }) {
                    continue;
                }
                cursor = Some(bar_time);
                if observation.matched {
                    let event = insert_event(&tx, &rule, observation, now)?;
                    if let Some(event) = event {
                        last_triggered_at = Some(now);
                        events.push(event);
                        if rule.input.frequency == AlertFrequency::Once {
                            break;
                        }
                    }
                }
            }
        }
        tx.execute(
            "UPDATE script_alert_rule SET history_from = CASE WHEN ?5 THEN ?1 ELSE COALESCE(history_from, ?1) END, last_bar_time = ?2,
                needs_baseline = 0, last_triggered_at = ?3 WHERE id = ?4",
            params![history_from, cursor, last_triggered_at, id, rule.input.realtime],
        ).map_err(store_error)?;
        let record = Self::get(&tx, id, now)?.ok_or("该脚本提醒已不存在")?;
        tx.commit().map_err(store_error)?;
        Ok(ScriptAlertCommit {
            rule: Some(record.rule),
            events,
        })
    }
}

fn insert_event(
    tx: &Connection,
    rule: &ScriptAlertRule,
    observation: ScriptAlertObservation,
    now: i64,
) -> Result<Option<ScriptAlertEvent>, String> {
    let changed = tx.execute(
        "INSERT INTO script_alert_event (rule_id, market, script_name, condition, bar_time, value, fills, triggered_at, messages, draft_origin, realtime)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11) ON CONFLICT(rule_id, bar_time) DO NOTHING",
        params![
            rule.id, json_text(&rule.input.market)?, rule.input.script_name, json_text(&rule.input.condition)?,
            observation.bar_time, observation.value, json_text(&observation.fills)?, now,
            json_text(&observation.messages)?, rule.draft_origin.as_ref().map(json_text).transpose()?,
            rule.input.realtime,
        ],
    ).map_err(store_error)?;
    Ok((changed != 0).then(|| ScriptAlertEvent {
        id: tx.last_insert_rowid(),
        rule_id: rule.id,
        market: rule.input.market.clone(),
        script_name: rule.input.script_name.clone(),
        condition: rule.input.condition.clone(),
        bar_time: observation.bar_time,
        value: observation.value,
        fills: observation.fills,
        triggered_at: now,
        realtime: rule.input.realtime,
        messages: observation.messages,
        draft_origin: rule.draft_origin.clone(),
    }))
}

async fn with_store<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce(&mut ScriptAlertStore, i64) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    async_runtime::spawn_blocking(move || {
        let mut store = ScriptAlertStore::for_app(&app)?;
        work(&mut store, OffsetDateTime::now_utc().unix_timestamp())
    })
    .await
    .map_err(|_| "本地脚本提醒任务中断")?
}

pub(crate) async fn has_active_rules(app: AppHandle) -> Result<bool, String> {
    with_store(app, ScriptAlertStore::has_active_rules).await
}

#[tauri::command]
pub async fn list_script_alerts(app: AppHandle) -> Result<ScriptAlertSnapshot, String> {
    with_store(app, ScriptAlertStore::snapshot).await
}

#[tauri::command]
pub async fn create_script_alert(
    app: AppHandle,
    input: ScriptAlertInput,
) -> Result<ScriptAlertRule, String> {
    let rule = with_store(app.clone(), move |store, now| store.create(input, now)).await?;
    let _ = app.emit("script-alert-configuration-changed", ());
    Ok(rule)
}

#[tauri::command]
pub async fn create_draft_observation(
    app: AppHandle,
    run_id: String,
    draft_id: String,
    draft_revision: i64,
) -> Result<ScriptAlertRule, String> {
    let confirmed = DraftOrigin {
        run_id,
        draft_id,
        draft_revision,
    };
    if !confirmed.valid() {
        return Err(DRAFT_INTEGRITY_ERROR.into());
    }
    let candidate = crate::research::draft_observation_candidate(&app, &confirmed.run_id).await?;
    let candidate: DraftObservationCandidate =
        serde_json::from_value(candidate).map_err(|_| DRAFT_INTEGRITY_ERROR)?;
    let (input, origin) = candidate.into_observation(&confirmed)?;
    let rule = with_store(app.clone(), move |store, now| {
        store.create_with_origin(input, Some(origin), now)
    })
    .await?;
    let _ = app.emit("script-alert-configuration-changed", ());
    Ok(rule)
}

#[tauri::command]
pub async fn set_script_alert_paused(
    app: AppHandle,
    id: i64,
    paused: bool,
) -> Result<ScriptAlertRule, String> {
    let rule = with_store(app.clone(), move |store, now| store.set_paused(id, paused, now)).await?;
    let _ = app.emit("script-alert-configuration-changed", ());
    Ok(rule)
}

#[tauri::command]
pub async fn delete_script_alert(app: AppHandle, id: i64) -> Result<(), String> {
    with_store(app.clone(), move |store, _| store.delete(id)).await?;
    let _ = app.emit("script-alert-configuration-changed", ());
    Ok(())
}

#[tauri::command]
pub async fn commit_script_alert_observations(
    app: AppHandle,
    id: i64,
    revision: i64,
    baseline: bool,
    history_from: i64,
    observations: Vec<ScriptAlertObservation>,
) -> Result<ScriptAlertCommit, String> {
    let result = with_store(app.clone(), move |store, now| {
        store.commit(id, revision, baseline, history_from, observations, now)
    })
    .await?;
    for event in &result.events {
        let _ = app.emit("script-alert-triggered", event);
    }
    if !result.events.is_empty()
        && get_alert_notifications_enabled(app.clone())
            .await
            .unwrap_or(false)
    {
        for event in &result.events {
            let _ = app
                .notification()
                .builder()
                .title(format!("{} · {}", event.market.symbol, event.script_name))
                .body(event.notification_detail())
                .show();
        }
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::{Arc, Barrier};

    fn input(frequency: AlertFrequency) -> ScriptAlertInput {
        ScriptAlertInput {
            market: ScriptAlertMarket {
                symbol: "00700.hk".into(),
                period: "7m".into(),
                trade_sessions: ChartTradeSessions::Intraday,
            },
            script_name: "固定输入脚本".into(),
            source: "//@version=6\nindicator(\"Fixture\")\nplot(close)\n".into(),
            inputs: BTreeMap::from([
                ("in_0".into(), json!(12)),
                ("in_1".into(), json!(false)),
                ("in_2".into(), json!("盘中")),
            ]),
            condition: ScriptAlertCondition::Plot {
                plot: "RSI".into(),
                comparison: AlertCondition::CrossesAbove,
                threshold: -8.0,
            },
            frequency,
            realtime: false,
            expires_at: None,
        }
    }

    fn observation(bar_time: i64, matched: bool) -> ScriptAlertObservation {
        ScriptAlertObservation {
            bar_time,
            matched,
            value: Some(-3.0),
            fills: Vec::new(),
            messages: Vec::new(),
        }
    }

    #[test]
    fn realtime_alert_can_trigger_within_its_baseline_bar_but_only_once() {
        let directory = tempfile::tempdir().unwrap();
        let mut store = ScriptAlertStore::open(&directory.path().join("alerts.sqlite3")).unwrap();
        let mut definition = input(AlertFrequency::Repeating);
        definition.realtime = true;
        definition.market.period = "5m".into();
        let rule = store.create(definition, 100).unwrap();

        let baseline = store.commit(rule.id, rule.revision, true, 30, vec![observation(95, true)], 100).unwrap();
        assert!(baseline.events.is_empty());
        let triggered = store.commit(rule.id, rule.revision, false, 30, vec![observation(95, true)], 101).unwrap();
        assert!(triggered.events[0].realtime);
        let duplicate = store.commit(rule.id, rule.revision, false, 30, vec![observation(95, true)], 102).unwrap();
        assert!(duplicate.events.is_empty());
        let stale = store.commit(rule.id, rule.revision, false, 30, vec![observation(90, true)], 102).unwrap();
        assert!(stale.events.is_empty());

        store.set_paused(rule.id, true, 103).unwrap();
        let paused = store.commit(rule.id, rule.revision, false, 30, vec![observation(100, true)], 104).unwrap();
        assert!(paused.events.is_empty());
        assert_eq!(store.snapshot(104).unwrap().events.len(), 1);
    }

    #[test]
    fn old_schema_migrates_without_changing_rules_or_trigger_history() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("alerts.sqlite3");
        let mut store = ScriptAlertStore::open(&path).unwrap();
        let rule = store.create(input(AlertFrequency::Repeating), 100).unwrap();
        store
            .commit(
                rule.id,
                rule.revision,
                true,
                30,
                vec![observation(95, false)],
                100,
            )
            .unwrap();
        store
            .commit(
                rule.id,
                rule.revision,
                false,
                30,
                vec![observation(105, true)],
                113,
            )
            .unwrap();
        let before = store.snapshot(113).unwrap();
        assert_eq!(before.events.len(), 1);
        store
            .db
            .execute_batch(
                "DROP INDEX script_alert_rule_draft_run;
                 ALTER TABLE script_alert_rule DROP COLUMN draft_origin;
                 ALTER TABLE script_alert_event DROP COLUMN draft_origin;
                 ALTER TABLE script_alert_event DROP COLUMN messages;
                 ALTER TABLE script_alert_event DROP COLUMN realtime;
                 UPDATE script_alert_rule SET definition = json_remove(definition, '$.realtime');",
            )
            .unwrap();
        for (table, column, _) in COLUMN_MIGRATIONS {
            assert!(!ScriptAlertStore::has_column(&store.db, table, column).unwrap());
        }
        drop(store);

        let mut migrated = ScriptAlertStore::open(&path).unwrap();
        for (table, column, _) in COLUMN_MIGRATIONS {
            assert!(ScriptAlertStore::has_column(&migrated.db, table, column).unwrap());
        }
        let after = migrated.snapshot(114).unwrap();
        assert_eq!(after.rules, before.rules);
        assert_eq!(after.events, before.events);
        assert!(serde_json::to_value(&after.events[0])
            .unwrap()
            .get("messages")
            .is_none());
        drop(migrated);
        let mut reopened = ScriptAlertStore::open(&path).unwrap();
        assert_eq!(reopened.snapshot(115).unwrap().events, before.events);
    }

    fn draft_candidate() -> Value {
        json!({
            "runId": "run_1796745600000_b1c5298a-417a-484c-8418-fa647d9095a4",
            "draftId": "draft_1796745600000_33ead76d-3b05-4d52-92fb-aae71e829f5f",
            "draftRevision": 4,
            "name": "复核后观察",
            "source": "//@version=6\nstrategy(\"Fixture\")\n",
            "inputs": {"in_0": 8},
            "symbol": "00700.HK",
            "period": "5m",
            "tradeSessions": "intraday"
        })
    }

    #[test]
    fn confirmed_draft_tuple_and_frozen_settings_cannot_be_replaced() {
        let candidate: DraftObservationCandidate =
            serde_json::from_value(draft_candidate()).unwrap();
        let origin = candidate.origin.clone();
        let mut wrong = origin.clone();
        wrong.draft_revision += 1;
        assert_eq!(
            candidate.into_observation(&wrong).unwrap_err(),
            DRAFT_INTEGRITY_ERROR,
        );

        let candidate: DraftObservationCandidate =
            serde_json::from_value(draft_candidate()).unwrap();
        let (input, confirmed) = candidate.into_observation(&origin).unwrap();
        assert_eq!(confirmed, origin);
        assert_eq!(
            input.condition,
            ScriptAlertCondition::Fills {
                action: FillAction::Any
            },
        );
        let mut store = ScriptAlertStore::open(Path::new(":memory:")).unwrap();
        let first = store
            .create_with_origin(input.clone(), Some(origin.clone()), 100)
            .unwrap();
        assert_eq!(first.input.market.symbol, "700.HK");
        assert_eq!(first.input.inputs["in_0"], json!(8));
        assert_eq!(first.history_from, None);
        let paused = store.set_paused(first.id, true, 101).unwrap();
        let repeated = store
            .create_with_origin(input.clone(), Some(origin.clone()), 103)
            .unwrap();
        assert_eq!(repeated, paused);
        assert_eq!(repeated.draft_origin.as_ref(), Some(&origin));
        assert_eq!(store.snapshot(103).unwrap().rules.len(), 1);

        let mut altered = input.clone();
        altered.inputs.insert("in_0".into(), json!(9));
        assert_eq!(
            store
                .create_with_origin(altered, Some(origin.clone()), 103)
                .unwrap_err(),
            DRAFT_INTEGRITY_ERROR,
        );
        let mut forged_input = serde_json::to_value(input).unwrap();
        forged_input["draftOrigin"] = serde_json::to_value(origin).unwrap();
        let ordinary = store
            .create(serde_json::from_value(forged_input).unwrap(), 104)
            .unwrap();
        assert!(ordinary.draft_origin.is_none());
        assert!(serde_json::to_value(ordinary)
            .unwrap()
            .get("draftOrigin")
            .is_none());
    }

    #[test]
    fn draft_observation_baselines_and_history_keep_lineage_across_reopen_and_rule_delete() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("alerts.sqlite3");
        let candidate: DraftObservationCandidate =
            serde_json::from_value(draft_candidate()).unwrap();
        let origin = candidate.origin.clone();
        let (input, _) = candidate.into_observation(&origin).unwrap();
        let mut store = ScriptAlertStore::open(&path).unwrap();
        let rule = store
            .create_with_origin(input, Some(origin.clone()), 100)
            .unwrap();
        let baseline = store
            .commit(
                rule.id,
                rule.revision,
                false,
                40,
                vec![observation(95, true)],
                101,
            )
            .unwrap();
        assert!(baseline.events.is_empty());
        assert_eq!(baseline.rule.unwrap().history_from, Some(40));
        let mut fill = observation(110, true);
        fill.value = None;
        fill.fills.push("Long Entry".into());
        let saved = store
            .commit(rule.id, rule.revision, false, 40, vec![fill], 117)
            .unwrap();
        assert_eq!(saved.events.len(), 1);
        assert_eq!(saved.events[0].draft_origin.as_ref(), Some(&origin));
        assert_eq!(
            serde_json::to_value(&saved.events[0]).unwrap()["draftOrigin"],
            serde_json::to_value(&origin).unwrap(),
        );
        drop(store);

        let mut reopened = ScriptAlertStore::open(&path).unwrap();
        assert_eq!(
            reopened.snapshot(120).unwrap().rules[0]
                .draft_origin
                .as_ref(),
            Some(&origin)
        );
        reopened.delete(rule.id).unwrap();
        let history = reopened.snapshot(125).unwrap();
        assert!(history.rules.is_empty());
        assert_eq!(history.events, saved.events);
    }

    #[test]
    fn alertcondition_uses_literal_wire_fields_and_keeps_messages_across_restart() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("alerts.sqlite3");
        let mut store = ScriptAlertStore::open(&path).unwrap();
        let wire = json!({
            "kind": "alertcondition",
            "conditionId": "condition:4",
            "title": "均线交叉"
        });
        let mut input = input(AlertFrequency::Repeating);
        input.condition = serde_json::from_value(wire.clone()).unwrap();
        let rule = store.create(input, 100).unwrap();
        store
            .commit(
                rule.id,
                rule.revision,
                true,
                30,
                vec![observation(95, false)],
                100,
            )
            .unwrap();
        let message = " 收盘价 {{close}}\n第二行 ";
        let observation: ScriptAlertObservation =
            serde_json::from_value(json!({"barTime": 105, "matched": true, "messages": [message]}))
                .unwrap();
        let result = store
            .commit(rule.id, rule.revision, false, 30, vec![observation], 110)
            .unwrap();
        assert_eq!(result.events[0].messages, [message]);
        assert_eq!(result.events[0].notification_detail(), message);
        assert!(result.events[0].value.is_none());
        assert!(result.events[0].fills.is_empty());
        drop(store);

        let mut reopened = ScriptAlertStore::open(&path).unwrap();
        let snapshot = reopened.snapshot(115).unwrap();
        assert_eq!(
            serde_json::to_value(&snapshot.rules[0].input.condition).unwrap(),
            wire
        );
        assert_eq!(snapshot.events, result.events);
    }

    #[test]
    fn alert_calls_keep_blank_messages_and_combined_fills_and_deduplicate_by_bar() {
        assert_eq!(
            serde_json::from_value::<ScriptAlertCondition>(json!({"kind": "alertCalls"})).unwrap(),
            ScriptAlertCondition::AlertCalls {
                include_fills: false
            },
        );
        let mut store = ScriptAlertStore::open(Path::new(":memory:")).unwrap();
        let mut input = input(AlertFrequency::Repeating);
        let wire = json!({"kind": "alertCalls", "includeFills": true});
        input.condition = serde_json::from_value(wire.clone()).unwrap();
        let rule = store.create(input, 100).unwrap();
        store
            .commit(
                rule.id,
                rule.revision,
                true,
                30,
                vec![observation(95, false)],
                100,
            )
            .unwrap();
        let blank = ScriptAlertObservation {
            bar_time: 105,
            matched: true,
            value: None,
            fills: vec![],
            messages: vec![String::new()],
        };
        let combined = ScriptAlertObservation {
            bar_time: 110,
            matched: true,
            value: None,
            fills: vec!["Long".into()],
            messages: vec!["entered".into(), String::new()],
        };
        let result = store
            .commit(
                rule.id,
                rule.revision,
                false,
                30,
                vec![blank, combined],
                113,
            )
            .unwrap();
        assert_eq!(result.events[0].messages, [""]);
        assert_eq!(result.events[0].notification_detail(), "Pine alert()");
        assert_eq!(result.events[1].messages, ["entered", ""]);
        assert_eq!(result.events[1].fills, ["Long"]);
        assert_eq!(result.events[1].notification_detail(), "entered\nLong");
        assert_eq!(
            serde_json::to_value(&result.events[1].condition).unwrap(),
            wire
        );
        assert!(store
            .commit(
                rule.id,
                rule.revision,
                false,
                30,
                vec![observation(110, true)],
                118
            )
            .unwrap()
            .events
            .is_empty());
        assert_eq!(
            store.snapshot(118).unwrap().events,
            [result.events[1].clone(), result.events[0].clone()]
        );
    }

    #[test]
    fn initial_and_restart_baselines_keep_anchor_without_replaying_older_matches() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("alerts.sqlite3");
        let mut store = ScriptAlertStore::open(&path).unwrap();
        let rule = store.create(input(AlertFrequency::Repeating), 700).unwrap();
        assert_eq!(rule.input.market.symbol, "700.HK");
        let baseline = store
            .commit(
                rule.id,
                rule.revision,
                false,
                100,
                vec![observation(420, true), observation(600, true)],
                720,
            )
            .unwrap();
        assert!(baseline.events.is_empty());
        let saved = baseline.rule.unwrap();
        assert_eq!(saved.history_from, Some(100));
        assert_eq!(saved.last_bar_time, Some(600));
        assert_eq!(saved.input.source, input(AlertFrequency::Repeating).source);
        assert_eq!(saved.input.inputs, input(AlertFrequency::Repeating).inputs);

        let triggered = store
            .commit(
                rule.id,
                rule.revision,
                false,
                100,
                vec![
                    observation(660, true),
                    observation(600, true),
                    observation(660, true),
                ],
                760,
            )
            .unwrap();
        assert_eq!(triggered.events.len(), 1);
        assert_eq!(triggered.events[0].bar_time, 660);
        drop(store);

        let mut reopened = ScriptAlertStore::open(&path).unwrap();
        let before = reopened.snapshot(800).unwrap();
        let wrong = reopened
            .commit(
                rule.id,
                rule.revision,
                false,
                101,
                vec![observation(750, true)],
                805,
            )
            .unwrap();
        assert_eq!(wrong.rule.as_ref().unwrap().last_bar_time, Some(660));
        assert!(wrong.events.is_empty());
        let bootstrap = reopened
            .commit(
                rule.id,
                rule.revision,
                true,
                100,
                vec![observation(750, true)],
                805,
            )
            .unwrap();
        assert!(bootstrap.events.is_empty());
        assert_eq!(bootstrap.rule.unwrap().last_bar_time, Some(750));
        assert_eq!(reopened.snapshot(820).unwrap().events, before.events);
    }

    #[test]
    fn pause_resume_invalidates_previous_revisions_and_once_stops_after_first_fill() {
        let mut store = ScriptAlertStore::open(Path::new(":memory:")).unwrap();
        let mut input = input(AlertFrequency::Once);
        input.condition = ScriptAlertCondition::Fills {
            action: FillAction::Entry,
        };
        let active = store.create(input, 100).unwrap();
        store
            .commit(
                active.id,
                active.revision,
                false,
                40,
                vec![observation(90, false)],
                100,
            )
            .unwrap();
        assert!(store.has_active_rules(100).unwrap());
        let paused = store.set_paused(active.id, true, 100).unwrap();
        assert!(!store.has_active_rules(100).unwrap());
        assert_eq!(paused.status, ScriptAlertStatus::Paused);
        assert_eq!(paused.revision, active.revision + 1);
        let resumed = store.set_paused(active.id, false, 100).unwrap();
        assert_eq!(resumed.status, ScriptAlertStatus::Active);
        assert_eq!(resumed.revision, paused.revision + 1);
        assert_eq!(resumed.history_from, Some(40));

        let stale = store
            .commit(
                active.id,
                active.revision,
                false,
                40,
                vec![observation(110, true)],
                118,
            )
            .unwrap();
        assert!(stale.events.is_empty());
        assert_eq!(stale.rule.unwrap().last_bar_time, Some(90));
        let baseline = store
            .commit(
                active.id,
                resumed.revision,
                false,
                40,
                vec![observation(110, true)],
                118,
            )
            .unwrap();
        assert!(baseline.events.is_empty());

        let fill = ScriptAlertObservation {
            bar_time: 120,
            matched: true,
            value: None,
            fills: vec!["Long".into(), "Second entry".into()],
            messages: Vec::new(),
        };
        let triggered = store
            .commit(
                active.id,
                resumed.revision,
                false,
                40,
                vec![fill, observation(130, true)],
                134,
            )
            .unwrap();
        assert_eq!(triggered.events.len(), 1);
        assert_eq!(triggered.events[0].fills, ["Long", "Second entry"]);
        let rule = triggered.rule.unwrap();
        assert_eq!(rule.status, ScriptAlertStatus::Triggered);
        assert_eq!(rule.last_bar_time, Some(120));
        assert_eq!(rule.last_triggered_at, Some(134));
        assert!(!store.has_active_rules(134).unwrap());
        assert!(store.set_paused(active.id, false, 140).is_err());
        assert!(store
            .commit(
                active.id,
                rule.revision,
                false,
                40,
                vec![observation(135, true)],
                140
            )
            .unwrap()
            .events
            .is_empty());
    }

    #[test]
    fn concurrent_responders_persist_one_event_for_the_same_confirmed_bar() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("alerts.sqlite3");
        let mut store = ScriptAlertStore::open(&path).unwrap();
        let rule = store.create(input(AlertFrequency::Repeating), 100).unwrap();
        store
            .commit(
                rule.id,
                rule.revision,
                false,
                30,
                vec![observation(95, false)],
                100,
            )
            .unwrap();
        let start = Arc::new(Barrier::new(3));
        let workers: Vec<_> = (0..2)
            .map(|_| {
                let start = start.clone();
                let path = path.clone();
                let (id, revision) = (rule.id, rule.revision);
                std::thread::spawn(move || {
                    let mut store = ScriptAlertStore::open(&path).unwrap();
                    start.wait();
                    store
                        .commit(id, revision, false, 30, vec![observation(105, true)], 113)
                        .unwrap()
                        .events
                        .len()
                })
            })
            .collect();
        start.wait();
        assert_eq!(
            workers
                .into_iter()
                .map(|worker| worker.join().unwrap())
                .sum::<usize>(),
            1
        );
        let saved = store.snapshot(114).unwrap();
        assert_eq!(saved.events.len(), 1);
        assert_eq!(saved.rules[0].last_bar_time, Some(105));
    }

    #[test]
    fn expired_rules_do_not_trigger_and_deleted_rules_keep_committed_history() {
        let mut store = ScriptAlertStore::open(Path::new(":memory:")).unwrap();
        let mut expiring = input(AlertFrequency::Repeating);
        expiring.expires_at = Some(120);
        let rule = store.create(expiring, 100).unwrap();
        store
            .commit(
                rule.id,
                rule.revision,
                true,
                10,
                vec![observation(90, false)],
                101,
            )
            .unwrap();
        assert_eq!(
            store
                .commit(
                    rule.id,
                    rule.revision,
                    false,
                    10,
                    vec![observation(105, true)],
                    109
                )
                .unwrap()
                .events
                .len(),
            1
        );
        let expired = store
            .commit(
                rule.id,
                rule.revision,
                false,
                10,
                vec![observation(125, true)],
                125,
            )
            .unwrap();
        assert_eq!(expired.rule.unwrap().status, ScriptAlertStatus::Expired);
        assert!(expired.events.is_empty());
        store.delete(rule.id).unwrap();
        assert!(store
            .commit(
                rule.id,
                rule.revision,
                false,
                10,
                vec![observation(130, true)],
                140
            )
            .unwrap()
            .rule
            .is_none());
        let remaining = store.snapshot(141).unwrap();
        assert!(remaining.rules.is_empty());
        assert_eq!(remaining.events.len(), 1);
    }

    #[test]
    fn failure_writing_the_event_keeps_the_cursor_for_a_safe_retry() {
        let mut store = ScriptAlertStore::open(Path::new(":memory:")).unwrap();
        let rule = store.create(input(AlertFrequency::Once), 100).unwrap();
        store
            .commit(
                rule.id,
                rule.revision,
                true,
                10,
                vec![observation(90, false)],
                101,
            )
            .unwrap();
        store
            .db
            .execute_batch(
                "CREATE TRIGGER fail_script_event BEFORE INSERT ON script_alert_event BEGIN
            SELECT RAISE(ABORT, 'fixture'); END;",
            )
            .unwrap();
        assert!(store
            .commit(
                rule.id,
                rule.revision,
                false,
                10,
                vec![observation(105, true)],
                110
            )
            .is_err());
        let unchanged = store.snapshot(110).unwrap();
        assert_eq!(unchanged.rules[0].last_bar_time, Some(90));
        assert_eq!(unchanged.rules[0].status, ScriptAlertStatus::Active);
        assert!(unchanged.events.is_empty());

        store
            .db
            .execute_batch("DROP TRIGGER fail_script_event")
            .unwrap();
        let retry = store
            .commit(
                rule.id,
                rule.revision,
                false,
                10,
                vec![observation(105, true)],
                111,
            )
            .unwrap();
        assert_eq!(retry.events.len(), 1);
        assert_eq!(retry.rule.unwrap().status, ScriptAlertStatus::Triggered);
    }
}
