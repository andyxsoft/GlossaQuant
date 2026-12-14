use serde::{de::DeserializeOwned, Serialize};
use serde_json::{Map, Value};
use tauri::{AppHandle, Manager};

// The desktop invoke handler and loopback service share this command list.
// Window-scoped operations stay in the desktop shell.
macro_rules! commands {
    ($register:ident) => {
        $register! {
            desktop agent_control => agent_control_info();
            desktop agent_control => set_agent_control();
            desktop agent_control => set_agent_actions();
            desktop agent_control => agent_control_reply();
            desktop agent_control => agent_control_pending();
            async alerts => list_alerts(app);
            async alerts => create_alert(app, "input");
            async alerts => update_alert(app, "id", "input");
            async alerts => set_alert_paused(app, "id", "paused");
            async alerts => delete_alert(app, "id");
            async watchlist_alerts => list_watchlist_alerts(app);
            async watchlist_alerts => create_watchlist_alert(app, "input", "symbols");
            async watchlist_alerts => set_watchlist_alert_paused(app, "id", "paused");
            async watchlist_alerts => delete_watchlist_alert(app, "id");
            async watchlist_alerts => sync_watchlist_alert_memberships(app, "targets");
            async script_alerts => list_script_alerts(app);
            value script_alerts => get_script_alert_monitor_status(state);
            async script_alerts => create_script_alert(app, "input");
            async script_alerts => create_draft_observation(app, "runId", "draftId", "draftRevision");
            async script_alerts => set_script_alert_paused(app, "id", "paused");
            async script_alerts => delete_script_alert(app, "id");
            async script_alerts => commit_script_alert_observations(app, "id", "revision", "baseline", "historyFrom", "observations");
            value alert_monitor => get_alert_monitor_status(state);
            async alert_notifications => get_alert_notifications_enabled(app);
            async alert_notifications => set_alert_notifications_enabled(app, "enabled");
            async alert_notifications => get_alert_delivery(app);
            async alert_notifications => set_alert_delivery(app, "preference");
            async market => warm_market_stream(app, state, "chart", "environment");
            async market::routing => market_health(state, "environment", "refresh", "recover");
            async market => read_market_cache(app, "symbol", "period", "limit", "tradeSessions");
            async market => read_quote_entitlements(state);
            async market::forward => load_forward_history(app, state, "symbol", "period", "tradeSessions", "through", "limit", "refresh");
            async market::calendar => refresh_market_calendar(app, state, "symbol", "from", "to");
            async market::exchange_status => read_market_exchange_statuses(app, state);
            async market::hours => read_market_exchange_hours(app, state, "symbol");
            async market::symbols => search_market_symbols(app, state, "query", "market", "limit", "includeMetadata");
            async market::symbols => verify_watchlist_symbols(state, "symbols");
            async market::symbols => read_market_quotes(app, state, "symbols");
            async market::profile => read_market_profile(app, state, "symbol");
            async market::microstructure => read_market_microstructure(state, "symbol");
            async market::news => read_market_symbol_news(app, state, "symbol", "locale", "refresh", "kind");
            async market::news => open_market_news_article("url", "kind");
            async symbol_notes => list_symbol_notes(app, "symbol");
            async symbol_notes => list_symbol_note_symbols(app);
            async symbol_notes => save_symbol_note(app, "note");
            async symbol_notes => delete_symbol_note(app, "id", "version");
            async market::company_events => read_market_company_events(app, state, "symbol", "locale");
            async market::chart_events => read_chart_company_events(app, state, "symbol", "locale", "from", "through");
            async market::live_quotes => set_market_quote_symbols(app, state, "symbols", view);
            async market::screener => screen_market_stocks(app, state, "request");
            sync market::screener => cancel_market_screen_request("requestId");
            async market::pine_screener => read_pine_screener_sample(app, state, "symbol", "period", "refresh");
            async market => sync_market(app, state, "symbol", "period", "limit", "tradeSessions", "selectionRevision", "baseVersion", view);
            async market => sync_comparison_market(app, state, "symbol", "period", "limit", "tradeSessions");
            async market::secondary => set_secondary_chart_subscriptions(app, state, "selections", view);
            async market::historical => load_market_history_before(app, state, "symbol", "period", "anchor", "limit", "tradeSessions");
            async market::historical => load_market_history_window(app, state, "symbol", "period", "anchor", "before", "after", "tradeSessions");
            async market::prepare_history => prepare_market_history(app, state, "symbol", "period", "tradeSessions", "from", "to");
            async market::script_alerts => read_script_alert_sample(app, state, "symbol", "period", "tradeSessions", "limit", "from");
            async market => authorize_market(app, state, "clientId", "reuseSaved");
            async market_region => get_market_region(app, state);
            async market_region => set_market_region(app, state, "region");
            async market => stop_market(state, "selectionRevision", view);
            async stock_data => read_stock_daily_history(app, "request");
            async external_csv => get_external_csv_settings(app);
            async external_csv => set_external_csv_settings(app, "settings");
            async external_csv => list_external_csv_files(app, "expectedDirectory");
            async external_csv => read_external_csv_file(app, "expectedDirectory", "fileName", "revision");
            async research => research_call(app, "method", "args");
            async research => get_draft_observation_preview(app, "runId");
            async research_report => open_research_report(app, "runId", "locale");
            async research_report => open_run_comparison(app, "baselineRunId", "candidateRunId", "locale");
            async script_library => load_script_library(app, "presets", "legacy", "legacyEntries", "screen");
            async script_library => save_script_workspace(app, "scripts", "entries", "screen");
            async script_library => save_library_script(app, "entry");
            async script_library => set_script_favorite(app, "id", "favorite");
            async script_library => fetch_tradingview_script("publicationId");
            async chart_export => save_chart_export(app, "name", "bytes");
            async chart_export => save_watchlist_export(app, "text");
            async software_update => software_update_status(app);
            async software_update => install_software_update(app, "tag", view);
            async software_update => open_software_update_log(app);
            async workbench_storage => read_workbench_storage(app);
            async workbench_storage => open_workbench_data(app);
            async workbench_storage => save_workbench_preferences_backup(app, "contents");
            async workspace_preferences => load_workspace_preferences(app, "legacy");
            async workspace_preferences => compare_watchlists(app,"expected","value");
            async workspace_preferences => save_workspace_preferences(app, "updates");
            desktop crate => set_workbench_locale();
        }
    };
}

pub(crate) use commands;

macro_rules! field {
    ($app:ident, $args:ident, $view:ident, app) => {
        $app.clone()
    };
    ($app:ident, $args:ident, $view:ident, state) => {
        $app.state()
    };
    ($app:ident, $args:ident, $view:ident, view) => {
        $view.map(str::to_owned)
    };
    ($app:ident, $args:ident, $view:ident, $name:literal) => {
        argument(&mut $args, $name)?
    };
}

macro_rules! run {
    (async $call:expr) => {
        encode_result($call.await)
    };
    (sync $call:expr) => {
        encode_result($call)
    };
    (value $call:expr) => {
        encode($call)
    };
    (desktop $call:expr) => {
        Err(Value::String("此操作需要原生窗口。".into()))
    };
}

pub(crate) async fn dispatch(
    app: &AppHandle,
    command: &str,
    owner: Option<&str>,
    mut args: Map<String, Value>,
) -> Result<Value, Value> {
    macro_rules! dispatch_commands {
        ($($kind:ident $($module:ident)::+ => $name:ident($($arg:tt),*);)*) => {
            match command {
                $(stringify!($name) => run!($kind $crate::$($module)::+::$name($(field!(app, args, owner, $arg)),*)),)*
                _ => Err(Value::String("不支持的工作台操作。".into())),
            }
        };
    }

    commands!(dispatch_commands)
}

fn argument<T: DeserializeOwned>(args: &mut Map<String, Value>, name: &str) -> Result<T, Value> {
    serde_json::from_value(args.remove(name).unwrap_or(Value::Null))
        .map_err(|_| Value::String(format!("工作台参数无效：{name}")))
}

fn encode(value: impl Serialize) -> Result<Value, Value> {
    serde_json::to_value(value).map_err(|_| Value::String("无法编码工作台响应。".into()))
}

fn encode_result<T: Serialize, E: Serialize>(value: Result<T, E>) -> Result<Value, Value> {
    match value {
        Ok(value) => encode(value),
        Err(error) => Err(encode(error)?),
    }
}
