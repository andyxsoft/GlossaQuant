use std::{
    collections::{HashMap, HashSet},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex as StdMutex,
    },
    time::{Duration, Instant},
};

use longbridge::httpclient::{HttpClient, HttpClientError, Json, Method};
use reqwest::{StatusCode, Url};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{async_runtime, AppHandle, Manager, State};
use time::{format_description::well_known::Rfc3339, OffsetDateTime};
use tokio::{sync::Mutex, time::timeout};

use super::{cached_config, data_directory, symbols::market_symbol, MarketState, REQUEST_TIMEOUT};

const FRESH_FOR: Duration = Duration::from_secs(60);
const RETRY_FOR: Duration = Duration::from_secs(5);
const STALE_FOR: Duration = Duration::from_secs(15 * 60);
const MAX_SYMBOLS: usize = 64;
const MAX_ARTICLES: usize = 60;
const MAX_ID: usize = 64;
const MAX_HEADLINE: usize = 500;
const UNAVAILABLE: &str = "长桥新闻暂不可用，请重试。";
const AUTH_CHANGED: &str = "长桥授权已变更，请重试。";
const NO_ACCESS: &str = "当前长桥授权未开放新闻接口。";
const INVALID_RESPONSE: &str = "长桥未返回有效的证券新闻。";
const INVALID_LINK: &str = "新闻链接不可用。";
const OPEN_FAILED: &str = "无法打开长桥新闻链接。";

#[derive(Deserialize)]
pub enum NewsLocale {
    #[serde(rename = "zh-CN")]
    Chinese,
    #[serde(rename = "en")]
    English,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "lowercase")]
pub enum SymbolNewsKind {
    #[default]
    News,
    Filings,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SymbolNewsArticle {
    id: String,
    title: String,
    published_at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    url: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SymbolNews {
    symbol: String,
    fetched_at: i64,
    articles: Vec<SymbolNewsArticle>,
    #[serde(skip_serializing_if = "Option::is_none")]
    stale: Option<bool>,
}

fn news_url(raw: &str) -> Option<(Url, String)> {
    if raw.len() > 512 || raw.chars().any(char::is_control) {
        return None;
    }
    let url = Url::parse(raw).ok()?;
    if url.scheme() != "https"
        || !matches!(
            url.host_str(),
            Some(
                "longbridge.com" | "www.longbridge.com" | "longportapp.com" | "www.longportapp.com"
            )
        )
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return None;
    }
    let id = url.path().strip_prefix("/news/")?;
    if id.is_empty()
        || id.len() > MAX_ID
        || !id.bytes().all(|digit| digit.is_ascii_digit())
        || !id.bytes().any(|digit| digit != b'0')
    {
        return None;
    }
    let canonical = Url::parse(&format!("https://longbridge.com/news/{id}")).ok()?;
    Some((canonical, id.into()))
}

fn filing_url(raw: &str) -> Option<Url> {
    if raw.len() > 1024 || raw.chars().any(char::is_control) {
        return None;
    }
    let mut url = Url::parse(raw).ok()?;
    if !matches!(url.scheme(), "https" | "http")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return None;
    }
    let prefix = match url.host_str()? {
        "www.sec.gov" => "/Archives/edgar/",
        "www.hkexnews.hk" | "www1.hkexnews.hk" => "/listedco/",
        "pub.lbkrs.com" => "/news-notices/",
        "static.sse.com.cn" | "www.sse.com.cn" | "www.szse.cn" => "/disclosure/",
        "disc.static.szse.cn" => "/download/disc/",
        "static.cninfo.com.cn" => "/finalpage/",
        _ => return None,
    };
    if !url.path().starts_with(prefix) {
        return None;
    }
    url.set_scheme("https").ok()?;
    Some(url)
}

fn plain_headline(raw: &str) -> Option<String> {
    // The feed defines a plain-text title. Discard markup-shaped payloads and
    // normalize whitespace/control characters before passing it to the view.
    if raw.split('<').skip(1).any(|tail| {
        let marker =
            tail.starts_with(|ch: char| ch.is_ascii_alphabetic() || matches!(ch, '/' | '!' | '?'));
        marker && tail.contains('>')
    }) {
        return None;
    }
    let cleaned: String = raw
        .chars()
        .filter(|ch| {
            (!ch.is_control() || ch.is_whitespace())
                && !matches!(ch, '\u{061c}' | '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
        })
        .collect();
    let joined = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    if joined.is_empty() {
        return None;
    }
    Some(
        joined
            .chars()
            .take(MAX_HEADLINE)
            .collect::<String>()
            .trim_end()
            .to_owned(),
    )
}

fn published_time(value: &Value, now: i64) -> Option<i64> {
    let timestamp = value.as_i64().or_else(|| {
        let text = value.as_str()?.trim();
        text.parse().ok().or_else(|| {
            OffsetDateTime::parse(text, &Rfc3339)
                .ok()
                .map(OffsetDateTime::unix_timestamp)
        })
    })?;
    (timestamp > 0 && timestamp <= now.saturating_add(120)).then_some(timestamp)
}

fn decode_article(value: &Value, now: i64, kind: SymbolNewsKind) -> Option<SymbolNewsArticle> {
    let id = value["id"].as_str()?.trim();
    if id.is_empty()
        || id.len() > MAX_ID
        || !id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
    {
        return None;
    }
    let (title, published_at, url) = match kind {
        SymbolNewsKind::News => (
            plain_headline(value["title"].as_str()?)?,
            published_time(&value["published_at"], now)?,
            value["url"]
                .as_str()
                .and_then(news_url)
                .filter(|(_, linked)| linked == id)
                .map(|(url, _)| url.to_string()),
        ),
        SymbolNewsKind::Filings => (
            value["file_name"]
                .as_str()
                .and_then(plain_headline)
                .or_else(|| value["title"].as_str().and_then(plain_headline))?,
            published_time(&value["publish_at"], now)?,
            value["file_urls"]
                .as_array()
                .and_then(|links| links.iter().filter_map(Value::as_str).find_map(filing_url))
                .map(|url| url.to_string()),
        ),
    };
    Some(SymbolNewsArticle {
        id: id.to_owned(),
        title,
        published_at,
        url,
    })
}

fn decode_news(
    data: Value,
    symbol: String,
    now: i64,
    kind: SymbolNewsKind,
) -> Result<SymbolNews, &'static str> {
    let object = data.as_object().ok_or(INVALID_RESPONSE)?;
    let items = match object.get("items") {
        Some(Value::Array(entries)) => entries.as_slice(),
        Some(Value::Null) => &[],
        None if object.is_empty() => &[],
        _ => return Err(INVALID_RESPONSE),
    };
    let mut articles: Vec<_> = items
        .iter()
        .filter_map(|row| decode_article(row, now, kind))
        .collect();
    if articles.is_empty() && !items.is_empty() {
        return Err(INVALID_RESPONSE);
    }
    articles.sort_by(|left, right| {
        right
            .published_at
            .cmp(&left.published_at)
            .then_with(|| left.id.cmp(&right.id))
            .then_with(|| right.url.is_some().cmp(&left.url.is_some()))
    });
    let mut seen = HashSet::new();
    articles.retain(|article| seen.insert(article.id.clone()));
    articles.truncate(MAX_ARTICLES);
    Ok(SymbolNews {
        symbol,
        fetched_at: now,
        articles,
        stale: None,
    })
}

#[derive(Clone, Copy)]
struct NewsFailure {
    message: &'static str,
    may_use_stale: bool,
}

impl NewsFailure {
    fn temporary(message: &'static str) -> Self {
        Self {
            message,
            may_use_stale: true,
        }
    }

    fn authorization() -> Self {
        Self {
            message: NO_ACCESS,
            may_use_stale: false,
        }
    }
}

fn api_failure(error: HttpClientError) -> NewsFailure {
    match error {
        HttpClientError::OAuth(_)
        | HttpClientError::BadStatus(StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN)
        | HttpClientError::UnexpectedHttpResponse {
            status: StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN,
            ..
        }
        | HttpClientError::OpenApi {
            code: 403308 | 301604,
            ..
        } => NewsFailure::authorization(),
        _ => NewsFailure::temporary(UNAVAILABLE),
    }
}

#[derive(Default)]
struct NewsEntry {
    latest: Option<(Instant, SymbolNews)>,
    completed: Option<(Instant, Result<(), NewsFailure>)>,
}

impl NewsEntry {
    fn current(
        &self,
        requested_at: Instant,
        refresh: bool,
    ) -> Option<Result<SymbolNews, &'static str>> {
        let (when, result) = self.completed?;
        let age = when.elapsed();
        if when >= requested_at
            || (!refresh && age < if result.is_ok() { FRESH_FOR } else { RETRY_FOR })
        {
            return Some(self.result(result));
        }
        None
    }

    fn result(&self, result: Result<(), NewsFailure>) -> Result<SymbolNews, &'static str> {
        match result {
            Ok(()) => self
                .latest
                .as_ref()
                .map(|(_, news)| news.clone())
                .ok_or(UNAVAILABLE),
            Err(error) => {
                if error.may_use_stale {
                    if let Some((_, news)) = self.latest.as_ref().filter(|(when, news)| {
                        when.elapsed() <= STALE_FOR && !news.articles.is_empty()
                    }) {
                        return Ok(SymbolNews {
                            stale: Some(true),
                            ..news.clone()
                        });
                    }
                }
                Err(error.message)
            }
        }
    }

    fn finish(
        &mut self,
        response: Result<SymbolNews, NewsFailure>,
    ) -> Result<SymbolNews, &'static str> {
        let when = Instant::now();
        let result = match response {
            Ok(news) => {
                self.latest = Some((when, news));
                Ok(())
            }
            Err(error) => {
                if !error.may_use_stale {
                    self.latest = None;
                }
                Err(error)
            }
        };
        self.completed = Some((when, result));
        self.result(result)
    }
}

struct CacheSlot {
    touched: Instant,
    entry: Arc<Mutex<NewsEntry>>,
}

#[derive(Default)]
pub(super) struct NewsCache {
    generation: AtomicU64,
    entries: StdMutex<HashMap<(SymbolNewsKind, String), CacheSlot>>,
}

impl NewsCache {
    pub(super) fn invalidate(&self) {
        if let Ok(mut entries) = self.entries.lock() {
            self.generation.fetch_add(1, Ordering::AcqRel);
            entries.clear();
        }
    }

    fn entry(
        &self,
        kind: SymbolNewsKind,
        symbol: &str,
    ) -> Result<(u64, Arc<Mutex<NewsEntry>>), &'static str> {
        let mut entries = self.entries.lock().map_err(|_| UNAVAILABLE)?;
        let generation = self.generation.load(Ordering::Acquire);
        let touched = Instant::now();
        let key = (kind, symbol.to_owned());
        if let Some(item) = entries.get_mut(&key) {
            item.touched = touched;
            return Ok((generation, item.entry.clone()));
        }
        if entries.len() >= MAX_SYMBOLS {
            let oldest = entries
                .iter()
                .filter(|(_, slot)| Arc::strong_count(&slot.entry) == 1)
                .min_by_key(|(_, slot)| slot.touched)
                .map(|(symbol, _)| symbol.clone())
                .ok_or(UNAVAILABLE)?;
            entries.remove(&oldest);
        }
        let entry = Arc::new(Mutex::new(NewsEntry::default()));
        entries.insert(
            key,
            CacheSlot {
                touched,
                entry: entry.clone(),
            },
        );
        Ok((generation, entry))
    }
}

// The browser selects a cached version. Only provenance and a digest leave the news cache.
fn article_reference(snapshot: &SymbolNews, mut args: Value) -> Result<Value, String> {
    use sha2::{Digest, Sha256};
    let id = args["article_id"].as_str().ok_or(INVALID_RESPONSE)?;
    let article = snapshot.articles.iter().find(|item| item.id == id).ok_or(UNAVAILABLE)?;
    if snapshot.stale == Some(true)
        || args["fetched_at"].as_i64() != Some(snapshot.fetched_at)
        || args["published_at"].as_i64() != Some(article.published_at)
        || args["symbol"].as_str() != Some(&snapshot.symbol)
        || args["headline"].as_str() != Some(&article.title)
    {
        return Err(UNAVAILABLE.into());
    }
    let bytes = serde_json::to_vec(article).map_err(|_| INVALID_RESPONSE)?;
    let fields = args.as_object_mut().ok_or(INVALID_RESPONSE)?;
    fields.remove("headline");
    fields.insert("content_hash".into(), Value::String(format!("{:x}", Sha256::digest(bytes))));
    Ok(args)
}

pub(crate) async fn project_article(app: &AppHandle, args: Value) -> Result<Value, String> {
    let state = app.state::<MarketState>();
    let cache = &state.news;
    let symbol = market_symbol(args["symbol"].as_str().ok_or(INVALID_RESPONSE)?)?;
    let kind: SymbolNewsKind = serde_json::from_value(args["kind"].clone()).map_err(|_| INVALID_RESPONSE)?;
    let (generation, slot) = cache.entry(kind, &symbol)?;
    let entry = slot.lock().await;
    if cache.generation.load(Ordering::Acquire) != generation {
        return Err(AUTH_CHANGED.into());
    }
    let (_, outcome) = entry.completed.ok_or(UNAVAILABLE)?;
    outcome.map_err(|failure| failure.message)?;
    let (when, snapshot) = entry.latest.as_ref().ok_or(UNAVAILABLE)?;
    if when.elapsed() > STALE_FOR {
        return Err(UNAVAILABLE.into());
    }
    article_reference(snapshot, args)
}

async fn news_client(app: &AppHandle, state: &MarketState) -> Result<HttpClient, NewsFailure> {
    let http = state
        .session()
        .await
        .as_ref()
        .and_then(|session| session.screener_http.clone());
    if let Some(client) = http {
        return Ok(client);
    }
    let directory = data_directory(app).map_err(|_| NewsFailure::temporary(UNAVAILABLE))?;
    cached_config(&directory, state.routes.active())
        .await
        .ok()
        .and_then(|config| config.screener_http)
        .ok_or_else(NewsFailure::authorization)
}

async fn fetch_symbol_news(
    app: &AppHandle,
    state: &MarketState,
    symbol: &str,
    kind: SymbolNewsKind,
) -> Result<SymbolNews, NewsFailure> {
    // Reuse the configured, authenticated HTTPS client without starting a quote connection.
    let client = news_client(app, state).await?;
    let request = async {
        match kind {
            SymbolNewsKind::News => {
                client
                    .request(Method::GET, format!("/v1/content/{symbol}/news"))
                    .response::<Json<Value>>()
                    .send()
                    .await
            }
            SymbolNewsKind::Filings => {
                client
                    .request(Method::GET, "/v1/quote/filings")
                    .query_params([("symbol", symbol)])
                    .response::<Json<Value>>()
                    .send()
                    .await
            }
        }
    };
    let Json(data) = timeout(REQUEST_TIMEOUT, request)
        .await
        .map_err(|_| NewsFailure::temporary(UNAVAILABLE))?
        .map_err(api_failure)?;
    decode_news(
        data,
        symbol.to_owned(),
        OffsetDateTime::now_utc().unix_timestamp(),
        kind,
    )
    .map_err(NewsFailure::temporary)
}

#[tauri::command]
pub async fn read_market_symbol_news(
    app: AppHandle,
    state: State<'_, MarketState>,
    symbol: String,
    locale: Option<NewsLocale>,
    refresh: Option<bool>,
    kind: Option<SymbolNewsKind>,
) -> Result<SymbolNews, String> {
    let _ = locale;
    let kind = kind.unwrap_or_default();
    let symbol = market_symbol(&symbol)?;
    let requested = Instant::now();
    let cache = &state.news;
    let (generation, entry) = cache.entry(kind, &symbol)?;
    let mut entry = entry.lock().await;
    if cache.generation.load(Ordering::Acquire) != generation {
        return Err(AUTH_CHANGED.into());
    }
    if let Some(cached) = entry.current(requested, refresh.unwrap_or(false)) {
        return cached.map_err(str::to_owned);
    }
    let response = fetch_symbol_news(&app, &state, &symbol, kind).await;
    if cache.generation.load(Ordering::Acquire) != generation {
        return Err(AUTH_CHANGED.into());
    }
    entry.finish(response).map_err(str::to_owned)
}

#[tauri::command]
pub async fn open_market_news_article(
    url: String,
    kind: Option<SymbolNewsKind>,
) -> Result<(), String> {
    let url = match kind.unwrap_or_default() {
        SymbolNewsKind::News => news_url(&url).map(|(url, _)| url),
        SymbolNewsKind::Filings => filing_url(&url),
    }
    .ok_or(INVALID_LINK)?;
    let launched = async_runtime::spawn_blocking(move || crate::open_default_browser(&url).is_ok())
        .await
        .unwrap_or(false);
    if launched {
        Ok(())
    } else {
        Err(OPEN_FAILED.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const NOW: i64 = 1_796_760_000;

    fn headline() -> SymbolNews {
        decode_news(
            json!({"items": [{"id": "82", "title": "Latest headline", "published_at": NOW-1}]}),
            "AAPL.US".into(),
            NOW,
            SymbolNewsKind::News,
        )
        .unwrap()
    }

    #[test]
    fn project_reference_requires_same_cached_version() {
        assert_eq!(plain_headline(&"股".repeat(900)).unwrap().chars().count(), MAX_HEADLINE);
        assert!(decode_article(&json!({"id":"1", "title":"No date"}), NOW, SymbolNewsKind::News).is_none());
        let args = json!({"symbol":"AAPL.US","article_id":"82","published_at":NOW-1,
            "fetched_at":NOW,"headline":"Latest headline"});
        let mut snapshot = headline();
        let card = article_reference(&snapshot, args.clone()).unwrap();
        assert_eq!(card["content_hash"].as_str().unwrap().len(), 64);
        assert!(card.get("headline").is_none() && card.get("url").is_none());
        snapshot.stale = Some(true);
        assert!(article_reference(&snapshot, args.clone()).is_err());
        snapshot.stale = None;
        snapshot.articles[0].title.push('!');
        assert!(article_reference(&snapshot, args).is_err());
    }

    #[test]
    fn article_links_allow_only_first_party_numeric_paths() {
        let (url, id) = news_url("https://www.longbridge.com/news/279528757").unwrap();
        assert_eq!(url.as_str(), "https://longbridge.com/news/279528757");
        assert_eq!(id, "279528757");
        assert!(news_url("https://longportapp.com/news/279528757").is_some());
        for invalid in [
            "http://longbridge.com/news/123",
            "https://longbridge.com.evil.test/news/123",
            "https://evil.test/news/123",
            "https://somebody@longbridge.com/news/123",
            "https://longbridge.com:444/news/123",
            "https://longbridge.com/news/123?tracking=1",
            "https://longbridge.com/news/123#other",
            "https://longbridge.com/news/123/other",
            "https://longbridge.com/news/%31",
            "https://longbridge.com/news/0",
            "https://longbridge.com/news/one",
            "https://longbridge.com/news/1\t2",
        ] {
            assert!(news_url(invalid).is_none(), "accepted {invalid}");
        }
    }

    #[test]
    fn news_decode_retains_safe_optional_links_and_normalizes_times_and_titles() {
        let now = OffsetDateTime::parse("2026-12-07T20:00:00Z", &Rfc3339)
            .unwrap()
            .unix_timestamp();
        let raw = json!({"items":[
            {"id":"11", "title":"New headline", "published_at":"2026-12-07T19:59:58Z"},
            {"id":"11", "title":" 新\n 标题\u{202e}", "published_at": (now-2).to_string(), "url":"https://www.longbridge.com/news/11", "description":"Do not retain the body"},
            {"id":"12", "title":"Old headline", "published_at":now-500, "url":"https://longbridge.com/news/99"},
            {"id":"13", "title":"<img src=x>", "published_at":now-1},
            {"id":"14", "title":"Future headline", "published_at":now+300}
        ]});
        let news = decode_news(raw, "AAPL.US".into(), now, SymbolNewsKind::News).unwrap();
        assert_eq!(
            serde_json::to_value(news).unwrap(),
            json!({"symbol":"AAPL.US", "fetchedAt":now, "articles":[
                {"id":"11", "title":"新 标题", "publishedAt":now-2, "url":"https://longbridge.com/news/11"},
                {"id":"12", "title":"Old headline", "publishedAt":now-500}
            ]})
        );
    }

    #[test]
    fn filings_prefer_the_disclosure_name_and_keep_the_first_supported_link() {
        let filing = decode_news(json!({"items": [{
            "id": "722155813582083969", "title": "腾讯控股", "file_name": "翌日披露报表", "publish_at": NOW - 1,
            "file_urls": ["https://invalid.test/report.pdf", "https://www1.hkexnews.hk/listedco/filing.pdf"]
        }]}), "700.HK".into(), NOW, SymbolNewsKind::Filings).unwrap();
        assert_eq!(filing.articles[0].title, "翌日披露报表");
        assert_eq!(filing.articles[0].published_at, NOW - 1);
        assert_eq!(
            filing.articles[0].url.as_deref(),
            Some("https://www1.hkexnews.hk/listedco/filing.pdf")
        );
        assert_eq!(
            filing_url("http://static.sse.com.cn/disclosure/notice.pdf")
                .unwrap()
                .scheme(),
            "https"
        );
        assert!(filing_url("https://www.sec.gov/redirect?url=https://invalid.test").is_none());
        assert!(filing_url("https://www.sec.gov.invalid.test/Archives/edgar/report.xml").is_none());
        assert!(filing_url(
            "https://disc.static.szse.cn/download/disc/disk03/finalpage/filing.PDF"
        )
        .is_some());
    }

    #[test]
    fn provider_empty_list_is_distinct_from_invalid_payloads() {
        for raw in [json!({"items": []}), json!({"items": null}), json!({})] {
            assert!(
                decode_news(raw, "AAPL.US".into(), NOW, SymbolNewsKind::News)
                    .unwrap()
                    .articles
                    .is_empty()
            );
        }
        for raw in [
            json!({"items": {}}),
            json!({"not_items": []}),
            json!({"items": [{"id":"123"}]}),
        ] {
            assert_eq!(
                decode_news(raw, "AAPL.US".into(), NOW, SymbolNewsKind::News).unwrap_err(),
                INVALID_RESPONSE
            );
        }
    }

    #[test]
    fn cache_reuses_concurrent_refreshes_and_marks_last_success_stale_on_transient_failure() {
        let start = Instant::now();
        let mut entry = NewsEntry::default();
        assert!(entry.current(start, false).is_none());
        let fresh = entry.finish(Ok(headline())).unwrap();
        assert!(entry.current(start, true).unwrap().is_ok());
        let after = entry.completed.unwrap().0 + Duration::from_millis(1);
        assert!(entry.current(after, true).is_none());
        assert!(entry.current(after, false).unwrap().is_ok());
        let stale = entry
            .finish(Err(NewsFailure::temporary(UNAVAILABLE)))
            .unwrap();
        assert_eq!(stale.fetched_at, fresh.fetched_at);
        assert_eq!(stale.stale, Some(true));
        let (when, _) = entry.latest.as_mut().unwrap();
        *when -= STALE_FOR + Duration::from_secs(1);
        assert_eq!(
            entry.current(start, true).unwrap().unwrap_err(),
            UNAVAILABLE
        );
        entry.finish(Ok(headline())).unwrap();
        assert_eq!(
            entry.finish(Err(NewsFailure::authorization())).unwrap_err(),
            NO_ACCESS
        );
        assert!(entry.latest.is_none());

        let empty = decode_news(
            json!({"items": []}),
            "AAPL.US".into(),
            NOW,
            SymbolNewsKind::News,
        )
        .unwrap();
        assert!(entry.finish(Ok(empty)).unwrap().articles.is_empty());
        assert_eq!(
            entry
                .finish(Err(NewsFailure::temporary(UNAVAILABLE)))
                .unwrap_err(),
            UNAVAILABLE
        );
    }

    #[test]
    fn cache_uses_one_entry_per_symbol_and_kind_and_invalidates_on_auth_change() {
        let cache = NewsCache::default();
        let (initial, aapl) = cache.entry(SymbolNewsKind::News, "AAPL.US").unwrap();
        assert!(Arc::ptr_eq(
            &aapl,
            &cache.entry(SymbolNewsKind::News, "AAPL.US").unwrap().1
        ));
        assert!(!Arc::ptr_eq(
            &aapl,
            &cache.entry(SymbolNewsKind::News, "TSLA.US").unwrap().1
        ));
        assert!(!Arc::ptr_eq(
            &aapl,
            &cache.entry(SymbolNewsKind::Filings, "AAPL.US").unwrap().1
        ));
        cache.invalidate();
        let (next, aapl_after_auth) = cache.entry(SymbolNewsKind::News, "AAPL.US").unwrap();
        assert_ne!(initial, next);
        assert!(!Arc::ptr_eq(&aapl, &aapl_after_auth));
    }
}
