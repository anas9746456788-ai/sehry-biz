<#
.SYNOPSIS
Downloads and caches official Windows x64 runtimes bundled into the Shehry Biz installer:
  - Node.js 22 LTS (win-x64.zip)
  - PostgreSQL Windows x64 binaries (EDB ZIP)
  - WinSW v2.12.0 (x64)
  - Cloudflare Tunnel (cloudflared-windows-amd64.exe)
  - Microsoft Visual C++ 2015-2022 Redistributable (vc_redist.x64.exe)

All artifacts are cached under installer\.cache\ so repeated builds run offline.
#>
[CmdletBinding()]
param(
    [string]$CacheDir = (Join-Path $PSScriptRoot ".cache"),
    [string]$NodeVersion = "",
    [string]$PostgresVersion = "17.12-4",
    [string]$WinSwVersion = "2.12.0",
    [string]$CloudflaredVersion = "latest",
    [switch]$ForceDownload
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

if (-not (Test-Path -LiteralPath $CacheDir)) {
    New-Item -ItemType Directory -Path $CacheDir -Force | Out-Null
}

function Invoke-DownloadFile {
    param(
        [Parameter(Mandatory = $true)][string]$Url,
        [Parameter(Mandatory = $true)][string]$Destination
    )
    $tmp = "$Destination.download"
    if (Test-Path -LiteralPath $tmp) {
        Remove-Item -LiteralPath $tmp -Force
    }
    Write-Host "Downloading $Url -> $Destination"
    $prevProgress = $ProgressPreference
    $ProgressPreference = "SilentlyContinue"
    try {
        Invoke-WebRequest -Uri $Url -OutFile $tmp -UseBasicParsing -MaximumRedirection 10
    }
    finally {
        $ProgressPreference = $prevProgress
    }
    if (-not (Test-Path -LiteralPath $tmp) -or (Get-Item -LiteralPath $tmp).Length -eq 0) {
        throw "Downloaded file is empty or missing: $Url"
    }
    Move-Item -LiteralPath $tmp -Destination $Destination -Force
}

function Assert-Sha256 {
    param(
        [Parameter(Mandatory = $true)][string]$FilePath,
        [Parameter(Mandatory = $true)][string]$ExpectedHash
    )
    $actual = (Get-FileHash -LiteralPath $FilePath -Algorithm SHA256).Hash.ToLowerInvariant()
    $expected = $ExpectedHash.Trim().ToLowerInvariant()
    if ($actual -ne $expected) {
        Remove-Item -LiteralPath $FilePath -Force -ErrorAction SilentlyContinue
        throw "SHA-256 verification failed for '$FilePath'. Expected: $expected, Actual: $actual"
    }
    Write-Host "Verified SHA-256 for $(Split-Path -Leaf $FilePath): $actual"
}

function Resolve-Node22Artifact {
    param([string]$RequestedVersion)
    $baseUrl = if ($RequestedVersion) {
        $ver = if ($RequestedVersion.StartsWith("v")) { $RequestedVersion } else { "v$RequestedVersion" }
        "https://nodejs.org/dist/$ver"
    }
    else {
        "https://nodejs.org/dist/latest-v22.x"
    }
    $sumsUrl = "$baseUrl/SHASUMS256.txt"
    $sumsText = (Invoke-WebRequest -Uri $sumsUrl -UseBasicParsing).Content
    $match = [regex]::Match($sumsText, "(?m)^([a-fA-F0-9]{64})\s+(node-v22\.\d+\.\d+-win-x64\.zip)\s*$")
    if (-not $match.Success) {
        throw "Could not find a Node 22 win-x64.zip entry in $sumsUrl"
    }
    return @{
        Sha256   = $match.Groups[1].Value.ToLowerInvariant()
        FileName = $match.Groups[2].Value
        Url      = "$baseUrl/$($match.Groups[2].Value)"
    }
}

# ------------------------------------------------------------------
# 1. Node.js 22 LTS (win-x64.zip)
# ------------------------------------------------------------------
$existingNodeZip = Get-ChildItem -LiteralPath $CacheDir -Filter "node-v22.*-win-x64.zip" -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1

if ($ForceDownload -or (-not $existingNodeZip) -or ($NodeVersion -and $existingNodeZip.Name -notlike "node-v$($NodeVersion.TrimStart('v'))-win-x64.zip")) {
    $nodeInfo = Resolve-Node22Artifact -RequestedVersion $NodeVersion
    $nodeZipPath = Join-Path $CacheDir $nodeInfo.FileName
    Invoke-DownloadFile -Url $nodeInfo.Url -Destination $nodeZipPath
    Assert-Sha256 -FilePath $nodeZipPath -ExpectedHash $nodeInfo.Sha256
}
else {
    $nodeZipPath = $existingNodeZip.FullName
    Write-Host "Using cached Node.js runtime: $($existingNodeZip.Name)"
}

# ------------------------------------------------------------------
# 2. PostgreSQL Windows x64 Binaries (EDB ZIP)
# ------------------------------------------------------------------
$pgFileName = "postgresql-$PostgresVersion-windows-x64-binaries.zip"
$pgZipPath = Join-Path $CacheDir $pgFileName
if ($ForceDownload -or -not (Test-Path -LiteralPath $pgZipPath)) {
    $pgUrl = "https://get.enterprisedb.com/postgresql/$pgFileName"
    Invoke-DownloadFile -Url $pgUrl -Destination $pgZipPath
    try {
        $pgShaUrl = "$pgUrl.sha256"
        $shaText = (Invoke-WebRequest -Uri $pgShaUrl -UseBasicParsing).Content
        $shaMatch = [regex]::Match($shaText, "([a-fA-F0-9]{64})")
        if ($shaMatch.Success) {
            Assert-Sha256 -FilePath $pgZipPath -ExpectedHash $shaMatch.Groups[1].Value
        }
    }
    catch {
        Write-Warning "EDB SHA-256 sidecar could not be fetched for ${pgFileName}: $($_.Exception.Message)"
    }
}
else {
    Write-Host "Using cached PostgreSQL runtime: $pgFileName"
}

# ------------------------------------------------------------------
# 3. WinSW x64 (v2.12.0)
# ------------------------------------------------------------------
$winSwPath = Join-Path $CacheDir "WinSW-$WinSwVersion-x64.exe"
if ($ForceDownload -or -not (Test-Path -LiteralPath $winSwPath)) {
    $winSwUrl = "https://github.com/winsw/winsw/releases/download/v$WinSwVersion/WinSW-x64.exe"
    Invoke-DownloadFile -Url $winSwUrl -Destination $winSwPath
    if ($WinSwVersion -eq "2.12.0") {
        # Verify official WinSW v2.12.0 WinSW-x64.exe checksum if published alongside release
        try {
            $shaResp = Invoke-WebRequest -Uri "$winSwUrl.sha256" -UseBasicParsing -ErrorAction Stop
            $shaMatch = [regex]::Match($shaResp.Content, "([a-fA-F0-9]{64})")
            if ($shaMatch.Success) {
                Assert-Sha256 -FilePath $winSwPath -ExpectedHash $shaMatch.Groups[1].Value
            }
        }
        catch {
            Write-Host "WinSW downloaded (no .sha256 sidecar published for v$WinSwVersion)."
        }
    }
}
else {
    Write-Host "Using cached WinSW binary: $(Split-Path -Leaf $winSwPath)"
}

# ------------------------------------------------------------------
# 4. Cloudflared (Windows amd64)
# ------------------------------------------------------------------
$cloudflaredPath = Join-Path $CacheDir "cloudflared-windows-amd64.exe"
if ($ForceDownload -or -not (Test-Path -LiteralPath $cloudflaredPath)) {
    $cfUrl = if ($CloudflaredVersion -eq "latest") {
        "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe"
    }
    else {
        "https://github.com/cloudflare/cloudflared/releases/download/$CloudflaredVersion/cloudflared-windows-amd64.exe"
    }
    Invoke-DownloadFile -Url $cfUrl -Destination $cloudflaredPath
}
else {
    Write-Host "Using cached cloudflared binary: $(Split-Path -Leaf $cloudflaredPath)"
}

# ------------------------------------------------------------------
# 5. Microsoft Visual C++ 2015-2022 Redistributable (vc_redist.x64.exe)
# ------------------------------------------------------------------
$vcRedistPath = Join-Path $CacheDir "vc_redist.x64.exe"
if ($ForceDownload -or -not (Test-Path -LiteralPath $vcRedistPath)) {
    $vcUrl = "https://aka.ms/vs/17/release/vc_redist.x64.exe"
    Invoke-DownloadFile -Url $vcUrl -Destination $vcRedistPath
    $sig = Get-AuthenticodeSignature -LiteralPath $vcRedistPath
    if ($sig.Status -ne "Valid" -or $sig.SignerCertificate.Subject -notlike "*Microsoft Corporation*") {
        Remove-Item -LiteralPath $vcRedistPath -Force -ErrorAction SilentlyContinue
        throw "Authenticode signature verification failed for vc_redist.x64.exe (Status: $($sig.Status), Subject: $($sig.SignerCertificate.Subject))."
    }
    Write-Host "Verified Microsoft Authenticode signature on vc_redist.x64.exe"
}
else {
    Write-Host "Using cached VC++ Redistributable: vc_redist.x64.exe"
}

$manifest = [ordered]@{
    nodeZip     = $nodeZipPath
    postgresZip = $pgZipPath
    winSwExe    = $winSwPath
    cloudflared = $cloudflaredPath
    vcRedist    = $vcRedistPath
}

Write-Host ""
Write-Host "All installer runtimes ready in '$CacheDir'."
return $manifest
