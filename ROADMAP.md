# Buteo Roadmap

## Done

### Phase: Overnight Detection v2

**Status:** shipped (`packages/core/tracker_core/overnight_service.py`)

**Goal:** Stable overnight spot detection with full-window rescans, correct night counts, automatic updates, and safe date-change invalidation.

#### Problem
- Count always=1 even for multi-night stays (incremental scan sees partial stop windows)
- Opening a trip with new data doesn't update spots (detection not triggered automatically)
- Editing trip dates leaves spots stale (marker never reset, no reconciliation)

#### Design Decisions

**Backend — `overnight_service.py`**
- Drop incremental `scan_from = marker` logic; always scan full window `started_at → effective_end`
- Reconcile detected spots against existing DB rows:
  - Match by proximity ≤150 m (`analytics.OVERNIGHT_RADIUS_M`) → update `nights_count` + `last_stay_at`
  - New location → create row
  - Existing unmatched spot (incl. `last_stay_at` outside new trip window) → delete, unless protected: has media or notes, was renamed, or is selected in a share link
- `PATCH /trips/{id}` resets `overnights_last_checked_position_time = NULL` when `started_at` or `ended_at` changes → forces rescan on next detect call
- Cooldown (4h) kept for **ongoing trips only**; removed for closed trips (window is fixed, rescan is idempotent)

**Frontend**
- `App.tsx` keeps the explicit `detectTripOvernightSpots` POST when a trip is opened — detection fires server-side via full rescan
- `TripModal` still warns before narrowing the window if spots with media fall outside it (now redundant: those spots are protected)

**Stability fix:** Full rescan means `_count_nights` always sees complete stop windows → count=1 bug eliminated.

#### Constraints
- Never auto-delete `OvernightSpot` rows with user content (media, notes, rename) or a share-link selection, even outside the trip window
- Cooldown protects ongoing trips from expensive rescans on every page open
