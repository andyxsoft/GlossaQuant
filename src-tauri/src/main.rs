use tauri::{
    menu::{AboutMetadata, MenuBuilder, MenuItem, SubmenuBuilder},
    webview::NewWindowResponse,
    AppHandle, Manager, Runtime, Url, WebviewWindowBuilder,
};

mod agent_control;
mod alert_monitor;
mod alert_notifications;
mod alerts;
mod browser_service;
mod chart_export;
mod workbench_storage;
mod workbench_commands;
mod software_update;
mod workspace_preferences;
mod external_csv;
mod market;
mod market_region;
mod platform;
mod research;
mod research_report;
#[cfg(windows)]
mod research_isolation_windows;
mod script_alerts;
mod script_library;
mod stock_data;
mod symbol_notes;
mod watchlist_alerts;

#[derive(Clone, Copy)]
enum WorkbenchLocale {
    SimplifiedChinese,
    TraditionalChinese,
    Japanese,
    Korean,
    English,
}

fn setup_menu<R: Runtime>(app: &AppHandle<R>, locale: WorkbenchLocale) -> tauri::Result<()> {
    let label = |labels: [&'static str; 5]| labels[locale as usize];
    let item = |id, labels, shortcut| MenuItem::with_id(app, id, label(labels), true, shortcut);
    let new_script = item(
        "new-script",
        [
            "新建脚本",
            "新增指令稿",
            "新規スクリプト",
            "새 스크립트",
            "New Script",
        ],
        Some("Cmd+N"),
    )?;
    let open_pine = item(
        "open-pine",
        [
            "打开 Pine 脚本…",
            "開啟 Pine 指令稿…",
            "Pine スクリプトを開く…",
            "Pine 스크립트 열기…",
            "Open Pine Script…",
        ],
        Some("Cmd+O"),
    )?;
    let import_script = item(
        "import-script",
        [
            "添加 TradingView 链接…",
            "新增 TradingView 連結…",
            "TradingView リンクを追加…",
            "TradingView 링크 추가…",
            "Add TradingView Link…",
        ],
        None,
    )?;
    let export_chart = item(
        "open-chart-export",
        [
            "导出图表…",
            "匯出圖表…",
            "チャートをエクスポート…",
            "차트 내보내기…",
            "Export Chart…",
        ],
        Some("Cmd+Shift+E"),
    )?;
    let import_csv = item(
        "open-csv",
        [
            "导入回测 CSV…",
            "匯入回測 CSV…",
            "バックテスト用 CSV をインポート…",
            "백테스트용 CSV 가져오기…",
            "Import Backtest CSV…",
        ],
        Some("Cmd+Shift+O"),
    )?;
    let settings = item(
        "open-app-settings",
        ["设置…", "設定…", "設定…", "설정…", "Settings…"],
        Some("Cmd+Comma"),
    )?;
    let appearance = item(
        "appearance",
        ["外观…", "外觀…", "外観…", "화면 모드…", "Appearance…"],
        None,
    )?;
    let language = item(
        "language",
        ["语言…", "語言…", "言語…", "언어…", "Language…"],
        None,
    )?;
    let browser = item(
        "open-browser-workbench",
        ["在浏览器中打开", "在瀏覽器中開啟", "ブラウザーで開く", "브라우저에서 열기", "Open in Browser"],
        None,
    )?;
    let indicators = item(
        "indicators",
        [
            "指标与策略",
            "指標與策略",
            "インジケーターと戦略",
            "지표 및 전략",
            "Indicators and Strategies",
        ],
        Some("Cmd+1"),
    )?;
    let pine = item(
        "pine",
        [
            "脚本编辑器",
            "指令稿編輯器",
            "Pine エディター",
            "Pine 편집기",
            "Pine Editor",
        ],
        Some("Cmd+2"),
    )?;
    let backtest = item(
        "backtest",
        [
            "回测报告",
            "回測報告",
            "バックテストレポート",
            "백테스트 보고서",
            "Backtest Report",
        ],
        Some("Cmd+3"),
    )?;
    let quick_search = item(
        "quick-search",
        [
            "快捷搜索…",
            "快速搜尋…",
            "クイック検索…",
            "빠른 검색…",
            "Quick Search…",
        ],
        Some("CmdOrCtrl+K"),
    )?;
    let symbol_search = item(
        "symbol-search",
        [
            "搜索标的…",
            "搜尋標的…",
            "銘柄検索…",
            "종목 검색…",
            "Symbol Search…",
        ],
        Some("CmdOrCtrl+Shift+K"),
    )?;
    let chart_interval = item(
        "chart-interval",
        [
            "选择图表周期…",
            "選擇圖表週期…",
            "チャートの時間足を選択…",
            "차트 주기 선택…",
            "Choose Chart Interval…",
        ],
        None,
    )?;
    let research_runs = item(
        "open-research-runs",
        [
            "历史回测…",
            "歷史回測…",
            "保存済みバックテスト…",
            "저장된 백테스트…",
            "Saved Backtests…",
        ],
        Some("Cmd+4"),
    )?;
    let fit = item(
        "fit",
        [
            "图表全览",
            "圖表全覽",
            "チャート全体を表示",
            "차트 전체 보기",
            "Fit Chart",
        ],
        Some("Cmd+0"),
    )?;
    let layouts = item(
        "manage-chart-layouts",
        [
            "管理图表布局…",
            "管理圖表版面…",
            "チャートレイアウトの管理…",
            "차트 레이아웃 관리…",
            "Manage Chart Layouts…",
        ],
        None,
    )?;
    let refresh_market = item(
        "refresh-market",
        [
            "刷新长桥行情",
            "重新整理長橋行情",
            "Longbridge の相場を更新",
            "Longbridge 시세 새로 고침",
            "Refresh Longbridge Data",
        ],
        Some("Cmd+R"),
    )?;
    let alerts = item(
        "open-alerts",
        [
            "价格提醒…",
            "價格提醒…",
            "価格アラート…",
            "가격 알림…",
            "Price Alerts…",
        ],
        None,
    )?;
    let watchlist_alerts = item(
        "open-watchlist-alerts",
        [
            "自选提醒…",
            "自選提醒…",
            "ウォッチリストアラート…",
            "관심종목 알림…",
            "Watchlist Alerts…",
        ],
        None,
    )?;
    let script_alerts = item(
        "open-script-alerts",
        [
            "脚本提醒…",
            "指令稿提醒…",
            "スクリプトアラート…",
            "스크립트 알림…",
            "Script Alerts…",
        ],
        None,
    )?;
    let screener = item(
        "open-stock-screener",
        [
            "选股器…",
            "選股工具…",
            "株式スクリーナー…",
            "주식 스크리너…",
            "Stock Screener…",
        ],
        None,
    )?;
    let pine_screener = item(
        "open-pine-screener",
        [
            "Pine 筛选…",
            "Pine 篩選…",
            "Pine スクリーナー…",
            "Pine 스크리너…",
            "Pine Screener…",
        ],
        None,
    )?;

    let app_menu = SubmenuBuilder::new(app, &app.package_info().name)
        .about(Some(AboutMetadata::default()))
        .item(&settings)
        .item(&appearance)
        .item(&language)
        .item(&browser)
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .quit()
        .build()?;
    let file = SubmenuBuilder::new(app, label(["文件", "檔案", "ファイル", "파일", "File"]))
        .items(&[&new_script, &open_pine, &import_script])
        .separator()
        .item(&import_csv)
        .item(&export_chart)
        .separator()
        .close_window()
        .build()?;
    let market = SubmenuBuilder::new(app, label(["行情", "行情", "相場", "시세", "Market"]))
        .items(&[&symbol_search, &chart_interval])
        .separator()
        .items(&[
            &refresh_market,
            &screener,
            &pine_screener,
            &alerts,
            &watchlist_alerts,
            &script_alerts,
        ])
        .build()?;
    let edit = SubmenuBuilder::new(app, label(["编辑", "編輯", "編集", "편집", "Edit"]))
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;
    let view = SubmenuBuilder::new(app, label(["显示", "顯示", "表示", "보기", "View"]))
        .item(&quick_search)
        .separator()
        .items(&[&indicators, &pine, &backtest, &research_runs, &fit])
        .item(&layouts)
        .separator()
        .fullscreen()
        .build()?;
    let window = SubmenuBuilder::new(
        app,
        label(["窗口", "視窗", "ウインドウ", "윈도우", "Window"]),
    )
    .minimize()
    .maximize()
    .build()?;
    #[cfg(target_os = "macos")]
    window.set_as_windows_menu_for_nsapp()?;
    let menu = MenuBuilder::new(app)
        .items(&[&app_menu, &file, &edit, &market, &view, &window])
        .build()?;
    app.set_menu(menu)?;
    Ok(())
}

#[tauri::command]
fn set_workbench_locale(app: AppHandle, locale: String) -> Result<(), String> {
    let locale = match locale.as_str() {
        "zh-CN" => WorkbenchLocale::SimplifiedChinese,
        "zh-TW" => WorkbenchLocale::TraditionalChinese,
        "ja" => WorkbenchLocale::Japanese,
        "ko" => WorkbenchLocale::Korean,
        "en" => WorkbenchLocale::English,
        _ => return Err("Unsupported workbench language".into()),
    };
    setup_menu(&app, locale).map_err(|error| error.to_string())
}

fn is_app_url(url: &Url) -> bool {
    if url.scheme() == "tauri" && url.host_str() == Some("localhost") {
        return true;
    }
    cfg!(debug_assertions)
        && url.scheme() == "http"
        && url.host_str() == Some("127.0.0.1")
        && url.port() == Some(5174)
}

fn open_source_link(url: Url) {
    if is_source_link(&url) {
        tauri::async_runtime::spawn_blocking(move || { let _ = open_default_browser(&url); });
    }
}

fn is_source_link(url: &Url) -> bool {
    let tradingview = url
        .host_str()
        .is_some_and(|host| host == "tradingview.com" || host.ends_with(".tradingview.com"));
    let longbridge = matches!(
        url.as_str(),
        "https://longbridge.com/us/"
            | "https://longbridge.com/us/en/support/articles/17852034260879"
            | "https://open.longbridge.com/"
            | "https://sg.longbridge.com/VnDyu48KLm6qRJSS6j"
    );
    url.scheme() == "https" && (tradingview || longbridge)
        && url.username().is_empty() && url.password().is_none()
}

fn open_default_browser(url: &Url) -> std::io::Result<()> {
    platform::open_item(std::ffi::OsStr::new(url.as_str()))
}

macro_rules! desktop_commands {
    ($($kind:ident $($module:ident)::+ => $name:ident($($arg:tt),*);)*) => {
        tauri::generate_handler![$( $($module)::+::$name, )*]
    };
}

fn show_workbench_window(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    #[cfg(target_os = "macos")]
    app.set_activation_policy(tauri::ActivationPolicy::Regular)?;
    if let Some(window) = app.get_webview_window("main") {
        window.show()?;
        window.set_focus()?;
        return Ok(());
    }
    setup_menu(app, WorkbenchLocale::SimplifiedChinese)?;
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == "main")
        .ok_or("找不到主窗口配置")?;
    let window = WebviewWindowBuilder::from_config(app, config)?;
    #[cfg(target_os = "macos")]
    let window = if platform::has_custom_workspace(app) {
        window.incognito(true)
    } else {
        window
    };
    let window = window
        .on_navigation(is_app_url)
        .on_new_window(|url, _| {
            open_source_link(url);
            NewWindowResponse::Deny
        })
        .build()?;
    let main_window = window.clone();
    window.on_window_event(move |event| {
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            main_window.state::<agent_control::AgentControl>().disable();
            api.prevent_close();
            let _ = main_window.hide();
        }
    });
    Ok(())
}

struct ExitAfterStartup(i32);

fn main() {
    use browser_service::Startup;

    let mut args = std::env::args_os().skip(1);
    let startup = match args.next().as_deref().and_then(std::ffi::OsStr::to_str) {
        Some(action @ ("--version" | "--check-update" | "--upgrade" | "--help")) => {
            std::process::exit(software_update::cli::run(action, args));
        }
        Some("--research-mcp") => research::launch_mcp(args),
        Some("--agent-setup") => research::launch_agent_setup(args),
        #[cfg(windows)]
        Some("--research-isolate") => research_isolation_windows::launch(args.next().as_deref()),
        Some("--apply-software-update") => {
            let result = args.next().map(std::path::PathBuf::from)
                .ok_or_else(|| std::io::Error::from(std::io::ErrorKind::InvalidInput).into())
                .and_then(|stage| software_update::run_worker(&stage));
            if let Err(error) = result {
                eprintln!("GlossaQuant: {error}");
                std::process::exit(1);
            }
            return;
        }
        Some(action @ ("--browser" | "--browser-service" | "--stop-browser")) => {
            // Menu shortcuts do not inherit the terminal's workspace setting.
            if let Some(flag) = args.next() {
                let path = args.next().map(std::path::PathBuf::from).unwrap_or_default();
                if flag != "--data-dir" || !path.is_absolute() || args.next().is_some() {
                    eprintln!("用法：trading-workbench {action} [--data-dir 工作区绝对路径]");
                    std::process::exit(2);
                }
                std::env::set_var("WORKBENCH_DATA_DIR", path);
            }
            match action {
                "--browser" => Startup::Browser,
                "--browser-service" => Startup::Service,
                _ => Startup::Stop,
            }
        }
        _ if cfg!(target_os = "macos") => Startup::Desktop,
        _ => Startup::Browser,
    };
    let market_region = platform::workspace_directory()
        .and_then(|path| market_region::RouteMode::load(&path).ok())
        .unwrap_or_default();
    // The SDK reads this when authorizing or refreshing. Set it before the
    // workbench starts Tauri or any worker threads.
    std::env::set_var("LONGBRIDGE_REGION", market_region.initial().sdk_region());
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .manage(market::MarketState::new(market_region))
        .manage(agent_control::AgentControl::default())
        .manage(software_update::SoftwareUpdate::default())
        .invoke_handler(workbench_commands::commands!(desktop_commands))
        .setup(move |app| {
            match browser_service::start_or_connect(app.handle(), startup) {
                Ok(false) => { app.manage(ExitAfterStartup(0)); }
                Ok(true) => {
                    software_update::start(app.handle());
                    if startup == Startup::Desktop {
                        show_workbench_window(app.handle())?;
                    } else {
                        #[cfg(target_os = "macos")]
                        app.set_activation_policy(tauri::ActivationPolicy::Accessory);
                    }
                }
                Err(error) => {
                    eprintln!("无法启动本机工作台：{error}");
                    app.manage(ExitAfterStartup(1));
                }
            }
            Ok(())
        })
        .on_menu_event(|app, event| {
            let action = event.id().as_ref();
            match action {
                "open-browser-workbench" => browser_service::open_browser(app),
                "new-script" | "open-pine" | "import-script" | "open-csv" | "refresh-market" | "open-app-settings"
                | "indicators" | "pine" | "backtest" | "open-research-runs" | "fit" | "appearance" | "language"
                | "open-chart-export" | "manage-chart-layouts" | "open-alerts" | "open-stock-screener" | "open-pine-screener"
                | "open-watchlist-alerts" | "open-script-alerts" | "quick-search" | "symbol-search" | "chart-interval" => {
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.show();
                        let _ = window.set_focus();
                        let _ = window.eval(format!(
                            "window.dispatchEvent(new CustomEvent('workbench-menu',{{detail:'{action}'}}))"
                        ));
                    }
                }
                _ => {}
            }
        })
        .build(tauri::generate_context!())
        .expect("无法启动 GlossaQuant");
    app.run(|handle, event| match event {
        tauri::RunEvent::Ready => {
            if let Some(status) = handle.try_state::<ExitAfterStartup>() {
                handle.exit(status.0);
            }
        }
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Reopen { .. } => {
            let _ = show_workbench_window(handle);
        }
        tauri::RunEvent::ExitRequested { code: None, api, .. }
            if handle.try_state::<browser_service::BrowserActivity>().is_some_and(|state| state.active()) =>
        {
            api.prevent_exit();
            if let Some(window) = handle.get_webview_window("main") {
                window.state::<agent_control::AgentControl>().disable();
                let _ = window.hide();
            }
        }
        _ => {}
    });
}

#[cfg(test)]
mod source_link_tests {
    use super::*;

    #[test]
    fn longbridge_guide_only_opens_official_bookmarks() {
        for url in [
            "https://longbridge.com/us/",
            "https://longbridge.com/us/en/support/articles/17852034260879",
            "https://open.longbridge.com/",
            "https://sg.longbridge.com/VnDyu48KLm6qRJSS6j",
            "https://www.tradingview.com/script/example/",
        ] {
            assert!(is_source_link(&Url::parse(url).unwrap()));
        }
        for url in [
            "http://longbridge.com/us/",
            "https://longbridge.com.example/us/",
            "https://longbridge.com/other/",
            "https://sg.longbridge.com/other/",
            "http://sg.longbridge.com/VnDyu48KLm6qRJSS6j",
        ] {
            assert!(!is_source_link(&Url::parse(url).unwrap()));
        }
    }
}
