// Top-level orchestrator: calls the per-domain data hooks, wires them to the
// map and to children, and renders the layout. UI lives in components/,
// panels/ and modals/; server data lives in hooks/.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, Place, OvernightSpot } from "./api";
import { useAuth } from "./auth";
import { useTheme } from "./hooks/useTheme";
import { useDateRange } from "./contexts/DateRangeContext";
import { useEntity } from "./contexts/EntityContext";
import { useMapState } from "./contexts/MapStateContext";
import { Sidebar, Tab } from "./components/Sidebar";
import { pluginRegistry } from "./plugins/registry";
import { PinnedTip } from "./components/PinnedTip";
import { DeviceSwitcher } from "./components/DeviceSwitcher";
import { MapModeButtons } from "./components/MapModeButtons";
import { TrackColorControls } from "./components/TrackColorControls";
import { useLivePoll } from "./hooks/useLivePoll";
import { useMapBindings } from "./hooks/useMapBindings";
import { useHistory } from "./hooks/useHistory";
import { useModalState } from "./hooks/useModalState";
import { useOvernightSpots } from "./hooks/useOvernightSpots";
import { usePlaces } from "./hooks/usePlaces";
import { useShareLinks } from "./hooks/useShareLinks";
import { useTrips } from "./hooks/useTrips";
import { DateRangeModal } from "./modals/DateRangeModal";
import { DetailsModal } from "./modals/DetailsModal";
import { EntityDetailsModal } from "./modals/EntityDetailsModal";
import { GalleryModal } from "./modals/GalleryModal";
import { OvernightSpotModal } from "./modals/OvernightSpotModal";
import { PlaceModal } from "./modals/PlaceModal";
import { TripModal } from "./modals/TripModal";
import { AlarmsPanel } from "./panels/AlarmsPanel";
import { DevicesPanel } from "./panels/DevicesPanel";
import { ExportPanel } from "./panels/ExportPanel";
import { PlacesPanel } from "./panels/PlacesPanel";
import { SettingsPanel } from "./panels/SettingsPanel";
import { SharePanel } from "./panels/SharePanel";
import { TripsPanel } from "./panels/TripsPanel";
import { errorMessage } from "./utils/format";
import { defaultRange, toLocalInput } from "./utils/time";
import { uploadTripPhotos } from "./utils/tripPhotos";

const toCoords = (pts: { lon: number; lat: number }[]) =>
  pts.map((p) => [p.lon, p.lat] as [number, number]);

export default function App() {
  useTheme(); // Initialize global theme
  const { t, i18n } = useTranslation();
  const { me, logout } = useAuth();
  const { range, setRange, fromIso, toIso } = useDateRange();
  const { devices, device, setDevice } = useEntity();
  const {
    mapContainerRef,
    map,
    mode,
    setMode,
    colorMode,
    setColorMode,
    pinned,
    setPinned,
    pinnedXY,
    setPinnedXY,
    detailsPos,
    setDetailsPos,
  } = useMapState();

  // ---- ui state -------------------------------------------------------------

  const [tab, setTab] = useState<Tab>("map");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [pickPlace, setPickPlace] = useState(false);
  // Selected trip drives the optional "only places linked to this trip"
  // filter on the Places panel + map.
  const [selectedTripId, setSelectedTripId] = useState<string | null>(null);
  const [expandedTripId, setExpandedTripId] = useState<string | null>(null);
  const [placesFilterByTrip, setPlacesFilterByTrip] = useState(false);
  const [prefilledTripId, setPrefilledTripId] = useState<string | null>(null);
  const [prefilledShareLinkId, setPrefilledShareLinkId] = useState<
    string | null
  >(null);
  const [err, setErr] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const {
    modal,
    gallery,
    open: openModal,
    close: closeModal,
    openGallery,
    closeGallery,
  } = useModalState();

  // ---- server data ----------------------------------------------------------

  const places = usePlaces(setErr);
  const trips = useTrips(setErr);
  const shareLinks = useShareLinks(setErr);
  // data = spots of the trip in the edit modal; load errors are ignored there.
  const overnightSpots = useOvernightSpots(
    modal.kind === "trip" && modal.state.mode === "edit"
      ? modal.state.trip.id
      : null,
  );
  const history = useHistory(device?.id ?? null, fromIso, toIso, setErr);
  const latest = useLivePoll({
    deviceId: device?.id ?? null,
    deviceName: device?.name ?? null,
    imei: device?.imei,
    enabled: mode === "live",
    map,
    onError: setErr,
  });

  // ---- helpers --------------------------------------------------------------

  const toastTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(toastTimer.current), []);
  const showToast = useCallback((msg: string) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2200);
  }, []);

  // Errors stay longer than toasts but don't block the screen forever.
  useEffect(() => {
    if (!err) return;
    const id = setTimeout(() => setErr(null), 8000);
    return () => clearTimeout(id);
  }, [err]);

  const closeOverlay = useCallback(() => {
    setTab("map");
    setSidebarOpen(false);
  }, []);

  // Bumped by every trip load and by leaving a trip; a load only touches the
  // map while still latest (trip switches can overlap).
  const tripReq = useRef(0);

  const resetTripSelection = useCallback(() => {
    tripReq.current++;
    setSelectedTripId(null);
    setExpandedTripId(null);
    setPlacesFilterByTrip(false);
    map.current?.setOvernightSpots([]);
  }, [map]);

  const loadHistory = useCallback(async () => {
    if (!device) return;
    setErr(null);
    const pts = await history.reload();
    if (mode === "history" && pts?.length && map.current) {
      map.current.fitTo(toCoords(pts));
    }
  }, [device, history, mode, map]);

  // Clears the map, re-runs overnight detection, then puts the trip's track
  // and spots on the map. Throws on failure. `quiet` skips the cooldown/race
  // toasts. Resolves undefined if superseded.
  const loadTripOntoMap = async (tripId: string, quiet = false) => {
    const reqId = ++tripReq.current;
    history.clear();
    map.current?.setOvernightSpots([]);
    const d = await overnightSpots.detect(tripId);
    // Stats count saved spots; best effort like the initial stats load.
    if (d.status === "updated") trips.refreshStats(tripId).catch(() => {});
    if (reqId !== tripReq.current) return undefined;
    if (d.status === "updated" && d.created > 0) {
      showToast(t("toasts.overnightSpotsDetected", { count: d.created }));
    } else if (!quiet && d.status === "cooldown") {
      showToast(t("toasts.cooldown"));
    } else if (!quiet && d.status === "race_lost") {
      showToast(t("toasts.raceLost"));
    }
    const pts = await history.loadTrip(tripId);
    if (!pts) return undefined; // a newer history load replaced this trip
    const spots = await api.tripOvernightSpots(tripId);
    if (reqId !== tripReq.current) return undefined;
    map.current?.setOvernightSpots(spots);
    return pts;
  };

  const refreshMapSpots = async () => {
    if (selectedTripId && map.current) {
      const spots = await api.tripOvernightSpots(selectedTripId);
      map.current.setOvernightSpots(spots);
    }
  };

  const deletePlace = useCallback(
    async (id: string, name: string) => {
      try {
        await places.remove(id);
        showToast(t("toasts.placeDeleted", { name }));
        closeModal("details");
        map.current?.setSelectedMarker(null, null);
      } catch (e: unknown) {
        setErr(errorMessage(e));
      }
    },
    [places, showToast, t, closeModal, map],
  );

  // ---- derived data ---------------------------------------------------------

  const selectedTrip = useMemo(
    () => trips.data.find((t) => t.id === selectedTripId) ?? null,
    [trips.data, selectedTripId],
  );

  // Device whose fixes the track shows: an opened trip may belong to a device
  // other than the selected one.
  const trackDeviceId = selectedTrip?.device_id ?? device?.id;

  const activeSegment = selectedTripId ? "trip" : mode;

  // Places shown on the map: only the trip filter applies.
  const visiblePlaces = useMemo(
    () =>
      placesFilterByTrip && selectedTripId
        ? places.data.filter((p) => p.trip_ids.includes(selectedTripId))
        : places.data,
    [places.data, placesFilterByTrip, selectedTripId],
  );

  // ---- effects --------------------------------------------------------------

  useEffect(() => {
    if (!device) return;
    resetTripSelection();
    map.current?.clearHistory();
    void loadHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [device?.id]);

  // Leaving live mode keeps the trip selection; entering it clears it.
  useEffect(() => {
    if (mode === "live") resetTripSelection();
  }, [mode, resetTripSelection]);

  const onPick = useMemo(
    () =>
      pickPlace
        ? (lon: number, lat: number) => {
            setPickPlace(false);
            openModal({ kind: "place", state: { mode: "create", lon, lat } });
          }
        : null,
    [pickPlace, openModal],
  );
  const onPlaceAction = useCallback(
    async (action: "edit" | "delete" | "view", place: Place | null) => {
      if (action === "view") {
        if (!place) closeModal("details");
        else openModal({ kind: "details", state: { type: "place", place } });
      } else if (place) {
        if (action === "edit") {
          openModal({ kind: "place", state: { mode: "edit", place } });
        } else if (
          action === "delete" &&
          confirm(t("places.confirmDelete", { name: place.name }))
        ) {
          await deletePlace(place.id, place.name);
        }
      }
    },
    [deletePlace, t, openModal, closeModal],
  );
  const onOvernightAction = useCallback(
    (action: "edit" | "view", spot: OvernightSpot | null) => {
      if (action === "view") {
        if (!spot) closeModal("details");
        else
          openModal({
            kind: "details",
            state: { type: "overnight-spot", spot },
          });
      } else if (spot && action === "edit") {
        openModal({ kind: "overnightSpot", spot });
      }
    },
    [openModal, closeModal],
  );
  useMapBindings({
    places: visiblePlaces,
    track: history.data,
    onPick,
    onPlaceAction,
    onOvernightAction,
  });

  // ---- handlers -------------------------------------------------------------

  const onApplyRange = async () => {
    resetTripSelection();
    setMode("history");
    closeOverlay();
    closeModal("dateRange");
    await loadHistory();
  };

  const onExportTripGpx = async (tripId: string, includeMetadata: boolean) => {
    try {
      const trip = trips.data.find((t) => t.id === tripId);
      if (!trip) return;
      const blob = await api.exportTripGpx(tripId, includeMetadata);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${trip.name}_export.gpx`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 100);
    } catch (e: unknown) {
      setErr(errorMessage(e));
    }
  };

  // ---- render ---------------------------------------------------------------

  return (
    <div className={`app ${tab === "map" ? "no-panel" : ""}`}>
      <Sidebar
        tab={tab}
        setTab={(t) => {
          setPickPlace(false);
          setTab(t);
          setSidebarOpen(t !== "map");
        }}
        open={sidebarOpen}
        onClose={closeOverlay}
        email={me?.email}
        onLogout={logout}
        headerAction={
          tab === "trips" ? (
            <button
              className="primary small"
              onClick={() =>
                openModal({
                  kind: "trip",
                  // Prefill only from a history range the user is viewing:
                  // opening a trip set `range` to that trip's window, and it
                  // stays after leaving the trip for live mode.
                  state: {
                    mode: "create",
                    ...(mode === "history" && !selectedTripId
                      ? range
                      : defaultRange()),
                  },
                })
              }
            >
              + {t("places.create")}
            </button>
          ) : tab === "places" ? (
            <button
              className="primary small"
              onClick={() => {
                setPickPlace(true);
                closeOverlay();
              }}
            >
              + {t("places.add")}
            </button>
          ) : undefined
        }
      >
        {tab === "devices" && (
          <DevicesPanel
            devices={devices}
            device={device}
            onPickDevice={setDevice}
            latest={latest}
            mode={mode}
            setMode={setMode}
            range={range}
            setRange={setRange}
            busy={history.loading}
            onApplyRange={onApplyRange}
          />
        )}
        {tab === "places" && (
          <PlacesPanel
            places={places.data}
            onFly={(p) => {
              map.current?.flyTo(p.lon, p.lat, 14);
              closeOverlay();
            }}
            onEdit={(p) =>
              openModal({ kind: "place", state: { mode: "edit", place: p } })
            }
            onDelete={places.remove}
          />
        )}
        {tab === "trips" && (
          <TripsPanel
            trips={trips.data}
            stats={trips.stats}
            devices={devices}
            places={places.data}
            shareLinks={shareLinks.data}
            selectedTripId={expandedTripId}
            filterByTrip={placesFilterByTrip}
            onToggleFilterByTrip={() => setPlacesFilterByTrip((v) => !v)}
            onClose={() => setExpandedTripId(null)}
            onFlyToPlace={(p) => {
              map.current?.flyTo(p.lon, p.lat, 14);
              closeOverlay();
            }}
            onToggleExpand={(trip) => {
              setExpandedTripId((prev) => (prev === trip.id ? null : trip.id));
            }}
            onOpen={async (trip) => {
              try {
                setSelectedTripId(trip.id);
                setPlacesFilterByTrip(true);
                setMode("history");
                setRange({
                  from: toLocalInput(new Date(trip.started_at)),
                  to: toLocalInput(
                    trip.ended_at ? new Date(trip.ended_at) : new Date(),
                  ),
                });
                const pts = await loadTripOntoMap(trip.id);
                if (pts?.length) map.current?.fitTo(toCoords(pts));
              } catch (e: unknown) {
                setErr(errorMessage(e));
              }
            }}
            onEnd={async (trip) => {
              try {
                await trips.end(trip.id);
                showToast(t("toasts.tripEnded", { name: trip.name }));
                if (selectedTripId === trip.id && mode === "history") {
                  await loadTripOntoMap(trip.id, true);
                  setRange({
                    from: toLocalInput(new Date(trip.started_at)),
                    to: toLocalInput(new Date()),
                  });
                }
              } catch (e: unknown) {
                setErr(errorMessage(e));
              }
            }}
            onEdit={(trip) =>
              openModal({ kind: "trip", state: { mode: "edit", trip } })
            }
            onShare={(trip, shareLinkId) => {
              if (shareLinkId) setPrefilledShareLinkId(shareLinkId);
              else setPrefilledTripId(trip.id);
              setTab("share");
            }}
            onAddPhotos={async (trip, files, onProgress) => {
              try {
                const r = await uploadTripPhotos(
                  trip.id,
                  files,
                  i18n.language,
                  onProgress,
                );
                if (r.attached + r.created + r.duplicate)
                  showToast(t("trips.photosSummary", r));
                if (r.failed.length)
                  setErr(
                    `${t("trips.photosFailed", { count: r.failed.length })} ${r.failed
                      .map((f) => `${f.file}: ${f.reason}`)
                      .join(" · ")}`,
                  );
              } catch (e: unknown) {
                setErr(errorMessage(e));
              } finally {
                await places.reload();
              }
            }}
            onCopyShare={async (linkId) => {
              try {
                const rotated = await shareLinks.rotate(linkId);
                const url = `${window.location.origin}/v2/share/${rotated.token}`;
                await navigator.clipboard.writeText(url);
                showToast(t("share.linkCopied"));
              } catch {
                showToast(t("share.copyFailed"));
              }
            }}
          />
        )}
        {tab === "alarms" && <AlarmsPanel />}
        {tab === "share" && (
          <SharePanel
            shareLinks={shareLinks.data}
            trips={trips.data}
            onRefresh={shareLinks.reload}
            onToast={showToast}
            prefilledTripId={prefilledTripId}
            onClearPrefill={() => {
              setPrefilledTripId(null);
              setPrefilledShareLinkId(null);
            }}
            prefilledShareLinkId={prefilledShareLinkId}
          />
        )}
        {tab === "export" && (
          <ExportPanel trips={trips.data} onExport={onExportTripGpx} />
        )}
        {tab === "settings" && <SettingsPanel email={me?.email} />}
        {/* Render dynamic plugin panels */}
        {pluginRegistry
          .getTabs()
          .map(
            (plugin) =>
              tab === plugin.id && <div key={plugin.id}>{plugin.panel}</div>,
          )}
      </Sidebar>

      <main className={`map-wrap ${pickPlace ? "picking" : ""}`}>
        <div className="map" ref={mapContainerRef} />

        <div className="map-device-control-group">
          <DeviceSwitcher
            device={device}
            devices={devices}
            onPick={setDevice}
          />
          <MapModeButtons
            active={activeSegment}
            latest={latest}
            onLive={() => {
              if (mode !== "live") setMode("live");
              else map.current?.openDevicePopup();
              if (tab === "trips") closeOverlay();
            }}
            onHistory={() => {
              openModal({ kind: "dateRange" });
              if (tab === "trips") closeOverlay();
            }}
            onTrips={() => {
              setTab("trips");
              setSidebarOpen(true);
            }}
          />
          {selectedTrip && (
            <div className="map-active-trip-name">{selectedTrip.name}</div>
          )}
        </div>

        <TrackColorControls
          visible={mode === "history" && history.data.length > 0}
          colorMode={colorMode}
          setColorMode={setColorMode}
        />

        {pinned && pinnedXY && mode === "history" && (
          <PinnedTip
            position={pinned}
            xy={pinnedXY}
            onMore={() => {
              setDetailsPos(pinned);
              setPinned(null);
              setPinnedXY(null);
            }}
            onClose={() => {
              setPinned(null);
              setPinnedXY(null);
            }}
          />
        )}

        {toast && <div className="toast">{toast}</div>}
        {err && (
          <div className="toast toast-err" role="alert">
            <span>{err}</span>
            <button
              className="modal-close"
              onClick={() => setErr(null)}
              aria-label="Dismiss"
            >
              ×
            </button>
          </div>
        )}
      </main>

      <EntityDetailsModal
        state={modal.kind === "details" ? modal.state : null}
        trips={trips.data}
        onClose={() => closeModal("details")}
        onEdit={(entity, type) => {
          if (type === "place") {
            openModal({
              kind: "place",
              state: { mode: "edit", place: entity as Place },
            });
          } else {
            openModal({ kind: "overnightSpot", spot: entity as OvernightSpot });
          }
        }}
        onDelete={(id) =>
          deletePlace(id, places.data.find((p) => p.id === id)?.name ?? "")
        }
        onMediaClick={openGallery}
      />

      <PlaceModal
        state={modal.kind === "place" ? modal.state : null}
        trips={trips.data}
        onClose={() => closeModal("place")}
        onMediaClick={openGallery}
        onMediaChange={places.setMedia}
        onSubmit={async (body, id) => {
          if (id == null) {
            const created = await places.create(body);
            showToast(t("toasts.placeSaved", { name: created.name }));
            openModal({
              kind: "place",
              state: { mode: "edit", place: created },
            });
          } else {
            const updated = await places.update(id, body);
            showToast(t("toasts.placeUpdated", { name: updated.name }));
            closeModal("place");
          }
        }}
      />

      {gallery && (
        <GalleryModal
          media={gallery.media}
          initialIdx={gallery.idx}
          onClose={closeGallery}
        />
      )}

      <OvernightSpotModal
        state={modal.kind === "overnightSpot" ? modal : null}
        onClose={() => closeModal("overnightSpot")}
        onMediaClick={openGallery}
        onMediaChange={refreshMapSpots}
        onSubmit={async (body, id) => {
          const updated = await overnightSpots.update(id, body);
          showToast(t("toasts.overnightSpotUpdated", { name: updated.name }));
          closeModal("overnightSpot");
          await refreshMapSpots();
        }}
      />

      <DetailsModal
        position={detailsPos}
        onClose={() => setDetailsPos(null)}
        onDelete={
          trackDeviceId
            ? async (pos) => {
                try {
                  await history.remove(trackDeviceId, pos.id);
                  setDetailsPos(null);
                  showToast(t("toasts.positionDeleted"));
                  // Best effort, like the stats load after overnight detection.
                  if (selectedTrip)
                    trips.refreshStats(selectedTrip.id).catch(() => {});
                } catch (e: unknown) {
                  setErr(errorMessage(e));
                }
              }
            : undefined
        }
      />

      <TripModal
        state={modal.kind === "trip" ? modal.state : null}
        device={device}
        overnightSpots={overnightSpots.data}
        onClose={() => closeModal("trip")}
        onDelete={async (id) => {
          try {
            await trips.remove(id);
            if (selectedTripId === id) {
              tripReq.current++;
              setSelectedTripId(null);
              setPlacesFilterByTrip(false);
              history.clear();
              map.current?.setOvernightSpots([]);
              map.current?.clearHistory();
            }
            if (expandedTripId === id) setExpandedTripId(null);
          } catch (e: unknown) {
            setErr(errorMessage(e));
          }
        }}
        onSubmit={async (body, id) => {
          if (id == null) {
            await trips.create(body);
            closeModal("trip");
            setTab("trips");
            showToast(t("toasts.tripCreated"));
            return;
          }
          await trips.update(id, body);
          closeModal("trip");
          // Refresh the map track if the edited trip is currently open;
          // its time range (and therefore its positions) may have changed.
          if (selectedTripId === id && mode === "history") {
            try {
              await loadTripOntoMap(id);
              setRange({
                from: toLocalInput(new Date(body.started_at)),
                to: toLocalInput(
                  body.ended_at ? new Date(body.ended_at) : new Date(),
                ),
              });
            } catch (e: unknown) {
              setErr(errorMessage(e));
            }
          }
          showToast(t("toasts.tripUpdated"));
        }}
      />

      <DateRangeModal
        open={modal.kind === "dateRange"}
        busy={history.loading}
        onClose={() => closeModal("dateRange")}
        onApply={onApplyRange}
      />
    </div>
  );
}
