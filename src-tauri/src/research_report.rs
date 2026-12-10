use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{async_runtime, AppHandle};

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "code", rename_all = "camelCase")]
pub enum ReportOpenError {
    InvalidRun,
    InvalidLocale,
    FileUnavailable,
    UnsafePath,
    BrowserUnavailable,
}

fn is_run_id(id: &str) -> bool {
    let Some((timestamp, uuid)) = id
        .strip_prefix("run_")
        .and_then(|rest| rest.split_once('_'))
    else {
        return false;
    };
    if timestamp.len() != 13
        || !timestamp.bytes().all(|byte| byte.is_ascii_digit())
        || uuid.len() != 36
    {
        return false;
    }
    uuid.bytes().enumerate().all(|(index, byte)| match index {
        8 | 13 | 18 | 23 => byte == b'-',
        14 => byte == b'4',
        19 => matches!(byte, b'8' | b'9' | b'a' | b'b'),
        _ => byte.is_ascii_digit() || matches!(byte, b'a'..=b'f'),
    })
}

fn report_path(app_data: &Path, id: &str, locale: &str) -> Result<PathBuf, ReportOpenError> {
    if !is_run_id(id) {
        return Err(ReportOpenError::InvalidRun);
    }
    managed_html_path(app_data, &["reports", id], locale)
}

fn comparison_path(
    app_data: &Path,
    baseline: &str,
    candidate: &str,
    locale: &str,
) -> Result<PathBuf, ReportOpenError> {
    if !is_run_id(baseline) || !is_run_id(candidate) || baseline == candidate {
        return Err(ReportOpenError::InvalidRun);
    }
    managed_html_path(app_data, &["comparisons", baseline, candidate], locale)
}

fn managed_html_path(
    app_data: &Path,
    folders: &[&str],
    locale: &str,
) -> Result<PathBuf, ReportOpenError> {
    let filename = match locale {
        "zh-CN" => "zh-CN.html",
        "en" => "en.html",
        _ => return Err(ReportOpenError::InvalidLocale),
    };
    let root = app_data
        .canonicalize()
        .map_err(|_| ReportOpenError::FileUnavailable)?;
    let mut expected = root.join("research");
    expected.extend(folders);
    expected.push(filename);
    let report = expected
        .canonicalize()
        .map_err(|_| ReportOpenError::FileUnavailable)?;
    if report != expected {
        return Err(ReportOpenError::UnsafePath);
    }
    if !report.is_file() {
        return Err(ReportOpenError::FileUnavailable);
    }
    Ok(report)
}

fn open_in_browser(path: PathBuf) -> Result<(), ReportOpenError> {
    crate::platform::open_item(path.as_os_str())
        .map_err(|_| ReportOpenError::BrowserUnavailable)
}

#[tauri::command]
pub async fn open_research_report(
    app: AppHandle,
    run_id: String,
    locale: String,
) -> Result<(), ReportOpenError> {
    let app_data = crate::platform::app_directory(&app)
        .map_err(|_| ReportOpenError::FileUnavailable)?;
    async_runtime::spawn_blocking(move || {
        open_in_browser(report_path(&app_data, &run_id, &locale)?)
    })
    .await
    .map_err(|_| ReportOpenError::BrowserUnavailable)?
}

#[tauri::command]
pub async fn open_run_comparison(
    app: AppHandle,
    baseline_run_id: String,
    candidate_run_id: String,
    locale: String,
) -> Result<(), ReportOpenError> {
    let app_data = crate::platform::app_directory(&app)
        .map_err(|_| ReportOpenError::FileUnavailable)?;
    async_runtime::spawn_blocking(move || {
        open_in_browser(comparison_path(
            &app_data,
            &baseline_run_id,
            &candidate_run_id,
            &locale,
        )?)
    })
    .await
    .map_err(|_| ReportOpenError::BrowserUnavailable)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    const RUN: &str = "run_1796745600000_b1c5298a-417a-484c-8418-fa647d9095a4";

    #[test]
    fn opens_only_an_exact_ordered_comparison_pair() {
        const OTHER: &str = "run_1796745600001_b1c5298a-417a-484c-8418-fa647d9095a4";
        let data = tempfile::tempdir().unwrap();
        let expected = data
            .path()
            .join("research/comparisons")
            .join(RUN)
            .join(OTHER);
        fs::create_dir_all(&expected).unwrap();
        fs::write(expected.join("en.html"), "<!doctype html>").unwrap();
        assert_eq!(
            comparison_path(data.path(), RUN, OTHER, "en").unwrap(),
            expected.canonicalize().unwrap().join("en.html")
        );
        assert_eq!(
            comparison_path(data.path(), OTHER, RUN, "en"),
            Err(ReportOpenError::FileUnavailable)
        );
        assert_eq!(
            comparison_path(data.path(), RUN, RUN, "en"),
            Err(ReportOpenError::InvalidRun)
        );
        assert_eq!(
            comparison_path(data.path(), RUN, "../en", "en"),
            Err(ReportOpenError::InvalidRun)
        );
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(expected.join("en.html"), expected.join("zh-CN.html")).unwrap();
            assert_eq!(
                comparison_path(data.path(), RUN, OTHER, "zh-CN"),
                Err(ReportOpenError::UnsafePath)
            );
        }
    }

    #[test]
    fn opens_only_an_existing_run_id_and_exact_report_locale_path() {
        let data = tempfile::tempdir().unwrap();
        let reports = data.path().join("research").join("reports").join(RUN);
        fs::create_dir_all(&reports).unwrap();
        fs::write(reports.join("zh-CN.html"), "<!doctype html>").unwrap();
        assert_eq!(
            report_path(data.path(), RUN, "zh-CN").unwrap(),
            reports.canonicalize().unwrap().join("zh-CN.html")
        );
        assert_eq!(
            report_path(data.path(), RUN, "en"),
            Err(ReportOpenError::FileUnavailable)
        );
        fs::create_dir(reports.join("en.html")).unwrap();
        assert_eq!(
            report_path(data.path(), RUN, "en"),
            Err(ReportOpenError::FileUnavailable)
        );
        assert_eq!(
            report_path(data.path(), RUN, "../en"),
            Err(ReportOpenError::InvalidLocale)
        );
        for invalid in [
            "../run",
            "run_1796745600000_b1c5298a-417a-584c-8418-fa647d9095a4",
            "run_1796745600000_b1c5298a-417a-484c-7418-fa647d9095a4",
        ] {
            assert_eq!(
                report_path(data.path(), invalid, "zh-CN"),
                Err(ReportOpenError::InvalidRun)
            );
        }
    }

    #[cfg(unix)]
    #[test]
    fn rejects_links_to_other_locations() {
        let data = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let report = outside.path().join("en.html");
        fs::write(&report, "<!doctype html>").unwrap();
        let reports = data.path().join("research").join("reports");
        fs::create_dir_all(&reports).unwrap();
        let run_path = reports.join(RUN);
        std::os::unix::fs::symlink(outside.path(), &run_path).unwrap();
        assert_eq!(
            report_path(data.path(), RUN, "en"),
            Err(ReportOpenError::UnsafePath)
        );

        fs::remove_file(&run_path).unwrap();
        fs::create_dir(&run_path).unwrap();
        std::os::unix::fs::symlink(report, run_path.join("en.html")).unwrap();
        assert_eq!(
            report_path(data.path(), RUN, "en"),
            Err(ReportOpenError::UnsafePath)
        );
        assert_eq!(
            serde_json::to_value(ReportOpenError::UnsafePath).unwrap(),
            serde_json::json!({"code": "unsafePath"})
        );
    }
}
