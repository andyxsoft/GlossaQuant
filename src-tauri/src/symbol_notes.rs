use std::{fs, path::Path, time::Duration};

use rusqlite::{params, Connection, OptionalExtension, Row, TransactionBehavior};
use serde::{Deserialize, Serialize};
use tauri::{async_runtime, AppHandle};
use time::OffsetDateTime;

use crate::market::symbols::market_symbol;

const INVALID: &str = "invalidNote";
const CONFLICT: &str = "noteConflict";
const STORAGE: &str = "noteStorageError";
const MAX_TITLE: usize = 120;
const MAX_BODY: usize = 20_000;
const MAX_VERSION: i64 = 9_007_199_254_740_991;
const SCHEMA_VERSION: i64 = 1;
const COLUMNS: &str = "id, symbol, title, body, created_at, updated_at, version";
const SCHEMA: &str = "
    CREATE TABLE symbol_note (
        id TEXT PRIMARY KEY NOT NULL,
        symbol TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL CHECK (updated_at >= created_at),
        version INTEGER NOT NULL CHECK (version >= 1)
    ) STRICT;
    CREATE INDEX symbol_note_scope ON symbol_note (symbol, updated_at DESC, id);
    CREATE INDEX symbol_note_recent ON symbol_note (updated_at DESC, id);
";

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SymbolNote {
    id: String,
    symbol: String,
    title: String,
    body: String,
    created_at: i64,
    updated_at: i64,
    version: i64,
}

impl SymbolNote {
    fn from_row(row: &Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: row.get(0)?,
            symbol: row.get(1)?,
            title: row.get(2)?,
            body: row.get(3)?,
            created_at: row.get(4)?,
            updated_at: row.get(5)?,
            version: row.get(6)?,
        })
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SymbolNoteInput {
    id: String,
    symbol: String,
    title: String,
    body: String,
    version: Option<i64>,
}

impl SymbolNoteInput {
    fn validate(mut self) -> Result<Self, &'static str> {
        if !valid_id(&self.id)
            || self.version.is_some_and(|version| !valid_version(version))
            || !valid_text(&self.title, MAX_TITLE)
            || !valid_text(&self.body, MAX_BODY)
            || (self.title.trim().is_empty() && self.body.trim().is_empty())
        {
            return Err(INVALID);
        }
        self.symbol = canonical_symbol(&self.symbol)?;
        Ok(self)
    }
}

fn canonical_symbol(symbol: &str) -> Result<String, &'static str> {
    market_symbol(symbol).map_err(|_| INVALID)
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 80
        && id.bytes().any(|byte| byte.is_ascii_alphanumeric())
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

fn valid_version(version: i64) -> bool {
    (1..=MAX_VERSION).contains(&version)
}

fn valid_text(value: &str, max: usize) -> bool {
    !value.contains('\0') && value.encode_utf16().count() <= max
}

fn storage_error(_: rusqlite::Error) -> &'static str {
    STORAGE
}

fn validate_schema_version(db: &Connection) -> Result<i64, &'static str> {
    let version = db
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(storage_error)?;
    if version == 0 || version == SCHEMA_VERSION {
        Ok(version)
    } else {
        Err(STORAGE)
    }
}

struct SymbolNoteStore {
    db: Connection,
}

impl SymbolNoteStore {
    fn open(path: &Path) -> Result<Self, &'static str> {
        let mut db = Connection::open(path).map_err(storage_error)?;
        db.busy_timeout(Duration::from_secs(4))
            .map_err(storage_error)?;
        if validate_schema_version(&db)? == 0 {
            let transaction = db
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(storage_error)?;
            if validate_schema_version(&transaction)? == 0 {
                transaction.execute_batch(SCHEMA).map_err(storage_error)?;
                transaction
                    .pragma_update(None, "user_version", SCHEMA_VERSION)
                    .map_err(storage_error)?;
            }
            transaction.commit().map_err(storage_error)?;
        }
        Ok(Self { db })
    }

    fn list(&self, symbol: Option<&str>) -> Result<Vec<SymbolNote>, &'static str> {
        let (filter, args) = match symbol {
            Some(symbol) => ("WHERE symbol=?1", vec![canonical_symbol(symbol)?]),
            None => ("", Vec::new()),
        };
        let mut statement = self
            .db
            .prepare(&format!(
                "SELECT {COLUMNS} FROM symbol_note {filter} ORDER BY updated_at DESC, id ASC"
            ))
            .map_err(storage_error)?;
        let rows = statement
            .query_map(rusqlite::params_from_iter(args), SymbolNote::from_row)
            .map_err(storage_error)?;
        rows.collect::<rusqlite::Result<_>>().map_err(storage_error)
    }

    fn symbols(&self) -> Result<Vec<String>, &'static str> {
        let mut statement = self
            .db
            .prepare("SELECT DISTINCT symbol FROM symbol_note ORDER BY symbol")
            .map_err(storage_error)?;
        let rows = statement
            .query_map([], |row| row.get(0))
            .map_err(storage_error)?;
        rows.collect::<rusqlite::Result<_>>().map_err(storage_error)
    }

    fn save(&self, input: SymbolNoteInput, now: i64) -> Result<SymbolNote, &'static str> {
        let input = input.validate()?;
        let saved = match input.version {
            None => self.db.query_row(
                &format!(
                    "INSERT INTO symbol_note ({COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?5, 1)
                     ON CONFLICT(id) DO NOTHING RETURNING {COLUMNS}"
                ),
                params![input.id, input.symbol, input.title, input.body, now],
                SymbolNote::from_row,
            ),
            Some(version) if version < MAX_VERSION => self.db.query_row(
                &format!(
                    "UPDATE symbol_note SET title=?3, body=?4, updated_at=MAX(updated_at + 1, ?5), version=version + 1
                     WHERE id=?1 AND symbol=?2 AND version=?6 RETURNING {COLUMNS}"
                ),
                params![input.id, input.symbol, input.title, input.body, now, version],
                SymbolNote::from_row,
            ),
            Some(_) => return Err(CONFLICT),
        };
        saved.optional().map_err(storage_error)?.ok_or(CONFLICT)
    }

    fn delete(&self, id: &str, version: i64) -> Result<(), &'static str> {
        if !valid_id(id) || !valid_version(version) {
            return Err(INVALID);
        }
        if self
            .db
            .execute(
                "DELETE FROM symbol_note WHERE id=?1 AND version=?2",
                params![id, version],
            )
            .map_err(storage_error)?
            == 0
        {
            return Err(CONFLICT);
        }
        Ok(())
    }
}

async fn with_store<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce(SymbolNoteStore) -> Result<T, &'static str> + Send + 'static,
) -> Result<T, String> {
    async_runtime::spawn_blocking(move || {
        let directory = crate::platform::app_directory(&app).map_err(|_| STORAGE)?;
        fs::create_dir_all(&directory).map_err(|_| STORAGE)?;
        work(SymbolNoteStore::open(
            &directory.join("symbol-notes.sqlite3"),
        )?)
    })
    .await
    .map_err(|_| STORAGE)?
    .map_err(str::to_owned)
}

#[tauri::command]
pub async fn list_symbol_notes(
    app: AppHandle,
    symbol: Option<String>,
) -> Result<Vec<SymbolNote>, String> {
    with_store(app, move |store| store.list(symbol.as_deref())).await
}

#[tauri::command]
pub async fn list_symbol_note_symbols(app: AppHandle) -> Result<Vec<String>, String> {
    with_store(app, |store| store.symbols()).await
}

#[tauri::command]
pub async fn save_symbol_note(app: AppHandle, note: SymbolNoteInput) -> Result<SymbolNote, String> {
    with_store(app, move |store| {
        let now = (OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000) as i64;
        store.save(note, now)
    })
    .await
}

#[tauri::command]
pub async fn delete_symbol_note(app: AppHandle, id: String, version: i64) -> Result<(), String> {
    with_store(app, move |store| store.delete(&id, version)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::{
        sync::{Arc, Barrier},
        thread,
    };

    fn input(id: &str, symbol: &str, version: Option<i64>) -> SymbolNoteInput {
        SymbolNoteInput {
            id: id.to_owned(),
            symbol: symbol.to_owned(),
            title: "  检查成交量  ".into(),
            body: "第一行\r\n\r\n  第二行\n".into(),
            version,
        }
    }

    #[test]
    fn notes_reopen_with_exact_text_canonical_scope_and_deterministic_order() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("notes.sqlite3");
        let store = SymbolNoteStore::open(&path).unwrap();
        let first = store.save(input("b", " 00700.hk ", None), 800).unwrap();
        store.save(input("a", "700.HK", None), 800).unwrap();
        store.save(input("c", "aapl.us", None), 920).unwrap();
        assert_eq!(store.symbols().unwrap(), vec!["700.HK", "AAPL.US"]);
        assert_eq!(
            serde_json::to_value(&first).unwrap(),
            json!({"id":"b", "symbol":"700.HK", "title":"  检查成交量  ",
                "body":"第一行\r\n\r\n  第二行\n", "createdAt":800, "updatedAt":800, "version":1})
        );
        drop(store);

        let store = SymbolNoteStore::open(&path).unwrap();
        let all = store.list(None).unwrap();
        assert_eq!(
            all.iter().map(|note| note.id.as_str()).collect::<Vec<_>>(),
            vec!["c", "a", "b"]
        );
        assert_eq!(store.list(Some("000700.HK")).unwrap(), all[1..]);
        assert!(store.list(Some("MSFT.US")).unwrap().is_empty());
        assert_eq!(store.list(Some("AAPL")).unwrap_err(), INVALID);
        assert_eq!(all[2], first);
        store.delete("a", 1).unwrap();
        assert_eq!(store.symbols().unwrap(), vec!["700.HK", "AAPL.US"]);
        store.delete("b", 1).unwrap();
        assert_eq!(store.symbols().unwrap(), vec!["AAPL.US"]);
    }

    #[test]
    fn validates_js_text_limits_and_allows_title_only_or_body_only_notes() {
        let directory = tempfile::tempdir().unwrap();
        let store = SymbolNoteStore::open(&directory.path().join("notes.sqlite3")).unwrap();
        let mut note = input("a", "AAPL.US", None);
        note.title = "🙂".repeat(MAX_TITLE / 2);
        note.body = "🙂".repeat(MAX_BODY / 2);
        assert!(store.save(note, 1).is_ok());

        let mut note = input("b", "AAPL.US", None);
        note.title = format!("x{}", "🙂".repeat(MAX_TITLE / 2));
        assert_eq!(store.save(note, 2).unwrap_err(), INVALID);
        let mut note = input("b", "AAPL.US", None);
        note.body = format!("x{}", "🙂".repeat(MAX_BODY / 2));
        assert_eq!(store.save(note, 2).unwrap_err(), INVALID);
        let mut note = input("b", "AAPL.US", None);
        note.body.push('\0');
        assert_eq!(store.save(note, 2).unwrap_err(), INVALID);

        let mut note = input("b", "AAPL.US", None);
        note.title = "\r\n \t".into();
        note.body = "\n ".into();
        assert_eq!(store.save(note, 2).unwrap_err(), INVALID);
        let mut title_only = input("b", "AAPL.US", None);
        title_only.body.clear();
        assert!(store.save(title_only, 2).is_ok());
        let mut body_only = input("c", "AAPL.US", None);
        body_only.title.clear();
        assert!(store.save(body_only, 3).is_ok());
        assert_eq!(
            store.save(input("../d", "AAPL.US", None), 4).unwrap_err(),
            INVALID
        );
        assert_eq!(
            store.save(input("d", "AAPL.US", Some(0)), 4).unwrap_err(),
            INVALID
        );
        assert_eq!(store.delete("d", -1).unwrap_err(), INVALID);
    }

    #[test]
    fn independent_connections_allow_one_edit_per_version_and_guard_deletion() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("notes.sqlite3");
        let store = SymbolNoteStore::open(&path).unwrap();
        assert!(store.save(input("a", "AAPL.US", None), 100).is_ok());
        assert_eq!(
            store.save(input("a", "AAPL.US", None), 101).unwrap_err(),
            CONFLICT
        );
        assert_eq!(
            store.save(input("a", "MSFT.US", Some(1)), 101).unwrap_err(),
            CONFLICT
        );
        let starting = Arc::new(Barrier::new(2));
        let workers = ["甲", "乙"].map(|body| {
            let starting = starting.clone();
            let path = path.clone();
            thread::spawn(move || {
                let store = SymbolNoteStore::open(&path).unwrap();
                let mut note = input("a", "AAPL.US", Some(1));
                note.body = body.into();
                starting.wait();
                store.save(note, 99)
            })
        });
        let results = workers.map(|worker| worker.join().unwrap());
        assert_eq!(results.iter().filter(|result| result.is_ok()).count(), 1);
        assert_eq!(
            results
                .iter()
                .filter_map(|result| result.as_ref().err())
                .copied()
                .collect::<Vec<_>>(),
            vec![CONFLICT]
        );
        let saved = results.into_iter().find_map(Result::ok).unwrap();
        assert_eq!(
            (saved.created_at, saved.updated_at, saved.version),
            (100, 101, 2)
        );
        assert_eq!(store.delete("a", 1).unwrap_err(), CONFLICT);
        assert_eq!(store.list(None).unwrap(), vec![saved]);
        store.delete("a", 2).unwrap();
        assert_eq!(store.delete("a", 2).unwrap_err(), CONFLICT);
        assert_eq!(
            store.save(input("a", "AAPL.US", Some(2)), 101).unwrap_err(),
            CONFLICT
        );
        assert!(store.symbols().unwrap().is_empty());
    }

    #[test]
    fn parallel_first_use_creates_the_schema_once() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("notes.sqlite3");
        let starting = Arc::new(Barrier::new(3));
        let workers = ["a", "b", "c"].map(|id| {
            let path = path.clone();
            let starting = starting.clone();
            thread::spawn(move || {
                starting.wait();
                SymbolNoteStore::open(&path)
                    .unwrap()
                    .save(input(id, "AAPL.US", None), 1)
                    .unwrap();
            })
        });
        workers
            .into_iter()
            .for_each(|worker| worker.join().unwrap());
        let store = SymbolNoteStore::open(&path).unwrap();
        assert_eq!(store.list(None).unwrap().len(), 3);
        assert_eq!(validate_schema_version(&store.db).unwrap(), SCHEMA_VERSION);
    }
}
