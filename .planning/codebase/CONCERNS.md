# CONCERNS.md — Technical Concerns & Risks

## Architecture Concerns

### 1. `App.tsx` Still Large (partly resolved)
- Server data moved into hooks (`usePlaces`, `useTrips`, `useShareLinks`, `useOvernightSpots`, `useHistory`), modal state into `useModalState`, map sync into `useMapBindings`
- `App.tsx` still composes all panels/modals and wires their callbacks
- No React Query / SWR — hooks use manual `useState` + `useEffect` fetching
- **Risk**: Low-medium

### 2. Tenant DB Migrations: Deploy-Time Plus Lazy Fallback
- Compose runs `manage.py init-db` (identity + all tenants) in a one-shot `migrate` service before api/ingest start; a failing active tenant DB blocks startup (fail closed); inactive tenants that fail are logged and skipped
- `TenantDatabaseManager.ensure_migrated` still runs Alembic (via `asyncio.to_thread`) on the first session per tenant per runtime, as a fallback
- Its `asyncio.Lock` is per process: api and ingest could migrate the same DB concurrently (0003 rebuilds a table → "table already exists"). After `migrate` this only applies to tenants created at runtime, which only the API touches until a device exists
- **Risk**: Low with the compose `migrate` service; Medium if api/ingest are deployed without it

### 3. No Refresh Token / Token Rotation
- JWTs expire per `JWT_EXPIRE_MIN` (AppConfig and `.env.example`: 14400 = 10 days; compose falls back to 1440 = 24h if unset), counted from login; the middleware re-sets the cookie max-age on every 2xx/3xx but does not re-issue the JWT, so active sessions still end at token expiry
- If `JWT_EXPIRE_MIN` is long and user is inactive, token stays valid until `token_version` is bumped
- No refresh token flow — logout is the only revocation mechanism besides version bump
- **Risk**: Low for self-hosted; relevant if multi-user SaaS

### 4. File Storage — Local Filesystem Only
- Media stored at `DATA_DIR/uploads/{user_id}/{public_id}/`
- No S3 / object store abstraction; migration to cloud storage requires code changes
- Files are removed only after the DB commit (`media_utils.purge` / `delete`); a new row is committed via `commit_new`, which removes its file if the commit fails
- **Risk**: Medium for scale; acceptable for self-hosted

### 5. OsmAnd Ingest Auth — IMEI Only
- The `/traccar_client` endpoint authenticates solely via `id` param (IMEI)
- IMEI visible in URL query string (GET requests) — logs, proxies may capture it
- Rate limiting (150/min) and IP allow-listing at proxy are the defense layers
- **Risk**: Medium — acceptable self-hosted pattern, needs proxy hardening in prod

## Code Quality Concerns

### 6. Public Share Token Lookup — Full Table Scan Risk
- `ShareLink.token` is indexed (`unique=True`), so lookups are O(log n) — fine
- Token stored as SHA-256 digest; pepper falls back to `JWT_SECRET` if `SHARE_TOKEN_PEPPER` unset — coupling of concerns
- **Risk**: Low

### 9. No Frontend Error Boundary
- No React `ErrorBoundary` component found
- Unhandled errors in map/panel components will crash the entire SPA
- **Risk**: Low-medium for UX reliability

### 10. `seed_demo.py` OSRM External Dependency
- CLI demo seeder calls OSRM public API (`router.project-osrm.org`) — network dependency
- Will fail in airgapped environments or if OSRM is down
- **Risk**: Low (dev/demo only)

## Security Observations (Non-blocking)
- `IMEI` field on `Device` model must never appear in public/share API responses — public responses use the `Public*Out` schemas in `share_view.py`, which have no IMEI field
- `DOCS_ENABLED=false` in production Docker (no `/docs` exposure) — good
- `data_dir` validated at startup for SQLite; `DATA_DIR` env var required in Docker
- JWT secret validated at startup (refuses known defaults, enforces 32+ chars) — good practice
