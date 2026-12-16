<#
.SYNOPSIS
Configures or disables the Cloudflare Tunnel service (ShehryBiz-Tunnel) for Shehry Biz ERP.
Stores TUNNEL_TOKEN strictly inside ACL-restricted {DataDir}\.env (never on command lines or XML),
updates APP_ORIGIN / APP_ALLOWED_ORIGINS, enables/starts ShehryBiz-Tunnel, and restarts ShehryBiz-App.
#>
[CmdletBinding()]
param(
    [string]$InstallDir = (Split-Path -Parent $PSScriptRoot),
    [string]$DataDir = "C:\ProgramData\ShehryBiz",
    [string]$TunnelToken = "",
    [string]$PublicOrigin = "",
    [switch]$Disable
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

. (Join-Path $InstallDir "scripts\common.ps1")
Assert-Administrator

$envPath = Join-Path $DataDir ".env"
if (-not (Test-Path -LiteralPath $envPath)) {
    throw "Configuration file not found at '$envPath'. Run the Shehry Biz installer first."
}

$envValues = Read-EnvFile -Path $envPath
$appPort = if ($envValues.Contains("PORT") -and $envValues["PORT"]) { [int]$envValues["PORT"] } else { 3000 }

if ($Disable) {
    Write-Host "Disabling Cloudflare Tunnel..."
    if (Test-ServiceExists $script:SVC_TUNNEL) {
        Stop-ServiceChecked -Name $script:SVC_TUNNEL
        & sc.exe config $script:SVC_TUNNEL start= demand | Out-Null
    }
    $envValues["TUNNEL_TOKEN"] = ""
    $envValues["APP_ORIGIN"] = "http://localhost:$appPort"
    $envValues["APP_ALLOWED_ORIGINS"] = "http://127.0.0.1:$appPort"
    Write-EnvFile -Path $envPath -Values $envValues

    if (Test-ServiceExists $script:SVC_APP) {
        Write-Host "Restarting $script:SVC_APP..."
        Stop-ServiceChecked -Name $script:SVC_APP
        Start-ServiceChecked -Name $script:SVC_APP
        Wait-AppHttpReady -Url "http://127.0.0.1:$appPort/login" -TimeoutSeconds 60
    }
    Write-Host "Cloudflare Tunnel disabled. Application reverted to local-only origin http://localhost:$appPort."
    return
}

# Interactive prompt if invoked without parameters (e.g., from Start Menu shortcut)
if ([string]::IsNullOrWhiteSpace($PublicOrigin)) {
    $PublicOrigin = (Read-Host "Enter your public HTTPS origin (e.g. https://erp.example.com)").Trim()
}
if ([string]::IsNullOrWhiteSpace($TunnelToken)) {
    $secureToken = Read-Host "Paste your Cloudflare Tunnel token (input hidden)" -AsSecureString
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
    try {
        $TunnelToken = [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr).Trim()
    }
    finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    }
}

$PublicOrigin = $PublicOrigin.Trim().TrimEnd("/")
if ($PublicOrigin -notmatch "^https://[^/?#\\\s,@]+$") {
    throw "PublicOrigin must be a valid HTTPS origin without a path (for example: https://erp.example.com)."
}
if ([string]::IsNullOrWhiteSpace($TunnelToken) -or $TunnelToken -match "\s") {
    throw "TunnelToken must be a non-empty single-line token without whitespace."
}

# Persist token and allowed origins to ACL-restricted .env (UTF-8 without BOM)
$envValues["TUNNEL_TOKEN"] = $TunnelToken
$envValues["APP_ORIGIN"] = $PublicOrigin
$envValues["APP_ALLOWED_ORIGINS"] = "http://localhost:$appPort,http://127.0.0.1:$appPort"
Write-EnvFile -Path $envPath -Values $envValues

# Ensure ShehryBiz-Tunnel is installed and set to Automatic startup
$tunnelSvcExe = Join-Path $InstallDir "services\ShehryBiz-Tunnel.exe"
$tunnelXml = Join-Path $InstallDir "services\ShehryBiz-Tunnel.xml"
if (-not (Test-Path -LiteralPath $tunnelXml)) {
    Render-TemplateFile `
        -TemplatePath (Join-Path $InstallDir "services\ShehryBiz-Tunnel.xml.template") `
        -OutputPath $tunnelXml `
        -Tokens @{ INSTALL_DIR = $InstallDir; DATA_DIR = $DataDir }
}
if (-not (Test-ServiceExists $script:SVC_TUNNEL)) {
    & $tunnelSvcExe install | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw "Failed to install $script:SVC_TUNNEL service (exit $LASTEXITCODE)."
    }
}
& sc.exe config $script:SVC_TUNNEL start= auto | Out-Null

# Restart ShehryBiz-App so the updated APP_ORIGIN / APP_ALLOWED_ORIGINS take effect
Write-Host "Restarting $script:SVC_APP to apply APP_ORIGIN=$PublicOrigin..."
Stop-ServiceChecked -Name $script:SVC_APP
Start-ServiceChecked -Name $script:SVC_APP
Wait-AppHttpReady -Url "http://127.0.0.1:$appPort/login" -TimeoutSeconds 60

# Start or restart ShehryBiz-Tunnel
Write-Host "Starting $script:SVC_TUNNEL..."
Stop-ServiceChecked -Name $script:SVC_TUNNEL
Start-ServiceChecked -Name $script:SVC_TUNNEL -TimeoutSeconds 30

Write-Host ""
Write-Host "Cloudflare Tunnel configured and running."
Write-Host "  Public Origin  : $PublicOrigin"
Write-Host "  Local Origins  : http://localhost:$appPort, http://127.0.0.1:$appPort"
Write-Host "  Tunnel Service : $script:SVC_TUNNEL (Automatic / Running)"
Write-Host "Make sure your Cloudflare Tunnel public hostname points to http://127.0.0.1:$appPort."
