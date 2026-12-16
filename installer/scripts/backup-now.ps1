<#
.SYNOPSIS
Creates a verified local backup of the Shehry Biz PostgreSQL database and uploaded files.
Stops ShehryBiz-App for a consistent snapshot, runs pg_dump (custom format) + tar.gz of uploads,
verifies archive integrity, writes a SHA-256 manifest, and rotates old backups.
Wrapped in try/finally so ShehryBiz-App is ALWAYS restarted even if backup fails.
#>
[CmdletBinding()]
param(
    [string]$InstallDir = (Split-Path -Parent $PSScriptRoot),
    [string]$DataDir = "C:\ProgramData\ShehryBiz",
    [string]$BackupRoot = "",
    [ValidateRange(1, 3650)]
    [int]$RetentionDays = 30
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

. (Join-Path $InstallDir "scripts\common.ps1")
Assert-Administrator

if ([string]::IsNullOrWhiteSpace($BackupRoot)) {
    $BackupRoot = Join-Path $DataDir "backups"
}

$envPath = Join-Path $DataDir ".env"
if (-not (Test-Path -LiteralPath $envPath)) {
    throw "Runtime configuration not found at '$envPath'."
}

$envValues = Read-EnvFile -Path $envPath
$pgHost = if ($envValues.Contains("POSTGRES_HOST") -and $envValues["POSTGRES_HOST"]) { [string]$envValues["POSTGRES_HOST"] } else { "127.0.0.1" }
$pgPort = [int](if ($envValues.Contains("POSTGRES_PORT") -and $envValues["POSTGRES_PORT"]) { $envValues["POSTGRES_PORT"] } else { 5439 })
$pgUser = [string]$envValues["POSTGRES_USER"]
$pgPass = [string]$envValues["POSTGRES_PASSWORD"]
$pgDb   = [string]$envValues["POSTGRES_DB"]
$appPort = [int](if ($envValues.Contains("PORT") -and $envValues["PORT"]) { $envValues["PORT"] } else { 3000 })

$pgBinDir     = Join-Path $InstallDir "runtime\postgres\bin"
$pgIsReadyExe = Join-Path $pgBinDir "pg_isready.exe"
$pgDumpExe    = Join-Path $pgBinDir "pg_dump.exe"
$pgRestoreExe = Join-Path $pgBinDir "pg_restore.exe"
$tarExe       = (Get-Command tar.exe -ErrorAction Stop).Source

$uploadsDir = Join-Path $DataDir "uploads"
Ensure-Directory $uploadsDir
Ensure-Directory $BackupRoot
Set-StrictAdminOnlyAcl -Path $BackupRoot -IsDirectory

# Ensure database service is running and ready before stopping app
Start-ServiceChecked -Name $script:SVC_DB -TimeoutSeconds 60
Wait-PostgresReady -PgIsReadyPath $pgIsReadyExe -PgHost $pgHost -PgPort $pgPort -PgUser $pgUser -TimeoutSeconds 60

$appSvc = Get-Service -Name $script:SVC_APP -ErrorAction SilentlyContinue
$appWasRunning = ($null -ne $appSvc -and $appSvc.Status -eq [System.ServiceProcess.ServiceControllerStatus]::Running)

$runId = "{0}-{1}" -f (Get-Date -Format "yyyyMMdd-HHmmss"), ([Guid]::NewGuid().ToString("N").Substring(0, 8))
$tempDir = Join-Path $BackupRoot ".tmp-$runId"
$finalDir = Join-Path $BackupRoot "backup-$runId"

[Environment]::SetEnvironmentVariable("PGPASSWORD", $pgPass, "Process")
try {
    New-Item -ItemType Directory -Path $tempDir -Force | Out-Null

    if ($appWasRunning) {
        Write-Host "Stopping $script:SVC_APP for a consistent backup snapshot..."
        Stop-ServiceChecked -Name $script:SVC_APP -TimeoutSeconds 45
    }

    $dumpFile = Join-Path $tempDir "database.dump"
    $uploadsFile = Join-Path $tempDir "uploads.tar.gz"

    Write-Host "Dumping PostgreSQL database '$pgDb' on ${pgHost}:${pgPort}..."
    & $pgDumpExe --format=custom --no-owner --no-acl -h $pgHost -p $pgPort -U $pgUser -d $pgDb -f $dumpFile
    if ($LASTEXITCODE -ne 0) {
        throw "pg_dump failed with exit code $LASTEXITCODE."
    }

    Write-Host "Archiving uploads directory '$uploadsDir'..."
    & $tarExe -C $uploadsDir -czf $uploadsFile .
    if ($LASTEXITCODE -ne 0) {
        throw "tar.exe failed archiving uploads with exit code $LASTEXITCODE."
    }

    if ((Get-Item -LiteralPath $dumpFile).Length -eq 0 -or (Get-Item -LiteralPath $uploadsFile).Length -eq 0) {
        throw "A backup artifact is empty."
    }

    # Verify archive integrity before finalizing
    & $pgRestoreExe --list $dumpFile | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw "PostgreSQL dump failed integrity verification (pg_restore --list exit $LASTEXITCODE)."
    }

    & $tarExe -tzf $uploadsFile | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw "Uploads archive failed integrity verification (tar -tzf exit $LASTEXITCODE)."
    }

    $manifest = [ordered]@{
        createdAtUtc = [DateTime]::UtcNow.ToString("o")
        database     = $pgDb
        postgresPort = $pgPort
        files        = @(
            [ordered]@{
                name   = "database.dump"
                bytes  = (Get-Item -LiteralPath $dumpFile).Length
                sha256 = (Get-FileHash -LiteralPath $dumpFile -Algorithm SHA256).Hash.ToLowerInvariant()
            },
            [ordered]@{
                name   = "uploads.tar.gz"
                bytes  = (Get-Item -LiteralPath $uploadsFile).Length
                sha256 = (Get-FileHash -LiteralPath $uploadsFile -Algorithm SHA256).Hash.ToLowerInvariant()
            }
        )
    }
    $manifestPath = Join-Path $tempDir "manifest.json"
    [System.IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json -Depth 4), $script:Utf8NoBom)

    Move-Item -LiteralPath $tempDir -Destination $finalDir

    # Rotate expired successful backups
    $cutoff = (Get-Date).AddDays(-$RetentionDays)
    Get-ChildItem -LiteralPath $BackupRoot -Directory |
        Where-Object { $_.Name -match "^backup-\d{8}-\d{6}-[a-f0-9]{8}$" -and $_.LastWriteTime -lt $cutoff } |
        Remove-Item -Recurse -Force

    Write-Host "Verified backup created successfully: $finalDir"
}
catch {
    if (Test-Path -LiteralPath $tempDir) {
        Remove-Item -LiteralPath $tempDir -Recurse -Force -ErrorAction SilentlyContinue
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
            Write-Error "CRITICAL: Failed to restart $script:SVC_APP after backup: $($_.Exception.Message)"
        }
    }
}
