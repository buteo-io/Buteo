# Local Development & Debugging

This guide helps you set up a local development environment for Buteo to debug, customize, or inspect the codebase.

---

## 🛠️ Local Development Setup

Buteo uses a monorepo structure:
- `apps/api`: Python FastAPI backend.
- `apps/ingest`: Telemetry ingestion servers (Codec 8 / OsmAnd / OwnTracks).
- `apps/web`: React / TypeScript frontend.
- `packages/core`: Shared database models, migrations, and core business logic.

### Prerequisites

- [Docker](https://www.docker.com/) and [Docker Compose](https://docs.docker.com/compose/)
- Python 3.11+ (for local CLI / tests; CI uses 3.11, Docker images 3.12)
- ffmpeg (video uploads and their tests; included in the API Docker image)
- Node.js 22 & npm (for local frontend dev; matches CI)

### Docker Dev Workflow (Recommended)

1. **Clone repository and set up environment:**
   ```bash
   git clone https://github.com/buteo-io/Buteo.git
   cd Buteo
   cp .env.example .env
   ```

2. **Generate secure JWT secret and set the data directory:**
   Edit `.env` and replace `JWT_SECRET` with the output of:
   ```bash
   openssl rand -hex 32
   ```
   Set `DATA_DIR` to the absolute path of a host folder for databases and uploads (e.g. `$PWD/data`).

3. **Create the external Docker network** the compose file attaches to (once):
   ```bash
   docker network create proxy
   ```

4. **Start services:**
   ```bash
   docker compose up -d --build
   ```

5. **Initialize development user & tracker:**
   ```bash
   docker compose run --rm api python -m tracker_core.cli.manage create-user --email you@example.com --password "your-secure-password"
   docker compose run --rm api python -m tracker_core.cli.manage create-device --email you@example.com --imei 123456789012345 --name "Dev Tracker"
   ```

---

## 🐍 Backend Guidelines (Python)

### Environment & Package Management
Backend utilizes `packages/core`, `apps/api`, and `apps/ingest`.
- Local development paths are mapped using python paths. To run CLI tools locally without Docker, prefix with `PYTHONPATH=apps/api:packages/core:apps/ingest`.

### Formatting & Linting
We use **Ruff** for code style, formatting, and linting (config lives in `packages/core/pyproject.toml`):
```bash
ruff check --config packages/core/pyproject.toml apps/api apps/ingest packages/core
ruff format --config packages/core/pyproject.toml apps/api apps/ingest packages/core
```
CI only runs `ruff check`; `ruff format` is recommended but not enforced.

### Running Tests
Tests use `pytest` and live in `apps/api/api/tests/` (they cover api, ingest and core). Install the dev dependencies as CI does, then run:
```bash
pip install -e packages/core -r apps/api/requirements-dev.txt -r apps/ingest/requirements.txt
DATA_DIR=$(mktemp -d) JWT_SECRET=test-secret-not-for-prod-ci-use-only-xx pytest apps/api
```

---

## ⚛️ Frontend Guidelines (React & TypeScript)

The web app lives inside `apps/web`.

### Setup & Run
1. Install dependencies:
   ```bash
   cd apps/web
   npm ci
   ```

2. Start the development server (runs with hot reload):
   ```bash
   npm run dev
   ```

### Code Style
- Keep components small and focused.
- Style with plain CSS classes in `apps/web/src/styles.css` (no Tailwind or CSS framework); keep inline styles for one-off, dynamic values.
- Run the same checks as CI (from `apps/web`):
   ```bash
   npx tsc -b            # typecheck
   npm run lint          # eslint, zero warnings
   npm run format:check  # prettier
   npm test              # vitest
   ```


### New UI (`apps/web-v2`, served at `/v2/`)
A separate Vite app with its own `package.json`; it uses the same API and the same login cookie as the old UI and registers no service worker.

```bash
cd apps/web-v2
npm ci
VITE_API_TARGET=http://localhost:8765 npm run dev   # http://localhost:5174/v2/
```

Checks are the same as for `apps/web` (`npx tsc -b`, `npm run lint`, `npm run format:check`, `npm test`, `npm run build`); the tests stub `fetch` and the map, so no API is needed. Styles live in `apps/web-v2/src/styles.css`, texts in `src/locales/{en,de}.json` (a test keeps both in sync).

The web image (`deployments/docker/Dockerfile.web`) builds both UIs: the old one at `/`, the new one at `/v2/`. `docker compose up -d --build` serves both on the `frontend` port (http://localhost:5124/v2/).
