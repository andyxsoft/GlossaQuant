use std::{
    env, fs,
    io::{self, Write},
    path::{Path, PathBuf},
    time::Duration,
};

use longbridge::oauth::{OAuthBuilder, OAuthError};
use reqwest::{redirect::Policy, Client};
use serde::Deserialize;
use serde_json::json;
use tauri::Url;
use tempfile::NamedTempFile;
use tokio::{sync::Notify, time::timeout};

use crate::platform::private_directory;

pub(super) const NEED_AUTH: &str = "长桥尚未授权。请打开「设置 → 数据接入 → 在线数据接入」连接长桥。";
const CALLBACK_PORT: u16 = 60355;
const REGISTRATION_TIMEOUT: Duration = Duration::from_secs(15);
const AUTHORIZATION_TIMEOUT: Duration = Duration::from_secs(150);

fn sdk_directory(name: &str) -> Option<PathBuf> {
    Some(dirs::home_dir()?.join(name).join("openapi"))
}

fn valid_client_id(id: &str) -> bool {
    (1..=128).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

fn read_client(path: &Path) -> Option<String> {
    let id = fs::read_to_string(path).ok()?;
    valid_client_id(&id).then_some(id)
}

pub(super) fn local_client(app_directory: &Path) -> Option<String> {
    env::var("LONGPORT_CLIENT_ID")
        .or_else(|_| env::var("LONGBRIDGE_CLIENT_ID"))
        .ok()
        .filter(|id| valid_client_id(id))
        .or_else(|| read_client(&sdk_directory(".longbridge")?.join("workbench/client-id")))
        .or_else(|| read_client(&app_directory.join("longport-client-id")))
        .or_else(|| {
            [".longbridge", ".longport"]
                .into_iter()
                .filter_map(sdk_directory)
                .filter_map(|directory| fs::read_dir(directory.join("tokens")).ok())
                .flatten()
                .filter_map(Result::ok)
                .filter_map(|entry| {
                    if !entry.file_type().ok()?.is_file() {
                        return None;
                    }
                    let name = entry.file_name().into_string().ok()?;
                    if !valid_client_id(&name) {
                        return None;
                    }
                    Some((entry.metadata().ok()?.modified().ok()?, name))
                })
                .max_by_key(|(time, _)| *time)
                .map(|(_, id)| id)
        })
}

fn write_client(directory: &Path, name: &str, client: &str) -> io::Result<()> {
    private_directory(directory)?;
    let mut pending = NamedTempFile::new_in(directory)?;
    pending.write_all(client.as_bytes())?;
    pending.persist(directory.join(name))?;
    Ok(())
}

fn migrate_token(legacy: &Path, current: &Path, client: &str) -> io::Result<()> {
    let destination = current.join(client);
    let source = legacy.join(client);
    if destination.exists() || !source.is_file() {
        return Ok(());
    }
    private_directory(current)?;
    let mut migrated = NamedTempFile::new_in(current)?;
    io::copy(&mut fs::File::open(source)?, migrated.as_file_mut())?;
    match migrated.persist_noclobber(destination) {
        Ok(_) => Ok(()),
        Err(error) if error.error.kind() == io::ErrorKind::AlreadyExists => Ok(()),
        Err(error) => Err(error.error),
    }
}

pub(super) fn oauth_builder(client: &str) -> Result<OAuthBuilder, String> {
    let current = sdk_directory(".longbridge").ok_or("无法定位长桥本机授权目录")?;
    let legacy = sdk_directory(".longport").ok_or("无法定位长桥本机授权目录")?;
    let tokens = current.join("tokens");
    private_directory(&tokens).map_err(|_| "无法创建长桥本机授权目录")?;
    migrate_token(&legacy.join("tokens"), &tokens, client)
        .map_err(|_| "无法迁移本机已有的长桥授权缓存")?;
    Ok(OAuthBuilder::new(client).callback_port(CALLBACK_PORT))
}

#[derive(Deserialize)]
struct RegisteredClient {
    client_id: String,
}

async fn register_client(http: &Client, endpoint: &str) -> Result<String, String> {
    let response = http
        .post(endpoint)
        .json(&json!({
            "client_name": "GlossaQuant",
            "redirect_uris": [format!("http://localhost:{CALLBACK_PORT}/callback")],
            "grant_types": ["authorization_code", "refresh_token"],
            "response_types": ["code"],
            "token_endpoint_auth_method": "none"
        }))
        .send()
        .await
        .map_err(|_| "无法连接长桥客户端注册服务，请检查网络后重试")?;

    if !response.status().is_success() {
        return Err(format!(
            "长桥拒绝客户端注册（HTTP {}）",
            response.status().as_u16()
        ));
    }
    let registered: RegisteredClient = response.json().await.map_err(|_| "长桥注册响应格式有误")?;
    if !valid_client_id(&registered.client_id) {
        return Err("长桥返回的 OAuth Client ID 格式不正确".into());
    }
    Ok(registered.client_id)
}

fn open_browser(url: &str) -> bool {
    let Ok(parsed) = Url::parse(url) else {
        return false;
    };
    parsed.scheme() == "https"
        && matches!(
            parsed.host_str(),
            Some("openapi.longbridge.cn" | "openapi.longbridge.com")
        )
        && crate::open_default_browser(&parsed).is_ok()
}

pub(super) async fn authorize(client_id: String, region: super::MarketRegion) -> Result<(), String> {
    let directory = sdk_directory(".longbridge")
        .ok_or("无法定位长桥本机授权目录")?
        .join("workbench");
    let pending = directory.join("pending-client-id");
    let input = client_id.trim();
    let client = if input.is_empty() {
        if let Some(client) = read_client(&pending) {
            client
        } else {
            private_directory(&directory).map_err(|_| "无法创建长桥本机授权目录")?;
            let http = Client::builder()
                .https_only(true)
                .redirect(Policy::none())
                .timeout(REGISTRATION_TIMEOUT)
                .build()
                .map_err(|_| "无法初始化长桥客户端注册请求")?;
            let endpoint = format!("{}/oauth2/register", region.api_url());
            let client = register_client(&http, &endpoint).await?;
            write_client(&directory, "pending-client-id", &client)
                .map_err(|_| "无法保存已注册的长桥客户端")?;
            client
        }
    } else if valid_client_id(input) {
        input.to_owned()
    } else {
        return Err("OpenAPI OAuth Client ID 格式不正确".into());
    };

    let browser_failed = Notify::new();
    let authorization = oauth_builder(&client)?.build(|url| {
        if !open_browser(url) {
            browser_failed.notify_one();
        }
    });
    tokio::select! {
        biased;
        _ = browser_failed.notified() => return Err("无法打开长桥授权页面，请检查默认浏览器后重试".into()),
        result = timeout(AUTHORIZATION_TIMEOUT, authorization) => {
            result.map_err(|_| "长桥浏览器授权超时，可以重试")?
                .map_err(|error| match error {
                    OAuthError::BindCallbackFailed { .. } => "长桥回调端口 60355 已被占用，请关闭其他正在授权的长桥工具后重试",
                    OAuthError::AuthorizationFailed { .. } => "长桥未完成授权，请检查浏览器中的账号和授权提示后重试",
                    _ => "长桥浏览器授权失败，请检查网络、Client ID 和账号权限后重试",
                })?;
        }
    }
    write_client(&directory, "client-id", &client).map_err(|_| "无法保存长桥客户端")?;
    if read_client(&pending).as_deref() == Some(client.as_str()) {
        let _ = fs::remove_file(pending);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::{
        io::{BufRead, BufReader, Read, Write},
        net::TcpListener,
        thread,
    };

    use super::*;
    use longbridge::oauth::{OAuthResult, StoredToken, TokenStorage};

    struct EmptyTokenStore;

    impl TokenStorage for EmptyTokenStore {
        fn load(&self, _: &str) -> Option<StoredToken> {
            None
        }

        fn save(&self, _: &StoredToken) -> OAuthResult<()> {
            panic!("the endpoint check must stop before authentication");
        }
    }

    #[tokio::test]
    #[ignore = "run with LONGPORT_REGION=cn or hk to check the SDK endpoint without logging in"]
    async fn sdk_authorization_uses_current_host() {
        let expected = match env::var("LONGPORT_REGION").as_deref() {
            Ok("cn") => "openapi.longbridge.cn",
            Ok("hk") => "openapi.longbridge.com",
            _ => panic!("set LONGPORT_REGION to cn or hk for this test"),
        };
        let url_checked = Notify::new();
        let authorization = OAuthBuilder::new("test-client")
            .callback_port(0)
            .token_storage(EmptyTokenStore)
            .build(|url| {
                let parsed = Url::parse(url).unwrap();
                assert_eq!(parsed.scheme(), "https");
                assert_eq!(parsed.host_str(), Some(expected));
                assert_eq!(parsed.path(), "/oauth2/authorize");
                assert!(parsed
                    .query_pairs()
                    .any(|(key, value)| key == "code_challenge_method" && value == "S256"));
                url_checked.notify_one();
            });
        timeout(Duration::from_secs(5), async {
            tokio::select! {
                _ = url_checked.notified() => (),
                _ = authorization => panic!("the SDK did not start browser authorization"),
            }
        })
        .await
        .unwrap();
    }

    #[tokio::test]
    async fn registers_a_public_client_with_the_sdk_callback() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}/oauth2/register", listener.local_addr().unwrap());
        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let mut reader = BufReader::new(&stream);
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            assert_eq!(line, "POST /oauth2/register HTTP/1.1\r\n");
            let mut length = None;
            loop {
                line.clear();
                assert!(reader.read_line(&mut line).unwrap() > 0);
                if line == "\r\n" {
                    break;
                }
                if let Some(value) = line.strip_prefix("content-length: ") {
                    length = Some(value.trim().parse::<usize>().unwrap());
                }
            }
            let mut body = vec![0; length.unwrap()];
            reader.read_exact(&mut body).unwrap();
            let request: serde_json::Value = serde_json::from_slice(&body).unwrap();
            assert_eq!(request["client_name"], "GlossaQuant");
            assert_eq!(
                request["redirect_uris"],
                json!(["http://localhost:60355/callback"])
            );
            assert_eq!(
                request["grant_types"],
                json!(["authorization_code", "refresh_token"])
            );
            assert_eq!(request["response_types"], json!(["code"]));
            assert_eq!(request["token_endpoint_auth_method"], "none");
            assert!(request.get("scope").is_none());
            let response =
                r#"{"client_id":"test-client","registration_access_token":"fixture-only"}"#;
            write!(stream, "HTTP/1.1 201 Created\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{response}", response.len()).unwrap();
        });
        let http = Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap();
        assert_eq!(
            register_client(&http, &endpoint).await.unwrap(),
            "test-client"
        );
        server.join().unwrap();
    }

    #[test]
    fn migrates_legacy_token_without_overwriting_newer_sdk_cache() {
        let temp = tempfile::tempdir().unwrap();
        let legacy = temp.path().join("legacy");
        let current = temp.path().join("current");
        fs::create_dir(&legacy).unwrap();
        fs::write(legacy.join("test-client"), b"legacy-fixture").unwrap();

        migrate_token(&legacy, &current, "test-client").unwrap();
        assert_eq!(
            fs::read(current.join("test-client")).unwrap(),
            b"legacy-fixture"
        );

        fs::write(current.join("test-client"), b"latest-fixture").unwrap();
        migrate_token(&legacy, &current, "test-client").unwrap();
        assert_eq!(
            fs::read(current.join("test-client")).unwrap(),
            b"latest-fixture"
        );
        assert_eq!(
            fs::read(legacy.join("test-client")).unwrap(),
            b"legacy-fixture"
        );
    }
}
