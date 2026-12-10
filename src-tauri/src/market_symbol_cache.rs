use std::{path::Path, time::Duration};

use rusqlite::{params, Connection, OpenFlags};

use super::{catalog_symbol, market_symbol, parse_market, Market, MarketSymbol};

const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS symbol_catalog (
        market TEXT PRIMARY KEY CHECK(market IN ('US', 'HK', 'CN', 'SG')),
        fetched_at INTEGER NOT NULL,
        complete INTEGER NOT NULL CHECK(complete IN (0, 1)),
        items TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS symbol_static_info (
        symbol TEXT PRIMARY KEY,
        fetched_at INTEGER NOT NULL,
        item TEXT NOT NULL
    );";

#[derive(Default)]
pub(super) struct StoredSymbols {
    pub(super) catalogs: Vec<StoredCatalog>,
    pub(super) exact: Vec<(MarketSymbol, i64)>,
}

pub(super) struct StoredCatalog {
    pub(super) market: Market,
    pub(super) fetched_at: i64,
    pub(super) complete: bool,
    pub(super) items: Vec<MarketSymbol>,
}

fn write_connection(path: &Path) -> rusqlite::Result<Connection> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
    }
    let db = Connection::open(path)?;
    db.busy_timeout(Duration::from_secs(2))?;
    db.execute_batch(SCHEMA)?;
    Ok(db)
}

pub(super) fn read(path: &Path) -> StoredSymbols {
    let Ok(db) = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY) else {
        return StoredSymbols::default();
    };
    let _ = db.busy_timeout(Duration::from_secs(2));
    StoredSymbols {
        catalogs: read_catalogs(&db).unwrap_or_default(),
        exact: read_exact(&db).unwrap_or_default(),
    }
}

fn read_catalogs(db: &Connection) -> rusqlite::Result<Vec<StoredCatalog>> {
    let mut stmt = db.prepare("SELECT market, fetched_at, complete, items FROM symbol_catalog")?;
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get(1)?,
            row.get(2)?,
            row.get::<_, String>(3)?,
        ))
    })?;
    Ok(rows
        .filter_map(Result::ok)
        .filter_map(|(market, fetched_at, complete, items)| {
            let market = parse_market(Some(&market)).ok()??;
            let mut items = serde_json::from_str::<Vec<MarketSymbol>>(&items).ok()?;
            items
                .retain(|item| catalog_symbol(&item.symbol, market).as_ref() == Some(&item.symbol));
            (!items.is_empty()).then_some(StoredCatalog {
                market,
                fetched_at,
                complete,
                items,
            })
        })
        .collect())
}

fn read_exact(db: &Connection) -> rusqlite::Result<Vec<(MarketSymbol, i64)>> {
    let mut stmt = db.prepare("SELECT symbol, fetched_at, item FROM symbol_static_info")?;
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get(1)?,
            row.get::<_, String>(2)?,
        ))
    })?;
    Ok(rows
        .filter_map(Result::ok)
        .filter_map(|(symbol, fetched_at, item)| {
            let item = serde_json::from_str::<MarketSymbol>(&item).ok()?;
            (symbol == item.symbol && market_symbol(&symbol).ok().as_ref() == Some(&symbol))
                .then_some((item, fetched_at))
        })
        .collect())
}

pub(super) fn save_catalog(
    path: &Path,
    market: Market,
    fetched_at: i64,
    complete: bool,
    items: &[&MarketSymbol],
) -> rusqlite::Result<()> {
    if items.is_empty() {
        return Ok(());
    }
    let json = serde_json::to_string(items)
        .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
    write_connection(path)?.execute(
        "INSERT INTO symbol_catalog (market, fetched_at, complete, items) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(market) DO UPDATE SET fetched_at = excluded.fetched_at,
             complete = excluded.complete, items = excluded.items
         WHERE excluded.complete >= symbol_catalog.complete AND
             (excluded.complete > symbol_catalog.complete OR excluded.fetched_at >= symbol_catalog.fetched_at)",
        params![market.to_string(), fetched_at, complete, json],
    )?;
    Ok(())
}

pub(super) fn save_exact(
    path: &Path,
    fetched_at: i64,
    items: &[MarketSymbol],
) -> rusqlite::Result<()> {
    if items.is_empty() {
        return Ok(());
    }
    let mut db = write_connection(path)?;
    let tx = db.transaction()?;
    {
        let mut upsert = tx.prepare(
            "INSERT INTO symbol_static_info (symbol, fetched_at, item) VALUES (?1, ?2, ?3)
             ON CONFLICT(symbol) DO UPDATE SET fetched_at = excluded.fetched_at, item = excluded.item
             WHERE excluded.fetched_at >= symbol_static_info.fetched_at",
        )?;
        for item in items {
            let json = serde_json::to_string(item)
                .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
            upsert.execute(params![item.symbol, fetched_at, json])?;
        }
    }
    tx.commit()
}
