<#
.SYNOPSIS
Elevated post-install and upgrade orchestrator for Shehry Biz ERP on Windows.
Handles:
  - Optional silent Visual C++ Redistributable fallback if vcruntime140.dll is missing
  - Data directory and ACL setup (including NT AUTHORITY\NetworkService on pgdata before initdb)
  - Dedicated PostgreSQL port 5439 and native pg_ctl.exe service registration under NetworkService
  - Fresh cluster initdb + database creation, or upgrade DB startup + readiness wait
  - Prisma migrations, idempotent production seed, and first-install admin bootstrap
  - WinSW registration for ShehryBiz-App (Node 22 --env-file) and ShehryBiz-Tunnel
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$InstallDir,
    [string]$DataDir = "C:\ProgramData\ShehryBiz",
    [int]$AppPort = 3000,
    [int]$PgPort = 5439,
    [string]$BootstrapFile = ""
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

$InstallDir = $InstallDir.TrimEnd("\")
$DataDir = $DataDir.TrimEnd("\")

. (Join-Path $InstallDir "scripts\common.ps1")
Assert-Administrator

$logsDir = Join-Path $DataDir "logs"
$installLogDir = Join-Path $logsDir "install"
Ensure-Directory $installLogDir
$logFile = Join-Path $installLogDir ("post-install-{0}.log" -f (Get-Date -Format "yyyyMMdd-HHmmss"))

function Log([string]$Msg, [string]$Level = "INFO") {
    Write-Log -Message $Msg -Level $Level -LogFile $logFile
}

function Invoke-Checked {
    param(
        [Parameter(Mandatory = $true)][string]$FilePath,
        [string[]]$Arguments = @(),
        [string]$Description = "command",
        [int[]]$AllowedExitCodes = @(0)
    )
    $output = & $FilePath @Arguments 2>&1
    $code = $LASTEXITCODE
    if ($AllowedExitCodes -notcontains $code) {
        $text = ($output | ForEach-Object { $_.ToString() }) -join [Environment]::NewLine
        Log "Failed ${Description} (exit $code): $text" "ERROR"
        throw "Failed ${Description} (exit $code). See log: $logFile"
    }
    return $output
}

try {
    Log "Starting Shehry Biz post-install (InstallDir='$InstallDir', DataDir='$DataDir')."

    # 1. Verify VC++ Runtime fallback (defense-in-depth alongside Inno Setup [Run] check)
    $vcRedist = Join-Path $InstallDir "runtime\vcredist\vc_redist.x64.exe"
    if (-not (Test-VcRuntimeInstalled)) {
        if (Test-Path -LiteralPath $vcRedist) {
            Log "vcruntime140.dll missing; installing bundled Microsoft Visual C++ Redistributable silently..."
            $proc = Start-Process -FilePath $vcRedist -ArgumentList "/install", "/quiet", "/norestart" -Wait -PassThru -WindowStyle Hidden
            if ($proc.ExitCode -notin @(0, 3010)) {
                throw "vc_redist.x64.exe failed with exit code $($proc.ExitCode)."
            }
            Log "VC++ Redistributable installed (exit code $($proc.ExitCode))."
        }
        else {
            Log "vcruntime140.dll appears missing and vc_redist.x64.exe was not bundled." "WARN"
        }
    }

    # 2. Prepare data directories and base ACLs
    $pgDataDir = Join-Path $DataDir "pgdata"
    $uploadsDir = Join-Path $DataDir "uploads"
    $backupsDir = Join-Path $DataDir "backups"
    $pgLogsDir = Join-Path $logsDir "postgres"
    $appLogsDir = Join-Path $logsDir "app"
    $tunnelLogsDir = Join-Path $logsDir "tunnel"

    foreach ($dir in @($DataDir, $pgDataDir, $uploadsDir, $backupsDir, $logsDir, $pgLogsDir, $appLogsDir, $tunnelLogsDir)) {
        Ensure-Directory $dir
    }

    # Allow NetworkService non-inheriting Read/Traverse on DataDir root so it can reach pgdata and logs\postgres
    # without ever gaining inherited access to .env or backups.
    Invoke-Icacls @($DataDir, "/grant", "$($script:SID_SYSTEM):(OI)(CI)F", "/grant", "$($script:SID_ADMINISTRATORS):(OI)(CI)F", "/grant", "$($script:SID_NETWORK_SERVICE):(RX)")
    Invoke-Icacls @($logsDir, "/grant", "$($script:SID_NETWORK_SERVICE):(RX)")
    Invoke-Icacls @((Join-Path $InstallDir "runtime\postgres"), "/grant", "$($script:SID_NETWORK_SERVICE):(OI)(CI)RX")

    Set-PostgresDataAcl -Path $pgLogsDir
    Set-StrictAdminOnlyAcl -Path $backupsDir -IsDirectory
    Set-StrictAdminOnlyAcl -Path $uploadsDir -IsDirectory
    Set-StrictAdminOnlyAcl -Path $appLogsDir -IsDirectory
    Set-StrictAdminOnlyAcl -Path $tunnelLogsDir -IsDirectory

    # 3. Create or preserve ACL-restricted {DataDir}\.env
    $envPath = Join-Path $DataDir ".env"
    $isFreshEnv = -not (Test-Path -LiteralPath $envPath)
    if ($isFreshEnv) {
        Log "Generating fresh runtime environment file at '$envPath'."
        $pgUser = "shehry_app"
        $pgDb = "shehry_biz"
        $pgPassword = New-HexSecret -ByteLength 32
        $authSecret = New-HexSecret -ByteLength 32
        $dbUrl = "postgresql://${pgUser}:${pgPassword}@127.0.0.1:${PgPort}/${pgDb}?schema=public"

        $envValues = [ordered]@{
            NODE_ENV            = "production"
            HOSTNAME            = "127.0.0.1"
            PORT                = "$AppPort"
            APP_ORIGIN          = "http://localhost:$AppPort"
            APP_ALLOWED_ORIGINS = "http://127.0.0.1:$AppPort"
            POSTGRES_HOST       = "127.0.0.1"
            POSTGRES_PORT       = "$PgPort"
            POSTGRES_DB         = $pgDb
            POSTGRES_USER       = $pgUser
            POSTGRES_PASSWORD   = $pgPassword
            DATABASE_URL        = $dbUrl
            AUTH_SECRET         = $authSecret
            TUNNEL_TOKEN        = ""
        }
        Write-EnvFile -Path $envPath -Values $envValues
    }
    else {
        Log "Existing environment file detected at '$envPath'; preserving configuration."
        $envValues = Read-EnvFile -Path $envPath
        $modified = $false
        if (-not $envValues.Contains("POSTGRES_HOST") -or [string]::IsNullOrWhiteSpace($envValues["POSTGRES_HOST"])) {
            $envValues["POSTGRES_HOST"] = "127.0.0.1"
            $modified = $true
        }
        if (-not $envValues.Contains("POSTGRES_PORT") -or [string]::IsNullOrWhiteSpace($envValues["POSTGRES_PORT"])) {
            $envValues["POSTGRES_PORT"] = "$PgPort"
            $modified = $true
        }
        if (-not $envValues.Contains("PORT") -or [string]::IsNullOrWhiteSpace($envValues["PORT"])) {
            $envValues["PORT"] = "$AppPort"
            $modified = $true
        }
        if (-not $envValues.Contains("TUNNEL_TOKEN")) {
            $envValues["TUNNEL_TOKEN"] = ""
            $modified = $true
        }
        if ($modified) {
            Write-EnvFile -Path $envPath -Values $envValues
        }
        else {
            Set-StrictAdminOnlyAcl -Path $envPath
        }
    }

    $effectivePgHost = if ($envValues.Contains("POSTGRES_HOST") -and $envValues["POSTGRES_HOST"]) { [string]$envValues["POSTGRES_HOST"] } else { "127.0.0.1" }
    $effectivePgPort = [int](if ($envValues.Contains("POSTGRES_PORT") -and $envValues["POSTGRES_PORT"]) { $envValues["POSTGRES_PORT"] } else { $PgPort })
    $effectivePgUser = [string]$envValues["POSTGRES_USER"]
    $effectivePgPass = [string]$envValues["POSTGRES_PASSWORD"]
    $effectivePgDb   = [string]$envValues["POSTGRES_DB"]
    $effectiveAppPort = [int](if ($envValues.Contains("PORT") -and $envValues["PORT"]) { $envValues["PORT"] } else { $AppPort })
    $tunnelToken = if ($envValues.Contains("TUNNEL_TOKEN")) { ([string]$envValues["TUNNEL_TOKEN"]).Trim() } else { "" }

    # 4. Link {InstallDir}\app\storage\uploads -> {DataDir}\uploads
    Log "Linking persistent uploads junction..."
    Ensure-UploadsJunction -AppDir (Join-Path $InstallDir "app") -DataUploadsDir $uploadsDir

    # 5. Stop application/tunnel services if running (upgrade path)
    if (Test-ServiceExists $script:SVC_TUNNEL) {
        Log "Stopping $script:SVC_TUNNEL for maintenance..."
        Stop-ServiceChecked -Name $script:SVC_TUNNEL
    }
    if (Test-ServiceExists $script:SVC_APP) {
        Log "Stopping $script:SVC_APP for maintenance..."
        Stop-ServiceChecked -Name $script:SVC_APP
    }

    # 6. PostgreSQL cluster initialization (fresh install) or ACL verification (upgrade)
    $pgBinDir     = Join-Path $InstallDir "runtime\postgres\bin"
    $initdbExe    = Join-Path $pgBinDir "initdb.exe"
    $pgCtlExe     = Join-Path $pgBinDir "pg_ctl.exe"
    $pgIsReadyExe = Join-Path $pgBinDir "pg_isready.exe"
    $psqlExe      = Join-Path $pgBinDir "psql.exe"

    $pgVersionFile = Join-Path $pgDataDir "PG_VERSION"
    $isFreshDb = -not (Test-Path -LiteralPath $pgVersionFile)

    if ($isFreshDb) {
        Log "Initializing PostgreSQL cluster in '$pgDataDir' on port $effectivePgPort..."
        # Grant NT AUTHORITY\NetworkService, SYSTEM, Administrators, and current caller SID before initdb
        # so neither initdb's restricted token nor service startup fails with permission errors.
        Set-PostgresDataAcl -Path $pgDataDir -IncludeCurrentUser

        $pwFile = Join-Path $DataDir (".initdb-pw-{0}.tmp" -f ([Guid]::NewGuid().ToString("N")))
        try {
            [System.IO.File]::WriteAllText($pwFile, $effectivePgPass, $script:Utf8NoBom)
            # Allow current user's restricted token (used by initdb.exe) to read the temp password file
            $currentSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
            $pwAclArgs = @($pwFile, "/inheritance:r", "/grant:r", "$($script:SID_SYSTEM):F", "/grant:r", "$($script:SID_ADMINISTRATORS):F")
            if ($currentSid -and $currentSid -ne "S-1-5-18") {
                $pwAclArgs += @("/grant:r", "*${currentSid}:R")
            }
            Invoke-Icacls $pwAclArgs

            Invoke-Checked -FilePath $initdbExe -Arguments @(
                "-D", $pgDataDir,
                "-U", $effectivePgUser,
                "--encoding=UTF8",
                "--locale=C",
                "--auth=scram-sha-256",
                "--pwfile=$pwFile"
            ) -Description "PostgreSQL initdb" | Out-Null
        }
        finally {
            if (Test-Path -LiteralPath $pwFile) {
                Remove-Item -LiteralPath $pwFile -Force -ErrorAction SilentlyContinue
            }
        }

        $pgLogsForward = $pgLogsDir.Replace("\", "/")
        $pgConfPath = Join-Path $pgDataDir "postgresql.conf"
        $customConf = @"

# --- Shehry Biz ERP Managed Settings ---
listen_addresses = '127.0.0.1'
port = $effectivePgPort
max_connections = 100
shared_buffers = 256MB
logging_collector = on
log_directory = '$pgLogsForward'
log_filename = 'postgresql-%Y-%m-%d.log'
log_rotation_age = 1d
log_truncate_on_rotation = on
"@
        [System.IO.File]::AppendAllText($pgConfPath, $customConf, $script:Utf8NoBom)

        $pgHbaPath = Join-Path $pgDataDir "pg_hba.conf"
        $hbaContent = @"
# Shehry Biz ERP local-only authentication rules
# TYPE  DATABASE        USER            ADDRESS                 METHOD
host    all             all             127.0.0.1/32            scram-sha-256
host    all             all             ::1/128                 scram-sha-256
"@
        [System.IO.File]::WriteAllText($pgHbaPath, $hbaContent, $script:Utf8NoBom)

        # Tighten pgdata ACL to SYSTEM, Administrators, and NT AUTHORITY\NetworkService
        Set-PostgresDataAcl -Path $pgDataDir
    }
    else {
        Log "Existing PostgreSQL cluster detected; verifying permissions on '$pgDataDir'."
        Set-PostgresDataAcl -Path $pgDataDir
    }

    # 7. Register or refresh ShehryBiz-DB via native pg_ctl.exe under NT AUTHORITY\NetworkService
    $needRegisterDb = -not (Test-ServiceExists $script:SVC_DB)
    if (-not $needRegisterDb) {
        $regPath = "HKLM:\SYSTEM\CurrentControlSet\Services\$($script:SVC_DB)"
        $currentImage = (Get-ItemProperty -Path $regPath -Name ImagePath -ErrorAction SilentlyContinue).ImagePath
        $currentAccount = (Get-ItemProperty -Path $regPath -Name ObjectName -ErrorAction SilentlyContinue).ObjectName
        if (($currentImage -notlike "*$pgCtlExe*") -or ($currentAccount -ne "NT AUTHORITY\NetworkService")) {
            Log "Updating $script:SVC_DB service registration to native pg_ctl under NT AUTHORITY\NetworkService..."
            Stop-ServiceChecked -Name $script:SVC_DB
            & $pgCtlExe unregister -N $script:SVC_DB 2>$null | Out-Null
            if (Test-ServiceExists $script:SVC_DB) {
                & sc.exe delete $script:SVC_DB | Out-Null
                Start-Sleep -Seconds 2
            }
            $needRegisterDb = $true
        }
    }

    if ($needRegisterDb) {
        Log "Registering Windows service '$script:SVC_DB' using native pg_ctl.exe..."
        Invoke-Checked -FilePath $pgCtlExe -Arguments @(
            "register",
            "-N", $script:SVC_DB,
            "-D", $pgDataDir,
            "-S", "auto"
        ) -Description "pg_ctl register $script:SVC_DB" | Out-Null

        Invoke-Checked -FilePath "sc.exe" -Arguments @(
            "config", $script:SVC_DB,
            "obj=", "NT AUTHORITY\NetworkService",
            "password=", ""
        ) -Description "sc.exe config NetworkService for $script:SVC_DB" | Out-Null

        & sc.exe description $script:SVC_DB "Shehry Biz ERP PostgreSQL Database Server (Port $effectivePgPort)" | Out-Null
        & sc.exe failure $script:SVC_DB reset= 86400 actions= restart/5000/restart/15000/restart/30000 | Out-Null
    }

    # 8. Start ShehryBiz-DB and wait until PostgreSQL accepts connections (fresh install AND upgrade!)
    Log "Ensuring $script:SVC_DB is running and accepting connections on ${effectivePgHost}:${effectivePgPort}..."
    Start-ServiceChecked -Name $script:SVC_DB -TimeoutSeconds 60
    Wait-PostgresReady -PgIsReadyPath $pgIsReadyExe -PgHost $effectivePgHost -PgPort $effectivePgPort -PgUser $effectivePgUser -TimeoutSeconds 60
    Log "PostgreSQL is ready on ${effectivePgHost}:${effectivePgPort}."

    # 9. Ensure application database exists
    [Environment]::SetEnvironmentVariable("PGPASSWORD", $effectivePgPass, "Process")
    try {
        $dbExists = (& $psqlExe -h $effectivePgHost -p $effectivePgPort -U $effectivePgUser -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = '$effectivePgDb';")
        if ($LASTEXITCODE -ne 0) {
            throw "Failed checking database '$effectivePgDb' via psql (exit $LASTEXITCODE)."
        }
        if ("$dbExists".Trim() -ne "1") {
            Log "Creating database '$effectivePgDb'..."
            Invoke-Checked -FilePath $psqlExe -Arguments @(
                "-h", $effectivePgHost,
                "-p", "$effectivePgPort",
                "-U", $effectivePgUser,
                "-d", "postgres",
                "-v", "ON_ERROR_STOP=1",
                "-c", "CREATE DATABASE `"$effectivePgDb`" OWNER `"$effectivePgUser`";"
            ) -Description "CREATE DATABASE $effectivePgDb" | Out-Null
        }
    }
    finally {
        [Environment]::SetEnvironmentVariable("PGPASSWORD", $null, "Process")
    }

    # 10. Run Prisma migrations, production base seed, and first-install admin bootstrap
    $nodeExe  = Join-Path $InstallDir "runtime\node\node.exe"
    $toolsDir = Join-Path $InstallDir "tools"
    $prismaCli = Join-Path $toolsDir "node_modules\prisma\build\index.js"
    $tsxCli    = Join-Path $toolsDir "node_modules\tsx\dist\cli.mjs"

    Push-Location -LiteralPath $toolsDir
    try {
        [Environment]::SetEnvironmentVariable("NODE_ENV", "production", "Process")
        [Environment]::SetEnvironmentVariable("NEXT_TELEMETRY_DISABLED", "1", "Process")

        Log "Applying Prisma database migrations (prisma migrate deploy)..."
        Invoke-Checked -FilePath $nodeExe -Arguments @(
            "--env-file=$envPath",
            $prismaCli,
            "migrate",
            "deploy"
        ) -Description "prisma migrate deploy" | Out-Null

        Log "Running idempotent production base seed..."
        Invoke-Checked -FilePath $nodeExe -Arguments @(
            "--env-file=$envPath",
            $tsxCli,
            (Join-Path $toolsDir "prisma\seed.ts")
        ) -Description "prisma/seed.ts" | Out-Null

        if ($BootstrapFile -and (Test-Path -LiteralPath $BootstrapFile)) {
            $bootstrapData = Get-Content -LiteralPath $BootstrapFile -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($bootstrapData.username -and $bootstrapData.fullName -and $bootstrapData.password) {
                # Check if an active admin already exists before running bootstrap-admin.ts
                [Environment]::SetEnvironmentVariable("PGPASSWORD", $effectivePgPass, "Process")
                try {
                    $adminCount = (& $psqlExe -h $effectivePgHost -p $effectivePgPort -U $effectivePgUser -d $effectivePgDb -tAc "SELECT COUNT(*) FROM users u JOIN roles r ON r.id = u.role_id WHERE u.is_active = true AND r.role_code = 'FULL_ACCESS_ADMIN';")
                }
                finally {
                    [Environment]::SetEnvironmentVariable("PGPASSWORD", $null, "Process")
                }

                if ([int]("$adminCount".Trim()) -eq 0) {
                    Log "Bootstrapping initial production administrator account '$($bootstrapData.username)'..."
                    [Environment]::SetEnvironmentVariable("BOOTSTRAP_ADMIN_USERNAME", [string]$bootstrapData.username, "Process")
                    [Environment]::SetEnvironmentVariable("BOOTSTRAP_ADMIN_FULL_NAME", [string]$bootstrapData.fullName, "Process")
                    [Environment]::SetEnvironmentVariable("BOOTSTRAP_ADMIN_PASSWORD", [string]$bootstrapData.password, "Process")
                    try {
                        Invoke-Checked -FilePath $nodeExe -Arguments @(
                            "--env-file=$envPath",
                            $tsxCli,
                            (Join-Path $toolsDir "prisma\bootstrap-admin.ts")
                        ) -Description "prisma/bootstrap-admin.ts" | Out-Null
                    }
                    finally {
                        [Environment]::SetEnvironmentVariable("BOOTSTRAP_ADMIN_USERNAME", $null, "Process")
                        [Environment]::SetEnvironmentVariable("BOOTSTRAP_ADMIN_FULL_NAME", $null, "Process")
                        [Environment]::SetEnvironmentVariable("BOOTSTRAP_ADMIN_PASSWORD", $null, "Process")
                    }
                }
                else {
                    Log "Active administrator already exists; skipping initial admin bootstrap."
                }
            }
        }
    }
    finally {
        Pop-Location
    }

    # 11. Render WinSW XML configs and register ShehryBiz-App & ShehryBiz-Tunnel
    $servicesDir = Join-Path $InstallDir "services"
    $tokens = @{
        INSTALL_DIR = $InstallDir
        DATA_DIR    = $DataDir
    }

    $appXml = Join-Path $servicesDir "ShehryBiz-App.xml"
    $tunnelXml = Join-Path $servicesDir "ShehryBiz-Tunnel.xml"
    Render-TemplateFile -TemplatePath (Join-Path $servicesDir "ShehryBiz-App.xml.template") -OutputPath $appXml -Tokens $tokens
    Render-TemplateFile -TemplatePath (Join-Path $servicesDir "ShehryBiz-Tunnel.xml.template") -OutputPath $tunnelXml -Tokens $tokens

    $appSvcExe = Join-Path $servicesDir "ShehryBiz-App.exe"
    $tunnelSvcExe = Join-Path $servicesDir "ShehryBiz-Tunnel.exe"

    if (-not (Test-ServiceExists $script:SVC_APP)) {
        Log "Installing Windows service '$script:SVC_APP'..."
        Invoke-Checked -FilePath $appSvcExe -Arguments @("install") -Description "install $script:SVC_APP" | Out-Null
    }

    if (-not (Test-ServiceExists $script:SVC_TUNNEL)) {
        Log "Installing Windows service '$script:SVC_TUNNEL'..."
        Invoke-Checked -FilePath $tunnelSvcExe -Arguments @("install") -Description "install $script:SVC_TUNNEL" | Out-Null
    }

    # Ensure Tunnel start mode reflects whether TUNNEL_TOKEN is configured
    if ([string]::IsNullOrWhiteSpace($tunnelToken)) {
        & sc.exe config $script:SVC_TUNNEL start= demand | Out-Null
    }
    else {
        & sc.exe config $script:SVC_TUNNEL start= auto | Out-Null
    }

    # 12. Start ShehryBiz-App and wait for HTTP readiness
    Log "Starting $script:SVC_APP..."
    Start-ServiceChecked -Name $script:SVC_APP -TimeoutSeconds 60
    $healthUrl = "http://127.0.0.1:$effectiveAppPort/login"
    Log "Waiting for application health check at $healthUrl..."
    Wait-AppHttpReady -Url $healthUrl -TimeoutSeconds 60
    Log "Shehry Biz ERP is responding at $healthUrl."

    # 13. Start ShehryBiz-Tunnel only if TUNNEL_TOKEN is configured
    if (-not [string]::IsNullOrWhiteSpace($tunnelToken)) {
        Log "TUNNEL_TOKEN detected; starting $script:SVC_TUNNEL..."
        Start-ServiceChecked -Name $script:SVC_TUNNEL -TimeoutSeconds 30
    }

    Log "Shehry Biz post-install completed successfully."
}
finally {
    if ($BootstrapFile -and (Test-Path -LiteralPath $BootstrapFile)) {
        Remove-Item -LiteralPath $BootstrapFile -Force -ErrorAction SilentlyContinue
    }
}
