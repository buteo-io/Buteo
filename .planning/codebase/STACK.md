# STACK.md — Technology Stack

## Languages & Runtimes
- **Python 3.11+** (CI 3.11, Docker images 3.12) — API server, ingest server, shared core package
- **TypeScript / React 18** — Web frontend (SPA)
- **Node.js (build only)** — Vite bundler, no runtime Node in prod

## Backend Frameworks
| Layer | Library | Version |
|---|---|---|
| API framework | FastAPI | 0.136.1 |
| ASGI server | Uvicorn + uvloop | 0.46.0 |
| ORM | SQLAlchemy 2.0 async | 2.0.49 |
| Migrations | Alembic | 1.18.4 |
| Validation | Pydantic v2 | 2.13.3 |
| Auth | python-jose (HS256 JWT) + bcrypt | 3.5.0 / 5.0.0 |
| Rate limiting | slowapi | 0.1.9 |
| Logging | structlog | 25.5.0 |
| Config | pydantic-settings | 2.14.0 |

## Frontend Libraries
- **React 18** + Vite
- **MapLibre GL** — interactive map rendering
- **react-i18next** — i18n (English + at least 1 other locale)
- Hand-written global CSS (`styles.css`, no Tailwind)
- Cookie-based auth; no token in JS

## Databases
- **SQLite** (aiosqlite) — default dev + small self-hosted deployments
- **PostgreSQL 16** (asyncpg) — experimental/untested (`docker-compose` `postgres` profile)
- Two-database model: `identity.db` / `tracker_identity` (central) + per-tenant `tnt{id}.db` / `tracker_tenant_{id}` (data)

## Infrastructure / Deployment
- Docker Compose: `migrate` (one-shot), `api`, `ingest`, `frontend`; `db` (Postgres) only with the `postgres` profile
- **Traefik** reverse proxy + Let's Encrypt TLS
- Optional `mock` profile for simulated GPS feed
- Nginx serves the compiled SPA (`Dockerfile.web`)
- `DATA_DIR` volume mounts for SQLite files and uploaded media

## Dev Tooling
- **Ruff** (linter + formatter) — selected rule set with explicit ignores; CI runs `ruff check` only
- **pytest + pytest-asyncio** — async test suite
- **httpx.ASGITransport** for integration tests (no real server needed)
- npm in CI (`apps/web/package-lock.json`); a `yarn.lock` also exists
