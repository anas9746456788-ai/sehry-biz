[CmdletBinding()]
param(
  [ValidateRange(1, 3650)]
  [int]$RetentionDays = 30,
  [ValidateSet("Docker", "Local")]
  [string]$DeploymentMode = "Docker"
)

$ErrorActionPreference = "Stop"

$required = @(
  "SHEHRY_BIZ_BACKUP_HOST",
  "SHEHRY_BIZ_BACKUP_USER",
  "SHEHRY_BIZ_BACKUP_SSH_KEY",
  "SHEHRY_BIZ_BACKUP_REMOTE_DIR",
  "SHEHRY_BIZ_BACKUP_DIR"
)
foreach ($name in $required) {
  if ([string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($name))) {
    throw "Required user environment variable is missing: $name"
  }
}

$hostName = $env:SHEHRY_BIZ_BACKUP_HOST
$userName = $env:SHEHRY_BIZ_BACKUP_USER
$remoteDir = $env:SHEHRY_BIZ_BACKUP_REMOTE_DIR.TrimEnd("/")
$backupRoot = [IO.Path]::GetFullPath($env:SHEHRY_BIZ_BACKUP_DIR)
$port = 22
if ($env:SHEHRY_BIZ_BACKUP_PORT) {
  if ($env:SHEHRY_BIZ_BACKUP_PORT -notmatch "^\d{1,5}$" -or [int]$env:SHEHRY_BIZ_BACKUP_PORT -lt 1 -or [int]$env:SHEHRY_BIZ_BACKUP_PORT -gt 65535) {
    throw "SHEHRY_BIZ_BACKUP_PORT must be between 1 and 65535."
  }
  $port = [int]$env:SHEHRY_BIZ_BACKUP_PORT
}
if ($hostName -notmatch "^[A-Za-z0-9.-]+$" -or $userName -notmatch "^[A-Za-z0-9._-]+$") {
  throw "The configured SSH host or username contains unsupported characters."
}
if ($remoteDir -notmatch "^/(?:[A-Za-z0-9._-]+/)*[A-Za-z0-9._-]+$" -or ($remoteDir -split "/").Contains("..")) {
  throw "SHEHRY_BIZ_BACKUP_REMOTE_DIR must be a safe absolute POSIX path."
}

$ssh = (Get-Command ssh.exe -ErrorAction Stop).Source
$scp = (Get-Command scp.exe -ErrorAction Stop).Source
$tar = (Get-Command tar.exe -ErrorAction Stop).Source
$pgRestore = (Get-Command pg_restore.exe -ErrorAction Stop).Source
$keyPath = (Resolve-Path -LiteralPath $env:SHEHRY_BIZ_BACKUP_SSH_KEY).Path
$target = "$userName@$hostName"
$runId = "$(Get-Date -Format 'yyyyMMdd-HHmmss')-$([Guid]::NewGuid().ToString('N').Substring(0, 8))"
$tempDir = Join-Path $backupRoot ".tmp-$runId"
$finalDir = Join-Path $backupRoot "backup-$runId"
$remoteDump = "/tmp/shehry-biz-$runId.dump"
$remoteUploads = "/tmp/shehry-biz-$runId-uploads.tar.gz"
$remoteFilesCreated = $false

function Invoke-RemoteCommand([string]$Command) {
  & $ssh -i $keyPath -p $port -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes `
    -o ConnectTimeout=20 $target $Command
  if ($LASTEXITCODE -ne 0) {
    throw "The remote backup command failed with SSH exit code $LASTEXITCODE."
  }
}

function Copy-RemoteFile([string]$RemotePath, [string]$LocalPath) {
  & $scp -q -i $keyPath -P $port -o BatchMode=yes -o IdentitiesOnly=yes `
    -o StrictHostKeyChecking=yes -o ConnectTimeout=20 "${target}:$RemotePath" $LocalPath
  if ($LASTEXITCODE -ne 0) {
    throw "Secure copy failed with exit code $LASTEXITCODE."
  }
}

function Test-UploadsArchiveHasFiles([string[]]$Entries) {
  return @($Entries | Where-Object { $_ -notmatch '/$' -and $_ -notin @('.', './') }).Count -gt 0
}

try {
  New-Item -ItemType Directory -Path $backupRoot -Force | Out-Null
  New-Item -ItemType Directory -Path $tempDir | Out-Null

  $dumpCommand = if ($DeploymentMode -eq "Docker") {
    'cd {0} && docker compose exec -T db sh -lc ''pg_dump --format=custom --no-owner --no-acl --username="$POSTGRES_USER" --dbname="$POSTGRES_DB"'' > {1}' -f $remoteDir, $remoteDump
  } else {
    'cd {0} && pg_dump --format=custom --no-owner --no-acl > {1}' -f $remoteDir, $remoteDump
  }
  $remoteFilesCreated = $true
  Invoke-RemoteCommand $dumpCommand

  $uploadsCommand = if ($DeploymentMode -eq "Docker") {
    'cd {0} && docker compose exec -T app tar -C /app/storage/uploads -czf - . > {1}' -f $remoteDir, $remoteUploads
  } else {
    'cd {0} && test -d storage/uploads && tar -C storage/uploads -czf {1} .' -f $remoteDir, $remoteUploads
  }
  Invoke-RemoteCommand $uploadsCommand

  $databaseFile = Join-Path $tempDir "database.dump"
  $uploadsFile = Join-Path $tempDir "uploads.tar.gz"
  Copy-RemoteFile $remoteDump $databaseFile
  Copy-RemoteFile $remoteUploads $uploadsFile

  if ((Get-Item -LiteralPath $databaseFile).Length -eq 0 -or (Get-Item -LiteralPath $uploadsFile).Length -eq 0) {
    throw "A remote backup artifact was empty."
  }
  & $pgRestore --list $databaseFile | Out-Null
  if ($LASTEXITCODE -ne 0) {
    throw "The PostgreSQL dump failed its archive integrity check."
  }
  $uploadEntries = @(& $tar -tzf $uploadsFile)
  if ($LASTEXITCODE -ne 0) {
    throw "The uploads archive failed its integrity check."
  }
  if (-not (Test-UploadsArchiveHasFiles $uploadEntries)) {
    Write-Warning "The uploads archive contains no files. Verify that the selected deployment source is correct."
  }

  $manifest = @{
    createdAtUtc = [DateTime]::UtcNow.ToString("o")
    backupHost = $hostName
    deploymentMode = $DeploymentMode
    files = @(
      @{ name = "database.dump"; bytes = (Get-Item -LiteralPath $databaseFile).Length; sha256 = (Get-FileHash -LiteralPath $databaseFile -Algorithm SHA256).Hash },
      @{ name = "uploads.tar.gz"; bytes = (Get-Item -LiteralPath $uploadsFile).Length; sha256 = (Get-FileHash -LiteralPath $uploadsFile -Algorithm SHA256).Hash }
    )
  }
  $manifest | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $tempDir "manifest.json") -Encoding UTF8
  Move-Item -LiteralPath $tempDir -Destination $finalDir

  $cutoff = (Get-Date).AddDays(-$RetentionDays)
  Get-ChildItem -LiteralPath $backupRoot -Directory |
    Where-Object { $_.Name -match "^backup-\d{8}-\d{6}-[a-f0-9]{8}$" -and $_.LastWriteTime -lt $cutoff } |
    Remove-Item -Recurse -Force

  Write-Output "Verified backup created: $finalDir"
}
catch {
  if (Test-Path -LiteralPath $tempDir) {
    Remove-Item -LiteralPath $tempDir -Recurse -Force
  }
  throw
}
finally {
  if ($remoteFilesCreated) {
    try {
      Invoke-RemoteCommand "rm -f -- $remoteDump $remoteUploads"
    }
    catch {
      Write-Warning "Temporary remote backup files could not be removed; review the host's /tmp directory."
    }
  }
}
