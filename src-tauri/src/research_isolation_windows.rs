use std::{
    ffi::{c_void, OsStr},
    fs::OpenOptions,
    io,
    mem::{size_of, zeroed},
    os::windows::ffi::OsStrExt,
    path::{Path, PathBuf},
    ptr::{null, null_mut},
};

use serde::Deserialize;
use uuid::Uuid;
use windows_sys::Win32::{
    Foundation::{
        CloseHandle, DuplicateHandle, LocalFree, DUPLICATE_SAME_ACCESS, HANDLE,
        INVALID_HANDLE_VALUE, WAIT_OBJECT_0, WAIT_TIMEOUT,
    },
    Security::{
        Authorization::{
            GetNamedSecurityInfoW, SetEntriesInAclW, SetNamedSecurityInfoW, EXPLICIT_ACCESS_W,
            GRANT_ACCESS, NO_MULTIPLE_TRUSTEE, REVOKE_ACCESS, SE_FILE_OBJECT, TRUSTEE_IS_SID,
            TRUSTEE_IS_UNKNOWN, TRUSTEE_W,
        },
        FreeSid,
        Isolation::{CreateAppContainerProfile, DeleteAppContainerProfile},
        ACL, DACL_SECURITY_INFORMATION, PSID, SECURITY_CAPABILITIES,
        SUB_CONTAINERS_AND_OBJECTS_INHERIT,
    },
    Storage::FileSystem::{FILE_GENERIC_EXECUTE, FILE_GENERIC_READ},
    System::{
        Console::{GetStdHandle, STD_ERROR_HANDLE, STD_INPUT_HANDLE, STD_OUTPUT_HANDLE},
        JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
            SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
            JOB_OBJECT_LIMIT_ACTIVE_PROCESS, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
            JOB_OBJECT_LIMIT_PROCESS_MEMORY,
        },
        SystemInformation::GetWindowsDirectoryW,
        Threading::{
            CreateProcessW, DeleteProcThreadAttributeList, GetCurrentProcess, GetExitCodeProcess,
            InitializeProcThreadAttributeList, ResumeThread, TerminateProcess,
            UpdateProcThreadAttribute, WaitForSingleObject, CREATE_NO_WINDOW, CREATE_SUSPENDED,
            CREATE_UNICODE_ENVIRONMENT, EXTENDED_STARTUPINFO_PRESENT, LPPROC_THREAD_ATTRIBUTE_LIST,
            PROCESS_INFORMATION, PROC_THREAD_ATTRIBUTE_HANDLE_LIST,
            PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES, STARTF_USESTDHANDLES, STARTUPINFOEXW,
            STARTUPINFOW,
        },
    },
};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SandboxInput {
    args: Vec<String>,
    files: Vec<PathBuf>,
    timeout: u32,
}

pub(crate) fn launch(input: Option<&OsStr>) -> ! {
    let status = input
        .and_then(OsStr::to_str)
        .and_then(|input| serde_json::from_str::<SandboxInput>(input).ok())
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "隔离任务参数无效"))
        .and_then(run);
    match status {
        Ok(code) => std::process::exit(code as i32),
        Err(error) => {
            eprintln!("Windows 研究隔离无法运行：{error}");
            std::process::exit(1);
        }
    }
}

fn wide(value: &OsStr) -> io::Result<Vec<u16>> {
    let mut encoded: Vec<_> = value.encode_wide().collect();
    if encoded.contains(&0) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "隔离任务参数包含 NUL",
        ));
    }
    encoded.push(0);
    Ok(encoded)
}

fn command_line(args: &[String]) -> io::Result<Vec<u16>> {
    let mut command = String::new();
    for argument in args {
        if !command.is_empty() {
            command.push(' ');
        }
        command.push('"');
        let mut slashes = 0;
        for ch in argument.chars() {
            if ch == '\\' {
                slashes += 1;
                continue;
            }
            command.extend(std::iter::repeat_n(
                '\\',
                if ch == '"' { slashes * 2 + 1 } else { slashes },
            ));
            command.push(ch);
            slashes = 0;
        }
        command.extend(std::iter::repeat_n('\\', slashes * 2));
        command.push('"');
    }
    wide(OsStr::new(&command))
}

struct Handle(HANDLE);

impl Handle {
    fn new(value: HANDLE) -> io::Result<Self> {
        if value.is_null() || value == INVALID_HANDLE_VALUE {
            Err(io::Error::last_os_error())
        } else {
            Ok(Self(value))
        }
    }
}

impl Drop for Handle {
    fn drop(&mut self) {
        unsafe {
            CloseHandle(self.0);
        }
    }
}

struct Allocation(*mut c_void);

impl Drop for Allocation {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                LocalFree(self.0);
            }
        }
    }
}

struct Container {
    name: Vec<u16>,
    sid: PSID,
    files: Vec<PathBuf>,
    acl_lock: std::fs::File,
}

impl Container {
    fn grant(files: Vec<PathBuf>) -> io::Result<Self> {
        let root = crate::platform::workspace_directory()
            .ok_or_else(|| io::Error::other("找不到本机工作台目录"))?;
        crate::platform::private_directory(&root)?;
        let acl_lock = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(root.join("research-acl.lock"))?;
        let name = wide(OsStr::new(&format!(
            "QuantWorkbench.Research.{}",
            Uuid::new_v4().simple()
        )))?;
        let mut sid = null_mut();
        let status = unsafe {
            CreateAppContainerProfile(name.as_ptr(), name.as_ptr(), null(), null(), 0, &mut sid)
        };
        if status < 0 {
            return Err(io::Error::other(format!(
                "无法建立 AppContainer（0x{:08x}）",
                status as u32
            )));
        }
        let mut container = Self {
            name,
            sid,
            files: Vec::new(),
            acl_lock,
        };
        container.acl_lock.lock()?;
        let granted: io::Result<()> = (|| {
            for path in files {
                change_acl(&path, sid, GRANT_ACCESS)?;
                container.files.push(path);
            }
            Ok(())
        })();
        container.acl_lock.unlock()?;
        granted?;
        Ok(container)
    }
}

impl Drop for Container {
    fn drop(&mut self) {
        if self.acl_lock.lock().is_ok() {
            for path in self.files.iter().rev() {
                let _ = change_acl(path, self.sid, REVOKE_ACCESS);
            }
            let _ = self.acl_lock.unlock();
        }
        unsafe {
            DeleteAppContainerProfile(self.name.as_ptr());
            FreeSid(self.sid);
        }
    }
}

fn check_status(value: u32) -> io::Result<()> {
    if value == 0 {
        Ok(())
    } else {
        Err(io::Error::from_raw_os_error(value as i32))
    }
}

fn change_acl(path: &Path, sid: PSID, mode: i32) -> io::Result<()> {
    let name = wide(path.as_os_str())?;
    let mut old_acl: *mut ACL = null_mut();
    let mut descriptor = Allocation(null_mut());
    let mut new_acl: *mut ACL = null_mut();
    let trustee = TRUSTEE_W {
        pMultipleTrustee: null_mut(),
        MultipleTrusteeOperation: NO_MULTIPLE_TRUSTEE,
        TrusteeForm: TRUSTEE_IS_SID,
        TrusteeType: TRUSTEE_IS_UNKNOWN,
        ptstrName: sid.cast(),
    };
    let access = EXPLICIT_ACCESS_W {
        grfAccessPermissions: FILE_GENERIC_READ | FILE_GENERIC_EXECUTE,
        grfAccessMode: mode,
        grfInheritance: if path.is_dir() {
            SUB_CONTAINERS_AND_OBJECTS_INHERIT
        } else {
            0
        },
        Trustee: trustee,
    };
    // The Win32 allocator owns both returned descriptors. The paths stay pinned during each call.
    unsafe {
        check_status(GetNamedSecurityInfoW(
            name.as_ptr(),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION,
            null_mut(),
            null_mut(),
            &mut old_acl,
            null_mut(),
            &mut descriptor.0,
        ))?;
        if old_acl.is_null() {
            return Err(io::Error::other("研究资源缺少可限制的文件权限"));
        }
        let result = SetEntriesInAclW(1, &access, old_acl, &mut new_acl);
        let _allocated = Allocation(new_acl.cast());
        check_status(result)?;
        check_status(SetNamedSecurityInfoW(
            name.as_ptr(),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION,
            null_mut(),
            null_mut(),
            new_acl,
            null(),
        ))
    }
}

struct Attributes {
    buffer: Vec<usize>,
}

impl Attributes {
    fn new() -> io::Result<Self> {
        let mut capacity = 0;
        unsafe {
            InitializeProcThreadAttributeList(null_mut(), 2, 0, &mut capacity);
        }
        let mut buffer = vec![0usize; capacity.div_ceil(size_of::<usize>())];
        let status = unsafe {
            InitializeProcThreadAttributeList(buffer.as_mut_ptr().cast(), 2, 0, &mut capacity)
        };
        if status == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(Self { buffer })
    }

    fn pointer(&mut self) -> LPPROC_THREAD_ATTRIBUTE_LIST {
        self.buffer.as_mut_ptr().cast()
    }

    fn set<T>(&mut self, attribute: u32, value: &T) -> io::Result<()> {
        let status = unsafe {
            UpdateProcThreadAttribute(
                self.pointer(),
                0,
                attribute as usize,
                (value as *const T).cast(),
                size_of::<T>(),
                null_mut(),
                null(),
            )
        };
        if status != 0 {
            Ok(())
        } else {
            Err(io::Error::last_os_error())
        }
    }
}

impl Drop for Attributes {
    fn drop(&mut self) {
        unsafe {
            DeleteProcThreadAttributeList(self.pointer());
        }
    }
}

fn duplicate_stdio(id: u32) -> io::Result<Handle> {
    let mut duplicate = null_mut();
    let result = unsafe {
        let current = GetCurrentProcess();
        DuplicateHandle(
            current,
            GetStdHandle(id),
            current,
            &mut duplicate,
            0,
            1,
            DUPLICATE_SAME_ACCESS,
        )
    };
    if result == 0 {
        return Err(io::Error::last_os_error());
    }
    Handle::new(duplicate)
}

fn environment() -> io::Result<Vec<u16>> {
    let mut root = vec![0u16; 32768];
    let length = unsafe { GetWindowsDirectoryW(root.as_mut_ptr(), root.len() as u32) } as usize;
    if length == 0 || length >= root.len() {
        return Err(io::Error::last_os_error());
    }
    let mut variables: Vec<u16> = "SystemRoot=".encode_utf16().collect();
    variables.extend_from_slice(&root[..length]);
    variables.extend_from_slice(&[0, 0]);
    Ok(variables)
}

fn run(input: SandboxInput) -> io::Result<u32> {
    if input.args.is_empty()
        || input.args.len() > 16
        || input.files.is_empty()
        || input.files.len() > 8
        || !(1_000..=20_000).contains(&input.timeout)
    {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "研究隔离参数超出范围",
        ));
    }
    let executable = PathBuf::from(&input.args[0]).canonicalize()?;
    let mut files = input
        .files
        .iter()
        .map(|file| file.canonicalize())
        .collect::<io::Result<Vec<_>>>()?;
    files.sort_unstable();
    files.dedup();
    if files.iter().any(|file| file.parent().is_none())
        || !files.iter().any(|file| executable.starts_with(file))
    {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "没有获准的研究程序",
        ));
    }
    let cwd = wide(
        executable
            .parent()
            .ok_or_else(|| io::Error::other("找不到研究程序目录"))?
            .as_os_str(),
    )?;
    let application = wide(executable.as_os_str())?;
    let mut command = command_line(&input.args)?;
    let environment = environment()?;
    let container = Container::grant(files)?;
    let stdin = duplicate_stdio(STD_INPUT_HANDLE)?;
    let stdout = duplicate_stdio(STD_OUTPUT_HANDLE)?;
    let stderr = duplicate_stdio(STD_ERROR_HANDLE)?;
    let handles = [stdin.0, stdout.0, stderr.0];
    let capabilities = SECURITY_CAPABILITIES {
        AppContainerSid: container.sid,
        Capabilities: null_mut(),
        CapabilityCount: 0,
        Reserved: 0,
    };
    let mut attributes = Attributes::new()?;
    attributes.set(PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES, &capabilities)?;
    attributes.set(PROC_THREAD_ATTRIBUTE_HANDLE_LIST, &handles)?;
    let job = Handle::new(unsafe { CreateJobObjectW(null(), null()) })?;
    // Start the child suspended so no user code can run before the job limits are in place.
    unsafe {
        let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = zeroed();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_ACTIVE_PROCESS
            | JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            | JOB_OBJECT_LIMIT_PROCESS_MEMORY;
        limits.BasicLimitInformation.ActiveProcessLimit = 1;
        limits.ProcessMemoryLimit = 768 * 1024 * 1024;
        if SetInformationJobObject(
            job.0,
            JobObjectExtendedLimitInformation,
            (&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
            size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        ) == 0
        {
            return Err(io::Error::last_os_error());
        }
        let mut startup: STARTUPINFOEXW = zeroed();
        startup.StartupInfo = STARTUPINFOW {
            cb: size_of::<STARTUPINFOEXW>() as u32,
            dwFlags: STARTF_USESTDHANDLES,
            hStdInput: stdin.0,
            hStdOutput: stdout.0,
            hStdError: stderr.0,
            ..zeroed()
        };
        startup.lpAttributeList = attributes.pointer();
        let mut result: PROCESS_INFORMATION = zeroed();
        if CreateProcessW(
            application.as_ptr(),
            command.as_mut_ptr(),
            null(),
            null(),
            1,
            CREATE_NO_WINDOW
                | CREATE_SUSPENDED
                | CREATE_UNICODE_ENVIRONMENT
                | EXTENDED_STARTUPINFO_PRESENT,
            environment.as_ptr().cast(),
            cwd.as_ptr(),
            &startup.StartupInfo,
            &mut result,
        ) == 0
        {
            return Err(io::Error::last_os_error());
        }
        let process = Handle::new(result.hProcess)?;
        let thread = Handle::new(result.hThread)?;
        if AssignProcessToJobObject(job.0, process.0) == 0 || ResumeThread(thread.0) == u32::MAX {
            let error = io::Error::last_os_error();
            TerminateProcess(process.0, 1);
            return Err(error);
        }
        match WaitForSingleObject(process.0, input.timeout) {
            WAIT_OBJECT_0 => {
                let mut code = 1;
                if GetExitCodeProcess(process.0, &mut code) == 0 {
                    Err(io::Error::last_os_error())
                } else {
                    Ok(code)
                }
            }
            WAIT_TIMEOUT => {
                TerminateProcess(process.0, 124);
                Ok(124)
            }
            _ => Err(io::Error::last_os_error()),
        }
    }
}
