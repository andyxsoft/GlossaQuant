param([string]$Stage, [string]$Destination, [string]$Program, [string]$AppId, [string]$Workspace)

$ErrorActionPreference = "Stop"
$shell = New-Object -ComObject WScript.Shell
if (Test-Path -LiteralPath $Destination) {
    $existing = $shell.CreateShortcut($Destination)
    if (!$existing.TargetPath) { throw "开始菜单已有同名快捷方式 $Destination" }
    if ($existing.TargetPath -ne $Program) {
        $marker = Join-Path (Split-Path -Parent $existing.TargetPath) "workbench-id"
        if (!(Test-Path -LiteralPath $marker -PathType Leaf) -or (Get-Content -LiteralPath $marker -Raw).Trim() -ne $AppId) {
            throw "开始菜单已有同名快捷方式 $Destination"
        }
    }
}
$shortcut = $shell.CreateShortcut($Stage)
$shortcut.TargetPath = $Program
$shortcut.Arguments = "--browser"
if ($Workspace) {
    $shortcut.Arguments += ' --data-dir "' + ($Workspace -replace '\\$', '\\') + '"'
}
$shortcut.WorkingDirectory = Split-Path -Parent $Program
$shortcut.IconLocation = (Join-Path $shortcut.WorkingDirectory "icon.ico") + ",0"
$shortcut.WindowStyle = 7
$shortcut.Save()

$legacy = Join-Path (Split-Path -Parent $Destination) "Quant Workbench.lnk"
if (Test-Path -LiteralPath $legacy -PathType Leaf) {
    $old = $shell.CreateShortcut($legacy)
    if ($old.TargetPath -eq $Program -and $old.Arguments -eq "--browser") { Write-Output "remove-legacy" }
}
