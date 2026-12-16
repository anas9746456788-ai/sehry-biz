<#
.SYNOPSIS
End-to-end Windows installer build script for Shehry Biz ERP.
1. Downloads/caches official Windows x64 runtimes (Node 22, PostgreSQL, WinSW, Cloudflared, VC++ Redistributable)
2. Builds the Next.js standalone production bundle
3. Stages app, self-contained Prisma/seed tools, runtimes, WinSW wrappers, scripts, and app icon under installer\.stage\
4. Compiles installer\output\ShehryBiz-Setup-<version>.exe using Inno Setup 6 (ISCC.exe)
#>
[CmdletBinding()]
param(
    [string]$Version = "",
    [string]$PostgresVersion = "17.12-4",
    [string]$NodeVersion = "",
    [switch]$SkipDownload,
    [switch]$SkipAppBuild,
    [switch]$SkipCompile
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

$installerDir = $PSScriptRoot
$repoRoot     = (Resolve-Path -LiteralPath (Join-Path $installerDir "..")).Path
$cacheDir     = Join-Path $installerDir ".cache"
$stageDir     = Join-Path $installerDir ".stage"
$outputDir    = Join-Path $installerDir "output"

$pkgJson = Get-Content -LiteralPath (Join-Path $repoRoot "package.json") -Raw -Encoding UTF8 | ConvertFrom-Json
if ([string]::IsNullOrWhiteSpace($Version)) {
    $Version = [string]$pkgJson.version
}

Write-Host "=== Building Shehry Biz ERP Windows Installer v$Version ===" -ForegroundColor Cyan

function Invoke-RobocopyMirror {
    param(
        [Parameter(Mandatory = $true)][string]$Source,
        [Parameter(Mandatory = $true)][string]$Destination,
        [string[]]$ExcludeDirs = @()
    )
    if (-not (Test-Path -LiteralPath $Destination)) {
        New-Item -ItemType Directory -Path $Destination -Force | Out-Null
    }
    $argsList = @($Source, $Destination, "/MIR", "/NFL", "/NDL", "/NJH", "/NJS", "/NP", "/R:2", "/W:2")
    if ($ExcludeDirs.Count -gt 0) {
        $argsList += "/XD"
        $argsList += $ExcludeDirs
    }
    & robocopy.exe @argsList | Out-Null
    # Robocopy exit codes 0-7 indicate success
    if ($LASTEXITCODE -gt 7) {
        throw "robocopy failed ($Source -> $Destination) with exit code $LASTEXITCODE."
    }
}

function New-IcoFromPng {
    <#
    .SYNOPSIS
    Wraps a square PNG (up to 256x256) in a standard Windows ICO container (Vista+ PNG-in-ICO format).
    #>
    param(
        [Parameter(Mandatory = $true)][string]$PngPath,
        [Parameter(Mandatory = $true)][string]$IcoPath
    )
    $pngBytes = [System.IO.File]::ReadAllBytes($PngPath)
    if ($pngBytes.Length -lt 24 -or $pngBytes[0] -ne 0x89 -or $pngBytes[1] -ne 0x50) {
        throw "Invalid PNG file: $PngPath"
    }
    $width  = ([int]$pngBytes[16] -shl 24) -bor ([int]$pngBytes[17] -shl 16) -bor ([int]$pngBytes[18] -shl 8) -bor [int]$pngBytes[19]
    $height = ([int]$pngBytes[20] -shl 24) -bor ([int]$pngBytes[21] -shl 16) -bor ([int]$pngBytes[22] -shl 8) -bor [int]$pngBytes[23]
    $wByte = if ($width -ge 256) { [byte]0 } else { [byte]$width }
    $hByte = if ($height -ge 256) { [byte]0 } else { [byte]$height }

    $ms = New-Object System.IO.MemoryStream
    $bw = New-Object System.IO.BinaryWriter($ms)
    try {
        # ICONDIR (6 bytes)
        $bw.Write([uint16]0)   # Reserved
        $bw.Write([uint16]1)   # Type = 1 (ICO)
        $bw.Write([uint16]1)   # Count = 1 image
        # ICONDIRENTRY (16 bytes)
        $bw.Write($wByte)
        $bw.Write($hByte)
        $bw.Write([byte]0)     # ColorCount
        $bw.Write([byte]0)     # Reserved
        $bw.Write([uint16]1)   # Planes
        $bw.Write([uint16]32)  # BitCount
        $bw.Write([uint32]$pngBytes.Length)
        $bw.Write([uint32]22)  # Offset = 6 + 16
        # PNG payload
        $bw.Write($pngBytes)
        [System.IO.File]::WriteAllBytes($IcoPath, $ms.ToArray())
    }
    finally {
        $bw.Dispose()
        $ms.Dispose()
    }
}

# ------------------------------------------------------------------
# 1. Download / verify cached runtimes
# ------------------------------------------------------------------
$downloadScript = Join-Path $installerDir "download-runtimes.ps1"
if (-not $SkipDownload) {
    $dlParams = @{
        CacheDir        = $cacheDir
        PostgresVersion = $PostgresVersion
    }
    if ($NodeVersion) { $dlParams["NodeVersion"] = $NodeVersion }
    $runtimes = & $downloadScript @dlParams
}
else {
    $nodeZip = Get-ChildItem -LiteralPath $cacheDir -Filter "node-v22.*-win-x64.zip" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    $pgZip   = Get-ChildItem -LiteralPath $cacheDir -Filter "postgresql-*-windows-x64-binaries.zip" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    $winSw   = Get-ChildItem -LiteralPath $cacheDir -Filter "WinSW-*-x64.exe" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    $cfExe   = Join-Path $cacheDir "cloudflared-windows-amd64.exe"
    $vcExe   = Join-Path $cacheDir "vc_redist.x64.exe"
    if (-not $nodeZip -or -not $pgZip -or -not $winSw -or -not (Test-Path $cfExe) -or -not (Test-Path $vcExe)) {
        throw "One or more cached runtimes are missing in '$cacheDir'. Run without -SkipDownload first."
    }
    $runtimes = @{
        nodeZip     = $nodeZip.FullName
        postgresZip = $pgZip.FullName
        winSwExe    = $winSw.FullName
        cloudflared = $cfExe
        vcRedist    = $vcExe
    }
}

# ------------------------------------------------------------------
# 2. Build Next.js standalone production bundle
# ------------------------------------------------------------------
if (-not $SkipAppBuild) {
    Write-Host "Building Next.js standalone bundle..." -ForegroundColor Cyan
    Push-Location -LiteralPath $repoRoot
    $prevDbUrl = $env:DATABASE_URL
    $prevAuth  = $env:AUTH_SECRET
    $prevTel   = $env:NEXT_TELEMETRY_DISABLED
    try {
        $env:DATABASE_URL = "postgresql://build:build@127.0.0.1:5439/build"
        $env:AUTH_SECRET  = "build-only-secret-never-used-at-runtime-000000000000"
        $env:NEXT_TELEMETRY_DISABLED = "1"

        & npx.cmd prisma generate
        if ($LASTEXITCODE -ne 0) { throw "prisma generate failed (exit $LASTEXITCODE)." }

        & npm.cmd run build
        if ($LASTEXITCODE -ne 0) { throw "npm run build failed (exit $LASTEXITCODE)." }
    }
    finally {
        $env:DATABASE_URL = $prevDbUrl
        $env:AUTH_SECRET  = $prevAuth
        $env:NEXT_TELEMETRY_DISABLED = $prevTel
        Pop-Location
    }
}

$standaloneDir = Join-Path $repoRoot ".next\standalone"
$staticDir     = Join-Path $repoRoot ".next\static"
$publicDir     = Join-Path $repoRoot "public"
if (-not (Test-Path -LiteralPath (Join-Path $standaloneDir "server.js"))) {
    throw "Standalone build not found at '$standaloneDir\server.js'. Run without -SkipAppBuild."
}

# ------------------------------------------------------------------
# 3. Clean & populate staging tree (installer\.stage\)
# ------------------------------------------------------------------
Write-Host "Staging installer payload into '$stageDir'..." -ForegroundColor Cyan
if (Test-Path -LiteralPath $stageDir) {
    Remove-Item -LiteralPath $stageDir -Recurse -Force
}
New-Item -ItemType Directory -Path $stageDir -Force | Out-Null

# 3a. Stage standalone Next.js app
$stageApp = Join-Path $stageDir "app"
Invoke-RobocopyMirror -Source $standaloneDir -Destination $stageApp -ExcludeDirs @("storage")
Invoke-RobocopyMirror -Source $staticDir     -Destination (Join-Path $stageApp ".next\static")
Invoke-RobocopyMirror -Source $publicDir     -Destination (Join-Path $stageApp "public")
# Remove any local .env accidentally copied into standalone
Get-ChildItem -LiteralPath $stageApp -Filter ".env*" -Force -ErrorAction SilentlyContinue | Remove-Item -Force

# 3b. Stage self-contained Prisma migration + seed + bootstrap tools
Write-Host "Staging Prisma migration and seed tools..." -ForegroundColor Cyan
$stageTools = Join-Path $stageDir "tools"
New-Item -ItemType Directory -Path $stageTools -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $stageTools "prisma") -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $stageTools "lib") -Force | Out-Null

Copy-Item -LiteralPath (Join-Path $repoRoot "prisma.config.ts")           -Destination (Join-Path $stageTools "prisma.config.ts")
Copy-Item -LiteralPath (Join-Path $repoRoot "prisma\schema.prisma")       -Destination (Join-Path $stageTools "prisma\schema.prisma")
Copy-Item -LiteralPath (Join-Path $repoRoot "prisma\seed.ts")             -Destination (Join-Path $stageTools "prisma\seed.ts")
Copy-Item -LiteralPath (Join-Path $repoRoot "prisma\bootstrap-admin.ts")  -Destination (Join-Path $stageTools "prisma\bootstrap-admin.ts")
Copy-Item -LiteralPath (Join-Path $repoRoot "lib\sales-channel-defaults.ts") -Destination (Join-Path $stageTools "lib\sales-channel-defaults.ts")
Invoke-RobocopyMirror -Source (Join-Path $repoRoot "prisma\migrations")   -Destination (Join-Path $stageTools "prisma\migrations")

$toolsPkg = [ordered]@{
    name         = "shehry-biz-installer-tools"
    private      = $true
    dependencies = [ordered]@{
        "@prisma/client" = [string]$pkgJson.dependencies."@prisma/client"
        "bcryptjs"       = [string]$pkgJson.dependencies."bcryptjs"
        "dotenv"         = [string]$pkgJson.dependencies."dotenv"
        "prisma"         = [string]$pkgJson.dependencies."prisma"
        "tsx"            = [string]$pkgJson.dependencies."tsx"
    }
}
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText((Join-Path $stageTools "package.json"), ($toolsPkg | ConvertTo-Json -Depth 4), $utf8NoBom)

Push-Location -LiteralPath $stageTools
$prevDbUrl = $env:DATABASE_URL
try {
    $env:DATABASE_URL = "postgresql://build:build@127.0.0.1:5439/build"
    & npm.cmd install --omit=dev --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw "npm install for installer tools failed (exit $LASTEXITCODE)." }
    & npx.cmd prisma generate
    if ($LASTEXITCODE -ne 0) { throw "prisma generate for installer tools failed (exit $LASTEXITCODE)." }
}
finally {
    $env:DATABASE_URL = $prevDbUrl
    Pop-Location
}

function Expand-ZipFast {
    param(
        [Parameter(Mandatory = $true)][string]$ZipPath,
        [Parameter(Mandatory = $true)][string]$DestinationPath
    )
    if (-not (Test-Path -LiteralPath $DestinationPath)) {
        New-Item -ItemType Directory -Path $DestinationPath -Force | Out-Null
    }
    $tar = Get-Command "tar.exe" -ErrorAction SilentlyContinue
    if ($tar) {
        & $tar.Source -xf $ZipPath -C $DestinationPath
        if ($LASTEXITCODE -eq 0) { return }
    }
    Expand-Archive -LiteralPath $ZipPath -DestinationPath $DestinationPath -Force
}

# 3c. Extract bundled Node.js 22 runtime
Write-Host "Staging bundled Node.js 22 runtime..." -ForegroundColor Cyan
New-Item -ItemType Directory -Path (Join-Path $stageDir "runtime") -Force | Out-Null
$nodeExtractTmp = Join-Path $stageDir "_tmp_node"
Expand-ZipFast -ZipPath $runtimes.nodeZip -DestinationPath $nodeExtractTmp
$nodeInner = Get-ChildItem -LiteralPath $nodeExtractTmp -Directory | Select-Object -First 1
Move-Item -LiteralPath $nodeInner.FullName -Destination (Join-Path $stageDir "runtime\node")
Remove-Item -LiteralPath $nodeExtractTmp -Recurse -Force

# 3d. Extract bundled PostgreSQL runtime (trimming unused docs/pgAdmin/headers/symbols)
Write-Host "Staging bundled PostgreSQL runtime..." -ForegroundColor Cyan
$pgExtractTmp = Join-Path $stageDir "_tmp_pg"
Expand-ZipFast -ZipPath $runtimes.postgresZip -DestinationPath $pgExtractTmp
$pgInner = if (Test-Path -LiteralPath (Join-Path $pgExtractTmp "pgsql")) {
    Join-Path $pgExtractTmp "pgsql"
}
else {
    (Get-ChildItem -LiteralPath $pgExtractTmp -Directory | Select-Object -First 1).FullName
}
$stagePg = Join-Path $stageDir "runtime\postgres"
New-Item -ItemType Directory -Path $stagePg -Force | Out-Null
foreach ($keepSub in @("bin", "lib", "share")) {
    $srcSub = Join-Path $pgInner $keepSub
    if (Test-Path -LiteralPath $srcSub) {
        Move-Item -LiteralPath $srcSub -Destination (Join-Path $stagePg $keepSub)
    }
}
Remove-Item -LiteralPath $pgExtractTmp -Recurse -Force

# 3e. Stage Cloudflared, WinSW, and VC++ Redistributable
New-Item -ItemType Directory -Path (Join-Path $stageDir "runtime\cloudflared") -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $stageDir "runtime\winsw")       -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $stageDir "runtime\vcredist")    -Force | Out-Null

Copy-Item -LiteralPath $runtimes.cloudflared -Destination (Join-Path $stageDir "runtime\cloudflared\cloudflared.exe")
Copy-Item -LiteralPath $runtimes.winSwExe    -Destination (Join-Path $stageDir "runtime\winsw\winsw.exe")
Copy-Item -LiteralPath $runtimes.vcRedist    -Destination (Join-Path $stageDir "runtime\vcredist\vc_redist.x64.exe")

# 3f. Stage WinSW service wrappers, templates, and operational scripts
$stageServices = Join-Path $stageDir "services"
$stageScripts  = Join-Path $stageDir "scripts"
New-Item -ItemType Directory -Path $stageServices -Force | Out-Null
New-Item -ItemType Directory -Path $stageScripts  -Force | Out-Null

Copy-Item -LiteralPath (Join-Path $installerDir "services\ShehryBiz-App.xml.template")    -Destination $stageServices
Copy-Item -LiteralPath (Join-Path $installerDir "services\ShehryBiz-Tunnel.xml.template") -Destination $stageServices
Copy-Item -LiteralPath (Join-Path $installerDir "services\run-tunnel.ps1")                -Destination $stageServices
Copy-Item -LiteralPath $runtimes.winSwExe -Destination (Join-Path $stageServices "ShehryBiz-App.exe")
Copy-Item -LiteralPath $runtimes.winSwExe -Destination (Join-Path $stageServices "ShehryBiz-Tunnel.exe")

Copy-Item -Path (Join-Path $installerDir "scripts\*.ps1") -Destination $stageScripts

# 3g. Generate Windows .ico from public/app-icon-192.png
$iconPng = Join-Path $repoRoot "public\app-icon-192.png"
if (Test-Path -LiteralPath $iconPng) {
    New-IcoFromPng -PngPath $iconPng -IcoPath (Join-Path $stageDir "app-icon.ico")
}
else {
    throw "Application icon not found at '$iconPng'."
}

if ($SkipCompile) {
    Write-Host "Staging completed at '$stageDir' (-SkipCompile specified)." -ForegroundColor Green
    return
}

# ------------------------------------------------------------------
# 4. Compile Inno Setup installer
# ------------------------------------------------------------------
$isccCandidates = @(
    (Get-Command "ISCC.exe" -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source -ErrorAction SilentlyContinue),
    "C:\Program Files (x86)\Inno Setup 6\ISCC.exe",
    "C:\Program Files\Inno Setup 6\ISCC.exe",
    (Join-Path $env:LOCALAPPDATA "Programs\Inno Setup 6\ISCC.exe")
) | Where-Object { $_ -and (Test-Path -LiteralPath $_) }

$iscc = $isccCandidates | Select-Object -First 1
if (-not $iscc) {
    throw "Inno Setup 6 compiler (ISCC.exe) not found. Install Inno Setup 6 (https://jrsoftware.org/isinfo.php) and re-run, or pass -SkipCompile to stage only."
}

if (-not (Test-Path -LiteralPath $outputDir)) {
    New-Item -ItemType Directory -Path $outputDir -Force | Out-Null
}

Write-Host "Compiling installer with Inno Setup ($iscc)..." -ForegroundColor Cyan
$issPath = Join-Path $installerDir "shehry-biz.iss"
& $iscc "/DMyAppVersion=$Version" "/DStageDir=$stageDir" $issPath
if ($LASTEXITCODE -ne 0) {
    throw "ISCC.exe failed with exit code $LASTEXITCODE."
}

$exePath = Join-Path $outputDir "ShehryBiz-Setup-$Version.exe"
Write-Host ""
Write-Host "Installer built successfully: $exePath" -ForegroundColor Green
