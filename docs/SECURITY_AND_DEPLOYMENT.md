# Step 24 — Security, Load Test & Production Operations

## Security and RBAC audit

- The API route audit covered all 67 route modules. Operational endpoints authenticate directly or delegate to a shared helper; employee approval, rejection, and salary changes use the admin-only approval service.
- Employee list and manager dossier responses use salary-free selections. Employee manager reads/writes and employee document retrieval are scoped to assigned shops. Payroll, employee salary/profile, accounting, and report APIs require an administrator.
- Manager dashboard and operational APIs expose no employee salary or payroll amounts. The manager advance screen is intentionally limited to the latest five assigned-shop advances; it does not return salary fields.
- The dashboard proxy now centrally blocks the remaining admin-only page families, including payroll, reports, labels, ID cards, and staff ledger, while preserving the manager dashboard and six-button routes.
- Login rejects repeated failures with HTTP 429 and `Retry-After` after 10 failures in a 15-minute window. Counters are process-local and bounded; successful login clears the username window but not the source-address window. Keep one app process behind Caddy, or add shared edge throttling before scaling horizontally. Caddy replaces `X-Real-IP` with the connected client address.
- Focused RBAC coverage is in `tests/employees-api.test.ts`, `tests/staff-load.test.ts`, and `tests/users-api.test.ts`. Run with the matching test URLs set to a non-production test deployment:

```powershell
$env:EMPLOYEE_TEST_URL = "http://127.0.0.1:3000"
$env:STAFF_LOAD_TEST_URL = "http://127.0.0.1:3000"
$env:USERS_TEST_URL = "http://127.0.0.1:3000"
npm run test:security
```

The test users and records are temporary and removed by the test cleanup. Never point these destructive integration tests at production data.

## 500-staff load verification

`tests/staff-load.test.ts` creates 500 temporary approved employees, checks five concurrent salary-free manager list responses, exercises payroll preview and draft creation/deletion, and removes its fixtures without approving a locked payroll run. It asserts 500 result rows/slips and logs list duration. This is a functional batch-load test, not a latency SLA; set an agreed response-time target before treating it as a benchmark.

```powershell
$env:STAFF_LOAD_TEST_URL = "http://127.0.0.1:3000"
npm run test:staff-load
```

The configured test URL must point to an isolated test database. The test creates and deletes financial and employee records.

The separate legacy `tests/payroll-preview-api.test.ts` flow also performs successful approvals. Approved payroll is intentionally immutable under the Step 22 database trigger, so that legacy test must not be run against a shared or production database; use a disposable database and discard it after the run.

## Oracle Cloud Jeddah deployment

### Prerequisites

- An ARM64 Ubuntu VM in Oracle Cloud's Jeddah region, sized for the expected workload and available storage.
- Docker Engine with the Docker Compose plugin, Git, and an assigned public IPv4 address.
- A DNS `A` record for the chosen application hostname pointing to the VM. Do not publish an `AAAA` record unless IPv6 ingress is configured and tested.
- SSH key-based administration. Restrict Oracle Cloud ingress and the host firewall to SSH from trusted administrator IPs, plus TCP 80/443 from the internet. Do not expose TCP 3000 or PostgreSQL TCP 5432.

### Deploy

1. Install Docker Engine/Compose using the official Ubuntu instructions, clone the repository, and enter the repository directory.
2. Create the production environment file and restrict its permissions:

   ```sh
   cp deploy/production.env.example .env
   chmod 600 .env
   openssl rand -hex 32
   ```

   Set `APP_DOMAIN` to the DNS hostname. Set `POSTGRES_PASSWORD` and `AUTH_SECRET` to separate generated 64-character hexadecimal values. The DB password must remain URL-safe because Compose constructs `DATABASE_URL` from it. Keep `.env` off Git and out of the Docker build context.

3. Validate Compose and start the services:

   ```sh
   docker compose config --quiet
   docker compose up -d --build
   docker compose ps
   docker compose logs --tail=100 app migrate seed caddy
   ```

   The build targets `linux/arm64`; `migrate` deploys only checked-in Prisma migrations and `seed` applies the idempotent base data before `app` starts. Production seed mode never creates the development `Admin@1234` account. The app listens only on the private Compose networks. Caddy obtains and renews HTTPS certificates for `APP_DOMAIN`.

   Compose sets the application's `APP_ORIGIN` to `https://APP_DOMAIN`. For other reverse proxies or Dev Tunnels, configure `APP_ORIGIN` as the public HTTP(S) origin (scheme, hostname and optional port, no path), and use `APP_ALLOWED_ORIGINS` for any additional comma-separated origins. When configured, only those origins are accepted. Production does not use forwarded headers to authorize an origin and has no implicit loopback bypass. In development without configured origins the host precedence is `X-Forwarded-Host`, `X-Original-Host`, `Forwarded`, then `Host`; a proxy must send a single host, not a chain.

4. Bootstrap the first production admin without the development password. Load a unique username, full name, and a 14+ character password into the shell environment, then run:

   ```sh
   export BOOTSTRAP_ADMIN_USERNAME="your-admin-name"
   export BOOTSTRAP_ADMIN_FULL_NAME="System Administrator"
   read -rsp "New admin password: " BOOTSTRAP_ADMIN_PASSWORD; echo
   export BOOTSTRAP_ADMIN_PASSWORD
   docker compose run --rm -e BOOTSTRAP_ADMIN_USERNAME -e BOOTSTRAP_ADMIN_FULL_NAME \
     -e BOOTSTRAP_ADMIN_PASSWORD migrate npx tsx prisma/bootstrap-admin.ts
   unset BOOTSTRAP_ADMIN_PASSWORD
   ```

   This one-time command refuses to run if an active administrator already exists. It does not create or reset an admin password from a source-code default.

5. Confirm `https://APP_DOMAIN/login` loads, sign in, change the bootstrap password if needed, and verify an unauthorized request to a protected API is rejected. Confirm Oracle Cloud and host firewalls still expose only SSH, HTTP, and HTTPS.

### Data and recovery

- PostgreSQL data is in the `postgres_data` named volume, mounted at `/var/lib/postgresql` (the PostgreSQL 18+ image layout; the cluster lives in a versioned subdirectory such as `/var/lib/postgresql/19/docker`); uploaded files are in the `uploads` volume. Back up both. Do not remove volumes during routine deployments.
- Build and deploy from the checked-out release. Review pending migrations before deploying; the production workflow uses `prisma migrate deploy` and never runs `prisma db push`.
- Test restores against an isolated VM/database before using them for recovery. Restore the SQL archive and uploads together; the filesystem and database cannot be snapshotted atomically by this script.

## Nightly Windows PC backup

The Windows PowerShell scripts use Windows OpenSSH and PostgreSQL client tools. They connect as a restricted SSH account, execute `pg_dump` inside the private database container, copy a custom-format dump and uploads tarball to the PC, verify both archives, record SHA-256 checksums, and rotate successful backup folders.

Docker mode archives `/app/storage/uploads` from the running Compose app container, which is backed by the `uploads` named volume. It fails if the container cannot be read instead of silently backing up a different host directory. An empty uploads archive raises a warning; verify whether the deployment actually has uploaded files. For a non-Docker deployment, use `-DeploymentMode Local`; the remote SSH account must have `pg_dump` connection settings and credentials configured, and uploads must be in `storage/uploads` under the deployment directory.

1. Install Windows OpenSSH Client and PostgreSQL client tools compatible with the deployed PostgreSQL major version.
2. Configure a dedicated SSH key and verify the VM host key fingerprint through a trusted channel before adding it to the current Windows user's `known_hosts`. The script uses `StrictHostKeyChecking=yes`.
3. Set these **user-level** environment variables for the Windows account that runs the scheduled task. Docker Compose access on the VM is effectively privileged; protect this SSH key and restrict its source IP:
   - `SHEHRY_BIZ_BACKUP_HOST`: VM DNS name or IPv4 address.
   - `SHEHRY_BIZ_BACKUP_USER`: SSH account with Docker Compose access limited to this host.
   - `SHEHRY_BIZ_BACKUP_SSH_KEY`: private-key path.
   - `SHEHRY_BIZ_BACKUP_REMOTE_DIR`: absolute deployment directory, such as `/opt/shehry-biz`.
   - `SHEHRY_BIZ_BACKUP_DIR`: local backup folder on a disk with sufficient space.
   - Optional `SHEHRY_BIZ_BACKUP_PORT`: SSH port; defaults to 22.
4. Run a manual backup and inspect the resulting manifest before scheduling:

   ```powershell
   .\deploy\windows-nightly-backup.ps1
   ```

5. Register the daily 2:00 AM task (it runs under the current user while that user is logged on):

   ```powershell
   .\deploy\register-windows-backup-task.ps1
   ```

   Change the `-At` value to select another time. Keep the PC powered on, the user session available, SSH agent/key access ready, and verify the latest backup folder and task history regularly.

Each successful folder contains `database.dump`, `uploads.tar.gz`, and `manifest.json`. Thirty days of successful backups are retained by default; override only when local storage policy requires it. Store the backup root on a BitLocker-protected disk with access limited to the backup account. Failed runs leave no successful-looking backup folder and do not delete recent backups.
