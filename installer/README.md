# Shehry Biz ERP — Windows 64-bit Production Installer

This folder builds a self-contained Windows x64 installer (`ShehryBiz-Setup-<version>.exe`) using **Inno Setup 6** that bundles:

- **Next.js standalone production server** + self-contained Prisma CLI/seed tools
- **Node.js 22 LTS** (Windows x64) — launches `server.js` explicitly with `--env-file="C:\ProgramData\ShehryBiz\.env"`
- **PostgreSQL Windows x64** — runs on dedicated port **`5439`** (`127.0.0.1`) registered natively via `pg_ctl.exe register` under **`NT AUTHORITY\NetworkService`**
- **WinSW v2.12.0** — manages `ShehryBiz-App` and `ShehryBiz-Tunnel` Windows services with rolling logs and automatic restart recovery
- **Cloudflare Tunnel (`cloudflared.exe`)** — optional remote HTTPS access; loads `TUNNEL_TOKEN` inside `services\run-tunnel.ps1` from `C:\ProgramData\ShehryBiz\.env` without exposing the token on the command line
- **Microsoft VC++ 2015–2022 Redistributable (`vc_redist.x64.exe`)** — cached & bundled; runs silently (`/install /quiet /norestart`) only if `vcruntime140.dll` or `vcruntime140_1.dll` is missing

---

## Directory Layout on Target PC

| Path | Purpose | Persistence |
| --- | --- | --- |
| `C:\Program Files\ShehryBiz\` | App binaries, runtimes, WinSW wrappers, scripts | Replaced on upgrades |
| `C:\ProgramData\ShehryBiz\.env` | Runtime secrets & config (ACL: `SYSTEM` + `Administrators` only) | Preserved on upgrades & uninstall |
| `C:\ProgramData\ShehryBiz\pgdata\` | PostgreSQL cluster (ACL: `NetworkService`, `SYSTEM`, `Administrators`) | Preserved on upgrades & uninstall |
| `C:\ProgramData\ShehryBiz\uploads\` | Persistent uploaded documents/images (junctioned to `app\storage\uploads`) | Preserved on upgrades & uninstall |
| `C:\ProgramData\ShehryBiz\backups\` | Verified local backups (`database.dump`, `uploads.tar.gz`, `manifest.json`) | Preserved on upgrades & uninstall |
| `C:\ProgramData\ShehryBiz\logs\` | Rolling logs for `app`, `tunnel`, `postgres`, and `install` | Preserved on upgrades & uninstall |

---

## Building the Installer

### Prerequisites on the Build Machine
1. Windows 10/11 x64 with Node.js + npm installed
2. [Inno Setup 6](https://jrsoftware.org/isinfo.php) (`ISCC.exe`)
3. Internet access on the first build to populate `installer\.cache\` (subsequent builds reuse cached runtimes offline)

### Build Command
```powershell
cd D:\shehry-biz
.\installer\build-installer.ps1
```

The compiled installer is written to:
```text
installer\output\ShehryBiz-Setup-<version>.exe
```

Useful build flags:
- `-SkipDownload` — Reuse cached runtimes in `installer\.cache\` without network calls
- `-SkipAppBuild` — Reuse existing `.next\standalone` output
- `-SkipCompile` — Stage everything in `installer\.stage\` without invoking `ISCC.exe`
- `-PostgresVersion "17.12-4"` — Override bundled PostgreSQL EDB binary version

---

## Services & Operations on Target PC

| Service | Account | Startup | Notes |
| --- | --- | --- | --- |
| `ShehryBiz-DB` | `NT AUTHORITY\NetworkService` | Automatic | Native `pg_ctl.exe register`, listens on `127.0.0.1:5439` |
| `ShehryBiz-App` | `LocalSystem` | Automatic | Depends on `ShehryBiz-DB`; listens on `127.0.0.1:3000` |
| `ShehryBiz-Tunnel` | `LocalSystem` | Manual (Auto when configured) | Depends on `ShehryBiz-App`; reads `TUNNEL_TOKEN` from `.env` |

### Enable Remote Access via Cloudflare Tunnel
Run **Configure Cloudflare Tunnel** from the Start Menu (as Administrator), or via PowerShell:
```powershell
& "C:\Program Files\ShehryBiz\scripts\configure-tunnel.ps1" `
  -PublicOrigin "https://erp.example.com" `
  -TunnelToken "<your-cloudflare-tunnel-token>"
```
Point the Cloudflare Tunnel public hostname to `http://127.0.0.1:3000`. Both `https://erp.example.com` and local `http://localhost:3000` / `http://127.0.0.1:3000` remain authorized in `APP_ORIGIN` / `APP_ALLOWED_ORIGINS`.

To disable the tunnel and revert to local-only access:
```powershell
& "C:\Program Files\ShehryBiz\scripts\configure-tunnel.ps1" -Disable
```

### Backups & Restore
Run an immediate verified backup (stops `ShehryBiz-App`, dumps PostgreSQL on port `5439`, archives uploads, verifies both archives, and **always restarts `ShehryBiz-App`** in a `finally` block even on errors):
```powershell
& "C:\Program Files\ShehryBiz\scripts\backup-now.ps1"
```

Restore from a verified backup directory:
```powershell
& "C:\Program Files\ShehryBiz\scripts\restore-backup.ps1" `
  -BackupDir "C:\ProgramData\ShehryBiz\backups\backup-YYYYMMDD-HHMMSS-xxxxxxxx"
```

### Upgrades
Run the newer `ShehryBiz-Setup-<version>.exe` directly over an existing installation. Setup automatically:
1. Stops `ShehryBiz-Tunnel`, `ShehryBiz-App`, and `ShehryBiz-DB` and detaches only the `uploads` junction
2. Replaces application and runtime binaries under `C:\Program Files\ShehryBiz`
3. Preserves `C:\ProgramData\ShehryBiz` (`.env`, `pgdata`, `uploads`, `backups`)
4. Starts `ShehryBiz-DB` and waits until PostgreSQL accepts connections on port `5439` before running `prisma migrate deploy` and idempotent `seed.ts`
5. Restarts `ShehryBiz-App` (and `ShehryBiz-Tunnel` if configured)
