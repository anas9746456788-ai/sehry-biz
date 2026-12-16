<#
.SYNOPSIS
Restores a verified Shehry Biz local backup (database.dump + uploads.tar.gz) created by backup-now.ps1.
Validates SHA-256 checksums against manifest.json before modifying live data, and guarantees
ShehryBiz-App restart in a finally block.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$BackupDir,
    [string]$InstallDir = (Split-Path -Parent $PSScriptRoot),
    [string]$DataDir = "C:\ProgramData\ShehryBiz",
    [switch]$Force
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

. (Join-Path $InstallDir "scripts\common.ps1")
Assert-Administrator

$BackupDir = (Resolve-Path -LiteralPath $BackupDir).Path
$manifestPath = Join-Path $BackupDir "manifest.json"
$dumpFile     = Join-Path $BackupDir "database.dump"
$uploadsFile  = Join-Path $BackupDir "uploads.tar.gz"

foreach ($f in @($manifestPath, $dumpFile, $uploadsFile)) {
    if (-not (Test-Path -LiteralPath $f)) {
        throw "Required backup file missing: $f"
    }
}

# Verify checksums before touching anything
$manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
foreach ($entry in $manifest.files) {
    $filePath = Join-Path $BackupDir $entry.name
    $actual = (Get-FileHash -LiteralPath $filePath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actual -ne ([string]$entry.sha256).ToLowerInvariant()) {
        throw "SHA-256 checksum mismatch for '$($entry.name)'. Restore aborted."
    }
}
Write-Host "Backup manifest SHA-256 checksums verified."

if (-not $Force) {
    $confirm = Read-Host "WARNING: This will REPLACE the live database and uploads with '$BackupDir'. Type RESTORE to continue"
    if ($confirm -ne "RESTORE") {
        Write-Host "Restore cancelled."
        return
    }
}

$envPath = Join-Path $DataDir ".env"
$envValues = Read-EnvFile -Path $envPath
$pgHost = if ($envValues.Contains("POSTGRES_HOST") -and $envValues["POSTGRES_HOST"]) { [string]$envValues["POSTGRES_HOST"] } else { "127.0.0.1" }
$pgPort = [int](if ($envValues.Contains("POSTGRES_PORT") -and $envValues["POSTGRES_PORT"]) { $envValues["POSTGRES_PORT"] } else { 5439 })
$pgUser = [string]$envValues["POSTGRES_USER"]
$pgPass = [string]$envValues["POSTGRES_PASSWORD"]
$pgDb   = [string]$envValues["POSTGRES_DB"]
$appPort = [int](if ($envValues.Contains("PORT") -and $envValues["PORT"]) { $envValues["PORT"] } else { 3000 })

$pgBinDir     = Join-Path $InstallDir "runtime\postgres\bin"
$pgIsReadyExe = Join-Path $pgBinDir "pg_isready.exe"
$psqlExe      = Join-Path $pgBinDir "psql.exe"
$pgRestoreExe = Join-Path $pgBinDir "pg_restore.exe"
$tarExe       = (Get-Command tar.exe -ErrorAction Stop).Source

$uploadsDir = Join-Path $DataDir "uploads"
$uploadsStage = Join-Path $DataDir (".uploads-restore-{0}" -f (Get-Date -Format "yyyyMMdd-HHmmss"))
$uploadsPrev  = Join-Path $DataDir (".uploads-prev-{0}" -f (Get-Date -Format "yyyyMMdd-HHmmss"))

Start-ServiceChecked -Name $script:SVC_DB -TimeoutSeconds 60
Wait-PostgresReady -PgIsReadyPath $pgIsReadyExe -PgHost $pgHost -PgPort $pgPort -PgUser $pgUser -TimeoutSeconds 60

$appSvc = Get-Service -Name $script:SVC_APP -ErrorAction SilentlyContinue
$appWasRunning = ($null -ne $appSvc -and $appSvc.Status -eq [System.ServiceProcess.ServiceControllerStatus]::Running)

[Environment]::SetEnvironmentVariable("PGPASSWORD", $pgPass, "Process")
try {
    if ($appWasRunning) {
        Write-Host "Stopping $script:SVC_APP..."
        Stop-ServiceChecked -Name $script:SVC_APP -TimeoutSeconds 45
    }

    # Stage uploads extraction first so archive issues fail before mutating live data
    New-Item -ItemType Directory -Path $uploadsStage -Force | Out-Null
    & $tarExe -C $uploadsStage -xzf $uploadsFile
    if ($LASTEXITCODE -ne 0) {
        throw "Failed extracting uploads archive (exit $LASTEXITCODE)."
    }

    Write-Host "Terminating active database connections and recreating '$pgDb'..."
    & $psqlExe -h $pgHost -p $pgPort -U $pgUser -d postgres -v ON_ERROR_STOP=1 -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$pgDb' AND pid <> pg_backend_pid();" | Out-Null
    & $psqlExe -h $pgHost -p $pgPort -U $pgUser -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS `"$pgDb`";" | Out-Null
    & $psqlExe -h $pgHost -p $pgPort -U $pgUser -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE `"$pgDb`" OWNER `"$pgUser`";" | Out-Null

    Write-Host "Restoring database dump..."
    & $pgRestoreExe --no-owner --no-acl --single-transaction -h $pgHost -p $pgPort -U $pgUser -d $pgDb $dumpFile
    if ($LASTEXITCODE -ne 0) {
        throw "pg_restore failed with exit code $LASTEXITCODE."
    }

    Write-Host "Swapping uploads directory..."
    if (Test-Path -LiteralPath $uploadsDir) {
        Move-Item -LiteralPath $uploadsDir -Destination $uploadsPrev
    }
    Move-Item -LiteralPath $uploadsStage -Destination $uploadsDir
    Set-StrictAdminOnlyAcl -Path $uploadsDir -IsDirectory
    Ensure-UploadsJunction -AppDir (Join-Path $InstallDir "app") -DataUploadsDir $uploadsDir

    if (Test-Path -LiteralPath $uploadsPrev) {
        Remove-Item -LiteralPath $uploadsPrev -Recurse -Force -ErrorAction SilentlyContinue
    }

    Write-Host "Restore completed successfully from '$BackupDir'."
}
catch {
    if (Test-Path -LiteralPath $uploadsStage) {
        Remove-Item -LiteralPath $uploadsStage -Recurse -Force -ErrorAction SilentlyContinue
    }
    throw
}
finally {
    [Environment]::SetEnvironmentVariable("PGPASSWORD", $null, "Process")
    if ($appWasRunning) {
        Write-Host "Restarting $script:SVC_APP..."
        try {
            Start-ServiceChecked -Name $script:SVC_APP -TimeoutSeconds 60
            Wait-AppHttpReady -Url "http://127.0.0.1:$appPort/login" -TimeoutSeconds 60
            Write-Host "$script:SVC_APP is back online."
        }
        catch {
            Write-Error "CRITICAL: Failed to restart $script:SVC_APP after restore: $($_.Exception.Message)"
        }
    }
}
