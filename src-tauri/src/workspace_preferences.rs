use std::{collections::BTreeMap, path::Path, sync::{Mutex, OnceLock}, time::Duration};

use rusqlite::{params, Connection};
use serde::Deserialize;
use tauri::{async_runtime, AppHandle, Emitter};

const DATABASE: &str = "workspace-preferences.sqlite3";
const ERROR: &str = "无法访问本机工作区设置。";
const MAX_VALUES: usize = 8 * 1024 * 1024;
type Preferences = BTreeMap<String, String>;
type Updates = BTreeMap<String, Option<String>>;

#[derive(Deserialize)]
struct Keys {
    fixed: Vec<String>,
    prefixes: Vec<String>,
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
                .any(|prefix| key.starts_with(prefix) && key.len() > prefix.len()))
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
    let mut query = db.prepare("SELECT name, value FROM workspace_preferences")?;
    let rows = query.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
    rows.collect()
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

#[tauri::command]
pub async fn save_workspace_preferences(app: AppHandle, updates: Updates) -> Result<(), String> {
    static WRITE_ORDER: Mutex<()> = Mutex::new(());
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
}
