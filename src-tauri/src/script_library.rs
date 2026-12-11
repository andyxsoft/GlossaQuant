use std::{
    collections::{BTreeMap, HashSet},
    fs,
    path::Path,
    time::Duration,
};

use rusqlite::{params, Connection, OptionalExtension, Row, TransactionBehavior};
use serde::{Deserialize, Serialize};
use tauri::{async_runtime, AppHandle};

mod tradingview;

const MAX_SOURCE_LENGTH: usize = 160_000;
const MAX_WORKSPACE_SCRIPTS: usize = 512;
const MAX_LIBRARY_ENTRIES: usize = 2_048;
const MAX_INPUTS: usize = 512;
const MAX_PLOT_STYLES: usize = 256;
const SCHEMA_VERSION: i64 = 5;
const TRADINGVIEW_SCRIPT_PREFIX: &str = "https://www.tradingview.com/script/";
const LIBRARY_COLUMNS: &str =
    "id, name, source, kind, source_url, author, license, builtin, source_access";
const WORKSPACE_COLUMNS: &str =
    "id, name, source, placement, visible, preset_id, inputs, origin_id, kind, plot_styles";
const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS script_library (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        source TEXT NOT NULL,
        kind TEXT CHECK (kind IN ('indicator', 'strategy')),
        source_url TEXT,
        author TEXT,
        license TEXT,
        builtin INTEGER NOT NULL CHECK (builtin IN (0, 1)),
        source_access TEXT CHECK (source_access IS NULL OR
            (source_access = 'unavailable' AND source = '' AND source_url IS NOT NULL AND builtin = 0)),
        CHECK ((source <> '' AND kind IS NOT NULL) OR (source = '' AND source_url IS NOT NULL AND builtin = 0))
    );
    CREATE TABLE IF NOT EXISTS browser_screen_scripts (
        screen INTEGER PRIMARY KEY CHECK (screen BETWEEN 2 AND 4),
        scripts TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS script_favorite (
        script_id TEXT PRIMARY KEY NOT NULL REFERENCES script_library(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS workspace_script (
        id TEXT PRIMARY KEY NOT NULL,
        ordinal INTEGER NOT NULL UNIQUE CHECK (ordinal >= 0),
        name TEXT NOT NULL,
        source TEXT NOT NULL CHECK (source <> ''),
        placement TEXT NOT NULL CHECK (placement IN ('auto', 'main', 'pane')),
        visible INTEGER NOT NULL CHECK (visible IN (0, 1)),
        preset_id TEXT,
        inputs TEXT,
        origin_id TEXT,
        kind TEXT CHECK (kind IN ('indicator', 'strategy')),
        plot_styles TEXT
    );
    CREATE TABLE IF NOT EXISTS workspace_initialized (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1)
    );
    CREATE TABLE IF NOT EXISTS legacy_library_imported (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1)
    );";

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(untagged)]
enum PineInput {
    Boolean(bool),
    Number(f64),
    Text(String),
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
struct PlotStyle {
    #[serde(skip_serializing_if = "Option::is_none")]
    visible: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    width: Option<u8>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceScript {
    id: String,
    name: String,
    source: String,
    placement: String,
    visible: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    preset_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    inputs: Option<BTreeMap<String, PineInput>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    plot_styles: Option<BTreeMap<String, PlotStyle>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    origin_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    kind: Option<String>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryEntry {
    id: String,
    name: String,
    source: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    kind: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    source_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    author: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    license: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    source_access: Option<String>,
    #[serde(default)]
    builtin: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScriptLibrarySnapshot {
    workspace: Vec<WorkspaceScript>,
    entries: Vec<LibraryEntry>,
    favorite_ids: Vec<String>,
}

fn bounded_text(value: &str, max: usize) -> bool {
    !value.contains('\0') && value.encode_utf16().count() <= max
}

fn short_text(value: &str, max: usize) -> bool {
    !value.trim().is_empty() && !value.chars().any(char::is_control) && bounded_text(value, max)
}

fn identifier(value: &str) -> bool {
    short_text(value, 120) && value.trim() == value
}

fn valid_publication_id(id: &str) -> bool {
    id.len() == 8 && id.bytes().all(|byte| byte.is_ascii_alphanumeric())
}

fn valid_kind(value: Option<&str>) -> bool {
    matches!(value, None | Some("indicator" | "strategy"))
}

fn declared_script_kind(source: &str) -> Option<&'static str> {
    // Match the editor's top-level declaration detection. Comments, quoted
    // examples and nested calls must not reclassify a saved script.
    let source = source.strip_prefix('\u{feff}').unwrap_or(source);
    let bytes = source.as_bytes();
    let mut index = 0;
    let mut depth = 0usize;
    while index < bytes.len() {
        let rest = &bytes[index..];
        if rest.starts_with(b"//") {
            index += rest
                .iter()
                .position(|&byte| matches!(byte, b'\r' | b'\n'))
                .unwrap_or(rest.len());
            continue;
        }
        if rest.starts_with(b"/*") {
            index += rest[2..]
                .windows(2)
                .position(|pair| pair == b"*/")
                .map_or(rest.len(), |offset| offset + 4);
            continue;
        }
        if let quote @ (b'\'' | b'"') = bytes[index] {
            let delimiter = [quote; 3];
            if rest.starts_with(&delimiter) {
                index += rest[3..]
                    .windows(3)
                    .position(|part| part == delimiter)
                    .map_or(rest.len(), |offset| offset + 6);
            } else {
                index += 1;
                while index < bytes.len() {
                    let current = bytes[index];
                    index += if current == b'\\' { 2 } else { 1 };
                    if current == quote {
                        break;
                    }
                }
            }
            continue;
        }
        if depth == 0 && (index == 0 || matches!(bytes[index - 1], b'\r' | b'\n')) {
            for (declaration, kind) in [
                ("indicator", "indicator"),
                ("study", "indicator"),
                ("strategy", "strategy"),
            ] {
                if rest.starts_with(declaration.as_bytes())
                    && source[index + declaration.len()..]
                        .trim_start()
                        .starts_with('(')
                {
                    return Some(kind);
                }
            }
        }
        match bytes[index] {
            b'(' | b'[' | b'{' => depth += 1,
            b')' | b']' | b'}' => depth = depth.saturating_sub(1),
            _ => {}
        }
        index += 1;
    }
    None
}

fn valid_input(key: &str, input: &PineInput) -> bool {
    let valid_key = key.strip_prefix("in_").is_some_and(|index| {
        !index.is_empty() && index.len() <= 12 && index.bytes().all(|byte| byte.is_ascii_digit())
    });
    valid_key
        && match input {
            PineInput::Boolean(_) => true,
            PineInput::Number(number) => number.is_finite(),
            PineInput::Text(text) => bounded_text(text, MAX_SOURCE_LENGTH),
        }
}

fn retain_supported_inputs(inputs: &mut BTreeMap<String, PineInput>) {
    let mut count = 0;
    inputs.retain(|key, input| {
        let keep = count < MAX_INPUTS && valid_input(key, input);
        count += usize::from(keep);
        keep
    });
}

fn valid_plot_style(key: &str, style: &PlotStyle) -> bool {
    short_text(key, 240)
        && style.visible != Some(true)
        && matches!(style.width, None | Some(1..=4))
        && (style.visible.is_some() || style.width.is_some())
}

fn retain_supported_plot_styles(styles: &mut BTreeMap<String, PlotStyle>) {
    let mut count = 0;
    styles.retain(|key, style| {
        let keep = count < MAX_PLOT_STYLES && valid_plot_style(key, style);
        count += usize::from(keep);
        keep
    });
}

fn publication_id_from_source_url(url: &str) -> Option<&str> {
    if url.len() > 1024 {
        return None;
    }
    let path = url
        .strip_prefix(TRADINGVIEW_SCRIPT_PREFIX)?
        .strip_suffix('/')?;
    let (id, slug) = path
        .split_once('-')
        .map_or((path, None), |(id, slug)| (id, Some(slug)));
    (valid_publication_id(id)
        && slug.is_none_or(|slug| {
            !slug.is_empty()
                && slug
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
        }))
    .then_some(id)
}

impl WorkspaceScript {
    fn validate(&self) -> Result<(), String> {
        if !identifier(&self.id)
            || !short_text(&self.name, 240)
            || !bounded_text(&self.source, MAX_SOURCE_LENGTH)
            || self.source.trim().is_empty()
            || !matches!(self.placement.as_str(), "auto" | "main" | "pane")
            || self.preset_id.as_deref().is_some_and(|id| !identifier(id))
            || self.origin_id.as_deref().is_some_and(|id| !identifier(id))
            || !valid_kind(self.kind.as_deref())
        {
            return Err("图表上的脚本配置无效".into());
        }
        if let Some(inputs) = &self.inputs {
            if inputs.len() > MAX_INPUTS
                || inputs.iter().any(|(key, input)| !valid_input(key, input))
            {
                return Err("脚本参数无效".into());
            }
        }
        if self.plot_styles.as_ref().is_some_and(|styles| {
            styles.len() > MAX_PLOT_STYLES
                || styles
                    .iter()
                    .any(|(key, style)| !valid_plot_style(key, style))
        }) {
            return Err("脚本绘图样式无效".into());
        }
        Ok(())
    }

    fn recover_legacy(&self) -> Option<Self> {
        let mut script = self.clone();
        if let Some(inputs) = &mut script.inputs {
            retain_supported_inputs(inputs);
        }
        if let Some(styles) = &mut script.plot_styles {
            retain_supported_plot_styles(styles);
        }
        script.validate().ok()?;
        Some(script)
    }

    fn from_row(row: &Row<'_>) -> rusqlite::Result<Self> {
        let input_json: Option<String> = row.get(6)?;
        // Invalid legacy parameter data must not hide the workspace or
        // attached source. Leave the database row untouched until a save.
        let mut inputs = input_json.and_then(|text| serde_json::from_str(&text).ok());
        if let Some(inputs) = &mut inputs {
            retain_supported_inputs(inputs);
        }
        let plot_json: Option<String> = row.get(9)?;
        let mut plot_styles = plot_json.and_then(|text| serde_json::from_str(&text).ok());
        if let Some(styles) = &mut plot_styles {
            retain_supported_plot_styles(styles);
        }
        Ok(Self {
            id: row.get(0)?,
            name: row.get(1)?,
            source: row.get(2)?,
            placement: row.get(3)?,
            visible: row.get(4)?,
            preset_id: row.get(5)?,
            inputs,
            plot_styles,
            origin_id: row.get(7)?,
            kind: row.get(8)?,
        })
    }
}

impl LibraryEntry {
    fn validate(&self, seeding: bool) -> Result<Option<&str>, String> {
        let publication = self
            .source_url
            .as_deref()
            .and_then(publication_id_from_source_url);
        if !identifier(&self.id)
            || !short_text(&self.name, 240)
            || !bounded_text(&self.source, MAX_SOURCE_LENGTH)
            || !valid_kind(self.kind.as_deref())
            || self
                .author
                .as_deref()
                .is_some_and(|text| !short_text(text, 240))
            || self
                .license
                .as_deref()
                .is_some_and(|text| !short_text(text, 240))
            || (self.source_url.is_some() && publication.is_none())
            || self.source_access.as_deref().is_some_and(|access| {
                access != "unavailable"
                    || publication.is_none()
                    || !self.source.is_empty()
                    || seeding
                    || self.builtin
            })
        {
            return Err("脚本库条目无效".into());
        }
        let kind = declared_script_kind(&self.source).or(self.kind.as_deref());
        if self.source.is_empty() {
            if seeding || self.source_url.is_none() {
                return Err("待补源码的脚本需要有效的 TradingView 发布链接".into());
            }
        } else if self.source.trim().is_empty() || kind.is_none() {
            return Err("保存脚本需要源码和脚本类型".into());
        }
        if !seeding && (self.builtin || self.id.starts_with("preset:")) {
            return Err("内置脚本不能直接覆盖".into());
        }
        if let Some(id) = self.id.strip_prefix("tv:") {
            if publication != Some(id) {
                return Err("TradingView 发布链接与脚本 ID 不匹配".into());
            }
        }
        Ok(kind)
    }

    fn from_row(row: &Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: row.get(0)?,
            name: row.get(1)?,
            source: row.get(2)?,
            kind: row.get(3)?,
            source_url: row.get(4)?,
            author: row.get(5)?,
            license: row.get(6)?,
            builtin: row.get(7)?,
            source_access: row.get(8)?,
        })
    }
}

struct ScriptStore {
    db: Connection,
}

impl ScriptStore {
    fn for_app(app: &AppHandle) -> Result<Self, String> {
        let path = crate::platform::app_directory(&app)
            .map_err(|_| "无法定位本地脚本库目录")?;
        fs::create_dir_all(&path).map_err(|_| "无法创建本地脚本库目录")?;
        Self::open(&path.join("scripts.sqlite3"))
    }

    fn open(path: &Path) -> Result<Self, String> {
        let mut db = Connection::open(path).map_err(store_error)?;
        db.busy_timeout(Duration::from_secs(4))
            .map_err(store_error)?;
        db.pragma_update(None, "foreign_keys", true)
            .map_err(store_error)?;
        let version = schema_version(&db)?;
        // Keep the file's journal mode. Switching modes on every open requires
        // an exclusive lock, even when a command only needs an existing schema.
        db.pragma_update(None, "synchronous", "FULL")
            .map_err(store_error)?;
        if version < SCHEMA_VERSION {
            let migration = db
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(store_error)?;
            if schema_version(&migration)? < SCHEMA_VERSION {
                migration.execute_batch(SCHEMA).map_err(store_error)?;
                let has_plot_styles: bool = migration
                    .query_row(
                        "SELECT EXISTS(SELECT 1 FROM pragma_table_info('workspace_script') WHERE name = 'plot_styles')",
                        [],
                        |row| row.get(0),
                    )
                    .map_err(store_error)?;
                if !has_plot_styles {
                    migration
                        .execute_batch("ALTER TABLE workspace_script ADD COLUMN plot_styles TEXT")
                        .map_err(store_error)?;
                }
                let has_source_access: bool = migration
                    .query_row(
                        "SELECT EXISTS(SELECT 1 FROM pragma_table_info('script_library') WHERE name = 'source_access')",
                        [],
                        |row| row.get(0),
                    )
                    .map_err(store_error)?;
                if !has_source_access {
                    migration.execute_batch(
                        "ALTER TABLE script_library ADD COLUMN source_access TEXT CHECK (source_access IS NULL OR
                            (source_access = 'unavailable' AND source = '' AND source_url IS NOT NULL AND builtin = 0))",
                    ).map_err(store_error)?;
                }
                // Validate the known unversioned schema before stamping it.
                // Do not recreate or replace unknown tables.
                migration
                    .prepare(&format!(
                        "SELECT {LIBRARY_COLUMNS} FROM script_library LIMIT 0"
                    ))
                    .map_err(store_error)?;
                migration
                    .prepare(&format!(
                        "SELECT ordinal, {WORKSPACE_COLUMNS} FROM workspace_script LIMIT 0"
                    ))
                    .map_err(store_error)?;
                migration
                    .prepare("SELECT script_id FROM script_favorite LIMIT 0")
                    .map_err(store_error)?;
                migration
                    .pragma_update(None, "user_version", SCHEMA_VERSION)
                    .map_err(store_error)?;
            }
            migration.commit().map_err(store_error)?;
        }
        Ok(Self { db })
    }

    fn initialize(
        &mut self,
        presets: &[LibraryEntry],
        legacy: Option<&[WorkspaceScript]>,
        legacy_entries: Option<&[LibraryEntry]>,
    ) -> Result<ScriptLibrarySnapshot, String> {
        let write = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(store_error)?;
        write_entries(&write, presets, true)?;
        if let Some(entries) = legacy_entries {
            migrate_legacy_library(&write, entries)?;
        }
        if let Some(scripts) = legacy {
            let initialized: bool = write
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM workspace_initialized)",
                    [],
                    |row| row.get(0),
                )
                .map_err(store_error)?;
            if !initialized {
                let has_saved_workspace = write
                    .query_row("SELECT EXISTS(SELECT 1 FROM workspace_script)", [], |row| {
                        row.get::<_, bool>(0)
                    })
                    .map_err(store_error)?;
                if has_saved_workspace {
                    mark_workspace_initialized(&write)?;
                } else {
                    let mut seen = HashSet::new();
                    let scripts: Vec<_> = scripts
                        .iter()
                        .filter_map(WorkspaceScript::recover_legacy)
                        .filter(|script| seen.insert(script.id.clone()))
                        .collect();
                    replace_workspace(&write, &scripts)?;
                }
            }
        }
        let mut snapshot = read_snapshot(&write)?;
        repair_script_kinds(&write, &mut snapshot)?;
        write.commit().map_err(store_error)?;
        Ok(snapshot)
    }

    fn load_screen(
        &mut self,
        screen: u8,
        initial: &[WorkspaceScript],
    ) -> Result<Vec<WorkspaceScript>, String> {
        let initial = serde_json::to_string(initial).map_err(|_| "无法初始化分屏脚本")?;
        self.db
            .execute(
                "INSERT OR IGNORE INTO browser_screen_scripts (screen, scripts) VALUES (?1, ?2)",
                params![screen, initial],
            )
            .map_err(store_error)?;
        let saved: String = self
            .db
            .query_row(
                "SELECT scripts FROM browser_screen_scripts WHERE screen = ?1",
                [screen],
                |row| row.get(0),
            )
            .map_err(store_error)?;
        serde_json::from_str(&saved).map_err(|_| "无法读取分屏脚本".into())
    }

    fn save_screen(
        &mut self,
        screen: u8,
        scripts: &[WorkspaceScript],
        entries: &[LibraryEntry],
    ) -> Result<(), String> {
        if scripts.len() > MAX_WORKSPACE_SCRIPTS {
            return Err("图表脚本超出数量上限".into());
        }
        let mut ids = HashSet::new();
        let mut scripts = scripts.to_vec();
        for script in &mut scripts {
            script.validate()?;
            if !ids.insert(script.id.clone()) {
                return Err("图表脚本 ID 重复".into());
            }
            if let Some(kind) = declared_script_kind(&script.source) {
                script.kind = Some(kind.to_owned());
            }
        }
        let saved = serde_json::to_string(&scripts).map_err(|_| "无法保存分屏脚本")?;
        let write = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(store_error)?;
        write_entries(&write, entries, false)?;
        write
            .execute(
                "INSERT INTO browser_screen_scripts (screen, scripts) VALUES (?1, ?2)
             ON CONFLICT(screen) DO UPDATE SET scripts = excluded.scripts",
                params![screen, saved],
            )
            .map_err(store_error)?;
        write.commit().map_err(store_error)
    }

    fn save_workspace(
        &mut self,
        scripts: &[WorkspaceScript],
        entries: &[LibraryEntry],
    ) -> Result<(), String> {
        let write = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(store_error)?;
        write_entries(&write, entries, false)?;
        replace_workspace(&write, scripts)?;
        write.commit().map_err(store_error)
    }

    fn save_entry(&mut self, entry: LibraryEntry) -> Result<LibraryEntry, String> {
        let write = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(store_error)?;
        write_entries(&write, std::slice::from_ref(&entry), false)?;
        let saved = read_entry(&write, &entry.id)?.ok_or("无法读取保存的脚本条目")?;
        write.commit().map_err(store_error)?;
        Ok(saved)
    }

    fn set_favorite(&mut self, id: &str, favorite: bool) -> Result<(), String> {
        if !identifier(id) {
            return Err("无效的脚本 ID".into());
        }
        let write = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(store_error)?;
        let exists: bool = write
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM script_library WHERE id = ?1)",
                [id],
                |row| row.get(0),
            )
            .map_err(store_error)?;
        if !exists {
            return Err("脚本库中没有此脚本".into());
        }
        let sql = if favorite {
            "INSERT INTO script_favorite (script_id) VALUES (?1) ON CONFLICT(script_id) DO NOTHING"
        } else {
            "DELETE FROM script_favorite WHERE script_id = ?1"
        };
        write.execute(sql, [id]).map_err(store_error)?;
        write.commit().map_err(store_error)
    }
}

fn schema_version(db: &Connection) -> Result<i64, String> {
    let version = db
        .pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))
        .map_err(store_error)?;
    if version > SCHEMA_VERSION {
        return Err("本地脚本库来自更新版本，请升级后再打开".into());
    }
    Ok(version)
}

fn migrate_legacy_library(db: &Connection, entries: &[LibraryEntry]) -> Result<(), String> {
    let imported: bool = db
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM legacy_library_imported)",
            [],
            |row| row.get(0),
        )
        .map_err(store_error)?;
    if imported && entries.is_empty() {
        return Ok(());
    }
    let mut count = if imported { 0 } else { user_entry_count(db)? };
    let mut pending = db
        .prepare_cached(
            "SELECT source_url FROM script_library
             WHERE id = ?1 AND builtin = 0 AND source = '' AND source_url IS NOT NULL",
        )
        .map_err(store_error)?;
    let mut enrich_pending = db
        .prepare_cached(
            "UPDATE script_library SET source = ?2,
                kind = CASE WHEN ?2 = '' THEN COALESCE(kind, ?3) ELSE ?3 END,
                author = COALESCE(author, ?4), license = COALESCE(license, ?5),
                source_access = CASE WHEN ?2 = '' THEN COALESCE(source_access, ?6) ELSE NULL END
             WHERE id = ?1 AND builtin = 0 AND source = ''",
        )
        .map_err(store_error)?;
    let mut existing = db
        .prepare_cached("SELECT EXISTS(SELECT 1 FROM script_library WHERE id = ?1)")
        .map_err(store_error)?;
    let mut insert = db.prepare_cached(
        "INSERT INTO script_library (id, name, source, kind, source_url, author, license, builtin, source_access)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, ?8)
         ON CONFLICT(id) DO NOTHING",
    ).map_err(store_error)?;
    let mut overflow = false;
    for entry in entries {
        let Ok(kind) = entry.validate(false) else {
            continue;
        };
        let publication = entry
            .source_url
            .as_deref()
            .and_then(publication_id_from_source_url);
        if publication.is_some() && (!entry.source.is_empty() || entry.source_access.is_some()) {
            let pending_url: Option<String> = pending
                .query_row([&entry.id], |row| row.get(0))
                .optional()
                .map_err(store_error)?;
            if pending_url
                .as_deref()
                .and_then(publication_id_from_source_url)
                == publication
            {
                enrich_pending
                    .execute(params![
                        entry.id,
                        entry.source,
                        kind,
                        entry.author,
                        entry.license,
                        entry.source_access,
                    ])
                    .map_err(store_error)?;
                continue;
            }
        }
        if imported {
            continue;
        }
        if count >= MAX_LIBRARY_ENTRIES {
            let saved: bool = existing
                .query_row([&entry.id], |row| row.get(0))
                .map_err(store_error)?;
            overflow |= !saved;
            continue;
        }
        count += insert
            .execute(params![
                entry.id,
                entry.name,
                entry.source,
                kind,
                entry.source_url,
                entry.author,
                entry.license,
                entry.source_access,
            ])
            .map_err(store_error)?;
    }
    if !imported && !overflow {
        db.execute(
            "INSERT INTO legacy_library_imported (singleton) VALUES (1)",
            [],
        )
        .map_err(store_error)?;
    }
    Ok(())
}

fn write_entries(db: &Connection, entries: &[LibraryEntry], builtin: bool) -> Result<(), String> {
    if entries.is_empty() {
        return Ok(());
    }
    if entries.len() > MAX_LIBRARY_ENTRIES {
        return Err("脚本库已达到条目上限".into());
    }
    let mut ids = HashSet::new();
    let mut upsert = db.prepare_cached(
        "INSERT INTO script_library (id, name, source, kind, source_url, author, license, builtin, source_access)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, source=excluded.source,
             kind=COALESCE(excluded.kind, script_library.kind),
             source_url=CASE WHEN excluded.builtin = 1 THEN excluded.source_url
                             ELSE COALESCE(excluded.source_url, script_library.source_url) END,
             author=CASE WHEN excluded.builtin = 1 THEN excluded.author
                         ELSE COALESCE(excluded.author, script_library.author) END,
             license=CASE WHEN excluded.builtin = 1 THEN excluded.license
                          ELSE COALESCE(excluded.license, script_library.license) END,
             source_access=CASE WHEN excluded.source = '' THEN COALESCE(excluded.source_access, script_library.source_access)
                                ELSE NULL END
         WHERE script_library.builtin = excluded.builtin
           AND (excluded.source <> '' OR script_library.source = '')
           AND (excluded.source <> '' OR script_library.source_access IS NULL OR excluded.source_access IS NOT NULL)
           AND (excluded.builtin = 1 OR script_library.id NOT GLOB 'tv:*'
                OR script_library.source = '' OR excluded.source = script_library.source)",
    ).map_err(store_error)?;
    for entry in entries {
        let kind = entry.validate(builtin)?;
        if !ids.insert(&entry.id) {
            return Err("脚本库条目 ID 重复".into());
        }
        let changed = upsert
            .execute(params![
                entry.id,
                entry.name,
                entry.source,
                kind,
                entry.source_url,
                entry.author,
                entry.license,
                builtin,
                entry.source_access,
            ])
            .map_err(store_error)?;
        if changed == 0 && !builtin {
            if let Some(saved) = read_entry(db, &entry.id)?.filter(|saved| !saved.builtin) {
                if entry.source.is_empty()
                    && (!saved.source.is_empty()
                        || (saved.source_access.is_some() && entry.source_access.is_none()))
                {
                    continue;
                }
                if entry.id.starts_with("tv:") {
                    return Err("此发布已入库，请将不同的源码另存为本地脚本".into());
                }
            }
            return Err("内置脚本不能直接覆盖".into());
        }
    }
    if !builtin && user_entry_count(db)? > MAX_LIBRARY_ENTRIES {
        return Err("脚本库已达到条目上限".into());
    }
    Ok(())
}

fn user_entry_count(db: &Connection) -> Result<usize, String> {
    db.query_row(
        "SELECT count(*) FROM script_library WHERE builtin = 0",
        [],
        |row| row.get(0),
    )
    .map_err(store_error)
}

fn read_entry(db: &Connection, id: &str) -> Result<Option<LibraryEntry>, String> {
    db.query_row(
        &format!("SELECT {LIBRARY_COLUMNS} FROM script_library WHERE id = ?1"),
        [id],
        LibraryEntry::from_row,
    )
    .optional()
    .map_err(store_error)
}

fn replace_workspace(db: &Connection, scripts: &[WorkspaceScript]) -> Result<(), String> {
    if scripts.len() > MAX_WORKSPACE_SCRIPTS {
        return Err("图表脚本超出数量上限".into());
    }
    db.execute("DELETE FROM workspace_script", [])
        .map_err(store_error)?;
    let mut ids = HashSet::new();
    let mut insert = db.prepare_cached(
        "INSERT INTO workspace_script (id, ordinal, name, source, placement, visible, preset_id, inputs, origin_id, kind, plot_styles)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
    ).map_err(store_error)?;
    for (ordinal, script) in scripts.iter().enumerate() {
        script.validate()?;
        if !ids.insert(&script.id) {
            return Err("图表脚本 ID 重复".into());
        }
        let inputs = script
            .inputs
            .as_ref()
            .map(serde_json::to_string)
            .transpose()
            .map_err(|_| "无法保存脚本参数")?;
        let plot_styles = script
            .plot_styles
            .as_ref()
            .map(serde_json::to_string)
            .transpose()
            .map_err(|_| "无法保存脚本绘图样式")?;
        insert
            .execute(params![
                script.id,
                ordinal,
                script.name,
                script.source,
                script.placement,
                script.visible,
                script.preset_id,
                inputs,
                script.origin_id,
                declared_script_kind(&script.source).or(script.kind.as_deref()),
                plot_styles
            ])
            .map_err(store_error)?;
    }
    mark_workspace_initialized(db)
}

fn mark_workspace_initialized(db: &Connection) -> Result<(), String> {
    db.execute(
        "INSERT OR IGNORE INTO workspace_initialized (singleton) VALUES (1)",
        [],
    )
    .map_err(store_error)?;
    Ok(())
}

fn read_snapshot(db: &Connection) -> Result<ScriptLibrarySnapshot, String> {
    let mut workspace = db
        .prepare(&format!(
            "SELECT {WORKSPACE_COLUMNS} FROM workspace_script ORDER BY ordinal"
        ))
        .map_err(store_error)?;
    let workspace = workspace
        .query_map([], WorkspaceScript::from_row)
        .map_err(store_error)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(store_error)?;
    let mut entries = db.prepare(&format!("SELECT {LIBRARY_COLUMNS} FROM script_library ORDER BY builtin DESC, name COLLATE NOCASE, id"))
        .map_err(store_error)?;
    let entries = entries
        .query_map([], LibraryEntry::from_row)
        .map_err(store_error)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(store_error)?;
    let mut favorites = db
        .prepare("SELECT script_id FROM script_favorite ORDER BY script_id")
        .map_err(store_error)?;
    let favorite_ids = favorites
        .query_map([], |row| row.get(0))
        .map_err(store_error)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(store_error)?;
    Ok(ScriptLibrarySnapshot {
        workspace,
        entries,
        favorite_ids,
    })
}

fn repair_script_kinds(
    db: &Connection,
    snapshot: &mut ScriptLibrarySnapshot,
) -> Result<(), String> {
    let mut workspace = db
        .prepare_cached("UPDATE workspace_script SET kind = ?2 WHERE id = ?1")
        .map_err(store_error)?;
    for row in &mut snapshot.workspace {
        if let Some(kind) =
            declared_script_kind(&row.source).filter(|kind| row.kind.as_deref() != Some(*kind))
        {
            workspace
                .execute(params![row.id, kind])
                .map_err(store_error)?;
            row.kind = Some(kind.into());
        }
    }
    let mut library = db
        .prepare_cached("UPDATE script_library SET kind = ?2 WHERE id = ?1")
        .map_err(store_error)?;
    for row in &mut snapshot.entries {
        if let Some(kind) =
            declared_script_kind(&row.source).filter(|kind| row.kind.as_deref() != Some(*kind))
        {
            library
                .execute(params![row.id, kind])
                .map_err(store_error)?;
            row.kind = Some(kind.into());
        }
    }
    Ok(())
}

fn store_error(_: rusqlite::Error) -> String {
    "无法读取或保存本地脚本库".into()
}

async fn with_store<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce(&mut ScriptStore) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    async_runtime::spawn_blocking(move || work(&mut ScriptStore::for_app(&app)?))
        .await
        .map_err(|_| "本地脚本库任务中断")?
}

fn independent_screen(screen: Option<u8>) -> Result<Option<u8>, String> {
    match screen {
        None | Some(1) => Ok(None),
        Some(screen @ 2..=4) => Ok(Some(screen)),
        _ => Err("分屏编号无效".into()),
    }
}

#[tauri::command]
pub async fn load_script_library(
    app: AppHandle,
    presets: Vec<LibraryEntry>,
    legacy: Option<Vec<WorkspaceScript>>,
    legacy_entries: Option<Vec<LibraryEntry>>,
    screen: Option<u8>,
) -> Result<ScriptLibrarySnapshot, String> {
    let screen = independent_screen(screen)?;
    let can_migrate = !crate::platform::has_custom_workspace(&app);
    with_store(app, move |store| {
        let mut snapshot = store.initialize(
            &presets,
            legacy.as_deref().filter(|_| can_migrate),
            legacy_entries.as_deref().filter(|_| can_migrate),
        )?;
        if let Some(screen) = screen {
            snapshot.workspace = store.load_screen(screen, &snapshot.workspace)?;
        }
        Ok(snapshot)
    })
    .await
}

#[tauri::command]
pub async fn save_script_workspace(
    app: AppHandle,
    scripts: Vec<WorkspaceScript>,
    entries: Option<Vec<LibraryEntry>>,
    screen: Option<u8>,
) -> Result<(), String> {
    let screen = independent_screen(screen)?;
    with_store(app, move |store| {
        let entries = entries.as_deref().unwrap_or_default();
        match screen {
            Some(screen) => store.save_screen(screen, &scripts, entries),
            None => store.save_workspace(&scripts, entries),
        }
    })
    .await
}

#[tauri::command]
pub async fn save_library_script(
    app: AppHandle,
    entry: LibraryEntry,
) -> Result<LibraryEntry, String> {
    with_store(app, move |store| store.save_entry(entry)).await
}

#[tauri::command]
pub async fn set_script_favorite(app: AppHandle, id: String, favorite: bool) -> Result<(), String> {
    with_store(app, move |store| store.set_favorite(&id, favorite)).await
}

#[tauri::command]
pub async fn fetch_tradingview_script(
    publication_id: String,
) -> Result<tradingview::PublishedScript, tradingview::ImportError> {
    tradingview::fetch(publication_id).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(id: &str) -> LibraryEntry {
        LibraryEntry {
            id: id.into(),
            name: format!("脚本 {id}"),
            source: "//@version=6\nindicator(\"Fixture\")\nplot(close)".into(),
            kind: Some("indicator".into()),
            source_url: None,
            author: None,
            license: None,
            builtin: false,
            source_access: None,
        }
    }

    fn workspace(id: &str) -> WorkspaceScript {
        let library = entry(&format!("local:{id}"));
        WorkspaceScript {
            id: id.into(),
            name: library.name,
            source: library.source,
            placement: "pane".into(),
            visible: false,
            preset_id: None,
            inputs: Some(BTreeMap::from([
                ("in_0".into(), PineInput::Number(12.0)),
                ("in_1".into(), PineInput::Boolean(false)),
                ("in_2".into(), PineInput::Text("盘中".into())),
            ])),
            plot_styles: None,
            origin_id: Some(library.id),
            kind: library.kind,
        }
    }

    #[test]
    fn recognized_declarations_repair_saved_kinds_without_touching_script_bytes() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("scripts.sqlite3");
        let mut old = ScriptStore::open(&path).unwrap();
        let mut published = entry("tv:OldKind7");
        published.source_url = Some(format!("{TRADINGVIEW_SCRIPT_PREFIX}OldKind7/"));
        published.author = Some("Fixture publisher".into());
        published.license = Some("MPL-2.0".into());
        published.source = "\u{feff}//@version=6\r\n/*\r\nindicator(\"Comment example\")\r\n*/\r\nexample = \"\"\"\r\nindicator(\"Quoted example\")\r\n\"\"\"\r\nstrategy(\"Actual strategy\")\r\n".into();
        let mut indicator = entry("local:mislabeled-indicator");
        indicator.kind = Some("strategy".into());
        indicator.source = "//@version=4\nstudy(\"Legacy indicator\")\nplot(close)".into();
        let mut unknown = entry("local:unrecognized");
        unknown.source = "//@version=6\n// strategy(\"example\")\n// Incomplete draft".into();
        let mut bookmark = entry("tv:NoKind88");
        bookmark.source.clear();
        bookmark.kind = None;
        bookmark.source_url = Some(format!("{TRADINGVIEW_SCRIPT_PREFIX}NoKind88/"));

        let mut strategy = workspace("previously-attached");
        strategy.origin_id = Some(published.id.clone());
        strategy.source = published.source.clone();
        old.save_workspace(
            std::slice::from_ref(&strategy),
            &[
                published.clone(),
                indicator.clone(),
                unknown.clone(),
                bookmark.clone(),
            ],
        )
        .unwrap();
        assert_eq!(
            read_entry(&old.db, &published.id)
                .unwrap()
                .unwrap()
                .kind
                .as_deref(),
            Some("strategy")
        );
        assert_eq!(
            read_entry(&old.db, &indicator.id)
                .unwrap()
                .unwrap()
                .kind
                .as_deref(),
            Some("indicator")
        );
        old.set_favorite(&published.id, true).unwrap();

        // Emulate rows written before scope classification was checked against source.
        old.db
            .execute(
                "UPDATE script_library SET kind = 'indicator' WHERE id = ?1",
                [&published.id],
            )
            .unwrap();
        old.db
            .execute(
                "UPDATE script_library SET kind = 'strategy' WHERE id = ?1",
                [&indicator.id],
            )
            .unwrap();
        old.db
            .execute(
                "UPDATE workspace_script SET kind = NULL WHERE id = ?1",
                [&strategy.id],
            )
            .unwrap();
        drop(old);

        let mut restored = ScriptStore::open(&path).unwrap();
        let snapshot = restored.initialize(&[], None, None).unwrap();
        strategy.kind = Some("strategy".into());
        published.kind = Some("strategy".into());
        indicator.kind = Some("indicator".into());
        assert_eq!(snapshot.workspace, [strategy.clone()]);
        assert_eq!(snapshot.favorite_ids, [published.id.clone()]);
        for known in [&published, &indicator, &unknown, &bookmark] {
            assert!(snapshot.entries.contains(known));
        }
        drop(restored);

        let reopened = ScriptStore::open(&path).unwrap();
        assert_eq!(schema_version(&reopened.db).unwrap(), SCHEMA_VERSION);
        let saved = read_snapshot(&reopened.db).unwrap();
        assert_eq!(saved.workspace, snapshot.workspace);
        assert_eq!(saved.entries, snapshot.entries);
        assert_eq!(saved.favorite_ids, snapshot.favorite_ids);
    }

    #[test]
    fn script_declaration_head_ignores_false_matches_and_non_top_level_calls() {
        for (source, expected) in [
            ("strategy (\"Valid\")", Some("strategy")),
            (
                "indicator_name()\nstrategy.entry(\"x\")\nstudy\n (\"Valid\")",
                Some("indicator"),
            ),
            (
                "call(\nstrategy(\"Nested\")\n)\nindicator(\"Actual\")",
                Some("indicator"),
            ),
            (
                "str = 'escaped \\' quote\nstrategy(\"Still in string\")'\nindicator(\"Actual\")",
                Some("indicator"),
            ),
            (
                "    strategy(\"Indented\")\n// indicator(\"Comment\")",
                None,
            ),
            ("head = \"unterminated\nindicator(\"quoted text\")", None),
        ] {
            assert_eq!(declared_script_kind(source), expected, "{source:?}");
        }
    }

    #[test]
    fn legacy_migrates_once_and_builtin_updates_survive_reopen() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("scripts.sqlite3");
        let preset = entry("preset");
        let original = [workspace("b"), workspace("a")];
        let reusable = [entry("local:a"), entry("local:b")];
        let mut store = ScriptStore::open(&path).unwrap();
        let first = store
            .initialize(
                std::slice::from_ref(&preset),
                Some(&original),
                Some(&reusable),
            )
            .unwrap();
        assert_eq!(first.workspace, original);
        assert_eq!(first.entries.len(), 3);
        assert!(first.entries[0].builtin);
        drop(store);

        let mut store = ScriptStore::open(&path).unwrap();
        let mut new_preset = preset;
        new_preset.name = "更新的内置指标".into();
        let second = store
            .initialize(
                std::slice::from_ref(&new_preset),
                Some(&[workspace("obsolete")]),
                Some(&[entry("local:obsolete")]),
            )
            .unwrap();
        assert_eq!(second.workspace, original);
        assert_eq!(second.entries.len(), 3);
        assert_eq!(second.entries[0].name, new_preset.name);
        assert_eq!(&second.entries[1..], &reusable);
        assert_eq!(second.workspace[0].origin_id.as_deref(), Some("local:b"));
    }

    #[test]
    fn no_legacy_and_empty_workspace_have_distinct_migration_state() {
        let mut store = ScriptStore::open(Path::new(":memory:")).unwrap();
        let fresh = store.initialize(&[], None, None).unwrap();
        assert!(fresh.workspace.is_empty() && fresh.entries.is_empty());
        let migrated = store
            .initialize(&[], Some(&[workspace("migrated")]), Some(&[]))
            .unwrap();
        assert_eq!(migrated.workspace.len(), 1);
        store.save_workspace(&[], &[]).unwrap();
        assert!(store
            .initialize(&[], Some(&[workspace("obsolete")]), Some(&[]))
            .unwrap()
            .workspace
            .is_empty());

        let mut new_store = ScriptStore::open(Path::new(":memory:")).unwrap();
        new_store.initialize(&[], Some(&[]), Some(&[])).unwrap();
        assert!(new_store
            .initialize(&[], Some(&[workspace("obsolete")]), Some(&[]))
            .unwrap()
            .workspace
            .is_empty());
    }

    #[test]
    fn membership_and_reusable_source_update_together_or_roll_back() {
        let mut store = ScriptStore::open(Path::new(":memory:")).unwrap();
        let original = workspace("member");
        let library = entry("local:member");
        store
            .save_workspace(
                std::slice::from_ref(&original),
                std::slice::from_ref(&library),
            )
            .unwrap();

        let mut invalid = original.clone();
        invalid
            .inputs
            .get_or_insert_default()
            .insert("__proto__".into(), PineInput::Boolean(false));
        let mut renamed = library.clone();
        renamed.name = "更新的自编指标".into();
        assert!(store
            .save_workspace(&[invalid], std::slice::from_ref(&renamed))
            .is_err());
        let after_failure = read_snapshot(&store.db).unwrap();
        assert_eq!(after_failure.workspace, vec![original.clone()]);
        assert_eq!(after_failure.entries, vec![library]);

        let mut changed = original;
        changed.name = renamed.name.clone();
        changed.visible = true;
        store
            .save_workspace(
                std::slice::from_ref(&changed),
                std::slice::from_ref(&renamed),
            )
            .unwrap();
        let saved = read_snapshot(&store.db).unwrap();
        assert_eq!(saved.workspace, vec![changed]);
        assert_eq!(saved.entries, vec![renamed.clone()]);
        store.save_workspace(&[], &[]).unwrap();
        assert_eq!(read_snapshot(&store.db).unwrap().entries, vec![renamed]);
    }

    #[test]
    fn pending_entry_requires_canonical_source_url_and_can_be_completed() {
        let mut store = ScriptStore::open(Path::new(":memory:")).unwrap();
        let mut pending = entry("tradingview:gUXnDioT");
        pending.source.clear();
        pending.kind = None;
        assert!(store.save_entry(pending.clone()).is_err());
        for unsafe_url in [
            "http://www.tradingview.com/script/gUXnDioT/",
            "https://www.tradingview.com.example.com/script/gUXnDioT/",
            "https://www.tradingview.com/script/gUXnDioT/?tracking=example",
            "https://www.tradingview.com/script/gUXnDioT/extra/",
            "https://www.tradingview.com/script/gUXnDioT-%2e%2e/",
            "https://www.tradingview.com:443/script/gUXnDioT/",
        ] {
            pending.source_url = Some(unsafe_url.into());
            assert!(store.save_entry(pending.clone()).is_err());
        }
        pending.source_url = Some("https://www.tradingview.com/script/gUXnDioT/".into());
        pending.kind = Some("indicator".into());
        pending.author = Some("Fixture".into());
        assert_eq!(store.save_entry(pending.clone()).unwrap(), pending);

        let mut retry = pending.clone();
        retry.author = None;
        retry.kind = None;
        assert_eq!(store.save_entry(retry.clone()).unwrap(), pending);

        let mut ready = pending;
        ready.source = entry("fixture").source;
        retry.source = ready.source.clone();
        retry.kind = Some("indicator".into());
        assert_eq!(store.save_entry(retry).unwrap(), ready);
        assert_eq!(store.save_entry(ready.clone()).unwrap(), ready);
        let mut copy = ready.clone();
        copy.id = "local:copy".into();
        store.save_entry(copy).unwrap();
        let snapshot = read_snapshot(&store.db).unwrap();
        assert_eq!(snapshot.entries.len(), 2);
        assert!(snapshot.entries.contains(&ready));
        assert!(snapshot.workspace.is_empty());
    }

    #[test]
    fn classified_bookmarks_and_completed_sources_survive_restart() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("scripts.sqlite3");
        let examples = [
            (
                "Pane0001",
                "indicator",
                "indicator(\"Example\")\r\nplot(close)",
            ),
            (
                "Strat001",
                "strategy",
                "strategy(\"Example\")\r\nplot(close)",
            ),
        ];
        let mut store = ScriptStore::open(&path).unwrap();
        let bookmarks = examples.map(|(publication, kind, _)| {
            let mut bookmark = entry(&format!("tv:{publication}"));
            bookmark.source.clear();
            bookmark.kind = Some(kind.into());
            bookmark.source_url = Some(format!("{TRADINGVIEW_SCRIPT_PREFIX}{publication}/"));
            assert_eq!(store.save_entry(bookmark.clone()).unwrap(), bookmark);
            bookmark
        });
        drop(store);

        let mut store = ScriptStore::open(&path).unwrap();
        let completed: Vec<_> = bookmarks
            .into_iter()
            .zip(examples)
            .map(|(bookmark, (_, kind, source))| {
                assert_eq!(
                    read_entry(&store.db, &bookmark.id).unwrap(),
                    Some(bookmark.clone())
                );
                let mut uncategorized = bookmark.clone();
                uncategorized.kind = None;
                assert_eq!(store.save_entry(uncategorized).unwrap(), bookmark);

                let mut script = bookmark.clone();
                script.source = format!("//@version=6\r\n{source}\r\n");
                assert_eq!(store.save_entry(script.clone()).unwrap(), script);
                let mut stale = bookmark;
                stale.kind = Some(
                    if kind == "strategy" {
                        "indicator"
                    } else {
                        "strategy"
                    }
                    .into(),
                );
                assert_eq!(store.save_entry(stale).unwrap(), script);
                script
            })
            .collect();
        drop(store);

        let store = ScriptStore::open(&path).unwrap();
        let snapshot = read_snapshot(&store.db).unwrap();
        assert_eq!(snapshot.entries, completed);
        assert!(snapshot.workspace.is_empty());
    }

    #[test]
    fn builtin_provenance_cannot_be_set_or_replaced_by_user_save() {
        let mut store = ScriptStore::open(Path::new(":memory:")).unwrap();
        let preset = entry("preset");
        store
            .initialize(std::slice::from_ref(&preset), None, None)
            .unwrap();
        let mut edited = preset.clone();
        edited.name = "User edit".into();
        assert!(store.save_entry(edited).is_err());
        let mut mislabeled = entry("local:attempt");
        mislabeled.builtin = true;
        assert!(store.save_entry(mislabeled).is_err());
        let snapshot = read_snapshot(&store.db).unwrap();
        assert_eq!(snapshot.entries.len(), 1);
        assert_eq!(snapshot.entries[0].name, preset.name);
        assert!(snapshot.entries[0].builtin);
    }

    #[test]
    fn detached_legacy_rows_recover_without_overwriting_saved_library_or_workspace() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("scripts.sqlite3");
        let mut store = ScriptStore::open(&path).unwrap();
        let native = workspace("selected");
        let mut saved = entry("tv:gUXnDioT");
        saved.source_url = Some("https://www.tradingview.com/script/gUXnDioT/".into());
        saved.author = Some("Open Author".into());
        store
            .save_workspace(std::slice::from_ref(&native), std::slice::from_ref(&saved))
            .unwrap();
        // A missing migration payload does not mark the source library as imported.
        let first = store
            .initialize(&[], Some(&[workspace("old")]), None)
            .unwrap();
        assert_eq!(first.workspace, vec![native.clone()]);
        assert_eq!(first.entries, vec![saved.clone()]);
        drop(store);

        let mut store = ScriptStore::open(&path).unwrap();
        let mut stale = saved.clone();
        stale.source = "// Earlier version".into();
        stale.author = Some("Old Details".into());
        let detached = entry("local:detached");
        let mut pending = entry("tv:abCD1234");
        pending.source.clear();
        pending.kind = None;
        pending.source_url = Some("https://www.tradingview.com/script/abCD1234/".into());
        let invalid = entry("preset:forged");
        let migrated = store
            .initialize(
                &[],
                Some(&[workspace("old")]),
                Some(&[stale, detached.clone(), pending.clone(), invalid]),
            )
            .unwrap();
        assert_eq!(migrated.workspace, vec![native.clone()]);
        assert_eq!(migrated.entries.len(), 3);
        for expected in [detached, pending, saved] {
            assert!(migrated.entries.contains(&expected));
        }
        drop(store);
        let mut store = ScriptStore::open(&path).unwrap();
        let reopened = store
            .initialize(&[], Some(&[]), Some(&[entry("local:stale")]))
            .unwrap();
        assert_eq!(reopened.workspace, vec![native]);
        assert_eq!(reopened.entries, migrated.entries);
    }

    #[test]
    fn migration_recovers_same_publication_bookmarks_without_replacing_library_or_chart_state() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("scripts.sqlite3");
        let mut store = ScriptStore::open(&path).unwrap();
        let indicator = entry("local:indicator");
        let indicator_chart = workspace("indicator");
        store
            .initialize(
                &[],
                Some(&[indicator_chart.clone()]),
                Some(&[indicator.clone()]),
            )
            .unwrap();

        let mut bookmark = entry("tv:Fixture1");
        bookmark.source.clear();
        bookmark.kind = None;
        bookmark.name = "保留的书签名称".into();
        bookmark.source_url = Some("https://www.tradingview.com/script/Fixture1-Saved/".into());
        bookmark.author = Some("Saved author".into());
        store.save_entry(bookmark.clone()).unwrap();
        let mut unrelated = bookmark.clone();
        unrelated.id = "legacy:ambiguous".into();
        store.save_entry(unrelated.clone()).unwrap();
        drop(store);

        let mut legacy = bookmark.clone();
        legacy.source =
            "//@version=6\r\nstrategy(\"Fixture\")\r\nstrategy.entry(\"Long\", strategy.long)"
                .into();
        legacy.kind = Some("strategy".into());
        legacy.name = "过期的标题".into();
        legacy.source_url = Some("https://www.tradingview.com/script/Fixture1-Older/".into());
        legacy.author = Some("Legacy author".into());
        legacy.license = Some("MPL-2.0".into());
        let mut mismatched = legacy.clone();
        mismatched.id = unrelated.id.clone();
        mismatched.source_url = Some("https://www.tradingview.com/script/Fixture2-Other/".into());

        let mut store = ScriptStore::open(&path).unwrap();
        let snapshot = store
            .initialize(
                &[],
                Some(&[workspace("obsolete")]),
                Some(&[legacy.clone(), mismatched, entry("local:obsolete")]),
            )
            .unwrap();
        assert_eq!(snapshot.workspace, [indicator_chart.clone()]);
        let mut expected = bookmark;
        expected.kind = legacy.kind;
        expected.source = legacy.source;
        expected.license = legacy.license;
        assert_eq!(snapshot.entries.len(), 3);
        for entry in [&indicator, &unrelated, &expected] {
            assert!(snapshot.entries.contains(entry));
        }

        let mut strategy_chart = workspace("imported");
        strategy_chart.origin_id = Some(expected.id.clone());
        strategy_chart.source = expected.source.clone();
        strategy_chart.kind = expected.kind.clone();
        let charts = [indicator_chart, strategy_chart];
        store.save_workspace(&charts, &[]).unwrap();
        drop(store);

        let mut store = ScriptStore::open(&path).unwrap();
        let saved = store.initialize(&[], Some(&[]), None).unwrap();
        assert_eq!(saved.workspace, charts);
        assert_eq!(saved.entries, snapshot.entries);
    }

    #[test]
    fn schema_upgrade_adopts_existing_rows_and_rejects_an_unknown_version() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("scripts.sqlite3");
        let old = Connection::open(&path).unwrap();
        old.execute_batch(SCHEMA).unwrap();
        old.execute_batch("DROP TABLE legacy_library_imported")
            .unwrap();
        write_entries(&old, &[entry("local:old-entry")], false).unwrap();
        replace_workspace(&old, &[workspace("old-charts")]).unwrap();
        old.execute_batch("DELETE FROM workspace_initialized; ALTER TABLE script_library DROP COLUMN source_access")
            .unwrap();
        assert_eq!(schema_version(&old).unwrap(), 0);
        drop(old);

        let mut store = ScriptStore::open(&path).unwrap();
        assert_eq!(schema_version(&store.db).unwrap(), SCHEMA_VERSION);
        let snapshot = store
            .initialize(&[], Some(&[workspace("obsolete")]), Some(&[]))
            .unwrap();
        assert_eq!(snapshot.workspace, [workspace("old-charts")]);
        assert_eq!(snapshot.entries, [entry("local:old-entry")]);

        store
            .db
            .pragma_update(None, "user_version", SCHEMA_VERSION + 1)
            .unwrap();
        drop(store);
        assert!(ScriptStore::open(&path).is_err());
        let db = Connection::open(&path).unwrap();
        assert_eq!(
            db.pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))
                .unwrap(),
            SCHEMA_VERSION + 1
        );
        assert_eq!(read_snapshot(&db).unwrap().entries, snapshot.entries);
    }

    #[test]
    fn upgrades_version_one_and_round_trips_plot_styles_without_touching_source() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("scripts.sqlite3");
        let old = Connection::open(&path).unwrap();
        old.execute_batch(SCHEMA).unwrap();
        let original = workspace("styled");
        replace_workspace(&old, &[original.clone()]).unwrap();
        old.execute_batch("ALTER TABLE workspace_script DROP COLUMN plot_styles; ALTER TABLE script_library DROP COLUMN source_access")
            .unwrap();
        old.pragma_update(None, "user_version", 1).unwrap();
        drop(old);

        let mut store = ScriptStore::open(&path).unwrap();
        assert_eq!(schema_version(&store.db).unwrap(), SCHEMA_VERSION);
        assert_eq!(
            read_snapshot(&store.db).unwrap().workspace,
            [original.clone()]
        );
        let mut styled = original.clone();
        styled.plot_styles = Some(BTreeMap::from([(
            "Signal".into(),
            PlotStyle {
                visible: Some(false),
                width: Some(4),
            },
        )]));
        store.save_workspace(&[styled.clone()], &[]).unwrap();
        let mut invalid = styled.clone();
        invalid
            .plot_styles
            .as_mut()
            .unwrap()
            .get_mut("Signal")
            .unwrap()
            .width = Some(5);
        assert!(store.save_workspace(&[invalid], &[]).is_err());
        drop(store);

        let store = ScriptStore::open(&path).unwrap();
        assert_eq!(read_snapshot(&store.db).unwrap().workspace, [styled]);
        store
            .db
            .execute(
                "UPDATE workspace_script SET plot_styles = 'invalid-json'",
                [],
            )
            .unwrap();
        assert_eq!(read_snapshot(&store.db).unwrap().workspace, [original]);
    }

    #[test]
    fn version_two_bookmarks_keep_observed_access_until_source_is_saved() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("scripts.sqlite3");
        let mut pending = entry("tv:Access42");
        pending.name = "待查来源的链接".into();
        pending.source.clear();
        pending.kind = None;
        pending.source_url = Some(format!("{TRADINGVIEW_SCRIPT_PREFIX}Access42/"));
        let existing_indicator = entry("local:existing-indicator");
        let chart = workspace("existing-chart");
        let old = Connection::open(&path).unwrap();
        old.execute_batch(SCHEMA).unwrap();
        write_entries(&old, &[pending.clone(), existing_indicator.clone()], false).unwrap();
        replace_workspace(&old, std::slice::from_ref(&chart)).unwrap();
        old.execute_batch("ALTER TABLE script_library DROP COLUMN source_access")
            .unwrap();
        old.pragma_update(None, "user_version", 2).unwrap();
        drop(old);

        let mut store = ScriptStore::open(&path).unwrap();
        assert_eq!(schema_version(&store.db).unwrap(), SCHEMA_VERSION);
        let loaded = read_entry(&store.db, &pending.id).unwrap().unwrap();
        assert_eq!(loaded, pending);
        assert!(serde_json::to_value(&loaded)
            .unwrap()
            .get("sourceAccess")
            .is_none());
        let mut known = pending.clone();
        known.name = "Known public strategy".into();
        known.kind = Some("strategy".into());
        known.author = Some("Publisher".into());
        known.source_access = Some("unavailable".into());
        assert_eq!(store.save_entry(known.clone()).unwrap(), known);
        drop(store);

        let mut store = ScriptStore::open(&path).unwrap();
        let snapshot = read_snapshot(&store.db).unwrap();
        assert!(snapshot.entries.contains(&known));
        assert!(snapshot.entries.contains(&existing_indicator));
        assert_eq!(snapshot.workspace, [chart]);
        assert_eq!(
            serde_json::to_value(&known).unwrap()["sourceAccess"],
            "unavailable"
        );
        assert_eq!(store.save_entry(pending).unwrap(), known);
        let mut ready = known.clone();
        ready.source = "//@version=6\r\nstrategy(\"Verified\")\r\n".into();
        assert!(store.save_entry(ready.clone()).is_err());
        ready.source_access = None;
        assert_eq!(store.save_entry(ready.clone()).unwrap(), ready);
        assert_eq!(store.save_entry(known).unwrap(), ready);
        assert!(store
            .db
            .execute(
                "UPDATE script_library SET source_access = 'unavailable' WHERE id = ?1",
                [&ready.id],
            )
            .is_err());
    }

    #[test]
    fn legacy_access_enriches_an_existing_link_without_losing_local_name() {
        let mut store = ScriptStore::open(Path::new(":memory:")).unwrap();
        let mut pending = entry("tv:Closed42");
        pending.source.clear();
        pending.kind = None;
        pending.name = "Local name".into();
        pending.source_url = Some(format!("{TRADINGVIEW_SCRIPT_PREFIX}Closed42/"));
        store.save_entry(pending.clone()).unwrap();
        store.initialize(&[], None, Some(&[])).unwrap();

        let mut known = pending.clone();
        known.source_access = Some("unavailable".into());
        known.name = "Publisher name".into();
        known.author = Some("Publisher".into());
        known.kind = Some("strategy".into());
        let snapshot = store.initialize(&[], None, Some(&[known.clone()])).unwrap();
        known.name = pending.name;
        assert_eq!(snapshot.entries, [known]);
    }

    #[test]
    fn favorites_survive_upgrade_and_reopen_without_editing_scripts() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("scripts.sqlite3");
        let mut preset = entry("favorite-preset");
        preset.builtin = true;
        let mut bookmark = entry("tv:Closed42");
        bookmark.kind = Some("strategy".into());
        bookmark.source.clear();
        bookmark.source_url = Some(format!("{TRADINGVIEW_SCRIPT_PREFIX}Closed42/"));
        bookmark.source_access = Some("unavailable".into());
        let chart = workspace("existing-study");
        let old = Connection::open(&path).unwrap();
        old.execute_batch(SCHEMA).unwrap();
        old.execute_batch("DROP TABLE script_favorite").unwrap();
        old.pragma_update(None, "user_version", 3).unwrap();
        write_entries(&old, std::slice::from_ref(&preset), true).unwrap();
        write_entries(&old, std::slice::from_ref(&bookmark), false).unwrap();
        replace_workspace(&old, std::slice::from_ref(&chart)).unwrap();
        drop(old);

        let mut store = ScriptStore::open(&path).unwrap();
        assert_eq!(schema_version(&store.db).unwrap(), SCHEMA_VERSION);
        let original = read_snapshot(&store.db).unwrap();
        assert!(original.favorite_ids.is_empty());
        for id in [&preset.id, &bookmark.id] {
            store.set_favorite(id, true).unwrap();
            store.set_favorite(id, true).unwrap();
        }
        drop(store);

        let mut store = ScriptStore::open(&path).unwrap();
        let saved = read_snapshot(&store.db).unwrap();
        assert_eq!(saved.workspace, [chart]);
        assert_eq!(saved.workspace, original.workspace);
        assert_eq!(saved.entries, [preset.clone(), bookmark.clone()]);
        assert_eq!(saved.entries, original.entries);
        assert_eq!(
            serde_json::to_value(&saved).unwrap()["favoriteIds"],
            serde_json::json!([preset.id, bookmark.id])
        );
        store.set_favorite(&preset.id, false).unwrap();
        store.set_favorite(&preset.id, false).unwrap();
        assert_eq!(
            read_snapshot(&store.db).unwrap().favorite_ids,
            [bookmark.id]
        );
    }

    #[test]
    fn favorites_reject_unknown_scripts_and_follow_library_identity() {
        let mut store = ScriptStore::open(Path::new(":memory:")).unwrap();
        assert!(store.set_favorite("local:missing", true).is_err());
        assert!(store.set_favorite("local:missing", false).is_err());
        assert!(store.set_favorite(" invalid ", true).is_err());
        let mut local = entry("local:favorite");
        store.save_entry(local.clone()).unwrap();
        store.set_favorite(&local.id, true).unwrap();
        local.name = "Updated script".into();
        store.save_entry(local.clone()).unwrap();
        assert_eq!(
            read_snapshot(&store.db).unwrap().favorite_ids,
            [local.id.clone()]
        );
        store
            .db
            .execute("DELETE FROM script_library WHERE id = ?1", [&local.id])
            .unwrap();
        assert!(read_snapshot(&store.db).unwrap().favorite_ids.is_empty());
    }

    #[test]
    fn opening_a_library_does_not_require_a_journal_mode_change() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("scripts.sqlite3");
        let mut connection = Connection::open(&path).unwrap();
        connection.execute_batch(SCHEMA).unwrap();
        connection
            .pragma_update(None, "user_version", SCHEMA_VERSION)
            .unwrap();
        let reader = connection.transaction().unwrap();
        assert!(read_snapshot(&reader).unwrap().entries.is_empty());

        let store = ScriptStore::open(&path).unwrap();
        let journal: String = store
            .db
            .pragma_query_value(None, "journal_mode", |row| row.get(0))
            .unwrap();
        assert_eq!(journal, "delete");
        reader.commit().unwrap();
    }

    #[test]
    fn stale_pending_entry_and_mismatched_publication_cannot_replace_a_script() {
        let mut store = ScriptStore::open(Path::new(":memory:")).unwrap();
        let mut ready = entry("tv:gUXnDioT");
        ready.source_url = Some("https://www.tradingview.com/script/gUXnDioT/".into());
        store.save_entry(ready.clone()).unwrap();
        let mut stale = ready.clone();
        stale.kind = None;
        stale.source.clear();
        assert_eq!(store.save_entry(stale).unwrap(), ready);
        let mut different = ready.clone();
        different.source.push_str("\nplot(open)");
        assert!(store.save_entry(different.clone()).is_err());
        different.id = "local:variant".into();
        assert_eq!(store.save_entry(different.clone()).unwrap(), different);
        let mut mismatched = ready.clone();
        mismatched.source_url = Some("https://www.tradingview.com/script/abCD1234/".into());
        assert!(store.save_entry(mismatched).is_err());
        let snapshot = read_snapshot(&store.db).unwrap();
        assert_eq!(snapshot.entries.len(), 2);
        assert!(snapshot.entries.contains(&ready));
        assert!(snapshot.entries.contains(&different));
    }

    #[test]
    fn concurrent_publication_retries_preserve_source_favorite_and_chart_attachment() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("scripts.sqlite3");
        let mut published = entry("tv:Release8");
        published.source_url = Some(format!("{TRADINGVIEW_SCRIPT_PREFIX}Release8/"));
        published.source = "//@version=6\r\nstrategy(\"Original release\")\r\n".into();
        published.kind = Some("strategy".into());
        published.author = Some("Fixture author".into());

        let mut attached = workspace("attached-release");
        attached.kind = published.kind.clone();
        attached.source = published.source.clone();
        attached.origin_id = Some(published.id.clone());
        let mut original_store = ScriptStore::open(&path).unwrap();
        original_store
            .save_workspace(
                std::slice::from_ref(&attached),
                std::slice::from_ref(&published),
            )
            .unwrap();
        original_store.set_favorite(&published.id, true).unwrap();
        drop(original_store);

        let mut changed = published.clone();
        changed.source.push_str("plot(close)\n");
        let mut variant = changed.clone();
        variant.id = "local:variant".into();
        let mut bookmark = published.clone();
        bookmark.name = "TradingView Release8".into();
        bookmark.source.clear();
        bookmark.kind = None;
        bookmark.author = None;

        let start = std::sync::Barrier::new(3);
        std::thread::scope(|scope| {
            let identical = scope.spawn(|| {
                start.wait();
                let mut store = ScriptStore::open(&path).unwrap();
                store.save_entry(published.clone()).unwrap()
            });
            let stale_bookmark = scope.spawn(|| {
                start.wait();
                let mut store = ScriptStore::open(&path).unwrap();
                store.save_entry(bookmark).unwrap()
            });
            let changed_release = scope.spawn(|| {
                start.wait();
                let mut store = ScriptStore::open(&path).unwrap();
                assert_eq!(
                    store.save_entry(changed).unwrap_err(),
                    "此发布已入库，请将不同的源码另存为本地脚本"
                );
                store.save_entry(variant.clone()).unwrap()
            });
            assert_eq!(identical.join().unwrap(), published);
            assert_eq!(stale_bookmark.join().unwrap(), published);
            assert_eq!(changed_release.join().unwrap(), variant);
        });

        let reopened = ScriptStore::open(&path).unwrap();
        let snapshot = read_snapshot(&reopened.db).unwrap();
        assert_eq!(snapshot.workspace, vec![attached]);
        assert_eq!(snapshot.favorite_ids, vec![published.id.clone()]);
        assert_eq!(snapshot.entries.len(), 2);
        assert!(snapshot.entries.contains(&published));
        assert!(snapshot.entries.contains(&variant));
    }

    #[test]
    fn shipped_presets_can_grow_with_a_full_user_library() {
        let mut store = ScriptStore::open(Path::new(":memory:")).unwrap();
        let initial_preset = entry("preset:initial");
        store
            .initialize(&[initial_preset.clone()], None, None)
            .unwrap();
        let entries: Vec<_> = (0..MAX_LIBRARY_ENTRIES)
            .map(|index| entry(&format!("local:{index}")))
            .collect();
        store.save_workspace(&[], &entries).unwrap();
        assert!(store.save_entry(entry("local:overflow")).is_err());

        let expanded = store
            .initialize(&[initial_preset, entry("preset:new")], None, Some(&[]))
            .unwrap();
        assert_eq!(expanded.entries.len(), MAX_LIBRARY_ENTRIES + 2);
        assert_eq!(user_entry_count(&store.db).unwrap(), MAX_LIBRARY_ENTRIES);
    }

    #[test]
    fn bad_legacy_parameters_preserve_sources_and_valid_overrides() {
        let mut store = ScriptStore::open(Path::new(":memory:")).unwrap();
        let valid = workspace("keep");
        let recovered = workspace("recover");
        let mut invalid = recovered.clone();
        invalid
            .inputs
            .as_mut()
            .unwrap()
            .insert("bad_key".into(), PineInput::Boolean(false));
        let migrated = store
            .initialize(&[], Some(&[invalid, valid.clone()]), None)
            .unwrap();
        assert_eq!(migrated.workspace, [recovered.clone(), valid.clone()]);

        store
            .db
            .execute(
                "UPDATE workspace_script SET inputs = 'invalid-json' WHERE id = 'keep'",
                [],
            )
            .unwrap();
        let mut expected = valid;
        expected.inputs = None;
        assert_eq!(
            read_snapshot(&store.db).unwrap().workspace,
            [recovered, expected]
        );
        let raw: String = store
            .db
            .query_row(
                "SELECT inputs FROM workspace_script WHERE id = 'keep'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(raw, "invalid-json");
    }
}
