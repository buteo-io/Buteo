# STRUCTURE.md — Codebase Structure

```
Buteo/
├── apps/
│   ├── api/                        # REST API service
│   │   ├── api/
│   │   │   ├── main.py             # create_app(), lifespan, CORS, middleware, router wiring
│   │   │   ├── deps.py             # FastAPI dependencies: current_user, get_db, ownership
│   │   │   ├── ownership.py        # own_* lookups + media owner resolution (404 guards; own_share_link 403)
│   │   │   ├── schemas.py          # Shared Pydantic schemas (PositionOut, MediaOut, UTCModel)
│   │   │   ├── limiter.py          # slowapi Limiter singleton
│   │   │   ├── media_utils.py      # Media store: upload validation, on-disk layout, save/commit_new/delete/purge
│   │   │   ├── share_view.py       # Public share privacy rules: lookup, password gate, window, blur
│   │   │   ├── routers/
│   │   │   │   ├── auth.py         # POST /auth/login, /logout, GET /me
│   │   │   │   ├── trips.py        # CRUD + stats + positions + export (GPX/CSV)
│   │   │   │   ├── places.py       # CRUD + media
│   │   │   │   ├── overnight_spots.py  # detect, CRUD, media
│   │   │   │   ├── analytics.py    # /devices/{id}/trips, /overnights, /mileage, /summary
│   │   │   │   ├── share_links.py  # CRUD + rotate + revoke
│   │   │   │   ├── public_share.py # Unauthenticated /share/:token endpoints
│   │   │   │   ├── devices.py      # Device listing / revocation
│   │   │   │   ├── entities.py     # Entity CRUD
│   │   │   │   ├── positions.py    # Raw position queries
│   │   │   │   └── media.py        # Media serve endpoint
│   │   │   ├── plugins/
│   │   │   │   └── loader.py       # Dynamic plugin discovery + mounting (no plugins shipped)
│   │   │   └── tests/              # pytest unit + integration tests (api, ingest, core)
│   │   └── requirements.txt
│   │
│   ├── ingest/                     # Location ingest service
│   │   └── ingest/
│   │       ├── ingest.py           # Entrypoint: starts Codec 8 TCP + OsmAnd HTTP servers
│   │       ├── osmand/
│   │       │   ├── api.py          # FastAPI app: /traccar_client, /owntracks
│   │       │   └── helpers.py      # Request parsing (OsmAnd params, OwnTracks JSON) → store.ingest
│   │       └── codec8/             # Teltonika binary protocol parser + TCP server
│   │
│   └── web/                        # React SPA
│       └── src/
│           ├── App.tsx             # Top-level UI composition + UI state
│           ├── api.ts              # Typed fetch wrapper + all API calls
│           ├── auth.tsx            # AuthProvider, useAuth hook
│           ├── main.tsx            # ReactDOM root, route split (app vs /share/:token), PWA SW
│           ├── i18n.ts             # i18next init
│           ├── components/         # Map, Sidebar, Modal, EntityModal, PlaceTypeIcon, etc.
│           ├── contexts/           # DateRangeContext, EntityContext, MapStateContext
│           ├── hooks/              # Data hooks (usePlaces, useTrips, useShareLinks, useOvernightSpots, useHistory), useMapBindings, useModalState, useLivePoll, useTheme, useEntityForm
│           ├── modals/             # DateRangeModal, DetailsModal, GalleryModal, OvernightSpotModal, PlaceModal, TripModal, EntityDetailsModal
│           ├── panels/             # AlarmsPanel, DevicesPanel, ExportPanel, PlacesPanel, SettingsPanel, SharePanel, TripsPanel
│           ├── pages/              # Login, PublicShare
│           ├── plugins/            # Frontend plugin registry (sidebar tabs, map-load hooks)
│           ├── utils/              # time.ts, format.ts
│           └── locales/            # Translation JSON files
│
├── packages/
│   └── core/tracker_core/          # Shared Python package
│       ├── store/
│       │   ├── models.py           # All ORM models (User→Entity→Device→Position→Trip→OvernightSpot→Place→ShareLink)
│       │   ├── identity_db.py      # Identity engine, Tenant, GPSDevice models, init_identity_db
│       │   ├── core_db.py          # CoreBase, make_engine, upgrade_to_head, init_core_db
│       │   ├── tenant_db_manager.py # TenantDatabaseManager singleton
│       │   ├── ingest.py           # Shared ingest seam: authorize(IMEI → tenant/device), ingest_fixes (dedupe, spike filter, write)
│       │   ├── security.py         # JWT make/parse/verify, bcrypt, share token hash
│       │   └── ids.py              # PrefixUUID type, gen_public_id, gen_tenant_id
│       ├── analytics.py            # Haversine, stop/trip/overnight detection, GPX/CSV export
│       ├── overnight_service.py    # detect_and_persist_overnights, detect_stays
│       ├── queries.py              # positions_in_window_capped (200k cap)
│       ├── timeutil.py             # as_utc / align_tz timestamp helpers
│       ├── features.py             # Feature flag registry (can_write)
│       ├── custom_logger/          # structlog JSON logging setup
│       ├── alembic/                # Core DB migrations
│       ├── cli/
│       │   ├── manage.py           # Admin CLI (init-db, create-user, create-device, features, …)
│       │   └── seed_demo.py        # Demo data seeder, `python -m tracker_core.cli.seed_demo` (uses OSRM)
│       └── internal/appctx/
│           └── config.py           # AppConfig (pydantic-settings)
│
├── deployments/docker/             # Dockerfiles for api, ingest, web
├── docs/                           # architecture.md, deployment.md, env vars docs
├── scripts/                        # backup_db.py, mock_tracker.py
├── docker-compose.yml
└── .env.example
```

## Complexity Hotspots
- `App.tsx` — UI composition; server data lives in `src/hooks/`
- `styles.css` — hand-written global CSS (no Tailwind)
- `store/models.py` — all ORM models
- `routers/share_links.py` — share link CRUD + place/spot selection; public privacy rules live in `share_view.py`
- `cli/seed_demo.py`, `cli/manage.py` — demo data generator, admin CLI
