use std::{future::Future, time::Duration};

use reqwest::{header, redirect::Policy, Client, RequestBuilder, Response, StatusCode, Url};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{
    bounded_text, short_text, valid_publication_id, MAX_SOURCE_LENGTH, TRADINGVIEW_SCRIPT_PREFIX,
};

const PUBLICATION_HOST: &str = "www.tradingview.com";
const PUBLICATION_ORIGIN: &str = "https://www.tradingview.com";
const SOURCE_PREFIX: &str = "https://pine-facade.tradingview.com/pine-facade/get/";
const PUBLICATION_JSON: &str = "<script type=\"application/prs.init-data+json\">";
const MAX_PAGE_BYTES: usize = 4 * 1024 * 1024;
const MAX_RESPONSE_BYTES: usize = 1024 * 1024;
const FIRST_ATTEMPT: Duration = Duration::from_secs(7);
const RETRY_ATTEMPT: Duration = Duration::from_millis(4_800);
const RETRY_DELAY: Duration = Duration::from_millis(200);

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ImportError {
    InvalidPublication,
    PublicationNotFound,
    SourceUnavailable,
    UnsupportedScript,
    NetworkError,
    UnexpectedResponse,
    SourceTooLarge,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishedScript {
    name: String,
    source: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    kind: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    author: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    license: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    source_access: Option<&'static str>,
}

#[derive(Deserialize)]
struct Publication {
    name: String,
    flags: PublicationFlags,
    is_script: bool,
    script: Option<ScriptRelease>,
    user: Option<Publisher>,
}

#[derive(Deserialize)]
struct PublicationFlags {
    is_public: bool,
    is_visible: bool,
}

#[derive(Deserialize)]
struct ScriptRelease {
    access: Option<u8>,
    has_access: Option<bool>,
    script_id_part: Option<String>,
    script_type: Option<String>,
    version_maj: Option<u32>,
}

#[derive(Deserialize)]
struct Publisher {
    username: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SourceResponse {
    script_access: String,
    source: Option<String>,
    version: Option<String>,
}

#[derive(Debug)]
enum PublicRelease<'a> {
    Open {
        script_id: &'a str,
        version: u32,
        kind: &'static str,
    },
    SourceUnavailable {
        kind: Option<&'static str>,
    },
}

fn publication_location(url: &Url, publication_id: &str) -> bool {
    url.scheme() == "https"
        && url.host_str() == Some(PUBLICATION_HOST)
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && url.path().strip_prefix("/script/").is_some_and(|path| {
            let path = path.strip_suffix('/').unwrap_or(path);
            let (id, slug) = path
                .split_once('-')
                .map_or((path, None), |(id, slug)| (id, Some(slug)));
            id == publication_id && slug.is_none_or(|slug| !slug.is_empty() && !slug.contains('/'))
        })
}

fn parse_publication(html: &str, publication_id: &str) -> Result<Publication, ImportError> {
    // Read the same publication bootstrap data that populates TradingView's Source code tab.
    for section in html.split(PUBLICATION_JSON).skip(1) {
        let Some((payload, _)) = section.split_once("</script>") else {
            continue;
        };
        let Ok(Value::Object(components)) = serde_json::from_str(payload) else {
            continue;
        };
        for component in components.into_values() {
            let Value::Object(mut props) = component else {
                continue;
            };
            if let Some(publication) = props.remove("ssrIdeaData") {
                if publication["uuid"].as_str() == Some(publication_id) {
                    return serde_json::from_value(publication)
                        .map_err(|_| ImportError::UnexpectedResponse);
                }
            }
        }
    }
    Err(ImportError::UnexpectedResponse)
}

impl Publication {
    fn public_release(&self) -> Result<PublicRelease<'_>, ImportError> {
        if !self.is_script || !self.flags.is_public || !self.flags.is_visible {
            return Err(ImportError::SourceUnavailable);
        }
        let release = self
            .script
            .as_ref()
            .ok_or(ImportError::UnexpectedResponse)?;
        let kind = match release.script_type.as_deref() {
            Some("study" | "indicator") => Some("indicator"),
            Some("strategy") => Some("strategy"),
            Some("library") => return Err(ImportError::UnsupportedScript),
            _ => None,
        };
        match (release.access, release.has_access) {
            (Some(1), Some(true)) => {}
            (Some(2 | 3), _) => return Ok(PublicRelease::SourceUnavailable { kind }),
            (_, Some(false)) => return Err(ImportError::SourceUnavailable),
            _ => return Err(ImportError::UnexpectedResponse),
        }
        let kind = kind.ok_or(ImportError::UnexpectedResponse)?;
        let script_id = release
            .script_id_part
            .as_deref()
            .filter(|script_id| {
                script_id.strip_prefix("PUB;").is_some_and(|id| {
                    // Older public releases use opaque alphanumeric IDs, not just hex.
                    id.len() == 32 && id.bytes().all(|byte| byte.is_ascii_alphanumeric())
                })
            })
            .ok_or(ImportError::UnexpectedResponse)?;
        let version = release
            .version_maj
            .filter(|version| *version != 0)
            .ok_or(ImportError::UnexpectedResponse)?;
        Ok(PublicRelease::Open {
            script_id,
            version,
            kind,
        })
    }
}

#[derive(Debug)]
enum DownloadError {
    Transient,
    Permanent(ImportError),
}

impl DownloadError {
    fn from_transport(error: reqwest::Error) -> Self {
        if error.is_timeout() || error.is_connect() || error.is_body() {
            Self::Transient
        } else {
            Self::Permanent(ImportError::NetworkError)
        }
    }

    fn into_import(self) -> ImportError {
        match self {
            Self::Transient => ImportError::NetworkError,
            Self::Permanent(error) => error,
        }
    }
}

fn retryable_status(status: StatusCode) -> bool {
    matches!(
        status,
        StatusCode::REQUEST_TIMEOUT
            | StatusCode::BAD_GATEWAY
            | StatusCode::SERVICE_UNAVAILABLE
            | StatusCode::GATEWAY_TIMEOUT
    )
}

async fn retry_download<F>(mut attempt: impl FnMut(Duration) -> F) -> Result<Vec<u8>, ImportError>
where
    F: Future<Output = Result<Vec<u8>, DownloadError>>,
{
    match attempt(FIRST_ATTEMPT).await {
        Err(DownloadError::Transient) => {
            tokio::time::sleep(RETRY_DELAY).await;
            attempt(RETRY_ATTEMPT)
                .await
                .map_err(DownloadError::into_import)
        }
        result => result.map_err(DownloadError::into_import),
    }
}

async fn read_body(
    mut response: Response,
    limit: usize,
    limit_error: ImportError,
) -> Result<Vec<u8>, DownloadError> {
    if response
        .content_length()
        .is_some_and(|size| size > limit as u64)
    {
        return Err(DownloadError::Permanent(limit_error));
    }
    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(DownloadError::from_transport)?
    {
        if body.len() + chunk.len() > limit {
            return Err(DownloadError::Permanent(limit_error));
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

async fn download(
    request: RequestBuilder,
    check_status: fn(StatusCode) -> Result<(), ImportError>,
    limit: usize,
    limit_error: ImportError,
) -> Result<Vec<u8>, ImportError> {
    // Retry the same bodyless GET using its original redirect and TLS policy.
    // Both attempts and the delay fit in the existing 12-second phase budget.
    retry_download(|timeout| {
        let request = request.try_clone();
        async move {
            let response = request
                .ok_or(DownloadError::Permanent(ImportError::NetworkError))?
                .timeout(timeout)
                .send()
                .await
                .map_err(DownloadError::from_transport)?;
            if retryable_status(response.status()) {
                return Err(DownloadError::Transient);
            }
            check_status(response.status()).map_err(DownloadError::Permanent)?;
            read_body(response, limit, limit_error).await
        }
    })
    .await
}

fn read_source(body: &[u8], expected_major: u32) -> Result<String, ImportError> {
    let published: SourceResponse =
        serde_json::from_slice(body).map_err(|_| ImportError::UnexpectedResponse)?;
    if published.script_access != "open_no_auth" {
        return Err(ImportError::SourceUnavailable);
    }
    let version_matches = published
        .version
        .as_deref()
        .and_then(|version| version.split_once('.'))
        .is_some_and(|(major, minor)| {
            major.parse::<u32>().ok() == Some(expected_major) && minor.parse::<u32>().is_ok()
        });
    let source = published.source.ok_or(ImportError::UnexpectedResponse)?;
    let text = source.trim().trim_start_matches('\u{feff}').trim_start();
    if !version_matches || text.is_empty() || text.starts_with('<') || text.contains('\0') {
        return Err(ImportError::UnexpectedResponse);
    }
    if !bounded_text(&source, MAX_SOURCE_LENGTH) {
        return Err(ImportError::SourceTooLarge);
    }
    Ok(source)
}

fn source_license(source: &str) -> Option<String> {
    for comment in source.lines().take(24).filter_map(|line| {
        let line = line.trim_start().trim_start_matches('\u{feff}');
        line.strip_prefix("//")
            .or_else(|| line.strip_prefix("/*"))
            .or_else(|| line.strip_prefix('*'))
            .map(str::trim)
    }) {
        if let Some(identifier) = comment.strip_prefix("SPDX-License-Identifier:") {
            let identifier = identifier.trim_end_matches("*/").trim();
            if short_text(identifier, 120) {
                return Some(identifier.into());
            }
        }
        if comment.contains("https://mozilla.org/MPL/2.0") {
            return Some("MPL-2.0".into());
        }
        if let Some((_, path)) = comment.split_once("https://creativecommons.org/licenses/") {
            let mut parts = path.split('/');
            let license = parts.next().unwrap_or_default();
            let version = parts.next().unwrap_or_default();
            if matches!(
                license,
                "by" | "by-sa" | "by-nd" | "by-nc" | "by-nc-sa" | "by-nc-nd"
            ) && matches!(version, "1.0" | "2.0" | "2.5" | "3.0" | "4.0")
            {
                return Some(format!("CC-{}-{version}", license.to_ascii_uppercase()));
            }
        }
    }
    None
}

fn source_response_status(status: StatusCode) -> Result<(), ImportError> {
    match status {
        StatusCode::OK => Ok(()),
        // The publication already reported public, open source. An HTTP refusal
        // here does not confirm a protected or invite-only publication.
        StatusCode::UNAUTHORIZED
        | StatusCode::FORBIDDEN
        | StatusCode::NOT_FOUND
        | StatusCode::GONE => Err(ImportError::UnexpectedResponse),
        status if status.is_redirection() => Err(ImportError::UnexpectedResponse),
        _ => Err(ImportError::NetworkError),
    }
}

fn publication_response_status(status: StatusCode) -> Result<(), ImportError> {
    match status {
        StatusCode::NOT_FOUND | StatusCode::GONE => Err(ImportError::PublicationNotFound),
        StatusCode::OK => Ok(()),
        status if status.is_redirection() => Err(ImportError::UnexpectedResponse),
        _ => Err(ImportError::NetworkError),
    }
}

async fn fetch_open_source(
    client: &Client,
    publication_id: &str,
    script_id: &str,
    version: u32,
) -> Result<String, ImportError> {
    let request = client
        .get(format!("{SOURCE_PREFIX}{script_id}/{version}"))
        .header(header::ORIGIN, PUBLICATION_ORIGIN)
        .header(
            header::REFERER,
            format!("{TRADINGVIEW_SCRIPT_PREFIX}{publication_id}/"),
        );
    let body = download(
        request,
        source_response_status,
        MAX_RESPONSE_BYTES,
        ImportError::SourceTooLarge,
    )
    .await?;
    read_source(&body, version)
}

pub(super) async fn fetch(publication_id: String) -> Result<PublishedScript, ImportError> {
    if !valid_publication_id(&publication_id) {
        return Err(ImportError::InvalidPublication);
    }
    let redirect_id = publication_id.clone();
    let client = Client::builder()
        .user_agent("Trading Workbench/0.1")
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(12))
        .redirect(Policy::custom(move |attempt| {
            if attempt.previous().len() <= 2
                && attempt
                    .previous()
                    .iter()
                    .all(|url| publication_location(url, &redirect_id))
                && publication_location(attempt.url(), &redirect_id)
            {
                attempt.follow()
            } else {
                attempt.stop()
            }
        }))
        .build()
        .map_err(|_| ImportError::NetworkError)?;
    let request = client.get(format!("{TRADINGVIEW_SCRIPT_PREFIX}{publication_id}/"));
    let html = download(
        request,
        publication_response_status,
        MAX_PAGE_BYTES,
        ImportError::UnexpectedResponse,
    )
    .await?;
    let html = std::str::from_utf8(&html).map_err(|_| ImportError::UnexpectedResponse)?;
    let details = parse_publication(html, &publication_id)?;
    let release = details.public_release()?;
    let name = details.name.trim();
    if !short_text(name, 240) {
        return Err(ImportError::UnexpectedResponse);
    }
    let (kind, source, source_access) = match release {
        PublicRelease::Open {
            script_id,
            version,
            kind,
        } => (
            Some(kind),
            fetch_open_source(&client, &publication_id, script_id, version).await?,
            None,
        ),
        PublicRelease::SourceUnavailable { kind } => (kind, String::new(), Some("unavailable")),
    };
    let author = details
        .user
        .and_then(|user| user.username)
        .filter(|name| short_text(name, 240));
    Ok(PublishedScript {
        name: name.into(),
        kind,
        author,
        license: source_license(&source),
        source,
        source_access,
    })
}

#[cfg(test)]
mod tests {
    use std::future::ready;

    use super::*;
    use serde_json::json;

    fn publication(access: u8, visible: bool, kind: &str, script_id: &str) -> String {
        let data = json!({ "fixture": { "ssrIdeaData": {
            "uuid": "Fixture1",
            "name": "Strategy fixture",
            "flags": { "is_public": true, "is_visible": visible },
            "is_script": true,
            "script": {
                "access": access,
                "has_access": access != 3,
                "script_id_part": script_id,
                "script_type": kind,
                "version_maj": 7
            }
        }}});
        format!("{PUBLICATION_JSON}{data}</script>")
    }

    #[test]
    fn selects_only_the_intended_public_publication() {
        let pine_id = "PUB;0123456789abcdef0123456789abcdef";
        let open = publication(1, true, "strategy", pine_id);
        assert!(matches!(
            parse_publication(&open, "Fixture2"),
            Err(ImportError::UnexpectedResponse)
        ));
        let metadata = parse_publication(&open, "Fixture1").unwrap();
        assert!(matches!(
            metadata.public_release(),
            Ok(PublicRelease::Open { script_id, version: 7, kind: "strategy" }) if script_id == pine_id
        ));
        for page in [
            publication(1, false, "strategy", pine_id),
            publication(2, true, "strategy", pine_id)
                .replace(r#""is_public":true"#, r#""is_public":false"#),
            publication(3, true, "study", pine_id)
                .replace(r#""is_script":true"#, r#""is_script":false"#),
        ] {
            let metadata = parse_publication(&page, "Fixture1").unwrap();
            assert!(matches!(
                metadata.public_release(),
                Err(ImportError::SourceUnavailable)
            ));
        }
        let library = publication(1, true, "library", pine_id);
        let metadata = parse_publication(&library, "Fixture1").unwrap();
        assert!(matches!(
            metadata.public_release(),
            Err(ImportError::UnsupportedScript)
        ));
        let invalid = publication(1, true, "study", "USER;0123456789abcdef0123456789abcdef");
        let metadata = parse_publication(&invalid, "Fixture1").unwrap();
        assert!(matches!(
            metadata.public_release(),
            Err(ImportError::UnexpectedResponse)
        ));
    }

    #[test]
    fn legacy_public_release_ids_are_alphanumeric_path_segments() {
        let legacy_id = "PUB;rcRbtoBiKGtjZq96XWjZtnEs2k2dBWaj";
        let release = publication(1, true, "strategy", legacy_id);
        let metadata = parse_publication(&release, "Fixture1").unwrap();
        assert!(matches!(
            metadata.public_release(),
            Ok(PublicRelease::Open { script_id, .. }) if script_id == legacy_id
        ));

        for invalid in [
            "PUB;rcRbtoBiKGtjZq96XWjZtnEs2k2dBWa/",
            "PUB;rcRbtoBiKGtjZq96XWjZtnEs2k2dBWa%",
            "PUB;rcRbtoBiKGtjZq96XWjZtnEs2k2dBWa?",
            "PUB;rcRbtoBiKGtjZq96XWjZtnEs2k2dBWa#",
            "PUB;rcRbtoBiKGtjZq96XWjZtnEs2k2dBWa",
        ] {
            let release = publication(1, true, "strategy", invalid);
            let metadata = parse_publication(&release, "Fixture1").unwrap();
            assert!(matches!(
                metadata.public_release(),
                Err(ImportError::UnexpectedResponse)
            ));
        }
    }

    #[test]
    fn bounds_and_validates_the_open_source_payload() {
        fn body(access: &str, version: &str, source: &str) -> Vec<u8> {
            serde_json::to_vec(
                &json!({"scriptAccess": access, "version": version, "source": source}),
            )
            .unwrap()
        }
        let source =
            "//@version=6\r\n// SPDX-License-Identifier: MPL-2.0\r\nstrategy(\"Example\")\r\n";
        assert_eq!(
            read_source(&body("open_no_auth", "5.1", source), 5).unwrap(),
            source
        );
        assert_eq!(source_license(source).as_deref(), Some("MPL-2.0"));
        assert!(matches!(
            read_source(&body("open_no_auth", "4.0", source), 5),
            Err(ImportError::UnexpectedResponse)
        ));
        assert!(matches!(
            read_source(&body("protected", "5.0", source), 5),
            Err(ImportError::SourceUnavailable)
        ));
        assert!(matches!(
            read_source(br#"{"scriptAccess":"protected"}"#, 5),
            Err(ImportError::SourceUnavailable)
        ));
        assert!(matches!(
            read_source(br#"{"scriptAccess":"open_no_auth","version":"5.0"}"#, 5),
            Err(ImportError::UnexpectedResponse)
        ));
        assert!(matches!(
            read_source(&body("open_no_auth", "5.0", "<html>Denied</html>"), 5),
            Err(ImportError::UnexpectedResponse)
        ));
        let oversized = "中".repeat(MAX_SOURCE_LENGTH + 1);
        assert!(matches!(
            read_source(&body("open_no_auth", "5.0", &oversized), 5),
            Err(ImportError::SourceTooLarge)
        ));
    }

    #[test]
    fn open_source_http_refusals_do_not_claim_publication_is_protected() {
        assert!(source_response_status(StatusCode::OK).is_ok());
        for status in [
            StatusCode::UNAUTHORIZED,
            StatusCode::FORBIDDEN,
            StatusCode::NOT_FOUND,
            StatusCode::GONE,
            StatusCode::FOUND,
        ] {
            assert!(matches!(
                source_response_status(status),
                Err(ImportError::UnexpectedResponse)
            ));
        }
        assert!(matches!(
            source_response_status(StatusCode::TOO_MANY_REQUESTS),
            Err(ImportError::NetworkError)
        ));
    }

    #[tokio::test]
    async fn retries_one_transient_download_within_the_phase_budget() {
        let mut waits = Vec::new();
        let body = retry_download(|timeout| {
            waits.push(timeout);
            ready(if waits.len() == 1 {
                Err(DownloadError::Transient)
            } else {
                Ok(vec![42])
            })
        })
        .await
        .unwrap();
        assert_eq!(body, [42]);
        assert_eq!(waits, [FIRST_ATTEMPT, RETRY_ATTEMPT]);
        assert!(waits.iter().sum::<Duration>() + RETRY_DELAY <= Duration::from_secs(12));

        let mut attempts = 0;
        let error = retry_download(|_| {
            attempts += 1;
            ready(Err(DownloadError::Transient))
        })
        .await
        .unwrap_err();
        assert_eq!(attempts, 2);
        assert!(matches!(error, ImportError::NetworkError));
    }

    #[tokio::test]
    async fn access_errors_rate_limits_and_bad_payloads_do_not_retry() {
        for status in [
            StatusCode::FORBIDDEN,
            StatusCode::UNAUTHORIZED,
            StatusCode::NOT_FOUND,
            StatusCode::TOO_MANY_REQUESTS,
            StatusCode::FOUND,
        ] {
            assert!(!retryable_status(status));
        }
        for status in [
            StatusCode::REQUEST_TIMEOUT,
            StatusCode::BAD_GATEWAY,
            StatusCode::SERVICE_UNAVAILABLE,
            StatusCode::GATEWAY_TIMEOUT,
        ] {
            assert!(retryable_status(status));
        }
        let mut attempts = 0;
        let error = retry_download(|_| {
            attempts += 1;
            ready(Err(DownloadError::Permanent(ImportError::SourceTooLarge)))
        })
        .await
        .unwrap_err();
        assert_eq!(attempts, 1);
        assert!(matches!(error, ImportError::SourceTooLarge));
    }

    #[test]
    fn classifies_closed_public_metadata_without_source_routing() {
        for (script, expected_kind) in [
            (
                json!({ "access": 2, "script_type": "strategy" }),
                Some("strategy"),
            ),
            (
                json!({ "access": 3, "has_access": false, "script_type": "study" }),
                Some("indicator"),
            ),
            (json!({ "access": 2 }), None),
        ] {
            let data = json!({ "fixture": { "ssrIdeaData": {
                "uuid": "Fixture1",
                "name": "Fixture",
                "flags": { "is_public": true, "is_visible": true },
                "is_script": true,
                "script": script
            } } });
            let page = format!("{PUBLICATION_JSON}{data}</script>");
            let publication = parse_publication(&page, "Fixture1").unwrap();
            assert!(matches!(
                publication.public_release(),
                Ok(PublicRelease::SourceUnavailable { kind }) if kind == expected_kind
            ));
        }

        let metadata = parse_publication(
            &publication(1, true, "strategy", "PUB;0123456789abcdef0123456789abcdef")
                .replace(r#""has_access":true,"#, ""),
            "Fixture1",
        )
        .unwrap();
        assert!(matches!(
            metadata.public_release(),
            Err(ImportError::UnexpectedResponse)
        ));
    }

    #[test]
    fn only_follows_publication_redirects_for_the_same_id() {
        for (candidate, allowed) in [
            (
                "https://www.tradingview.com/script/Fixture1-Localized-%E8%A1%8C/",
                true,
            ),
            ("https://www.tradingview.com/script/Fixture2/", false),
            ("https://www.tradingview.com/script/Fixture1/extra/", false),
            (
                "https://someone@www.tradingview.com/script/Fixture1/",
                false,
            ),
            (
                "https://www.tradingview.com.example/script/Fixture1/",
                false,
            ),
            ("http://www.tradingview.com/script/Fixture1/", false),
        ] {
            assert_eq!(
                publication_location(&Url::parse(candidate).unwrap(), "Fixture1"),
                allowed
            );
        }
    }

    #[tokio::test]
    #[ignore = "reads public TradingView endpoints"]
    async fn imports_real_strategy_and_indicator_and_persists_both() {
        use crate::script_library::{read_snapshot, LibraryEntry, ScriptStore, WorkspaceScript};

        let strategy = fetch("Ip667jzb".into())
            .await
            .expect("Moving Average Crossover Strategy");
        assert_eq!(strategy.kind, Some("strategy"));
        assert_eq!(strategy.author.as_deref(), Some("Decam9"));
        assert!(strategy.source.contains("strategy("));
        assert_eq!(strategy.source_access, None);
        let indicator = fetch("gUXnDioT".into())
            .await
            .expect("Interactive ATR Stop-Loss");
        assert_eq!(indicator.kind, Some("indicator"));
        assert!(indicator.source.contains("indicator("));
        assert!(matches!(
            fetch("00000000".into()).await,
            Err(ImportError::PublicationNotFound)
        ));

        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("scripts.sqlite3");
        let entries =
            [("Ip667jzb", strategy), ("gUXnDioT", indicator)].map(|(publication, script)| {
                LibraryEntry {
                    id: format!("tv:{publication}"),
                    name: script.name,
                    source: script.source,
                    kind: script.kind.map(str::to_owned),
                    source_url: Some(format!("{TRADINGVIEW_SCRIPT_PREFIX}{publication}/")),
                    author: script.author,
                    license: script.license,
                    source_access: script.source_access.map(str::to_owned),
                    builtin: false,
                }
            });
        let workspace = [&entries[0], &entries[1]].map(|entry| WorkspaceScript {
            id: format!("chart:{}", entry.id),
            name: entry.name.clone(),
            source: entry.source.clone(),
            placement: "auto".into(),
            visible: true,
            preset_id: None,
            inputs: None,
            plot_styles: None,
            origin_id: Some(entry.id.clone()),
            kind: entry.kind.clone(),
        });
        let mut store = ScriptStore::open(&path).unwrap();
        for entry in &entries {
            let mut bookmark = entry.clone();
            bookmark.source.clear();
            bookmark.kind = None;
            assert_eq!(store.save_entry(bookmark.clone()).unwrap(), bookmark);
            assert_eq!(store.save_entry(entry.clone()).unwrap(), *entry);
            assert_eq!(store.save_entry(bookmark).unwrap(), *entry);
        }
        store.save_workspace(&workspace, &[]).unwrap();
        drop(store);

        let store = ScriptStore::open(&path).unwrap();
        let snapshot = read_snapshot(&store.db).unwrap();
        assert_eq!(snapshot.workspace, workspace);
        assert_eq!(snapshot.entries.len(), entries.len());
        for entry in &entries {
            assert!(snapshot.entries.contains(entry));
        }
    }

    #[tokio::test]
    #[ignore = "reads public TradingView endpoints"]
    async fn imports_supertrend_and_powertrend_and_identifies_a_library() {
        let supertrend = fetch("P5Gu6F8k".into()).await.expect("SuperTrend STRATEGY");
        assert_eq!(supertrend.kind, Some("strategy"));
        assert_eq!(supertrend.author.as_deref(), Some("KivancOzbilgic"));
        assert!(supertrend.source.contains("//@version=4"));

        let powertrend = fetch("45FlB2qH".into()).await.expect("Powertrend");
        assert_eq!(powertrend.kind, Some("strategy"));
        assert_eq!(powertrend.author.as_deref(), Some("wbburgin"));
        assert!(powertrend.source.contains("strategy("));

        assert!(matches!(
            fetch("AAOdDl5n".into()).await,
            Err(ImportError::UnsupportedScript)
        ));
    }

    #[tokio::test]
    #[ignore = "reads public TradingView publishing metadata"]
    async fn bookmarks_closed_public_strategy_and_indicator_with_attribution() {
        use crate::script_library::{read_snapshot, LibraryEntry, ScriptStore};

        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("scripts.sqlite3");
        let mut store = ScriptStore::open(&path).unwrap();
        for (id, name, author, kind) in [
            ("vC4WF4zD", "Scalper", "dmodiwirijo", "strategy"),
            (
                "dRH4EBMA",
                "Trend Whisperer [Invite Only Template]",
                "gogojungle",
                "indicator",
            ),
        ] {
            let script = fetch(id.into()).await.unwrap();
            assert_eq!(
                serde_json::to_value(&script).unwrap(),
                json!({"name": name, "author": author, "kind": kind, "source": "", "sourceAccess": "unavailable"})
            );
            let entry = LibraryEntry {
                id: format!("tv:{id}"),
                name: script.name,
                source: script.source,
                kind: script.kind.map(str::to_owned),
                source_url: Some(format!("{TRADINGVIEW_SCRIPT_PREFIX}{id}/")),
                author: script.author,
                license: script.license,
                source_access: script.source_access.map(str::to_owned),
                builtin: false,
            };
            assert_eq!(store.save_entry(entry.clone()).unwrap(), entry);
        }
        drop(store);

        let store = ScriptStore::open(&path).unwrap();
        let snapshot = read_snapshot(&store.db).unwrap();
        assert!(snapshot.workspace.is_empty());
        assert_eq!(snapshot.entries.len(), 2);
        for entry in snapshot.entries {
            assert!(entry.source.is_empty());
            assert!(entry.kind.is_some());
            assert!(entry.author.is_some());
            assert_eq!(entry.source_access.as_deref(), Some("unavailable"));
        }
    }
}
