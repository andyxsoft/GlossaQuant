use std::{
    env,
    ffi::OsStr,
    fs, io,
    path::{Path, PathBuf},
};

pub(crate) fn workspace_directory() -> Option<PathBuf> {
    match configured_workspace() {
        Some(path) => path,
        None => dirs::data_dir().map(|root| root.join("local.trading.workbench")),
    }
}

pub(crate) fn configured_workspace() -> Option<Option<PathBuf>> {
    let path = PathBuf::from(env::var_os("WORKBENCH_DATA_DIR")?);
    Some(path.is_absolute().then_some(path))
}

pub(crate) fn app_directory(app: &tauri::AppHandle) -> tauri::Result<PathBuf> {
    use tauri::Manager;

    match configured_workspace() {
        Some(path) => path.ok_or(tauri::Error::UnknownPath),
        None => app.path().app_data_dir(),
    }
}

pub(crate) fn has_custom_workspace(app: &tauri::AppHandle) -> bool {
    use tauri::Manager;

    let Some(Some(workspace)) = configured_workspace() else {
        return false;
    };
    let Ok(default) = app.path().app_data_dir() else {
        return true;
    };
    if workspace == default {
        return false;
    }
    fs::canonicalize(workspace)
        .ok()
        .zip(fs::canonicalize(default).ok())
        .is_none_or(|(workspace, default)| workspace != default)
}

pub(crate) fn private_directory(path: &Path) -> io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(path)
}

#[cfg(unix)]
pub(crate) fn open_item(item: &OsStr) -> io::Result<()> {
    use std::process::{Command, Stdio};

    #[cfg(target_os = "macos")]
    let opener = "/usr/bin/open";
    #[cfg(not(target_os = "macos"))]
    let opener = "xdg-open";
    let status = Command::new(opener)
        .arg(item)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()?;
    if status.success() {
        Ok(())
    } else {
        Err(io::Error::other("系统未能打开该项目"))
    }
}

#[cfg(windows)]
pub(crate) fn open_item(item: &OsStr) -> io::Result<()> {
    use std::{os::windows::ffi::OsStrExt, ptr::null, ptr::null_mut};
    use windows_sys::Win32::{
        System::Com::{
            CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
        },
        UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
    };

    let mut value: Vec<u16> = item.encode_wide().collect();
    if value.contains(&0) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "无法打开含 NUL 的地址",
        ));
    }
    value.push(0);
    // ShellExecute delegates URL and document associations to the current user's shell.
    let status = unsafe {
        let initialized = CoInitializeEx(
            null(),
            (COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) as u32,
        ) >= 0;
        let opened = ShellExecuteW(
            null_mut(),
            null(),
            value.as_ptr(),
            null(),
            null(),
            SW_SHOWNORMAL,
        );
        if initialized {
            CoUninitialize();
        }
        opened as isize
    };
    if status > 32 {
        Ok(())
    } else {
        Err(io::Error::other(format!("系统未能打开该项目（{status}）")))
    }
}
