use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tauri_plugin_notification::NotificationExt;
use time::OffsetDateTime;
use time_tz::{timezones, OffsetDateTimeExt};
use tokio::sync::Mutex;

use crate::{
    alerts::{with_store, AlertCondition, AlertEvent},
    watchlist_alerts::WatchlistAlertEvent,
};

#[derive(Default)]
struct AlertNotificationPreference(Mutex<Option<bool>>);

#[derive(Default)]
struct AlertDeliveryPreference(Mutex<Option<AlertDelivery>>);

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct QuietHours {
    from: u16,
    until: u16,
    zone: String,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AlertDelivery {
    sound: bool,
    quiet_hours: Option<QuietHours>,
}

impl AlertDelivery {
    fn valid(&self) -> bool {
        self.quiet_hours.as_ref().is_none_or(|hours| {
            hours.from < 1440 && hours.until < 1440 && hours.from != hours.until
                && hours.zone.len() <= 64 && timezones::get_by_name(&hours.zone).is_some()
        })
    }

    fn muted_at(&self, now: OffsetDateTime) -> bool {
        let Some(hours) = &self.quiet_hours else { return false };
        let Some(zone) = timezones::get_by_name(&hours.zone) else { return false };
        let local = now.to_timezone(zone);
        let minute = u16::from(local.hour()) * 60 + u16::from(local.minute());
        if hours.from < hours.until {
            (hours.from..hours.until).contains(&minute)
        } else {
            minute >= hours.from || minute < hours.until
        }
    }
}

pub(crate) fn setup(app: &AppHandle) {
    app.manage(AlertNotificationPreference::default());
    app.manage(AlertDeliveryPreference::default());
}

#[tauri::command]
pub async fn get_alert_delivery(app: AppHandle) -> Result<AlertDelivery, String> {
    let state = app.state::<AlertDeliveryPreference>();
    let mut cached = state.0.lock().await;
    if let Some(preference) = cached.as_ref() {
        return Ok(preference.clone());
    }
    let preference = with_store(app.clone(), |store, _| store.alert_delivery()).await?
        .and_then(|stored| serde_json::from_str::<AlertDelivery>(&stored).ok())
        .filter(AlertDelivery::valid)
        .unwrap_or_default();
    *cached = Some(preference.clone());
    Ok(preference)
}

#[tauri::command]
pub async fn set_alert_delivery(app: AppHandle, preference: AlertDelivery) -> Result<AlertDelivery, String> {
    if !preference.valid() {
        return Err("请选择有效的免打扰时段。".into());
    }
    let state = app.state::<AlertDeliveryPreference>();
    let mut cached = state.0.lock().await;
    let json = serde_json::to_string(&preference).map_err(|_| "无法保存通知偏好。")?;
    with_store(app.clone(), move |store, _| store.set_alert_delivery(json)).await?;
    *cached = Some(preference.clone());
    Ok(preference)
}

async fn read_enabled(app: &AppHandle, cached: &mut Option<bool>) -> Result<bool, String> {
    if let Some(enabled) = *cached {
        return Ok(enabled);
    }
    let enabled = with_store(app.clone(), |store, _| store.notifications_enabled()).await?;
    *cached = Some(enabled);
    Ok(enabled)
}

#[tauri::command]
pub async fn get_alert_notifications_enabled(app: AppHandle) -> Result<bool, String> {
    let state = app.state::<AlertNotificationPreference>();
    let mut cached = state.0.lock().await;
    read_enabled(&app, &mut cached).await
}

#[tauri::command]
pub async fn set_alert_notifications_enabled(
    app: AppHandle,
    enabled: bool,
) -> Result<bool, String> {
    let state = app.state::<AlertNotificationPreference>();
    let mut cached = state.0.lock().await;
    with_store(app.clone(), move |store, _| {
        store.set_notifications_enabled(enabled)
    })
    .await?;
    *cached = Some(enabled);
    Ok(enabled)
}

pub(crate) async fn deliver(app: &AppHandle, event: &AlertEvent) {
    let comparison = comparison(event.condition);
    deliver_message(
        app,
        &event.symbol,
        format!("{} {comparison} {}", event.price, event.target_price),
    )
    .await;
}

pub(crate) async fn deliver_watchlist(app: &AppHandle, event: &WatchlistAlertEvent) {
    let comparison = comparison(event.condition);
    deliver_message(
        app,
        &format!("{} · {}", event.name, event.symbol),
        format!(
            "{}% {comparison} {}%",
            event.change_percent, event.threshold
        ),
    )
    .await;
}

fn comparison(condition: AlertCondition) -> char {
    match condition {
        AlertCondition::CrossesAbove | AlertCondition::Above => '>',
        AlertCondition::CrossesBelow | AlertCondition::Below => '<',
    }
}

async fn deliver_message(app: &AppHandle, title: &str, body: String) {
    if !get_alert_notifications_enabled(app.clone())
        .await
        .unwrap_or(false)
    {
        return;
    }
    let Ok(preference) = get_alert_delivery(app.clone()).await else { return };
    if preference.muted_at(OffsetDateTime::now_utc()) {
        return;
    }
    let notification = app.notification().builder().title(title).body(body);
    let notification = if preference.sound { notification.sound("default") } else { notification };
    let _ = notification.show();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quiet_hours_follow_local_time_across_midnight() {
        let preference = AlertDelivery { sound: true, quiet_hours: Some(QuietHours {
            from: 22 * 60, until: 7 * 60, zone: "Asia/Shanghai".into(),
        }) };
        assert!(preference.valid());
        let at = |hours: i64| OffsetDateTime::from_unix_timestamp(hours * 3600).unwrap();
        assert!(!preference.muted_at(at(13)));
        assert!(preference.muted_at(at(14)));
        assert!(preference.muted_at(at(22)));
        assert!(!preference.muted_at(at(23)));
    }
}
