# Shared helper library for Shehry Biz Windows installer and operational scripts.
# Compatible with Windows PowerShell 5.1+.

Set-StrictMode -Version Latest

$script:Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

# Well-known locale-independent Windows SIDs (safe on Arabic, English, or any localized Windows)
$script:SID_SYSTEM          = "*S-1-5-18"
$script:SID_ADMINISTRATORS  = "*S-1-5-32-544"
$script:SID_NETWORK_SERVICE = "*S-1-5-20"
$script:SID_USERS           = "*S-1-5-32-545"

$script:SVC_DB     = "ShehryBiz-DB"
$script:SVC_APP    = "ShehryBiz-App"
$script:SVC_TUNNEL = "ShehryBiz-Tunnel"

function Assert-Administrator {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw "This script must be run as Administrator."
    }
}

function Write-Log {
    param(
        [Parameter(Mandatory = $true)][string]$Message,
        [ValidateSet("INFO", "WARN", "ERROR")][string]$Level = "INFO",
        [string]$LogFile
    )
    $stamp = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
    $line = "[$stamp] [$Level] $Message"
    switch ($Level) {
        "ERROR" { Write-Error $line -ErrorAction Continue }
        "WARN"  { Write-Warning $line }
        default { Write-Host $line }
    }
    if ($LogFile) {
        $dir = Split-Path -Parent $LogFile
        if ($dir -and -not (Test-Path -LiteralPath $dir)) {
            New-Item -ItemType Directory -Path $dir -Force | Out-Null
        }
        [System.IO.File]::AppendAllText($LogFile, "$line`r`n", $script:Utf8NoBom)
    }
}

function Ensure-Directory {
    param([Parameter(Mandatory = $true)][string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) {
        New-Item -ItemType Directory -Path $Path -Force | Out-Null
    }
}

function New-HexSecret {
    param([int]$ByteLength = 32)
    $bytes = New-Object byte[] $ByteLength
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $rng.GetBytes($bytes)
    }
    finally {
        $rng.Dispose()
    }
    return ([System.BitConverter]::ToString($bytes).Replace("-", "").ToLowerInvariant())
}

function Invoke-Icacls {
    param([Parameter(Mandatory = $true)][string[]]$Arguments)
    $output = & icacls.exe @Arguments 2>&1
    if ($LASTEXITCODE -ne 0) {
        throw "icacls failed (exit $LASTEXITCODE) for arguments [$($Arguments -join ' ')]: $($output -join ' ')"
    }
}

function Set-StrictAdminOnlyAcl {
    <#
    .SYNOPSIS
    Restricts a file or directory to SYSTEM and Administrators only (removes inheritance and Users).
    #>
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [switch]$IsDirectory
    )
    if ($IsDirectory) {
        Invoke-Icacls @($Path, "/inheritance:r", "/grant:r", "$($script:SID_SYSTEM):(OI)(CI)F", "/grant:r", "$($script:SID_ADMINISTRATORS):(OI)(CI)F")
    }
    else {
        Invoke-Icacls @($Path, "/inheritance:r", "/grant:r", "$($script:SID_SYSTEM):F", "/grant:r", "$($script:SID_ADMINISTRATORS):F")
    }
}

function Set-PostgresDataAcl {
    <#
    .SYNOPSIS
    Grants NT AUTHORITY\NetworkService, SYSTEM, and Administrators full control on pgdata or pg logs.
    Optionally also grants the current user SID (used right before initdb, which drops the Administrators
    group via CreateRestrictedToken while retaining the caller's user SID).
    #>
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [switch]$IncludeCurrentUser
    )
    $argsList = @(
        $Path,
        "/inheritance:r",
        "/grant:r", "$($script:SID_SYSTEM):(OI)(CI)F",
        "/grant:r", "$($script:SID_ADMINISTRATORS):(OI)(CI)F",
        "/grant:r", "$($script:SID_NETWORK_SERVICE):(OI)(CI)F"
    )
    if ($IncludeCurrentUser) {
        $currentSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
        if ($currentSid -and $currentSid -ne "S-1-5-18" -and $currentSid -ne "S-1-5-20") {
            $argsList += @("/grant:r", "*${currentSid}:(OI)(CI)F")
        }
    }
    Invoke-Icacls $argsList
}

function Read-EnvFile {
    <#
    .SYNOPSIS
    Parses a KEY=VALUE .env file into an ordered dictionary without executing it.
    #>
    param([Parameter(Mandatory = $true)][string]$Path)
    $map = [ordered]@{}
    if (-not (Test-Path -LiteralPath $Path)) {
        return $map
    }
    $lines = [System.IO.File]::ReadAllLines($Path, [System.Text.Encoding]::UTF8)
    foreach ($raw in $lines) {
        $line = $raw.Trim()
        if ($line.Length -eq 0 -or $line.StartsWith("#")) { continue }
        $idx = $line.IndexOf("=")
        if ($idx -lt 1) { continue }
        $key = $line.Substring(0, $idx).Trim().TrimStart([char]0xFEFF)
        $val = $line.Substring($idx + 1).Trim()
        if (($val.Length -ge 2) -and (
                ($val.StartsWith('"') -and $val.EndsWith('"')) -or
                ($val.StartsWith("'") -and $val.EndsWith("'"))
            )) {
            $val = $val.Substring(1, $val.Length - 2)
        }
        $map[$key] = $val
    }
    return $map
}

function Write-EnvFile {
    <#
    .SYNOPSIS
    Writes an ordered dictionary to a .env file in UTF-8 WITHOUT BOM and enforces strict admin/SYSTEM ACL.
    #>
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][System.Collections.IDictionary]$Values
    )
    $sb = New-Object System.Text.StringBuilder
    [void]$sb.AppendLine("# Shehry Biz ERP Windows Runtime Configuration")
    [void]$sb.AppendLine("# Managed by installer scripts. Keep this file restricted to SYSTEM and Administrators.")
    foreach ($key in $Values.Keys) {
        $val = [string]$Values[$key]
        if ($val -match "[\r\n]") {
            throw "Environment variable '$key' contains an invalid newline character."
        }
        [void]$sb.AppendLine("$key=$val")
    }
    $dir = Split-Path -Parent $Path
    if ($dir) { Ensure-Directory $dir }
    [System.IO.File]::WriteAllText($Path, $sb.ToString(), $script:Utf8NoBom)
    Set-StrictAdminOnlyAcl -Path $Path
}

function Import-EnvToProcess {
    param([Parameter(Mandatory = $true)][System.Collections.IDictionary]$Values)
    foreach ($key in $Values.Keys) {
        [Environment]::SetEnvironmentVariable($key, [string]$Values[$key], "Process")
    }
}

function Test-ServiceExists {
    param([Parameter(Mandatory = $true)][string]$Name)
    return ($null -ne (Get-Service -Name $Name -ErrorAction SilentlyContinue))
}

function Stop-ServiceChecked {
    param(
        [Parameter(Mandatory = $true)][string]$Name,
        [int]$TimeoutSeconds = 45
    )
    $svc = Get-Service -Name $Name -ErrorAction SilentlyContinue
    if ($null -eq $svc) { return }
    if ($svc.Status -eq [System.ServiceProcess.ServiceControllerStatus]::Stopped) { return }

    Stop-Service -Name $Name -Force -ErrorAction Stop
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        $svc.Refresh()
        if ($svc.Status -eq [System.ServiceProcess.ServiceControllerStatus]::Stopped) {
            return
        }
        Start-Sleep -Milliseconds 500
    }
    throw "Timed out waiting for service '$Name' to stop (current status: $($svc.Status))."
}

function Start-ServiceChecked {
    param(
        [Parameter(Mandatory = $true)][string]$Name,
        [int]$TimeoutSeconds = 60
    )
    $svc = Get-Service -Name $Name -ErrorAction Stop
    if ($svc.Status -eq [System.ServiceProcess.ServiceControllerStatus]::Running) { return }

    Start-Service -Name $Name -ErrorAction Stop
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        $svc.Refresh()
        if ($svc.Status -eq [System.ServiceProcess.ServiceControllerStatus]::Running) {
            return
        }
        if ($svc.Status -eq [System.ServiceProcess.ServiceControllerStatus]::Stopped) {
            throw "Service '$Name' stopped unexpectedly during startup. Check logs under C:\ProgramData\ShehryBiz\logs."
        }
        Start-Sleep -Milliseconds 500
    }
    throw "Timed out waiting for service '$Name' to reach Running state (current status: $($svc.Status))."
}

function Wait-PostgresReady {
    param(
        [Parameter(Mandatory = $true)][string]$PgIsReadyPath,
        [string]$PgHost = "127.0.0.1",
        [int]$PgPort = 5439,
        [string]$PgUser = "shehry_app",
        [int]$TimeoutSeconds = 60
    )
    if (-not (Test-Path -LiteralPath $PgIsReadyPath)) {
        throw "pg_isready.exe not found at '$PgIsReadyPath'."
    }
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        & $PgIsReadyPath -h $PgHost -p $PgPort -U $PgUser -q 2>$null | Out-Null
        if ($LASTEXITCODE -eq 0) {
            return
        }
        Start-Sleep -Seconds 1
    }
    throw "PostgreSQL on ${PgHost}:${PgPort} did not become ready within $TimeoutSeconds seconds."
}

function Wait-AppHttpReady {
    param(
        [string]$Url = "http://127.0.0.1:3000/login",
        [int]$TimeoutSeconds = 60
    )
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        try {
            $resp = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 5 -ErrorAction Stop
            if ($resp.StatusCode -ge 200 -and $resp.StatusCode -lt 400) {
                return
            }
        }
        catch {
            # Service still starting
        }
        Start-Sleep -Seconds 1
    }
    throw "Application did not respond with HTTP 2xx/3xx at '$Url' within $TimeoutSeconds seconds."
}

function Test-VcRuntimeInstalled {
    $sys32 = Join-Path $env:SystemRoot "System32"
    return (
        (Test-Path -LiteralPath (Join-Path $sys32 "vcruntime140.dll")) -and
        (Test-Path -LiteralPath (Join-Path $sys32 "vcruntime140_1.dll"))
    )
}

function Remove-DirectoryJunctionOnly {
    <#
    .SYNOPSIS
    Removes a directory junction point without ever deleting the target directory's files.
    #>
    param([Parameter(Mandatory = $true)][string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) { return }
    $item = Get-Item -LiteralPath $Path -Force
    if (($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
        & cmd.exe /c "rmdir `"$Path`"" | Out-Null
        if ($LASTEXITCODE -ne 0) {
            throw "Failed to remove directory junction '$Path' (exit $LASTEXITCODE)."
        }
    }
}

function Ensure-UploadsJunction {
    param(
        [Parameter(Mandatory = $true)][string]$AppDir,
        [Parameter(Mandatory = $true)][string]$DataUploadsDir
    )
    Ensure-Directory $DataUploadsDir
    $storageDir = Join-Path $AppDir "storage"
    Ensure-Directory $storageDir
    $linkPath = Join-Path $storageDir "uploads"

    if (Test-Path -LiteralPath $linkPath) {
        $item = Get-Item -LiteralPath $linkPath -Force
        if (($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
            Remove-DirectoryJunctionOnly -Path $linkPath
        }
        else {
            # Migrate any stray files safely into DataUploadsDir before replacing with junction
            Get-ChildItem -LiteralPath $linkPath -Force | ForEach-Object {
                Move-Item -LiteralPath $_.FullName -Destination $DataUploadsDir -Force
            }
            Remove-Item -LiteralPath $linkPath -Recurse -Force
        }
    }

    & cmd.exe /c "mklink /J `"$linkPath`" `"$DataUploadsDir`"" | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw "Failed to create directory junction '$linkPath' -> '$DataUploadsDir' (exit $LASTEXITCODE)."
    }
}

function Render-TemplateFile {
    param(
        [Parameter(Mandatory = $true)][string]$TemplatePath,
        [Parameter(Mandatory = $true)][string]$OutputPath,
        [Parameter(Mandatory = $true)][hashtable]$Tokens
    )
    $content = [System.IO.File]::ReadAllText($TemplatePath, [System.Text.Encoding]::UTF8)
    foreach ($key in $Tokens.Keys) {
        $content = $content.Replace("{{$key}}", [string]$Tokens[$key])
    }
    $dir = Split-Path -Parent $OutputPath
    if ($dir) { Ensure-Directory $dir }
    [System.IO.File]::WriteAllText($OutputPath, $content, $script:Utf8NoBom)
}
