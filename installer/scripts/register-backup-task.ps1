<#
.SYNOPSIS
Registers a daily Windows Scheduled Task running backup-now.ps1 as SYSTEM.
#>
[CmdletBinding()]
param(
    [string]$InstallDir = (Split-Path -Parent $PSScriptRoot),
    [string]$DataDir = "C:\ProgramData\ShehryBiz",
    [string]$BackupRoot = "",
    [ValidateRange(1, 3650)]
    [int]$RetentionDays = 30,
    [datetime]$At = [datetime]::Today.AddHours(2)
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

. (Join-Path $InstallDir "scripts\common.ps1")
Assert-Administrator

$backupScript = (Resolve-Path -LiteralPath (Join-Path $InstallDir "scripts\backup-now.ps1")).Path
$powerShell = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
$argParts = @(
    "-NoProfile",
    "-NonInteractive",
    "-ExecutionPolicy Bypass",
    "-File `"$backupScript`"",
    "-InstallDir `"$InstallDir`"",
    "-DataDir `"$DataDir`"",
    "-RetentionDays $RetentionDays"
)
if (-not [string]::IsNullOrWhiteSpace($BackupRoot)) {
    $argParts += "-BackupRoot `"$BackupRoot`""
}

$action    = New-ScheduledTaskAction -Execute $powerShell -Argument ($argParts -join " ")
$trigger   = New-ScheduledTaskTrigger -Daily -At $At
$principal = New-ScheduledTaskPrincipal -UserId "NT AUTHORITY\SYSTEM" -LogonType ServiceAccount -RunLevel Highest
$settings  = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 2) -MultipleInstances IgnoreNew

Register-ScheduledTask `
    -TaskName "Shehry Biz Local Nightly Backup" `
    -Action $action `
    -Trigger $trigger `
    -Principal $principal `
    -Settings $settings `
    -Description "Verified nightly backup of Shehry Biz PostgreSQL database and uploads." `
    -Force | Out-Null

Write-Host "Scheduled task 'Shehry Biz Local Nightly Backup' registered to run daily at $($At.ToString('HH:mm'))."
