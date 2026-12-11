param([switch]$Check)

$ErrorActionPreference = "Stop"
Set-Location (Split-Path -Parent $PSScriptRoot)
if ($env:OS -ne "Windows_NT" -or [Environment]::OSVersion.Version.Build -lt 22000) {
    throw "此入口需要 Windows 11。"
}
if ([Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne "X64") {
    throw "此入口需要 Windows 11 x64。"
}
if (!(Test-Path "package-lock.json") -or !(Test-Path "src-tauri/Cargo.lock")) {
    throw "源码或锁文件不完整。"
}

$setupRoot = Join-Path (Get-Location) "src-tauri/target/setup"
$cargoBin = if ($env:CARGO_HOME) { Join-Path $env:CARGO_HOME "bin" } else { Join-Path $env:USERPROFILE ".cargo/bin" }
$nodeVersion = "24.22.3"
$rustToolchain = "1.100.0-x86_64-pc-windows-msvc"
$nodeFolder = Join-Path $setupRoot "node-v$nodeVersion-win-x64"
$env:Path = "$env:Path;$cargoBin;$nodeFolder"
$env:RUSTUP_AUTO_INSTALL = "0"

function Test-Node {
    try {
        $release = & node.exe --version
        return $LASTEXITCODE -eq 0 -and [version]($release.TrimStart("v")) -ge [version]"22.20.0" -and
            [bool](Get-Command npm.cmd -ErrorAction SilentlyContinue)
    } catch { return $false }
}

function Test-Rust {
    try {
        $release = ((& rustc.exe --version) -split " ")[1]
        return $LASTEXITCODE -eq 0 -and [version]$release -ge [version]"1.95.0" -and
            [bool](Get-Command cargo.exe -ErrorAction SilentlyContinue)
    } catch { return $false }
}

function Find-Rust {
    if (Test-Rust) { return $true }
    if (!(Get-Command rustup.exe -ErrorAction SilentlyContinue)) { return $false }
    try {
        $compiler = & rustup.exe which --toolchain $rustToolchain rustc 2>$null
        if ($LASTEXITCODE -ne 0 -or !$compiler) { return $false }
    } catch { return $false }
    $originalPath = $env:Path
    $env:Path = "$(Split-Path -Parent $compiler);$originalPath"
    if (Test-Rust) { return $true }
    $env:Path = $originalPath
    return $false
}

function Test-Python([string]$Executable) {
    if (!$Executable -or !(Test-Path -LiteralPath $Executable -PathType Leaf)) { return $false }
    try {
        & $Executable -IB -c "import ensurepip, sys, venv; sys.exit(not (sys.version_info[:2] == (3, 12) and sys.maxsize > 2**32))" >$null 2>$null
        return $LASTEXITCODE -eq 0
    } catch { return $false }
}

function Get-Python {
    $known = Join-Path $env:LOCALAPPDATA "Programs/Python/Python312/python.exe"
    foreach ($candidate in @($env:WORKBENCH_PYTHON, $known)) {
        if (Test-Python $candidate) { return $candidate }
    }
    if (Get-Command py.exe -ErrorAction SilentlyContinue) {
        try {
            $registered = & py.exe -0p 2>$null
            foreach ($entry in $registered) {
                if ($entry -match '^\s*-(?:V:)?(?:\S+/)?3\.12(?:-64)?\s+(?:\*\s+)?(.+?python\.exe)\s*$') {
                    $candidate = $Matches[1]
                    if (Test-Python $candidate) { return $candidate }
                }
            }
        } catch { Write-Verbose "Python Launcher did not find Python 3.12." }
    }
    $storeAliasPath = Join-Path $env:LOCALAPPDATA "Microsoft\WindowsApps\*"
    foreach ($command in (Get-Command python.exe -CommandType Application -All -ErrorAction SilentlyContinue)) {
        if ($command.Source -notlike $storeAliasPath -and (Test-Python $command.Source)) {
            return $command.Source
        }
    }
    return $null
}

function Test-BuildTools {
    if ($env:VSCMD_VER) { return $true }
    $finder = Join-Path ${env:ProgramFiles(x86)} "Microsoft Visual Studio/Installer/vswhere.exe"
    if (!(Test-Path $finder)) { return $false }
    return [bool](& $finder -latest -products "*" -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath)
}

function Test-WindowsSdk {
    $sdkRoot = Get-ItemPropertyValue -Path "HKLM:\SOFTWARE\Microsoft\Windows Kits\Installed Roots" `
        -Name KitsRoot10 -ErrorAction SilentlyContinue
    if (!$sdkRoot) { return $false }
    $libraries = Join-Path $sdkRoot "Lib"
    foreach ($version in (Get-ChildItem -LiteralPath $libraries -Directory -ErrorAction SilentlyContinue)) {
        $rc = Join-Path $sdkRoot "bin\$($version.Name)\x64\rc.exe"
        if ((Test-Path -LiteralPath (Join-Path $version.FullName "um\x64\kernel32.lib") -PathType Leaf) -and
            (Test-Path -LiteralPath (Join-Path $version.FullName "ucrt\x64\ucrt.lib") -PathType Leaf) -and
            (Test-Path -LiteralPath $rc -PathType Leaf)) { return $true }
    }
    return $false
}

function Use-Winget {
    if (Get-Command winget.exe -ErrorAction SilentlyContinue) { return }
    try {
        Add-AppxPackage -RegisterByFamilyName -MainPackage Microsoft.DesktopAppInstaller_8wekyb3d8bbwe
    } catch { Write-Verbose "Windows App Installer could not be registered." }
    $appAliases = Join-Path $env:LOCALAPPDATA "Microsoft\WindowsApps"
    $env:Path = "$env:Path;$appAliases"
    if (!(Get-Command winget.exe -ErrorAction SilentlyContinue)) {
        throw "无法使用 WinGet。请在 Microsoft Store 安装或更新 App Installer 后重试。"
    }
}

$hasNode = Test-Node
$hasRust = Find-Rust
$hasBuildTools = Test-BuildTools
$hasWindowsSdk = Test-WindowsSdk
$python = Get-Python
if ($Check) {
    if (!$hasNode) { Write-Host "缺少 Node.js 22.20+ 或 npm。" }
    if (!$hasRust) { Write-Host "缺少 Rust 1.95+ 或 Cargo。" }
    if (!$hasBuildTools) { Write-Host "缺少 Visual Studio C++ Build Tools。" }
    if (!$hasWindowsSdk) { Write-Host "缺少 Windows SDK 的 x64 库或资源编译器。" }
    if (!$python) { Write-Host "缺少支持 venv 和 pip 的 64 位 Python 3.12。" }
    if (!$hasNode -or !$hasRust -or !$hasBuildTools -or !$hasWindowsSdk -or !$python) { exit 1 }
    Write-Host "环境检查通过。"
    exit 0
}

New-Item -ItemType Directory -Force $setupRoot | Out-Null
if (!$hasNode) {
    $archive = Join-Path $setupRoot "node-$nodeVersion-win-x64.zip"
    Invoke-WebRequest "https://nodejs.org/dist/v$nodeVersion/node-v$nodeVersion-win-x64.zip" -OutFile $archive
    if ((Get-FileHash -Algorithm SHA256 $archive).Hash.ToLowerInvariant() -ne "e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f") {
        throw "Node.js 下载包 SHA-256 校验失败。"
    }
    Expand-Archive -LiteralPath $archive -DestinationPath $setupRoot -Force
    $env:Path = "$nodeFolder;$env:Path"
    if (!(Test-Node)) { throw "下载的 Node.js 或 npm 无法运行。" }
}
if (!$hasBuildTools) {
    Use-Winget
    & winget.exe install --exact --id Microsoft.VisualStudio.2022.BuildTools --source winget --override "--passive --wait --norestart --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
    if ($LASTEXITCODE -ne 0 -or !(Test-BuildTools)) { throw "C++ Build Tools 准备失败，请完成系统安装后重试。" }
}
if (!(Test-WindowsSdk)) {
    Use-Winget
    & winget.exe install --exact --id Microsoft.WindowsSDK.10.0.26100 --source winget
    if ($LASTEXITCODE -ne 0 -or !(Test-WindowsSdk)) { throw "Windows SDK 准备失败，请完成系统安装后重试。" }
}
if (!$hasRust) {
    if (!(Get-Command rustup.exe -ErrorAction SilentlyContinue)) {
        $installer = Join-Path $setupRoot "rustup-init.exe"
        Invoke-WebRequest "https://static.rust-lang.org/rustup/dist/x86_64-pc-windows-msvc/rustup-init.exe" -OutFile $installer
        & $installer -y --profile minimal --default-toolchain none --no-modify-path
        if ($LASTEXITCODE -ne 0) { throw "Rust 初始化失败。" }
    }
    & rustup.exe toolchain install $rustToolchain --profile minimal --no-self-update
    if ($LASTEXITCODE -ne 0) { throw "Rust 工具链安装失败。" }
    if (!(Find-Rust)) { throw "已安装的 Rust 工具链无法运行。" }
}
if (!$python) {
    Use-Winget
    & winget.exe install --exact --id Python.Python.3.12 --source winget --scope user
    if ($LASTEXITCODE -ne 0) { throw "Python 3.12 安装失败。" }
    $python = Get-Python
    if (!$python) { throw "找不到已安装的 Python 3.12。" }
}
$env:WORKBENCH_PYTHON = $python
$config = Get-Content -Raw "src-tauri/tauri.conf.json" | ConvertFrom-Json
$legacyDir = Join-Path $env:LOCALAPPDATA "Quant Workbench"
$legacyMarker = Join-Path $legacyDir "workbench-id"
if (!$env:WORKBENCH_INSTALL_DIR) {
    $env:WORKBENCH_INSTALL_DIR = if ((Test-Path $legacyMarker -PathType Leaf) -and
        (Get-Content -Raw $legacyMarker).Trim() -eq $config.identifier) { $legacyDir } else {
        Join-Path $env:LOCALAPPDATA $config.productName
    }
}
& npm.cmd ci --include=dev --include=optional --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { throw "npm ci 失败。" }
& npm.cmd run workbench:install
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$installDir = $env:WORKBENCH_INSTALL_DIR
$menu = [Environment]::GetFolderPath("Programs")
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut((Join-Path $menu "$($config.productName).lnk"))
$program = Join-Path $installDir "trading-workbench.exe"
if ($shortcut.TargetPath -and $shortcut.TargetPath -ne $program) {
    $oldMarker = Join-Path (Split-Path -Parent $shortcut.TargetPath) "workbench-id"
    if (!(Test-Path $oldMarker) -or (Get-Content -Raw $oldMarker).Trim() -ne $config.identifier) {
        throw "开始菜单已有同名快捷方式，安装位置为 $installDir。"
    }
}
$shortcut.TargetPath = $program
$shortcut.Arguments = "--browser"
$shortcut.WorkingDirectory = $installDir
$shortcut.Save()
$legacyShortcutPath = Join-Path $menu "Quant Workbench.lnk"
if (Test-Path -LiteralPath $legacyShortcutPath -PathType Leaf) {
    $legacyShortcut = $shell.CreateShortcut($legacyShortcutPath)
    if ($legacyShortcut.TargetPath -eq $program -and $legacyShortcut.Arguments -eq "--browser") {
        Remove-Item -LiteralPath $legacyShortcutPath
    }
}
Write-Host "可从开始菜单打开 $($config.productName)。"
