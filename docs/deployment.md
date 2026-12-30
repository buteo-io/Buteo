# Buteo Production Deployment Guide

This guide describes how to run and secure Buteo in a production environment. 

---

## 1. Prerequisites

Before deploying Buteo to a production server, ensure you have the following ready:

- **A Virtual Private Server (VPS)** or dedicated physical server with Linux (Ubuntu 22.04+ recommended).
- **Docker & Docker Compose** installed.
- **A Fully Qualified Domain Name (FQDN)** with DNS records (`A` / `AAAA`) configured to point to your server IP:
  - `track.yourdomain.com` (Frontend UI)
  - `api.track.yourdomain.com` (REST API & Auth endpoints)
- **Traefik Reverse Proxy** running on the host as your edge router (or another reverse proxy like Nginx/Caddy configured to route TLS traffic).

### Network Configuration
Buteo's production `docker-compose.yml` relies on an external Docker network named `proxy` (Traefik must be attached to it too). Create it prior to launching the stack:
```bash
docker network create proxy
```

---

## 2. Recommended Production Layout

A typical production directory layout on the server filesystem:

```text
/opt/buteo/
├── .env                  # Secrets and configuration parameters
├── docker-compose.yml    # Standard stack orchestrator
├── scripts/              # From the repo; backup_db.py runs on the host
└── data/                 # Mounted volume directory (automatically created)
    ├── identity.db       # Central identity registry SQLite database
    ├── tnt<tenant_id>.db # One isolated database per tenant
    ├── backups/          # Database backup target directory
    └── uploads/          # Uploaded trip and place images/attachments (+ 256 px `*.thumb.jpg` image thumbnails, made on first view)
```

---

## 3. Configuration Step-by-Step

### Step 1: Clone and Copy Configuration
Copy the production environment template:
```bash
cp .env.example .env
```

### Step 2: Configure Environment Variables
Edit `.env` using a terminal text editor (such as `nano` or `vim`). Adjust the following crucial production values:

```ini
# Generate a strong 32-character hex secret: openssl rand -hex 32
JWT_SECRET=8167fcf99a8c...d05e

# Public domain names
DOMAIN=track.yourdomain.com
API_DOMAIN=api.track.yourdomain.com

# Host data directory (mounted at /data in the containers) and database type
DATA_DIR=/opt/buteo/data
DATABASE_TYPE=sqlite

# Production Cookie Security (CRITICAL for HTTPS)
AUTH_COOKIE_SECURE=true
DEV_INSECURE_COOKIES=false

# CORS Origins (Match your public frontend URL)
CORS_ORIGINS=https://track.yourdomain.com

# Ingest and UI ports
FRONTEND_PORT=5124
INGEST_CODEC8_PORT=5027
INGEST_OSMAND_PORT=8766
```
*(For complete configuration options, consult [environment_variables.md](environment_variables.md).)*

---

## 4. Run the Stack

Launch the unified Docker stack in detached mode:
```bash
docker compose up -d --build
```

The one-shot `migrate` service runs `init-db` (identity + all tenant databases) and exits; `api` and `ingest` start only after it succeeds. It reruns on every `up`, so upgrades migrate before the new code serves traffic. If `api` stays in `Created`, check `docker compose logs migrate`.

Only if `DATA_DIR/towns.db` is missing, `migrate` then runs `import-towns`, which downloads the GeoNames `cities500` file (about 10 MB) and builds the offline Town database. Photos without a time-zone offset get their Capture time from the nearest Town's time zone. Lookups stay offline. If the download fails, `migrate` still succeeds: uploads work, and Capture times use a longitude estimate. Retry by hand (see [Updating Town and POI Data](#updating-town-and-poi-data)).

**Upgrading:** stop the writers first so old containers don't write while migrations rebuild tables (e.g. 0003):
```bash
docker compose stop api ingest
docker compose up -d --build
```

**Back up `DATA_DIR` before upgrading** (after `stop`, before `up`). Migrations are one-way: an older version cannot start on a database migrated to a newer revision. To roll back, stop the stack, restore the `DATA_DIR` backup, and start the older version.

If an active tenant's database fails to migrate, `migrate` exits non-zero and `api`/`ingest` do not start. This fails closed on purpose: fix or restore that database, then run `docker compose up -d` again. Failures on inactive (deactivated) tenants are logged (`tenant_migrate_failed_inactive`) and skipped; fix that database before reactivating the tenant.

Verify that all services started successfully:
```bash
docker compose ps
```

---

## 5. Bootstrap Administrative Access

Since Buteo does not open a public registration endpoint for security, your first admin user and tracking device must be provisioned via the command-line interface.

### Step 1: Create Admin User Account
```bash
docker compose run --rm api python -m tracker_core.cli.manage create-user \
  --email you@example.com --password "your-secure-password"
```
*(Passwords must be at least 12 characters long.)*

### Step 2: Create Tracked Device
```bash
docker compose run --rm api python -m tracker_core.cli.manage create-device \
  --email you@example.com --imei 123456789012345 --name "Campervan"
```
*Note: The `--imei` parameter must match the unique hardware identifier sent by your GPS tracking client.*

### Step 3: (Optional) Read-Only Demo Account

All accounts are created with the `can_write` feature flag enabled by default. To host a publicly shared demo account — where anyone can log in and explore the UI without being able to modify data — **revoke** the `can_write` flag after seeding:

```bash
# Create the demo account
docker compose run --rm api python -m tracker_core.cli.manage create-user \
  --email demo@example.com --password "PublicDemoPassword"

# Seed demo data, then lock the account to read-only
docker compose run --rm api python -m tracker_core.cli.manage features revoke \
  --email demo@example.com --feature can_write
```

A read-only account can authenticate and browse all data normally. Every mutating request (POST/PATCH/DELETE on trips, places, overnight spots, share links) returns **403 Forbidden**. GPS ingest is also rejected for tenants without `can_write`: their devices' fixes are dropped.

To restore write access:
```bash
docker compose run --rm api python -m tracker_core.cli.manage features grant \
  --email demo@example.com --feature can_write
```

To inspect the active flags on any account:
```bash
docker compose run --rm api python -m tracker_core.cli.manage features list \
  --email demo@example.com
```

To see all valid feature flag names:
```bash
docker compose run --rm api python -m tracker_core.cli.manage features available
```

> **Note:** Both `grant` and `revoke` invalidate all existing sessions for that account (token version is bumped). The user must log in again to receive a JWT with the updated flags.

---

## 6. Security Hardening

To preserve location privacy and prevent unauthorized access, enforce the following hardening measures:

### A. Ingest Server Isolation
The HTTP and TCP ingest ports (`8766` and `5027` respectively) do not authorize requests using standard usernames/passwords; they authenticate solely based on device IMEI.
- **TCP (Codec 8)**: If possible, restrict access to `INGEST_CODEC8_PORT` on your firewall (e.g. UFW) only to the IP range of your cellular SIM cards, or route them through a private VPN/WireGuard interface.
- **HTTP (OsmAnd)**: `8766` is bound to loopback; devices reach it only through Traefik/HTTPS. Ingest trusts `X-Forwarded-For` for its per-IP rate limit, so do not publish `8766` publicly and keep Traefik's default of dropping client-sent forwarded headers.

### B. Rate Limiting
The `/share/{token}` public view endpoints are protected by slowapi rate limiters (by default: 30 requests/minute, 300 requests/hour per IP). Ensure your reverse proxy passes the correct client IP header (`X-Forwarded-For` or `X-Real-IP`) so limits are applied per remote client rather than to the gateway.

### C. Public Share Hardening & Redacted Logs
- Buteo redacts raw shared-link paths in its API application logs.
- The Nginx configuration templates for the frontend are pre-configured to suppress request logging for public-share locations (`/api/share/*`) to maintain the secrecy of active tokens.

---

## 7. Backups and Database Maintenance

Location histories accumulate irreplaceable travel records. Back up your dataset regularly.

### SQLite Backups (Automatic & Consistent)
Buteo includes a backup script (`scripts/backup_db.py`) that creates consistent, online backups of SQLite without locking operations. It runs on the host (it is not part of the container images) and reads `DATA_DIR` from the repo-root `.env`; see [scripts/README_backup.md](../scripts/README_backup.md) for setup:
```bash
python3 -m venv scripts/.venv && scripts/.venv/bin/pip install -r scripts/requirements_backup.txt
scripts/.venv/bin/python scripts/backup_db.py
```
This utility automatically detects and hot-copies the central `identity.db` and all individual `tnt*.db` tenant databases, along with the `uploads/` media directory, to `$DATA_DIR/backups/hourly/`, `$DATA_DIR/backups/daily/`, etc., executing vacuum cycles, archiving media into uncompressed `.tar` files, and rotating old snapshots automatically.

**Recommended Crontab Configuration:**
The containers run as root, so files under `DATA_DIR` are root-owned. Install the cronjob in root's crontab on the Docker host (`sudo crontab -e`) to back up every night at midnight:
```cron
0 0 * * * cd /opt/buteo && scripts/.venv/bin/python scripts/backup_db.py >> /var/log/buteo-backup.log 2>&1
```

---

## 8. Troubleshooting & Diagnostics

### Viewing Logs
Buteo services use standardized JSON or clean structured logs depending on configuration.
```bash
# View backend API logs
docker compose logs -f api

# View ingest receiver logs
docker compose logs -f ingest
```

### Resetting Passwords
If an administrator is locked out, reset their credentials using the CLI tool:
```bash
docker compose run --rm api python -m tracker_core.cli.manage reset-password \
  --email you@example.com --password "your-secure-password"
```
This action automatically invalidates all active sessions by rotating the user's secret token version.

### Cleaning Media Uploaded Before Cleaning Existed
Photos, videos and audio uploaded before upload cleaning still carry EXIF/GPS or ID3/location tags. Clean them once:
```bash
docker compose run --rm api python -m tracker_core.cli.manage media-backfill [--tenant <tenant-id>]
```
It prints a summary per tenant, is safe to re-run, and never deletes rows. A legacy file identical to an earlier upload is cleaned but keeps an empty hash and is listed as `duplicate`; delete it in the app if you don't need it.

### Updating Town and POI Data
`migrate` imports Town data only once. To refresh it, or to retry a failed import:
```bash
docker compose run --rm api python -m tracker_core.cli.manage import-towns [--source <path-or-url>]
```
The default source is GeoNames `cities500.zip`.

POI data is optional and never imported by `migrate`. Import or refresh it by hand:
```bash
docker compose run --rm api python -m tracker_core.cli.manage import-pois [--source <path-or-url>]
```
The default source is GeoNames `allCountries.zip` (about 400 MB). The import keeps only the POI feature codes listed in `POI_CODES` (`packages/core/tracker_core/towns.py`: beaches, historic sites, castles, bridges, forts, towers, tombs, churches and other religious sites, museums, parks, viewpoints, waterfalls, peaks…) and deletes the downloaded file afterwards. A Place created from photos is named after the nearest POI within 1 km, else the nearest Town within 15 km, else "Photo". Without `pois.db` the POI step is skipped.

For both commands, `--source` takes a local `.zip` or `.txt` in the same format, e.g. for a server without internet access; a local file is not deleted. The new database is built next to the old one and swapped in, so a failed import keeps the old data. Town and POI names © GeoNames, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The map credits them.
