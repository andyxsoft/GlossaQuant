CREATE TABLE history_series (
    id INTEGER PRIMARY KEY,
    source TEXT NOT NULL CHECK (source IN ('tencent', 'yahoo')),
    kind TEXT NOT NULL CHECK (kind = 'bars'),
    symbol TEXT NOT NULL,
    ticker TEXT NOT NULL,
    period TEXT NOT NULL CHECK (period = '1D'),
    sessions TEXT NOT NULL CHECK (sessions = 'intraday'),
    currency TEXT NOT NULL CHECK (length(currency) = 3),
    price_basis TEXT NOT NULL CHECK (
        (source = 'tencent' AND price_basis = 'unadjusted') OR
        (source = 'yahoo' AND price_basis = 'splitAdjusted')
    ),
    UNIQUE (source, kind, symbol, ticker, period, sessions, currency, price_basis)
) STRICT;
CREATE TABLE history_batch (
    id TEXT PRIMARY KEY CHECK (length(id) = 64),
    series_id INTEGER NOT NULL REFERENCES history_series(id),
    requested_from INTEGER NOT NULL,
    requested_through INTEGER NOT NULL,
    fetched_at INTEGER NOT NULL,
    bars INTEGER NOT NULL CHECK (bars >= 2),
    has_volume INTEGER NOT NULL CHECK (has_volume IN (0, 1)),
    first_time INTEGER NOT NULL,
    last_time INTEGER NOT NULL,
    CHECK (requested_from <= first_time AND first_time < last_time AND last_time <= requested_through)
) STRICT, WITHOUT ROWID;
CREATE INDEX history_batch_series ON history_batch(series_id, fetched_at DESC, id);
CREATE TABLE history_bar (
    batch_id TEXT NOT NULL REFERENCES history_batch(id),
    time INTEGER NOT NULL CHECK (time % 86400 = 0),
    open REAL NOT NULL CHECK (open > 0),
    high REAL NOT NULL CHECK (high >= open AND high >= close),
    low REAL NOT NULL CHECK (low > 0 AND low <= open AND low <= close),
    close REAL NOT NULL CHECK (close > 0),
    volume REAL CHECK (volume >= 0),
    PRIMARY KEY (batch_id, time)
) STRICT, WITHOUT ROWID;
