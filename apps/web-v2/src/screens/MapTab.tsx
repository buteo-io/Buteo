// Map tab: full map plus the draggable sheet with device, mode (Live /
// History / Trip), track colour, selection and position details.
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, Device, OvernightSpot, Place, Position } from "../api";
import { MapState, RangeKey, useCurrentTrip, useData } from "../data";
import { useUi } from "../ui";
import { useHistory } from "../hooks/useHistory";
import { ApiNotReady } from "../components/ApiNotReady";
import { AvatarButton, BackButton, PhotoStrip } from "../components/bits";
import { BottomSheet, Snap, snapHeights } from "../components/BottomSheet";
import { Choice } from "../components/Flow";
import { Icon } from "../components/Icon";
import { MapView } from "../components/MapView";
import { Sheet } from "../components/Sheet";
import { AddDeviceFlow } from "../flows/AddDeviceFlow";
import { TripFlow } from "../flows/TripFlow";
import { Day, trackStats } from "../lib/days";
import { catLook, ColorMode, cover, legend } from "../lib/look";
import { navigate, query, useLocation } from "../lib/router";
import {
  ago,
  fmtDateTime,
  fmtDay,
  isLive,
  presets,
  tripRange,
} from "../lib/time";
import { useTripDetail } from "./TripPage";

const POLL_LIVE_MS = 5000;
const NONE: Position[] = [];
const COLORS: ColorMode[] = ["none", "weekday", "speed", "altitude"];
const RANGES: Exclude<RangeKey, "custom">[] = [
  "today",
  "yesterday",
  "lastWeekend",
];

export function MapTab() {
  const { t } = useTranslation();
  const { map, setMap, device, trips, places } = useData();
  const { open, fail } = useUi();
  // `?trip=<id>&day=<n>` opens a Trip, optionally framed on one of its days.
  const q = query(useLocation());
  const showBack = q.get("back") === "1";
  const urlTrip = q.get("trip");
  const urlDay = Number(q.get("day")) || null;
  const [snap, setSnap] = useState<Snap>("half");
  // Per snap, so a fit started by a snap change already sees the new height.
  const [insets, setInsets] = useState(() => snapHeights(700));
  const [latest, setLatest] = useState<Position | null>(null);
  const [focus, setFocus] = useState<{ tripId: string; n: number } | null>(
    null,
  );
  // Bumped by every tap that should move the map, even onto the same target.
  const [follow, setFollow] = useState(0);
  const current = useCurrentTrip();

  // Trip mode shows the chosen trip, else the current or newest one.
  const tripId =
    map.mode === "trip"
      ? (map.tripId ?? current?.id ?? trips.data[0]?.id ?? null)
      : null;
  const detail = useTripDetail(tripId);
  useEffect(() => {
    if (!urlTrip) return;
    setMap({ mode: "trip", tripId: urlTrip, sel: null });
    setFocus(urlDay ? { tripId: urlTrip, n: urlDay } : null);
    // Once: Back to this entry keeps what the user picked since.
    navigate(showBack ? "/map?back=1" : "/map", true);
  }, [urlTrip, urlDay, showBack, setMap]);
  // A focused day belongs to one trip and mode.
  const dayFocus =
    map.mode === "trip" && focus && focus.tripId === tripId
      ? (detail.days.find((d) => d.n === focus.n) ?? null)
      : null;
  const fromIso = new Date(map.range.from).toISOString();
  const toIso = new Date(map.range.to).toISOString();
  const history = useHistory(device?.id ?? null, fromIso, toIso, fail);

  useEffect(() => {
    if (map.mode === "history") void history.reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map.mode, history.reload]);

  useEffect(() => {
    setLatest(null);
    if (map.mode !== "live" || !device) return;
    let live = true;
    const tick = () =>
      api
        .latest(device.id)
        .then((p) => live && setLatest(p))
        .catch(() => {});
    void tick();
    const id = setInterval(tick, POLL_LIVE_MS);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [map.mode, device]);

  const positions =
    map.mode === "history"
      ? history.data
      : map.mode === "trip"
        ? (detail.positions ?? NONE)
        : NONE;
  const shownPlaces = map.mode === "trip" ? detail.places : places.data;
  const spots = map.mode === "trip" ? detail.spots.data : [];
  const selPlace =
    map.sel?.kind === "place"
      ? places.data.find((p) => p.id === map.sel!.id)
      : undefined;
  const selSpot =
    map.sel?.kind === "spot"
      ? spots.find((s) => s.id === map.sel!.id)
      : undefined;
  const sel = selPlace ?? selSpot;

  const [fit, fitKey] = useMemo((): [
    { lon: number; lat: number }[],
    string,
  ] => {
    if (sel) return [[sel], `sel:${sel.id}:${follow}`];
    if (dayFocus) {
      return [
        dayFocus.track.length
          ? dayFocus.track
          : [...dayFocus.spots, ...dayFocus.places],
        `day:${tripId}:${dayFocus.n}:${follow}`,
      ];
    }
    if (map.mode === "live")
      return [
        latest ? [latest] : [],
        latest ? `live:${device?.id}:${follow}` : "",
      ];
    return [
      positions,
      positions.length
        ? `${map.mode}:${tripId}:${fromIso}:${toIso}:${positions[0].id}`
        : "",
    ];
  }, [
    sel,
    dayFocus,
    map.mode,
    latest,
    device?.id,
    follow,
    positions,
    tripId,
    fromIso,
    toIso,
  ]);

  const setMode = (mode: MapState["mode"]) => {
    setFocus(null);
    setMap({
      mode,
      sel: null,
      ...(mode === "trip" && !map.tripId ? { tripId } : {}),
    });
    if (snap === "peek" || snap === "closed") setSnap("half");
  };
  const select = (kind: "place" | "spot", id: string) => {
    setMap({ sel: { kind, id } });
    setFollow((n) => n + 1);
    if (snap === "peek" || snap === "closed") setSnap("half");
  };
  const trackDeviceId =
    map.mode === "trip" ? detail.trip?.device_id : device?.id;
  const onPosition = (p: Position) =>
    open((close) => (
      <PositionSheet
        p={p}
        close={close}
        onDelete={async () => {
          if (!trackDeviceId) return;
          if (map.mode === "trip") {
            await api.deletePosition(trackDeviceId, p.id);
            detail.dropPosition(p.id);
            if (tripId) trips.refreshStats(tripId).catch(() => {});
          } else await history.remove(trackDeviceId, p.id);
        }}
      />
    ));

  return (
    <section className="screen map-screen">
      <MapView
        positions={positions}
        color={map.color}
        places={shownPlaces}
        spots={spots}
        device={map.mode === "live" ? latest : null}
        fit={fit}
        fitKey={fitKey}
        bottomInset={insets[snap]}
        onPosition={map.pick ? undefined : onPosition}
        onPlace={(id) => select("place", id)}
        onSpot={(id) => select("spot", id)}
        onMapClick={map.pick ?? undefined}
      />
      <div className="map-top">
        {showBack && <BackButton glass />}
        <button
          className="pillbtn"
          onClick={() => open((c) => <ColorSheet close={c} />)}
        >
          <span className="sw">
            {legend(map.color)
              .slice(0, 4)
              .map((l, i) => (
                <i key={i} style={{ background: l.color }} />
              ))}
          </span>
          {t(`color.${map.color}`)}
        </button>
        <span className="sp" />
        <AvatarButton />
      </div>
      {map.pick && (
        <div className="pick-banner" role="status">
          <span>{t("map.pickHint")}</span>
          <button className="link" onClick={() => setMap({ pick: null })}>
            {t("common.cancel")}
          </button>
        </div>
      )}
      <BottomSheet
        snap={snap}
        onSnap={setSnap}
        onInsets={setInsets}
        head={
          <>
            <DeviceChip device={device} />
            <div className="seg">
              {(["live", "history", "trip"] as const).map((m) => (
                <button
                  key={m}
                  className={map.mode === m ? "on" : ""}
                  onClick={() => setMode(m)}
                >
                  {t(`map.${m}`)}
                </button>
              ))}
            </div>
          </>
        }
      >
        {map.color !== "none" && positions.length > 0 && (
          <Legend mode={map.color} />
        )}
        {sel ? (
          <SelCard
            sel={
              selPlace
                ? { kind: "place", place: selPlace }
                : { kind: "spot", spot: selSpot! }
            }
            tripId={tripId}
            onClose={() => setMap({ sel: null })}
          />
        ) : map.mode === "live" ? (
          <LiveBody
            device={device}
            latest={latest}
            onFollow={() => setFollow((n) => n + 1)}
            onTrip={(id) => setMap({ mode: "trip", tripId: id })}
          />
        ) : map.mode === "history" ? (
          <HistoryBody positions={history.data} loading={history.loading} />
        ) : (
          <TripBody
            tripId={tripId}
            days={detail.days}
            loading={detail.positions === null}
            onDay={(d) => (
              setFocus(tripId ? { tripId, n: d.n } : null),
              setFollow((n) => n + 1)
            )}
          />
        )}
      </BottomSheet>
    </section>
  );
}

function Legend({ mode }: { mode: ColorMode }) {
  const { i18n } = useTranslation();
  const weekday = (i: number) =>
    new Date(2024, 0, 1 + i).toLocaleDateString(i18n.language, {
      weekday: "short",
    });
  return (
    <div className="map-legend" aria-label="legend">
      {legend(mode).map((l, i) => (
        <span key={i} className="lg">
          <i style={{ background: l.color }} />
          <em>{mode === "weekday" ? weekday(i) : l.label}</em>
        </span>
      ))}
      {mode === "speed" && <span className="unit">km/h</span>}
      {mode === "altitude" && <span className="unit">m</span>}
    </div>
  );
}

function ColorSheet({ close }: { close: () => void }) {
  const { t } = useTranslation();
  const { map, setMap } = useData();
  return (
    <Sheet onClose={close}>
      <h2>{t("color.title")}</h2>
      <p className="lead">{t("color.sub")}</p>
      {COLORS.map((c) => (
        <Choice
          key={c}
          on={map.color === c}
          onClick={() => (setMap({ color: c }), close())}
          title={t(`color.${c}`)}
          small={c === "none" ? undefined : <Legend mode={c} />}
        />
      ))}
    </Sheet>
  );
}

function DeviceChip({ device }: { device: Device | null }) {
  const { t } = useTranslation();
  const { open } = useUi();
  return (
    <button
      className="devchip"
      onClick={() => open((c) => <DeviceSheet close={c} />)}
      aria-label={t("map.whichDevice")}
    >
      <span className={`ldot ${isLive(device?.last_seen_at) ? "on" : ""}`} />
      {device?.name ?? t("map.noDevice")}
      <Icon name="down" />
    </button>
  );
}

function DeviceSheet({ close }: { close: () => void }) {
  const { t, i18n } = useTranslation();
  const { devices, device, setDeviceId, setMap } = useData();
  const { open } = useUi();
  return (
    <Sheet onClose={close}>
      <h2>{t("map.whichDevice")}</h2>
      <p className="lead">{t("map.whichDeviceSub")}</p>
      {devices.map((d) => (
        <button
          key={d.id}
          className="menu-row"
          onClick={() => (
            setDeviceId(d.id),
            setMap({ mode: "live", sel: null }),
            close()
          )}
        >
          <i>
            <Icon name="tracker" />
          </i>
          <span className="grow">
            <b>{d.name}</b>
            <span>
              {isLive(d.last_seen_at) ? t("device.live") : t("device.lastSeen")}
              {d.last_seen_at ? ` · ${ago(d.last_seen_at, i18n.language)}` : ""}
            </span>
          </span>
          {device?.id === d.id && <Icon name="check" />}
        </button>
      ))}
      {devices.length === 0 && <p className="muted">{t("map.noDevice")}</p>}
      <button
        className="link center"
        onClick={() => (close(), open((c) => <AddDeviceFlow onClose={c} />))}
      >
        <Icon name="plus" /> {t("device.add")}
      </button>
    </Sheet>
  );
}

/** Last fix of a device in plain numbers: only in this secondary sheet. */
export function FixDetails({
  device,
  fix,
  close,
}: {
  device: Device;
  fix: Position | null;
  close: () => void;
}) {
  const { t, i18n } = useTranslation();
  return (
    <Sheet onClose={close}>
      <h2>{device.name}</h2>
      <p className="lead">{t("device.lastPosition")}</p>
      {fix ? (
        <div className="tele">
          <div className="wide">
            <b>{fmtDateTime(fix.time_id, i18n.language)}</b>
            <span>{t("position.timestamp")}</span>
          </div>
          <div>
            <b>{fix.speed != null ? `${fix.speed.toFixed(1)} km/h` : "—"}</b>
            <span>{t("position.speed")}</span>
          </div>
          <div>
            <b>
              {fix.altitude != null ? `${Math.round(fix.altitude)} m` : "—"}
            </b>
            <span>{t("position.altitude")}</span>
          </div>
          <div>
            <b>{fix.satellites ?? "—"}</b>
            <span>{t("position.satellites")}</span>
          </div>
          <div>
            <b>
              {isLive(fix.time_id) ? t("device.live") : t("device.offline")}
            </b>
            <span>{t("device.status")}</span>
          </div>
          <div className="wide">
            <b>
              {fix.lat.toFixed(5)}, {fix.lon.toFixed(5)}
            </b>
            <span>{t("position.coordinates")}</span>
          </div>
          <div className="wide">
            <b className="mono">{device.imei}</b>
            <span>{t("device.imei")}</span>
          </div>
        </div>
      ) : (
        <p className="muted">{t("device.noFix")}</p>
      )}
      <ApiNotReady>{t("device.battery")}</ApiNotReady>
    </Sheet>
  );
}

function LiveBody({
  device,
  latest,
  onFollow,
  onTrip,
}: {
  device: Device | null;
  latest: Position | null;
  onFollow: () => void;
  onTrip: (id: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const { trips } = useData();
  const { open } = useUi();
  if (!device) return <p className="muted">{t("map.noDevice")}</p>;
  const trip = trips.data.find((x) => !x.ended_at && x.device_id === device.id);
  const live = isLive(latest?.time_id);
  return (
    <>
      <div className="row flat">
        <span className="catdot soft">
          <Icon name="van" />
        </span>
        <span className="grow">
          <b className="big">
            {live ? t("device.live") : t("device.lastSeen")}
          </b>
          <span>
            {latest ? ago(latest.time_id, i18n.language) : t("device.noFix")}
          </span>
        </span>
      </div>
      <div className="two">
        <button
          className="btn sm soft"
          onClick={() =>
            open((c) => <FixDetails device={device} fix={latest} close={c} />)
          }
        >
          {t("map.details")}
        </button>
        <button className="btn sm tint" onClick={onFollow} disabled={!latest}>
          <Icon name="locate" /> {t("map.follow")}
        </button>
      </div>
      {trip && (
        <button className="row mt" onClick={() => onTrip(trip.id)}>
          <span className="thumb" style={{ background: cover(trip.id) }} />
          <span className="grow">
            <b>{trip.name}</b>
            <span>{t("trip.ongoing")}</span>
          </span>
          <span className="chev">
            <Icon name="chev" />
          </span>
        </button>
      )}
      <p className="muted tiny mt">{t("map.tapTrack")}</p>
    </>
  );
}

function HistoryBody({
  positions,
  loading,
}: {
  positions: Position[];
  loading: boolean;
}) {
  const { t } = useTranslation();
  const { map, setMap } = useData();
  const { open } = useUi();
  const [custom, setCustom] = useState(map.range);
  const stats = trackStats(positions);
  return (
    <>
      <h3 className="title2 small-title">{t("map.whereWas")}</h3>
      <div className="chips">
        {RANGES.map((k) => (
          <button
            key={k}
            className={`chip ${map.rangeKey === k ? "on" : ""}`}
            onClick={() =>
              setMap({ rangeKey: k, range: presets[k](), sel: null })
            }
          >
            {t(`range.${k}`)}
          </button>
        ))}
        <button
          className={`chip ${map.rangeKey === "custom" ? "on" : ""}`}
          onClick={() => setMap({ rangeKey: "custom" })}
        >
          {t("range.custom")}
        </button>
      </div>
      {map.rangeKey === "custom" && (
        <>
          <div className="two">
            <label className="field">
              <span>{t("tripEdit.from")}</span>
              <input
                className="inp"
                type="datetime-local"
                value={custom.from}
                onChange={(e) => setCustom({ ...custom, from: e.target.value })}
              />
            </label>
            <label className="field">
              <span>{t("tripEdit.to")}</span>
              <input
                className="inp"
                type="datetime-local"
                value={custom.to}
                onChange={(e) => setCustom({ ...custom, to: e.target.value })}
              />
            </label>
          </div>
          <button
            className="btn sm"
            onClick={() => setMap({ range: custom })}
            disabled={!custom.from || !custom.to || custom.to <= custom.from}
          >
            {t("map.apply")}
          </button>
        </>
      )}
      <div className="tele mt">
        <div>
          <b>{loading ? "…" : `${Math.round(stats.km)} km`}</b>
          <span>{t("map.driven")}</span>
        </div>
        <div>
          <b>
            {loading
              ? "…"
              : t("map.hm", {
                  h: Math.floor(stats.movingS / 3600),
                  m: Math.round((stats.movingS % 3600) / 60),
                })}
          </b>
          <span>{t("map.moving")}</span>
        </div>
      </div>
      {!loading && positions.length === 0 && (
        <p className="muted small mt">{t("map.noTrack")}</p>
      )}
      <button
        className="btn soft mt"
        onClick={() =>
          open((c) => <TripFlow mode="past" range={map.range} onClose={c} />)
        }
      >
        {t("map.makeTrip")}
      </button>
    </>
  );
}

function TripBody({
  tripId,
  days,
  loading,
  onDay,
}: {
  tripId: string | null;
  days: Day[];
  loading: boolean;
  onDay: (d: Day) => void;
}) {
  const { t, i18n } = useTranslation();
  const { trips, setMap } = useData();
  const { open } = useUi();
  const trip = trips.data.find((x) => x.id === tripId);
  if (!trip) return <p className="muted">{t("home.noTrips")}</p>;
  const pick = () =>
    open((close) => (
      <Sheet onClose={close}>
        <h2>{t("map.showTrip")}</h2>
        <p className="lead">{t("map.showTripSub")}</p>
        {trips.data.map((x) => (
          <button
            key={x.id}
            className="menu-row"
            onClick={() => (setMap({ tripId: x.id, sel: null }), close())}
          >
            <i style={{ background: cover(x.id) }} />
            <span>
              <b>{x.name}</b>
              <span>{tripRange(x, i18n.language) ?? t("trip.ongoing")}</span>
            </span>
          </button>
        ))}
      </Sheet>
    ));
  return (
    <>
      <button className="row" onClick={pick}>
        <span className="thumb" style={{ background: cover(trip.id) }} />
        <span className="grow">
          <b className="big">{trip.name}</b>
          <span>{tripRange(trip, i18n.language) ?? t("trip.ongoing")}</span>
        </span>
        <span className="badge grey">{t("map.change")}</span>
      </button>
      {loading && <p className="muted pad-v">{t("common.loading")}</p>}
      {days.map((d) => (
        <button key={d.n} className="mini-day" onClick={() => onDay(d)}>
          <span className="n">{d.n}</span>
          <span>
            <b>
              {fmtDay(d.date, i18n.language)} · {Math.round(d.km)} km
            </b>
            <span>
              {[
                ...d.places.map((p) => p.name),
                ...d.spots.map((s) => `☾ ${s.name}`),
              ].join(" · ") || t("map.onTheRoad")}
            </span>
          </span>
        </button>
      ))}
      <button
        className="btn soft mt"
        onClick={() => navigate(`/trips/${trip.id}`)}
      >
        {t("map.openTrip")}
      </button>
    </>
  );
}

type SelProps =
  { kind: "place"; place: Place } | { kind: "spot"; spot: OvernightSpot };

function SelCard({
  sel,
  tripId,
  onClose,
}: {
  sel: SelProps;
  tripId: string | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const item = sel.kind === "place" ? sel.place : sel.spot;
  const media = item.media ?? [];
  const first = media.find((m) => m.media_type === "image");
  const to =
    sel.kind === "place"
      ? `/places/${item.id}`
      : `/trips/${tripId}/spots/${item.id}`;
  return (
    <>
      <div className="selcard">
        <span
          className="thumb big"
          style={{
            background:
              sel.kind === "place"
                ? catLook(sel.place.place_category).color
                : "var(--night)",
          }}
        >
          {first && <img src={api.serveMediaThumb(first.id)} alt="" />}
        </span>
        <div className="grow">
          <span className="muted small">
            {sel.kind === "place"
              ? `${catLook(sel.place.place_category).icon} ${t(`places.categories.${sel.place.place_category}`)}`
              : `☾ ${t("trip.sleptHere", { count: sel.spot.nights_count })}`}
          </span>
          <h2 className="title2 small-title">{item.name}</h2>
          <span className="muted small">
            {t("trip.photos", { count: media.length })}
          </span>
        </div>
        <button
          className="round"
          onClick={onClose}
          aria-label={t("common.close")}
        >
          <Icon name="close" />
        </button>
      </div>
      <button className="btn mt" onClick={() => navigate(to)}>
        {t("map.open")}
      </button>
      <PhotoStrip media={media} caption={item.name} />
    </>
  );
}

function PositionSheet({
  p,
  close,
  onDelete,
}: {
  p: Position;
  close: () => void;
  onDelete: () => Promise<void>;
}) {
  const { t, i18n } = useTranslation();
  const { confirm, toast, fail } = useUi();
  const del = async () => {
    if (
      !(await confirm({
        title: t("position.deleteTitle"),
        text: t("position.deleteText"),
        yes: t("position.delete"),
        danger: true,
      }))
    )
      return;
    try {
      await onDelete();
      close();
      toast(t("position.deleted"));
    } catch (e: unknown) {
      fail(e);
    }
  };
  return (
    <Sheet onClose={close}>
      <h2>{t("position.title")}</h2>
      <p className="lead">{t("position.sub")}</p>
      <div className="tele">
        <div className="wide">
          <b>{fmtDateTime(p.time_id, i18n.language)}</b>
          <span>{t("position.timestamp")}</span>
        </div>
        <div className="wide">
          <b>
            {p.lat.toFixed(5)}, {p.lon.toFixed(5)}
          </b>
          <span>{t("position.coordinates")}</span>
        </div>
        <div>
          <b>{p.speed != null ? `${p.speed.toFixed(1)} km/h` : "—"}</b>
          <span>{t("position.speed")}</span>
        </div>
        <div>
          <b>{p.altitude != null ? `${p.altitude.toFixed(1)} m` : "—"}</b>
          <span>{t("position.altitude")}</span>
        </div>
        <div>
          <b>{p.satellites ?? "—"}</b>
          <span>{t("position.satellites")}</span>
        </div>
        <div>
          <span>{t("position.createdAt")}</span>
          <ApiNotReady />
        </div>
      </div>
      <button className="btn danger mt" onClick={del}>
        <Icon name="trash" /> {t("position.delete")}
      </button>
    </Sheet>
  );
}
