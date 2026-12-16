<#
.SYNOPSIS
Thin service wrapper for ShehryBiz-Tunnel.
Reads TUNNEL_TOKEN from {DataDir}\.env into the process environment and launches
cloudflared.exe without passing the token on the command line.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$InstallDir,
    [Parameter(Mandatory = $true)][string]$DataDir
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

. (Join-Path $InstallDir "scripts\common.ps1")

$envPath = Join-Path $DataDir ".env"
if (-not (Test-Path -LiteralPath $envPath)) {
    Write-Error "Runtime configuration file not found at '$envPath'."
    exit 1
}

$envValues = Read-EnvFile -Path $envPath
$token = if ($envValues.Contains("TUNNEL_TOKEN")) { [string]$envValues["TUNNEL_TOKEN"] } else { "" }
$token = $token.Trim()

if ([string]::IsNullOrWhiteSpace($token)) {
    Write-Error "TUNNEL_TOKEN is not configured in '$envPath'. Run configure-tunnel.ps1 to enable Cloudflare Tunnel."
    exit 1
}

$cloudflared = Join-Path $InstallDir "runtime\cloudflared\cloudflared.exe"
if (-not (Test-Path -LiteralPath $cloudflared)) {
    Write-Error "cloudflared.exe not found at '$cloudflared'."
    exit 1
}

# Pass token exclusively via process environment variable so it never appears in process command lines or logs.
[Environment]::SetEnvironmentVariable("TUNNEL_TOKEN", $token, "Process")
try {
    & $cloudflared tunnel --no-autoupdate run
    exit $LASTEXITCODE
}
finally {
    [Environment]::SetEnvironmentVariable("TUNNEL_TOKEN", $null, "Process")
}
