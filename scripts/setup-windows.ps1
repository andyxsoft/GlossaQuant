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

function Get-Python {
    if ($env:WORKBENCH_PYTHON -and (Test-Path $env:WORKBENCH_PYTHON)) {
        return $env:WORKBENCH_PYTHON
    }
    $known = Join-Path $env:LOCALAPPDATA "Programs/Python/Python312/python.exe"
    if (Test-Path $known) { return $known }
    if (Get-Command py.exe -ErrorAction SilentlyContinue) {
        try {
            $python = & py.exe -3.12 -c "import sys; print(sys.executable)" 2>$null
            if ($LASTEXITCODE -eq 0 -and (Test-Path $python)) { return $python }
        } catch { return $null }
    }
    return $null
}

function Test-BuildTools {
    if ($env:VSCMD_VER) { return $true }
    $finder = Join-Path ${env:ProgramFiles(x86)} "Microsoft Visual Studio/Installer/vswhere.exe"
    if (!(Test-Path $finder)) { return $false }
    return [bool](& $finder -latest -products "*" -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath)
}

function Use-Winget {
    if (!(Get-Command winget.exe -ErrorAction SilentlyContinue)) {
        throw "缺少 Windows App Installer。请安装 WinGet 后重试。"
    }
}

$hasNode = Test-Node
$hasRust = Test-Rust
$hasBuildTools = Test-BuildTools
$python = Get-Python
if ($Check) {
    if (!$hasNode) { Write-Host "缺少 Node.js 22.20+ 或 npm。" }
    if (!$hasRust) { Write-Host "缺少 Rust 1.95+ 或 Cargo。" }
    if (!$hasBuildTools) { Write-Host "缺少 Visual Studio C++ Build Tools。" }
    if (!$python) { Write-Host "缺少 Python 3.12。" }
    if (!$hasNode -or !$hasRust -or !$hasBuildTools -or !$python) { exit 1 }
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
}
if (!$hasBuildTools) {
    Use-Winget
    & winget.exe install --exact --id Microsoft.VisualStudio.2022.BuildTools --source winget --override "--passive --wait --norestart --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
    if ($LASTEXITCODE -ne 0 -or !(Test-BuildTools)) { throw "C++ Build Tools 准备失败，请完成系统安装后重试。" }
}
if (!$hasRust) {
    if (!(Get-Command rustup.exe -ErrorAction SilentlyContinue)) {
        $installer = Join-Path $setupRoot "rustup-init.exe"
        Invoke-WebRequest "https://static.rust-lang.org/rustup/dist/x86_64-pc-windows-msvc/rustup-init.exe" -OutFile $installer
        & $installer -y --profile minimal --default-toolchain none --no-modify-path
        if ($LASTEXITCODE -ne 0) { throw "Rust 初始化失败。" }
    }
    & rustup.exe toolchain install 1.100.0-x86_64-pc-windows-msvc --profile minimal --no-self-update
    if ($LASTEXITCODE -ne 0) { throw "Rust 工具链安装失败。" }
    $compiler = & rustup.exe which --toolchain 1.100.0-x86_64-pc-windows-msvc rustc
    $env:Path = "$(Split-Path -Parent $compiler);$env:Path"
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
& npm.cmd ci --include=dev --no-audit --no-fund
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
