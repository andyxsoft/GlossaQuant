use std::{collections::BTreeMap, path::Path, sync::{Mutex, OnceLock}, time::Duration};

use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use tauri::{async_runtime, AppHandle, Emitter};

const DATABASE: &str = "workspace-preferences.sqlite3";
const MARKET_REGION: &str = "native.longbridge-region";
const ERROR: &str = "无法访问本机工作区设置。";
static WRITE_ORDER: Mutex<()> = Mutex::new(());
const MAX_VALUES: usize = 8 * 1024 * 1024;
type Preferences = BTreeMap<String, String>;
type Updates = BTreeMap<String, Option<String>>;

#[derive(Deserialize)]
struct Keys {
    fixed: Vec<String>,
    prefixes: Vec<String>,
    screen: Vec<String>,
}

fn allowed(key: &str) -> bool {
    static ALLOWED: OnceLock<Keys> = OnceLock::new();
    let keys = ALLOWED.get_or_init(|| {
        serde_json::from_str(include_str!("../../src/workspace-preference-keys.json"))
            .expect("workspace preference keys are valid")
    });
    key.len() <= 180
        && key
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-_.:".contains(&byte))
        && (keys.fixed.iter().any(|candidate| candidate == key)
            || keys
                .prefixes
                .iter()
                .any(|prefix| key.starts_with(prefix) && key.len() > prefix.len())
            || key
                .strip_prefix("screen:")
                .and_then(|key| key.split_once(':'))
                .is_some_and(|(screen, key)| {
                    matches!(screen, "2" | "3" | "4")
                        && (key == "initialized"
                            || keys.screen.iter().any(|candidate| candidate == key))
                }))
}

fn open(directory: &Path) -> rusqlite::Result<Connection> {
    let db = Connection::open(directory.join(DATABASE))?;
    db.busy_timeout(Duration::from_secs(3))?;
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS workspace_preferences (name TEXT PRIMARY KEY, value TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS preference_migrations (name TEXT PRIMARY KEY);",
    )?;
    Ok(db)
}

fn load(db: &mut Connection, legacy: Option<Preferences>) -> rusqlite::Result<Preferences> {
    if let Some(legacy) = legacy {
        let transaction = db.transaction()?;
        let adopted = transaction.execute(
            "INSERT OR IGNORE INTO preference_migrations VALUES ('native-webview')",
            [],
        )?;
        if adopted > 0 {
            for (key, value) in legacy {
                transaction.execute(
                    "INSERT OR IGNORE INTO workspace_preferences (name, value) VALUES (?1, ?2)",
                    params![key, value],
                )?;
            }
        }
        transaction.commit()?;
    }
    let mut query = db.prepare("SELECT name, value FROM workspace_preferences WHERE name <> ?1")?;
    let rows = query.query_map([MARKET_REGION], |row| Ok((row.get(0)?, row.get(1)?)))?;
    rows.collect()
}

pub(crate) fn read_market_region(directory: &Path) -> rusqlite::Result<Option<String>> {
    open(directory)?
        .query_row(
            "SELECT value FROM workspace_preferences WHERE name = ?1",
            [MARKET_REGION],
            |row| row.get(0),
        )
        .optional()
}

pub(crate) fn write_market_region(directory: &Path, region: &str) -> rusqlite::Result<()> {
    apply(
        &mut open(directory)?,
        &BTreeMap::from([(MARKET_REGION.into(), Some(region.into()))]),
    )
}

fn apply(db: &mut Connection, updates: &Updates) -> rusqlite::Result<()> {
    let transaction = db.transaction()?;
    for (key, value) in updates {
        match value {
            Some(value) => transaction.execute(
                "INSERT INTO workspace_preferences (name, value) VALUES (?1, ?2)
                 ON CONFLICT(name) DO UPDATE SET value = excluded.value",
                params![key, value],
            )?,
            None => {
                transaction.execute("DELETE FROM workspace_preferences WHERE name = ?1", [key])?
            }
        };
    }
    transaction.commit()
}

#[tauri::command]
pub async fn load_workspace_preferences(
    app: AppHandle,
    legacy: Option<Preferences>,
) -> Result<Preferences, String> {
    let legacy = legacy.filter(|_| !crate::platform::has_custom_workspace(&app));
    if let Some(legacy) = &legacy {
        if legacy.keys().any(|key| !allowed(key))
            || legacy.values().map(String::len).sum::<usize>() > MAX_VALUES
        {
            return Err(ERROR.into());
        }
    }
    let root = crate::platform::app_directory(&app).map_err(|_| ERROR)?;
    async_runtime::spawn_blocking(move || {
        open(&root)
            .and_then(|mut db| load(&mut db, legacy))
            .map_err(|_| ERROR.to_owned())
    })
    .await
    .map_err(|_| ERROR)?
}

const LISTS:&str="local-indicator-workbench.watchlists.v2";

fn compare_lists(db:&mut Connection, expected:Option<&str>, value:&str) -> rusqlite::Result<bool> {
    let tx=db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let current:Option<String>=tx.query_row("SELECT value FROM workspace_preferences WHERE name=?1",
        [LISTS],|row|row.get(0)).optional()?;
    if current.as_deref()!=expected { return Ok(false); }
    tx.execute("INSERT INTO workspace_preferences(name,value) VALUES(?1,?2)
        ON CONFLICT(name) DO UPDATE SET value=excluded.value",params![LISTS,value])?;
    tx.commit()?;
    Ok(true)
}

#[tauri::command]
pub async fn compare_watchlists(app: AppHandle, expected:Option<String>, value:String) -> Result<bool,String> {
    if value.len()>MAX_VALUES || !allowed(LISTS) {return Err(ERROR.into());}
    let root=crate::platform::app_directory(&app).map_err(|_| ERROR)?;
    async_runtime::spawn_blocking(move || {
        let _write=WRITE_ORDER.lock().map_err(|_| ERROR)?;
        let ok=open(&root).and_then(|mut db| compare_lists(&mut db,expected.as_deref(),&value)).map_err(|_|ERROR)?;
        if ok {let _=app.emit("workspace-preferences-changed",BTreeMap::from([(LISTS,Some(value))]));}
        Ok(ok)
    }).await.map_err(|_|ERROR)?
}

#[tauri::command]
pub async fn save_workspace_preferences(app: AppHandle, updates: Updates) -> Result<(), String> {
    if updates.keys().any(|key| !allowed(key))
        || updates.values().flatten().map(String::len).sum::<usize>() > MAX_VALUES
    {
        return Err(ERROR.into());
    }
    let root = crate::platform::app_directory(&app).map_err(|_| ERROR)?;
    async_runtime::spawn_blocking(move || {
        let _write = WRITE_ORDER.lock().map_err(|_| ERROR)?;
        open(&root)
            .and_then(|mut db| apply(&mut db, &updates))
            .map_err(|_| ERROR.to_owned())?;
        let _ = app.emit("workspace-preferences-changed", updates);
        Ok(())
    })
    .await
    .map_err(|_| ERROR)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn old_preferences_merge_once_without_overwriting_newer_browser_values() {
        let root = tempfile::tempdir().unwrap();
        let watchlists = "local-indicator-workbench.watchlists.v2".to_owned();
        let locale = "local-indicator-workbench.locale.v1".to_owned();
        let mut db = open(root.path()).unwrap();
        apply(
            &mut db,
            &BTreeMap::from([(locale.clone(), Some("en".into()))]),
        )
        .unwrap();
        let old = BTreeMap::from([
            (locale.clone(), "zh-CN".into()),
            (watchlists.clone(), "legacy".into()),
        ]);
        let saved = load(&mut db, Some(old.clone())).unwrap();
        assert_eq!(saved[&locale], "en");
        assert_eq!(saved[&watchlists], "legacy");
        apply(&mut db, &BTreeMap::from([(watchlists.clone(), None)])).unwrap();
        drop(db);
        let mut reopened = open(root.path()).unwrap();
        assert!(!load(&mut reopened, Some(old))
            .unwrap()
            .contains_key(&watchlists));
        assert!(!allowed("unrecognized-key"));
    }

    #[test]
    fn longbridge_region_is_saved_separately_from_portable_preferences() {
        let root = tempfile::tempdir().unwrap();
        assert_eq!(read_market_region(root.path()).unwrap(), None);
        write_market_region(root.path(), "mainland").unwrap();
        assert_eq!(read_market_region(root.path()).unwrap().as_deref(), Some("mainland"));
        assert!(!allowed(MARKET_REGION));
        assert!(!load(&mut open(root.path()).unwrap(), None).unwrap().contains_key(MARKET_REGION));
    }
}

#[test]
fn watchlist_compare_rejects_concurrent_changes() {
    let mut db=Connection::open_in_memory().unwrap();
    db.execute_batch("CREATE TABLE workspace_preferences(name TEXT PRIMARY KEY, value TEXT NOT NULL);").unwrap();
    assert!(compare_lists(&mut db,None,"one").unwrap());
    assert!(!compare_lists(&mut db,None,"stale").unwrap());
    assert!(compare_lists(&mut db,Some("one"),"two").unwrap());
    assert!(!compare_lists(&mut db,Some("one"),"lost").unwrap());
    assert_eq!(load(&mut db,None).unwrap()[LISTS],"two");
}
