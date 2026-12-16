<#
.SYNOPSIS
Administrative helper to inspect, start, stop, or restart all Shehry Biz Windows services.
#>
[CmdletBinding()]
param(
    [ValidateSet("status", "start", "stop", "restart")]
    [string]$Action = "status",
    [string]$InstallDir = (Split-Path -Parent $PSScriptRoot),
    [string]$DataDir = "C:\ProgramData\ShehryBiz",
    [switch]$PauseOnExit
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

. (Join-Path $InstallDir "scripts\common.ps1")

$envPath = Join-Path $DataDir ".env"
$envValues = Read-EnvFile -Path $envPath
$pgPort = [int](if ($envValues.Contains("POSTGRES_PORT") -and $envValues["POSTGRES_PORT"]) { $envValues["POSTGRES_PORT"] } else { 5439 })
$pgUser = if ($envValues.Contains("POSTGRES_USER") -and $envValues["POSTGRES_USER"]) { [string]$envValues["POSTGRES_USER"] } else { "shehry_app" }
$appPort = [int](if ($envValues.Contains("PORT") -and $envValues["PORT"]) { $envValues["PORT"] } else { 3000 })
$hasTunnel = ($envValues.Contains("TUNNEL_TOKEN") -and -not [string]::IsNullOrWhiteSpace([string]$envValues["TUNNEL_TOKEN"]))

function Show-Status {
    Write-Host ""
    Write-Host "=== Shehry Biz ERP Service Status ===" -ForegroundColor Cyan
    foreach ($name in @($script:SVC_DB, $script:SVC_APP, $script:SVC_TUNNEL)) {
        $svc = Get-Service -Name $name -ErrorAction SilentlyContinue
        if ($null -eq $svc) {
            Write-Host ("  {0,-20} : NOT INSTALLED" -f $name) -ForegroundColor Yellow
        }
        else {
            $color = if ($svc.Status -eq "Running") { "Green" } else { "Yellow" }
            Write-Host ("  {0,-20} : {1,-10} (StartType: {2})" -f $name, $svc.Status, $svc.StartType) -ForegroundColor $color
        }
    }
    Write-Host ""
    Write-Host "  Local URL          : http://localhost:$appPort"
    if ($envValues.Contains("APP_ORIGIN") -and $envValues["APP_ORIGIN"]) {
        Write-Host "  Configured Origin  : $($envValues['APP_ORIGIN'])"
    }
    Write-Host "  PostgreSQL Port    : $pgPort (127.0.0.1)"
    Write-Host "  Data Directory     : $DataDir"
    Write-Host ""
}

try {
    if ($Action -ne "status") {
        Assert-Administrator
    }

    switch ($Action) {
        "status" {
            Show-Status
        }
        "stop" {
            if (Test-ServiceExists $script:SVC_TUNNEL) { Stop-ServiceChecked -Name $script:SVC_TUNNEL }
            if (Test-ServiceExists $script:SVC_APP)    { Stop-ServiceChecked -Name $script:SVC_APP }
            if (Test-ServiceExists $script:SVC_DB)     { Stop-ServiceChecked -Name $script:SVC_DB }
            Show-Status
        }
        "start" {
            Start-ServiceChecked -Name $script:SVC_DB
            Wait-PostgresReady -PgIsReadyPath (Join-Path $InstallDir "runtime\postgres\bin\pg_isready.exe") -PgPort $pgPort -PgUser $pgUser -TimeoutSeconds 60
            Start-ServiceChecked -Name $script:SVC_APP
            Wait-AppHttpReady -Url "http://127.0.0.1:$appPort/login" -TimeoutSeconds 60
            if ($hasTunnel -and (Test-ServiceExists $script:SVC_TUNNEL)) {
                Start-ServiceChecked -Name $script:SVC_TUNNEL
            }
            Show-Status
        }
        "restart" {
            if (Test-ServiceExists $script:SVC_TUNNEL) { Stop-ServiceChecked -Name $script:SVC_TUNNEL }
            if (Test-ServiceExists $script:SVC_APP)    { Stop-ServiceChecked -Name $script:SVC_APP }
            if (Test-ServiceExists $script:SVC_DB)     { Stop-ServiceChecked -Name $script:SVC_DB }
            Start-ServiceChecked -Name $script:SVC_DB
            Wait-PostgresReady -PgIsReadyPath (Join-Path $InstallDir "runtime\postgres\bin\pg_isready.exe") -PgPort $pgPort -PgUser $pgUser -TimeoutSeconds 60
            Start-ServiceChecked -Name $script:SVC_APP
            Wait-AppHttpReady -Url "http://127.0.0.1:$appPort/login" -TimeoutSeconds 60
            if ($hasTunnel -and (Test-ServiceExists $script:SVC_TUNNEL)) {
                Start-ServiceChecked -Name $script:SVC_TUNNEL
            }
            Show-Status
        }
    }
}
finally {
    if ($PauseOnExit) {
        Read-Host "Press Enter to close"
    }
}
