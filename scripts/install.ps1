param([switch]$Check)

$ErrorActionPreference = "Stop"
if ($env:OS -ne "Windows_NT") {
    throw "This installer is for Windows. Use the shell installer on macOS or Ubuntu."
}

$workbenchTemp = Join-Path ([IO.Path]::GetTempPath()) ("qw-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $workbenchTemp | Out-Null
try {
    $archive = Join-Path $workbenchTemp "source.tar.gz"
    $source = Join-Path $workbenchTemp "source"
    $archiveUrl = "https://codeload.github.com/andyxsoft/tradingview-free-backtester/tar.gz/refs/heads/main"
    Write-Host "Downloading the GlossaQuant source archive..."
    Invoke-WebRequest -Uri $archiveUrl -UseBasicParsing -TimeoutSec 120 -OutFile $archive

    New-Item -ItemType Directory -Path $source | Out-Null
    & tar.exe -xzf $archive -C $source --strip-components=1
    if ($LASTEXITCODE -ne 0) { throw "Could not extract the GlossaQuant source archive." }

    $installer = Join-Path $source "scripts/setup-windows.ps1"
    $installerArguments = @()
    if ($Check) { $installerArguments += "-Check" }
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $installer @installerArguments
    if ($LASTEXITCODE -ne 0) { throw "GlossaQuant setup failed with exit code $LASTEXITCODE." }
} finally {
    Remove-Item -LiteralPath $workbenchTemp -Recurse -Force
}
