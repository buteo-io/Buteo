# TESTING.md — Testing Strategy

## Test Infrastructure
- **Framework**: pytest + pytest-asyncio (`asyncio_mode = "auto"`, session-scoped loop)
- **HTTP client**: httpx `ASGITransport` — no real server, direct ASGI dispatch
- **Location**: `apps/api/api/tests/` (api, ingest and core tests live here)
- **Fixtures**: `conftest.py` provides `account`, `other_account`, `orphan_imei`, `revoked_account`, `client`, `authed`, `other_authed`, `read_only_authed`, `osmand_client`

## Fixture Setup Pattern
Each test gets a fully isolated tenant:
1. Register `Tenant` in identity DB
2. Fresh SQLite file; the first tenant session runs the migrations
3. Create `User` + `Entity` + `Device` in tenant DB
4. Register `GPSDevice` in identity DB
5. Teardown: `_purge()` clears identity rows + deletes SQLite file

## Test Coverage (known files)
| File | Focus |
|---|---|
| `test_auth_api.py` | Login, logout, token revocation, rate limiting |
| `test_auth.py` | JWT make/parse unit tests |
| `test_trips_api.py` | Trip CRUD, ongoing lifecycle, stats, cascade deletes, overnight spots |
| `test_places_api.py` | Place CRUD, trip linking, media |
| `test_analytics_api.py` | Trips, overnights, mileage, summary endpoints |
| `test_analytics.py` | Pure analytics unit tests (haversine, stop detection) |
| `test_osmand.py` | OsmAnd / OwnTracks HTTP ingest acceptance |
| `test_codec8.py` | Codec 8 binary protocol parsing |
| `test_public_share_media.py` | Share link media serving + privacy filters |
| `test_dynamic_routing.py` | Tenant DB routing isolation |
| `test_identity_db.py` | Identity DB CRUD + cascade |
| `test_cli.py` | `manage.py` commands (create-user, delete-tenant, features, tenant-DB writes) |
| `test_devices_api.py` | Device listing/revocation |
| `test_entities_api.py` | Entity CRUD |
| `test_positions_api.py` | Raw position endpoints |
| `test_schemas.py` | PrefixUUID validation |
| `test_healthz.py` | /healthz probe |
| `test_share_view.py` | `api.share_view` unit tests: delay cutoff, selection, blur, password gate, share-token tenant routing |
| `test_public_share_rules.py` | Public share privacy rules at HTTP level (selection, delay, blur, 404s, clamped window) |
| `test_share_links_api.py` | Owner-side share-link get/patch/rotate/revoke/delete, 404 + 403 |
| `test_share_link_migration.py` | `share_links.blur_meters` DB default matches ORM default |
| `test_media_store.py` | `api.media_utils`: upload validation, path traversal, files deleted only after commit |
| `test_overnight_reconcile.py` | Pure overnight reconciliation rules (no DB) |
| `test_overnight_service.py` | Overnight re-scan keeps user content, spot matching, trip stats |
| `test_ingest_store.py` | Core ingest seam: device authorization + fix storage and dedupe, no transport |
| `test_timeutil.py` | `as_utc` and `align_tz` timestamp helpers |
| `test_tenant_db_manager.py` | Migrate-on-first-use per runtime, fresh tenant schema, 0004 upgrade |

### Frontend (`apps/web`)
- **Framework**: Vitest + React Testing Library (jsdom), files next to the code as `*.test.ts(x)`
- `src/App.test.tsx` — characterization tests of the main App flows (API and map handle mocked)
- `src/hooks/*.test.ts` — data hooks (`useTrips`, `usePlaces`, `useHistory`, `useOvernightSpots`, `useShareLinks`), `useMapBindings`, `useModalState`
- `src/api.test.ts`, `src/components/Select.test.tsx`

## Known Gaps / Observations
- No browser end-to-end tests (no Playwright/Cypress); the MapLibre map is mocked in frontend tests
- `conftest.py` imports from both `api` and `ingest` packages — requires both in path
- Rate limiters (auth + OsmAnd ingest) disabled globally in the test suite

## Running Tests
```bash
cd apps/api
python -m pytest api/tests/ -v

cd apps/web
npm test        # vitest run (CI: `npm ci` then `npm test`)
```
