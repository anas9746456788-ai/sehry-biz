[CmdletBinding()]
param(
  [string]$ScriptPath = (Join-Path $PSScriptRoot "windows-nightly-backup.ps1"),
  [datetime]$At = [datetime]::Today.AddHours(2)
)

$ErrorActionPreference = "Stop"
$resolvedScript = (Resolve-Path -LiteralPath $ScriptPath).Path
$taskUser = if ($env:USERDOMAIN) { "$env:USERDOMAIN\$env:USERNAME" } else { $env:USERNAME }
$powerShell = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
$arguments = "-NoProfile -ExecutionPolicy RemoteSigned -File `"$resolvedScript`""
$action = New-ScheduledTaskAction -Execute $powerShell -Argument $arguments
$trigger = New-ScheduledTaskTrigger -Daily -At $At
$principal = New-ScheduledTaskPrincipal -UserId $taskUser -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 4) -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName "Shehry Biz Nightly Backup" -Action $action -Trigger $trigger `
  -Principal $principal -Settings $settings -Description "Verified database and uploads backup to this PC."
