# Graph Report - Buteo  (2026-12-22)

## Corpus Check
- 211 files · ~103,604 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 16 file(s) not represented in the graph (top: (none) 4, .ini 3, .mako 2)

## Summary
- 2445 nodes · 5972 edges · 144 communities (114 shown, 30 thin omitted)
- Extraction: 88% EXTRACTED · 12% INFERRED · 0% AMBIGUOUS · INFERRED: 703 edges (avg confidence: 0.93)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `394b7d9b`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- User
- helpers.py
- models.py
- Trip
- Place
- seed_demo.py
- Buteo Technical Documentation
- with
- Feature
- delete
- overnight_service.py
- own_overnight_spot
- test_osmand.py
- test_public_share_rules.py
- react
- backup_db.py
- api.ts
- test_codec8.py
- Sidebar.tsx
- login
- Map.tsx
- towns.py
- conftest.py
- media_clean.py
- App.tsx
- test_trips_api.py
- test_ingest_store.py
- Feature
- conftest.py
- Buteo Production Deployment Guide
- test_media_backfill_cli.py
- Account
- sqlalchemy
- test_share_view.py
- init_identity_db
- web/package.json
- manage.py
- test_media_cleaning.py
- App.test.tsx
- TripsPanel.tsx
- devDependencies
- Self-Hosting Quickstart Guide
- test_towns.py
- compilerOptions
- test_video_cleaning.py
- Settings
- test_positions_api.py
- Buteo
- save
- test_media_store.py
- test_places_api.py
- generate-icons.cjs
- time.ts
- migrate
- environment
- test_trip_photos_api.py
- TenantDatabaseManager
- account
- eslint.config.js
- docs/README.md
- 🐍 Backend Guidelines (Python)
- with
- pytest
- INTEGRATIONS.md — External Integrations
- Database Backup (`backup_db.py`)
- codec8.py
- scripts
- UTCModel
- db
- asyncio
- positions_in_window_capped
- services
- build-ingest
- hooks
- create_app
- Buteo System Architecture
- User
- STACK.md — Technology Stack
- 8. Troubleshooting & Diagnostics
- frontend
- mock-tracker
- jobs
- steps
- commit_new
- test_overnight_service.py
- test_analytics_api.py
- tenant_id
- tsconfig.test.json
- share_view.py
- steps
- deploy
- _FakeWriter
- Store only stripped, downscaled media; keep no originals
- Security Policy
- get_entity
- as_utc
- handle_client
- vite
- api
- Buteo
- .prettierrc.json
- test_entities_api.py
- build-api
- build-web
- STRUCTURE.md — Codebase Structure
- sw.js
- deps_temp_2a7d70d8/package.json
- encode_imei
- custom_logger/__init__.py
- test_auth.py
- upload_trip_photo
- tracker-core
- math
- store/ingest.py
- 🚀 Quick Start (Up in 5 Minutes)
- pytest
- Buteo Environment Variable Reference
- serve_media
- test_overnight_reconcile.py
- list_devices
- _file_path
- Phase: Overnight Detection v2
- ingest
- Agent notes
- backfill
- test_share_links_api.py
- IdentityBase
- conftest.py
- tracker_core/analytics.py

## God Nodes (most connected - your core abstractions)
1. `Account` - 181 edges
2. `User` - 83 edges
3. `Tenant` - 46 edges
4. `App()` - 43 edges
5. `Position` - 41 edges
6. `react` - 37 edges
7. `PlaceMedia` - 33 edges
8. `delete()` - 29 edges
9. `UTCModel` - 29 edges
10. `Trip` - 29 edges

## Surprising Connections (you probably didn't know these)
- `Authentication` --references--> `Tenant`  [INFERRED]
  .planning/codebase/INTEGRATIONS.md → packages/core/tracker_core/store/identity_db.py
- `Auth Flow` --references--> `current_user()`  [INFERRED]
  .planning/codebase/ARCHITECTURE.md → apps/api/api/deps.py
- `4. File Storage — Local Filesystem Only` --references--> `purge()`  [INFERRED]
  .planning/codebase/CONCERNS.md → apps/api/api/media_utils.py
- ``apps/api` — REST API (FastAPI)` --references--> `trips()`  [INFERRED]
  .planning/codebase/ARCHITECTURE.md → apps/api/api/routers/analytics.py
- `Frontend Conventions` --references--> `UTCModel`  [INFERRED]
  .planning/codebase/CONVENTIONS.md → apps/api/api/schemas.py

## Import Cycles
- None detected.

## Communities (144 total, 30 thin omitted)

### Community 0 - "User"
Cohesion: 0.11
Nodes (21): _apply_share_link_update(), create_share_link(), delete_share_link(), _ensure_unique_name(), get_share_link(), list_share_links(), _out(), _out_with_token() (+13 more)

### Community 1 - "helpers.py"
Cohesion: 0.08
Nodes (18): create_app(), owntracks(), traccar_client(), _flt(), _ingest_one_owntracks(), _int(), _merge_json_payload(), _owntracks_ident() (+10 more)

### Community 2 - "models.py"
Cohesion: 0.11
Nodes (5): current_user(), get_db(), get_share_db(), PublicShareOut, _utcnow()

### Community 3 - "Trip"
Cohesion: 0.10
Nodes (17): _check_window(), _commit_or_409_ongoing(), create_trip(), delete_trip(), _effective_end(), end_trip(), export_trip_csv(), export_trip_gpx() (+9 more)

### Community 4 - "Place"
Cohesion: 0.07
Nodes (34): Place, TripStats, api, pt, useHistory(), useLivePoll(), bind(), noop() (+26 more)

### Community 5 - "seed_demo.py"
Cohesion: 0.15
Nodes (17): _provision(), gen_drive_leg(), gen_overnight(), gen_round_trip(), GenPoint, haversine_km(), insert_points(), jitter() (+9 more)

### Community 6 - "Buteo Technical Documentation"
Cohesion: 0.05
Nodes (42): 1. Register the device, 1. Register the device, 1. Register the device, 2. Configure OwnTracks, 2. Configure the tracker, 2. Configure Traccar Client, 3. Adjust tracking frequency, 3. Enable data sending (+34 more)

### Community 7 - "with"
Cohesion: 0.08
Nodes (38): DATA_DIR, JWT_SECRET, jobs, lint, test, web-lint, web-test, web-typecheck (+30 more)

### Community 8 - "Feature"
Cohesion: 0.09
Nodes (14): purge(), _apply_scalars(), create_place(), delete_place(), delete_place_media(), list_place_media(), list_places(), _out() (+6 more)

### Community 9 - "delete"
Cohesion: 0.07
Nodes (16): test_cli_features_management(), setup(), test_cli_tenant_db_commands(), invoke(), setup(), test_create_user_with_generated_tenant_id(), setup(), test_create_user_with_provided_tenant_id() (+8 more)

### Community 10 - "overnight_service.py"
Cohesion: 0.13
Nodes (14): OvernightStop, _count_nights(), _default_name(), detect_and_persist_overnights(), detect_stays(), DetectedOvernight, _find_nearby_overnight_spot(), _merge_consecutive_overnights() (+6 more)

### Community 11 - "own_overnight_spot"
Cohesion: 0.21
Nodes (8): _not_found(), own_device(), own_media(), own_overnight_spot(), own_place(), own_share_link(), own_trip(), resolve_media_owner()

### Community 12 - "test_osmand.py"
Cohesion: 0.13
Nodes (25): _positions(), test_osmand_get_persists_fix(), test_osmand_iso_timestamp(), test_osmand_missing_coords(), test_osmand_missing_id(), test_osmand_out_of_range(), test_osmand_post_form_body(), test_osmand_post_query_params() (+17 more)

### Community 13 - "test_public_share_rules.py"
Cohesion: 0.24
Nodes (16): _blur(), _link(), _media_ids(), _png(), _set(), _setup(), test_inactive_link_404_everywhere(), test_malformed_token_404_logged_in_or_not() (+8 more)

### Community 14 - "react"
Cohesion: 0.07
Nodes (51): Media, OvernightSpot, EntityModal(), Props, Field(), Modal(), Props, PlaceTypeIcon() (+43 more)

### Community 15 - "backup_db.py"
Cohesion: 0.16
Nodes (14): backup_postgres(), backup_sqlite(), backup_uploads(), _ext(), _files_in(), get_postgres_dbs_to_backup(), get_sqlite_dbs_to_backup(), _log() (+6 more)

### Community 16 - "api.ts"
Cohesion: 0.10
Nodes (21): api, Device, Entity, FastApiError, FastApiValidationError, http(), Me, OvernightSpotDetect (+13 more)

### Community 17 - "test_codec8.py"
Cohesion: 0.23
Nodes (11): _record(), _run_session(), test_codec8_roundtrip(), test_handshake_accepts_known_device_and_acks_record_count(), test_handshake_rejects_revoked_device(), test_handshake_rejects_routed_imei_without_device_row(), test_handshake_rejects_unknown_imei(), test_oversize_data_len_is_rejected() (+3 more)

### Community 18 - "Sidebar.tsx"
Cohesion: 0.11
Nodes (21): ArrowLeftIcon(), BellIcon(), BurgerIcon(), CloseIcon(), DownloadIcon(), GearIcon(), MapIcon(), PinIcon() (+13 more)

### Community 19 - "login"
Cohesion: 0.10
Nodes (10): _attach(), _clear_session_cookie(), login(), LoginIn, logout(), _mask_email(), me(), MeOut (+2 more)

### Community 20 - "Map.tsx"
Cohesion: 0.07
Nodes (31): Position, altitudeToColor(), Cb, ColorMode, DevicePopupInfo, escapeHtml(), HistoryClickCb, MapHandle (+23 more)

### Community 21 - "towns.py"
Cohesion: 0.12
Nodes (14): nearest_label(), _build(), _distance_km(), import_pois(), import_towns(), _nearest(), nearest_poi(), nearest_town() (+6 more)

### Community 22 - "conftest.py"
Cohesion: 0.08
Nodes (20): account(), authed(), client(), _do_login(), orphan_imei(), osmand_client(), other_account(), other_authed() (+12 more)

### Community 23 - "media_clean.py"
Cohesion: 0.10
Nodes (16): capture_time(), clean_image(), clean_video(), CleanedImage, _dms_to_decimal(), FfmpegMissingError, probe_video(), _read_gps() (+8 more)

### Community 24 - "App.tsx"
Cohesion: 0.10
Nodes (25): Trip, PinnedTip(), Props, Option, Props, Select(), Theme, useTheme() (+17 more)

### Community 25 - "test_trips_api.py"
Cohesion: 0.18
Nodes (16): _seed_positions(), _seed_trip(), test_ids_with_wrong_prefix(), test_ongoing_trip_lifecycle(), test_read_only_account_blocked_from_mutations(), test_trip_400_when_window_inverted(), test_trip_404_on_unknown_id(), test_trip_404_when_device_not_owned() (+8 more)

### Community 26 - "test_ingest_store.py"
Cohesion: 0.15
Nodes (21): _fix(), _positions(), test_authorize_ok(), test_authorize_revoked(), test_authorize_routed_imei_without_device_row(), test_authorize_unknown_imei(), test_concurrent_ingest_of_same_fix_stores_it_once(), test_ingest_fixes_dedupes_batch_with_far_past_fix() (+13 more)

### Community 27 - "Feature"
Cohesion: 0.09
Nodes (14): delete_overnight_spot_media(), detect_overnight_spots(), list_overnight_spot_media(), list_overnight_spots(), _out(), OvernightSpotUpdateIn, update_overnight_spot(), upload_overnight_spot_media() (+6 more)

### Community 28 - "conftest.py"
Cohesion: 0.06
Nodes (18): _extract_token(), get_current_claims(), get_current_tenant_id(), require_feature(), dummy_verify_password(), _get_dummy_password_hash(), make_token(), parse_token() (+10 more)

### Community 29 - "Buteo Production Deployment Guide"
Cohesion: 0.11
Nodes (18): 1. Prerequisites, 2. Recommended Production Layout, 3. Configuration Step-by-Step, 4. Run the Stack, 5. Bootstrap Administrative Access, 6. Security Hardening, 7. Backups and Database Maintenance, A. Ingest Server Isolation (+10 more)

### Community 30 - "test_media_backfill_cli.py"
Cohesion: 0.22
Nodes (11): account(), _backfill(), _owner_dirs(), _rows(), _seed(), test_duplicate_legacy_file_keeps_null_hash_and_is_reported(), test_failed_replace_keeps_the_original_file_and_row(), test_legacy_media_is_cleaned_in_place_and_rerun_is_a_noop() (+3 more)

### Community 31 - "Account"
Cohesion: 0.12
Nodes (14): test_login_email_normalisation(), test_login_invalid_email_shape(), test_login_invalid_password(), test_login_returns_token_for_non_browser_client(), test_login_sets_cookie_and_returns_token(), test_login_unknown_user(), test_logout_clears_session_cookie(), test_logout_invalidates_old_bearer() (+6 more)

### Community 32 - "sqlalchemy"
Cohesion: 0.12
Nodes (9): _public_id_col(), _ts_cols(), upgrade(), upgrade(), downgrade(), upgrade(), upgrade(), upgrade() (+1 more)

### Community 33 - "test_share_view.py"
Cohesion: 0.29
Nodes (12): _media(), _request(), _seed(), _snap(), test_every_coordinate_blurred_iff_blur_on(), test_inactive_or_unknown_link_404(), test_password_gate(), test_past_share_end_clamps_window() (+4 more)

### Community 34 - "init_identity_db"
Cohesion: 0.21
Nodes (6): test_concurrent_identity_sessions_do_not_share_a_transaction(), test_identity_db_initialization(), test_identity_gps_device_cascade(), test_identity_tenant_lifecycle(), test_identity_tenant_unique_constraints(), init_identity_db()

### Community 35 - "web/package.json"
Cohesion: 0.13
Nodes (19): dependencies, exifr@^7.1.3, @fontsource-variable/jetbrains-mono@^5.3.1, @fontsource-variable/plus-jakarta-sans@^5.3.1, i18next@^23.11.0, i18next-browser-languagedetector@^7.2.0, maplibre-gl@^4.5.0, react@^18.3.1 (+11 more)

### Community 36 - "manage.py"
Cohesion: 0.12
Nodes (19): activate_user(), create_device(), create_user(), deactivate_user(), delete_tenant(), grant_feature(), import_pois_cmd(), import_towns_cmd() (+11 more)

### Community 37 - "test_media_cleaning.py"
Cohesion: 0.22
Nodes (22): account(), _assert_clean_jpeg(), data_dir(), _dms(), _exif(), _heic(), _image(), _jpeg() (+14 more)

### Community 38 - "App.test.tsx"
Cohesion: 0.13
Nodes (22): { apiMock, mapHandle }, lastCb(), link, mapFn(), openTab(), openTrip(), place, pos (+14 more)

### Community 39 - "TripsPanel.tsx"
Cohesion: 0.09
Nodes (26): react-dom@^18.3.1, ExifTime, isVideo(), Props, geo, TripPhotosModal(), AddPhotosButton(), CopyIcon() (+18 more)

### Community 40 - "devDependencies"
Cohesion: 0.10
Nodes (19): devDependencies, eslint@^9.20.0, jsdom@^26.0.0, prettier@3.9.5, @testing-library/dom@^10, @testing-library/jest-dom@^6.6.0, @testing-library/react@^16.2.0, @types/react@^18.3.3 (+11 more)

### Community 41 - "Self-Hosting Quickstart Guide"
Cohesion: 0.12
Nodes (16): 1. Configure the `.env` File, 1. Create Login User Account, 2. Copy the `docker-compose.yml` File, 2. Register Your GPS Tracking Device, 3. (Optional) Read-Only Account, Option A: Traccar Client (iOS / Android App), Option B: OwnTracks (iOS / Android App), Option C: Teltonika FMC920 / FMB920 (Hardware Tracker) (+8 more)

### Community 42 - "test_towns.py"
Cohesion: 0.21
Nodes (9): account(), data_dir(), _import(), _taken_at(), test_failed_import_keeps_the_old_town_database(), test_import_keeps_populated_places_with_time_zone_and_replaces_atomically(), test_photo_without_offset_uses_nearest_town_time_zone(), test_unreadable_town_database_falls_back_to_longitude() (+1 more)

### Community 43 - "compilerOptions"
Cohesion: 0.13
Nodes (14): compilerOptions, allowSyntheticDefaultImports, esModuleInterop, isolatedModules, jsx, lib, module, moduleResolution (+6 more)

### Community 44 - "test_video_cleaning.py"
Cohesion: 0.29
Nodes (8): _probe_tags(), _stored_files(), _stream_hashes(), test_iphone_mov_is_stored_without_metadata_and_not_reencoded(), test_pre_2000_creation_time_is_not_taken_as_capture_time(), test_same_video_twice_in_same_table_is_rejected(), test_unreadable_video_is_rejected_and_nothing_is_stored(), test_video_upload_without_ffmpeg_fails_clearly_and_stores_nothing()

### Community 46 - "test_positions_api.py"
Cohesion: 0.22
Nodes (15): Account, test_list_devices_isolated_per_user(), test_list_devices_requires_auth(), test_list_devices_returns_owned(), _seed(), test_delete_position_404_on_other_users_device(), test_delete_position_removes_only_that_fix(), test_history_respects_limit() (+7 more)

### Community 47 - "Buteo"
Cohesion: 0.15
Nodes (13): 📸 App Walkthrough, Built for travelers, not truck fleets., Buteo, 🤝 Contributing & Community, Join Us, ✨ Key Highlights, Know where it is. Remember where it's been., 📄 License (+5 more)

### Community 48 - "save"
Cohesion: 0.21
Nodes (7): _check_free_disk(), clean(), _read_chunks(), save(), save_upload_file(), spool_video(), validate_magic_bytes()

### Community 49 - "test_media_store.py"
Cohesion: 0.08
Nodes (28): _p(), test_detect_trips_simple(), test_detect_trips_still_splits_at_80m(), test_gpx_csv_serialize(), test_mileage_buckets_by_day(), test_overnight_detect(), test_overnight_detect_tolerates_gps_drift(), data_dir() (+20 more)

### Community 50 - "test_places_api.py"
Cohesion: 0.48
Nodes (9): _payload(), test_place_404_on_other_user(), test_place_404_on_unknown_id(), test_place_delete_removes_uploaded_images(), test_place_rejects_other_users_trip(), test_place_trip_links_round_trip(), test_place_validation_rejects_bad_coords(), test_places_crud_lifecycle() (+1 more)

### Community 51 - "generate-icons.cjs"
Cohesion: 0.17
Nodes (9): fs, outputDir, path, sharp, sizes, svg, svgPath, sharp@^0.34.5 (+1 more)

### Community 52 - "time.ts"
Cohesion: 0.17
Nodes (19): MAX_ANALYTICS_POINTS, App(), toCoords(), DateRangeContext, DateRangeContextType, useDateRange(), DateRangeModal(), Props (+11 more)

### Community 53 - "migrate"
Cohesion: 0.25
Nodes (11): build, context, dockerfile, build, build, build, command, networks (+3 more)

### Community 54 - "environment"
Cohesion: 0.22
Nodes (13): environment, AUTH_COOKIE_SECURE, CORS_ORIGINS, DATA_DIR, DEV_INSECURE_COOKIES, DOCS_ENABLED, JWT_EXPIRE_MIN, JWT_SECRET (+5 more)

### Community 55 - "test_trip_photos_api.py"
Cohesion: 0.16
Nodes (26): _counts(), data_dir(), _files(), _photo(), _post(), _post_video(), test_attaching_keeps_a_renamed_place_name(), test_burst_photos_in_the_same_second_are_not_duplicates() (+18 more)

### Community 56 - "TenantDatabaseManager"
Cohesion: 0.08
Nodes (11): TenantDatabaseManager, 10. `seed_demo.py` OSRM External Dependency, 2. Tenant DB Migrations: Deploy-Time Plus Lazy Fallback, 3. No Refresh Token / Token Rotation, 5. OsmAnd Ingest Auth — IMEI Only, 6. Public Share Token Lookup — Full Table Scan Risk, 9. No Frontend Error Boundary, Architecture Concerns (+3 more)

### Community 57 - "account"
Cohesion: 0.13
Nodes (12): _unique_imei(), account(), _provision_no_underscores(), _purge_custom(), test_public_share_downsampling(), test_public_share_media_privacy_bypass_fixed(), test_public_share_password_protection(), test_share_link_default_blur_snaps_to_50m() (+4 more)

### Community 58 - "eslint.config.js"
Cohesion: 0.18
Nodes (10): eslint-config-prettier@^10.0.0, @eslint/js@^9.20.0, eslint-plugin-react-hooks@^5.1.0, eslint-plugin-react-refresh@^0.4.0, typescript-eslint@^8.24.0, eslint-config-prettier, @eslint/js, eslint-plugin-react-hooks (+2 more)

### Community 59 - "docs/README.md"
Cohesion: 0.31
Nodes (4): Android, Benefits of Installing as a PWA, iOS (iPhone & iPad), PWA Installation Guide

### Community 60 - "🐍 Backend Guidelines (Python)"
Cohesion: 0.17
Nodes (11): 🐍 Backend Guidelines (Python), Code Style, Docker Dev Workflow (Recommended), Environment & Package Management, Formatting & Linting, ⚛️ Frontend Guidelines (React & TypeScript), Local Development & Debugging, 🛠️ Local Development Setup (+3 more)

### Community 61 - "with"
Cohesion: 0.18
Nodes (11): with, context, file, images, labels, password, push, python-version (+3 more)

### Community 62 - "pytest"
Cohesion: 0.14
Nodes (6): _insert(), test_upgrade_keeps_legacy_rows_and_enforces_unique_hash_per_user(), _cfg(), _insert_raw_and_read_blur(), test_blur_meters_server_default_up_and_down(), test_0004_upgrades_db_with_or_without_index()

### Community 63 - "INTEGRATIONS.md — External Integrations"
Cohesion: 0.18
Nodes (10): Authentication, File Storage, GPS Device Protocols, INTEGRATIONS.md — External Integrations, OsmAnd / Traccar Client (HTTP), OSRM (Route Planning — CLI only), Plugin System, Public Share Links (+2 more)

### Community 64 - "Database Backup (`backup_db.py`)"
Cohesion: 0.18
Nodes (10): 1. Configure `.env`, 2. Create the venv, 3. Dry run (verify before scheduling), 4. Schedule with cron (every hour), Database Backup (`backup_db.py`), Restore — PostgreSQL, Restore — SQLite, Retention (+2 more)

### Community 65 - "codec8.py"
Cohesion: 0.17
Nodes (17): test_reference_frame(), test_zero_data_len_is_rejected(), AvlPacket, AvlRecord, _crc16_ibm(), encode_codec8_record(), _i16(), _i32() (+9 more)

### Community 66 - "scripts"
Cohesion: 0.20
Nodes (10): scripts, build, dev, format, format:check, lint, lint:fix, preview (+2 more)

### Community 67 - "UTCModel"
Cohesion: 0.10
Nodes (13): OvernightSpotDetectOut, OvernightSpotOut, PlaceOut, TripIn, TripOut, TripUpdateIn, MediaOut, PositionOut (+5 more)

### Community 68 - "db"
Cohesion: 0.13
Nodes (15): environment, healthcheck, image, networks, ports, profiles, volumes, POSTGRES_DB (+7 more)

### Community 69 - "asyncio"
Cohesion: 0.14
Nodes (8): serve(), main(), do_run_migrations(), run_migrations_online(), run_migrations_online_async(), do_run_migrations(), run_migrations_online(), run_migrations_online_async()

### Community 70 - "positions_in_window_capped"
Cohesion: 0.15
Nodes (12): export_csv(), export_gpx(), mileage(), overnights(), summary(), _to_dict(), trips(), positions_in_window() (+4 more)

### Community 71 - "services"
Cohesion: 0.22
Nodes (8): driver, networks, internal, proxy, external, services, volumes, tracker_db

### Community 72 - "build-ingest"
Cohesion: 0.28
Nodes (9): permissions, name, needs, permissions, runs-on, permissions, build-ingest, contents (+1 more)

### Community 73 - "hooks"
Cohesion: 0.22
Nodes (8): additional_dependencies, args, files, id, repos, hooks, repo, rev

### Community 74 - "create_app"
Cohesion: 0.13
Nodes (5): create_app(), lifespan(), _too_many_positions(), load_plugins(), TooManyPositions

### Community 75 - "Buteo System Architecture"
Cohesion: 0.25
Nodes (7): 1. System Topology & Component Overview, 2. Shared Core Package (`packages/core/tracker_core`), 3. Data Pipelines & Flows, 4. Database Schema (Entity Relationship Diagram), A. Location Ingest Data Flow, B. Map Visualization and Share API Flow, Buteo System Architecture

### Community 76 - "User"
Cohesion: 0.24
Nodes (4): delete_position(), history(), latest(), latest_position()

### Community 77 - "STACK.md — Technology Stack"
Cohesion: 0.25
Nodes (7): Backend Frameworks, Databases, Dev Tooling, Frontend Libraries, Infrastructure / Deployment, Languages & Runtimes, STACK.md — Technology Stack

### Community 78 - "8. Troubleshooting & Diagnostics"
Cohesion: 0.40
Nodes (5): 8. Troubleshooting & Diagnostics, Cleaning Media Uploaded Before Cleaning Existed, Resetting Passwords, Updating Town and POI Data, Viewing Logs

### Community 79 - "frontend"
Cohesion: 0.29
Nodes (7): API_UPSTREAM, depends_on, environment, labels, networks, ports, frontend

### Community 80 - "mock-tracker"
Cohesion: 0.29
Nodes (7): command, depends_on, networks, profiles, volumes, working_dir, mock-tracker

### Community 81 - "jobs"
Cohesion: 0.29
Nodes (6): jobs, name, on, push, workflow_dispatch, branches

### Community 82 - "steps"
Cohesion: 0.29
Nodes (7): DATA_DIR, JWT_SECRET, test, env, name, runs-on, steps

### Community 83 - "commit_new"
Cohesion: 0.16
Nodes (11): _backfill_one(), clean_stored(), commit_new(), delete(), _file_path(), path(), remove_new(), store_image() (+3 more)

### Community 84 - "test_overnight_service.py"
Cohesion: 0.35
Nodes (14): _names(), _night(), _spot(), test_ongoing_trip_rescan_and_cooldown(), test_rescan_is_stable_for_revisits(), test_rescan_keeps_spot_selected_in_share_link(), test_rescan_keeps_spots_with_user_content(), test_stay_matches_nearest_spot() (+6 more)

### Community 85 - "test_analytics_api.py"
Cohesion: 0.28
Nodes (10): _seed_drive(), test_analytics_404_other_user(), test_analytics_404_unknown_device(), test_export_csv_attachment(), test_export_gpx_attachment(), test_mileage_buckets(), test_mileage_invalid_granularity(), test_summary_for_owned_device() (+2 more)

### Community 86 - "tenant_id"
Cohesion: 0.15
Nodes (10): tenant_state(), user_id(), tenant_id(), test_migrates_once_per_runtime(), open_session(), ARCHITECTURE.md — System Architecture, Auth Flow, Data Model Highlights (+2 more)

### Community 87 - "tsconfig.test.json"
Cohesion: 0.33
Nodes (5): compilerOptions, types, extends, include, ./tsconfig.json

### Community 88 - "share_view.py"
Cohesion: 0.06
Nodes (18): get_public_share(), serve_share_media(), verify_share_password(), VerifyPasswordIn, _check_unlocked(), _degrade_coordinate(), _effective_share_window(), lookup() (+10 more)

### Community 89 - "steps"
Cohesion: 0.60
Nodes (6): steps, steps, steps, id, name, uses

### Community 90 - "deploy"
Cohesion: 0.33
Nodes (6): name, needs, runs-on, steps, deploy, run

### Community 92 - "Store only stripped, downscaled media; keep no originals"
Cohesion: 0.50
Nodes (3): Consequences, Considered Options, Store only stripped, downscaled media; keep no originals

### Community 93 - "Security Policy"
Cohesion: 0.33
Nodes (5): Our Response Process, Please include:, Reporting a Vulnerability, Security Policy, Supported Versions

### Community 94 - "get_entity"
Cohesion: 0.25
Nodes (4): DeviceOut, EntityOut, get_entity(), list_entities()

### Community 95 - "as_utc"
Cohesion: 0.22
Nodes (4): test_align_tz(), test_as_utc(), align_tz(), as_utc()

### Community 96 - "handle_client"
Cohesion: 0.25
Nodes (4): test_read_packet_refuses_bad_preamble(), test_read_packet_refuses_oversize_length(), handle_client(), read_packet()

### Community 97 - "vite"
Cohesion: 0.40
Nodes (4): vite@^5.4.0, @vitejs/plugin-react@^4.3.1, vite, @vitejs/plugin-react

### Community 98 - "api"
Cohesion: 0.22
Nodes (9): depends_on, labels, networks, ports, volumes, migrate, depends_on, condition (+1 more)

### Community 100 - ".prettierrc.json"
Cohesion: 0.50
Nodes (3): semi, singleQuote, trailingComma

### Community 102 - "build-api"
Cohesion: 0.50
Nodes (4): name, needs, runs-on, build-api

### Community 103 - "build-web"
Cohesion: 0.50
Nodes (4): name, needs, runs-on, build-web

### Community 112 - "encode_imei"
Cohesion: 0.40
Nodes (3): test_imei_roundtrip(), encode_imei(), parse_imei()

### Community 113 - "custom_logger/__init__.py"
Cohesion: 0.31
Nodes (5): _compact_exc_info(), configure_logging(), _env_bool(), _extra_event_dict_processing(), _short_path()

### Community 114 - "test_auth.py"
Cohesion: 0.39
Nodes (5): test_login_and_me(), test_login_bad(), test_login_email_case_insensitive(), test_logout_invalidates_old_token(), test_me_unauth()

### Community 115 - "upload_trip_photo"
Cohesion: 0.10
Nodes (11): Capture, default_name(), known_hashes(), KnownHashesIn, KnownHashesOut, _place_on_trip(), dist_m(), _same_photo() (+3 more)

### Community 127 - "🚀 Quick Start (Up in 5 Minutes)"
Cohesion: 0.29
Nodes (7): 1. Clone Buteo, 2. Configure Environment, 3. Launch the Stack, 4. Provision Your Account, 5. Register Your Tracker, 6. Optional: Name Photo Places After Sights, 🚀 Quick Start (Up in 5 Minutes)

### Community 129 - "Buteo Environment Variable Reference"
Cohesion: 0.33
Nodes (6): 1. Secrets & Core Security, 2. Server & Routing Context, 3. Database Persistence, 4. Port and Bind Bindings, 5. Attachment & Upload Constraints, Buteo Environment Variable Reference

### Community 131 - "test_overnight_reconcile.py"
Cohesion: 0.29
Nodes (6): new(), _orm(), spot(), stay(), test_protected_spot_ids(), test_reconcile()

### Community 133 - "_file_path"
Cohesion: 0.40
Nodes (3): MediaPathError, _owner_dir(), _uploads_root()

### Community 134 - "Phase: Overnight Detection v2"
Cohesion: 0.29
Nodes (6): Buteo Roadmap, Constraints, Design Decisions, Done, Phase: Overnight Detection v2, Problem

### Community 135 - "ingest"
Cohesion: 0.33
Nodes (6): command, labels, networks, ports, volumes, ingest

### Community 136 - "Agent notes"
Cohesion: 0.50
Nodes (3): Agent notes, Branches, Migrations

### Community 140 - "test_share_links_api.py"
Cohesion: 0.18
Nodes (8): _calls(), _foreign_link_id(), _link(), test_get_patch_rotate_revoke_delete(), test_unknown_and_foreign_links(), gen_public_id(), gen_tenant_id(), validate_prefix_uuid()

### Community 142 - "conftest.py"
Cohesion: 0.07
Nodes (5): init_core_db(), make_engine(), upgrade_to_head(), get_identity_session(), _utcnow()

### Community 150 - "tracker_core/analytics.py"
Cohesion: 0.15
Nodes (11): detect_overnights(), detect_trips(), haversine_km(), mileage_buckets(), _segment_stops(), to_csv(), to_gpx(), Trip (+3 more)

## Knowledge Gaps
- **2 isolated node(s):** `./tsconfig.json`, `tracker-core`
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 985 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **30 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Account` connect `test_positions_api.py` to `seed_demo.py`, `test_osmand.py`, `test_public_share_rules.py`, `conftest.py`, `test_share_links_api.py`, `test_codec8.py`, `conftest.py`, `test_trips_api.py`, `test_ingest_store.py`, `Feature`, `test_media_backfill_cli.py`, `Account`, `test_share_view.py`, `test_media_cleaning.py`, `test_towns.py`, `test_video_cleaning.py`, `test_media_store.py`, `test_trip_photos_api.py`, `account`, `test_overnight_service.py`, `test_analytics_api.py`?**
  _High betweenness centrality (0.113) - this node is a cross-community bridge._
- **Are the 151 inferred relationships involving `Account` (e.g. with `_seed_drive()` and `test_analytics_404_other_user()`) actually correct?**
  _`Account` has 151 INFERRED edges - model-reasoned connections that need verification._
- **What connects `./tsconfig.json`, `tracker-core` to the rest of the system?**
  _2 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `User` be split into smaller, more focused modules?**
  _Cohesion score 0.11074197120708748 - nodes in this community are weakly interconnected._
- **Why does `main()` connect `math` to `encode_imei`, `codec8.py`, `time.ts`, `test_codec8.py`?**
  _High betweenness centrality (0.108) - this node is a cross-community bridge._
- **Are the 77 inferred relationships involving `User` (e.g. with `current_user()` and `require_feature()`) actually correct?**
  _`User` has 77 INFERRED edges - model-reasoned connections that need verification._
- **Should `helpers.py` be split into smaller, more focused modules?**
  _Cohesion score 0.08478513356562137 - nodes in this community are weakly interconnected._