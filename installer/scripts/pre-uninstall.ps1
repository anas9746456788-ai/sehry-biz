<#
.SYNOPSIS
Cleanly stops and unregisters Shehry Biz Windows services before uninstall.
Preserves persistent database, uploads, .env, and backups in {DataDir} unless -PurgeData is explicitly specified.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$InstallDir,
    [string]$DataDir = "C:\ProgramData\ShehryBiz",
    [switch]$PurgeData
)

$ErrorActionPreference = "Continue"
Set-StrictMode -Version Latest

$InstallDir = $InstallDir.TrimEnd("\")
$DataDir = $DataDir.TrimEnd("\")

$commonPath = Join-Path $InstallDir "scripts\common.ps1"
if (Test-Path -LiteralPath $commonPath) {
    . $commonPath
}
else {
    $script:SVC_DB = "ShehryBiz-DB"
    $script:SVC_APP = "ShehryBiz-App"
    $script:SVC_TUNNEL = "ShehryBiz-Tunnel"
}

function Remove-WinSwService {
    param([string]$ServiceName, [string]$ExePath)
    if (Get-Service -Name $ServiceName -ErrorAction SilentlyContinue) {
        Write-Host "Stopping $ServiceName..."
        try { Stop-Service -Name $ServiceName -Force -ErrorAction SilentlyContinue } catch {}
        Start-Sleep -Seconds 2
        if ($ExePath -and (Test-Path -LiteralPath $ExePath)) {
            & $ExePath uninstall 2>$null | Out-Null
        }
        if (Get-Service -Name $ServiceName -ErrorAction SilentlyContinue) {
            & sc.exe delete $ServiceName 2>$null | Out-Null
        }
    }
}

# 1. Stop and uninstall Tunnel & App WinSW services
$servicesDir = Join-Path $InstallDir "services"
Remove-WinSwService -ServiceName $script:SVC_TUNNEL -ExePath (Join-Path $servicesDir "ShehryBiz-Tunnel.exe")
Remove-WinSwService -ServiceName $script:SVC_APP    -ExePath (Join-Path $servicesDir "ShehryBiz-App.exe")

# 2. Stop and unregister PostgreSQL native service
$pgCtl = Join-Path $InstallDir "runtime\postgres\bin\pg_ctl.exe"
if (Get-Service -Name $script:SVC_DB -ErrorAction SilentlyContinue) {
    Write-Host "Stopping $script:SVC_DB..."
    try { Stop-Service -Name $script:SVC_DB -Force -ErrorAction SilentlyContinue } catch {}
    Start-Sleep -Seconds 3
    if (Test-Path -LiteralPath $pgCtl) {
        & $pgCtl unregister -N $script:SVC_DB 2>$null | Out-Null
    }
    if (Get-Service -Name $script:SVC_DB -ErrorAction SilentlyContinue) {
        & sc.exe delete $script:SVC_DB 2>$null | Out-Null
    }
}

# 3. Unregister scheduled local backup task if present
try {
    $task = Get-ScheduledTask -TaskName "Shehry Biz Local Nightly Backup" -ErrorAction SilentlyContinue
    if ($null -ne $task) {
        Unregister-ScheduledTask -TaskName "Shehry Biz Local Nightly Backup" -Confirm:$false -ErrorAction SilentlyContinue
    }
}
catch {}

# 4. Safely detach the uploads directory junction WITHOUT touching {DataDir}\uploads
$uploadsJunction = Join-Path $InstallDir "app\storage\uploads"
if (Test-Path -LiteralPath $uploadsJunction) {
    $item = Get-Item -LiteralPath $uploadsJunction -Force -ErrorAction SilentlyContinue
    if ($item -and (($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0)) {
        & cmd.exe /c "rmdir `"$uploadsJunction`"" 2>$null | Out-Null
    }
}

# 5. Optional data purge (never enabled by default)
if ($PurgeData -and (Test-Path -LiteralPath $DataDir)) {
    Write-Host "Purging data directory '$DataDir' as requested..."
    Remove-Item -LiteralPath $DataDir -Recurse -Force -ErrorAction SilentlyContinue
}
else {
    Write-Host "Persistent data preserved at '$DataDir'."
}

exit 0
