import {
  Fragment,
  ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  api,
  Device,
  Media,
  OvernightSpot,
  Place,
  Position,
  Trip,
} from "../api";
import { useData } from "../data";
import { useUi } from "../ui";
import { useOvernightSpots } from "../hooks/useOvernightSpots";
import {
  BackButton,
  CoverPhoto,
  MenuRow,
  PhotosTile,
  PhotoStrip,
  ScreenPhotos,
} from "../components/bits";
import { Icon } from "../components/Icon";
import { MapView } from "../components/MapView";
import { Sheet } from "../components/Sheet";
import { AddPhotosFlow } from "../flows/AddPhotosFlow";
import { ExportFlow } from "../flows/ExportFlow";
import { buildDays, Day } from "../lib/days";
import { shotCaption } from "../lib/photos";
import { catLook, cover } from "../lib/look";
import { navigate, useScrollMemory } from "../lib/router";
import { ago, fmtDay, tripRange } from "../lib/time";
import { tripDays, useTripMedia } from "./TripsHome";

export function useEndTrip() {
  const { t } = useTranslation();
  const { trips } = useData();
  const { confirm, toast, fail } = useUi();
  return async (trip: Trip) => {
    const ok = await confirm({
      title: t("trip.endTitle", { name: trip.name }),
      text: t("trip.endText"),
      yes: t("trip.end"),
    });
    if (!ok) return;
    try {
      await trips.end(trip.id);
      toast(t("trip.ended", { name: trip.name }));
    } catch (e: unknown) {
      fail(e);
    }
  };
}

export function useDeleteTrip() {
  const { t } = useTranslation();
  const { trips } = useData();
  const { confirm, toast, fail } = useUi();
  return async (trip: Trip) => {
    const ok = await confirm({
      title: t("trip.deleteTitle", { name: trip.name }),
      text: t("trip.deleteText"),
      yes: t("trip.delete"),
      danger: true,
    });
    if (!ok) return;
    try {
      await trips.remove(trip.id);
      navigate("/", true);
      toast(t("trip.deleted"));
    } catch (e: unknown) {
      fail(e);
    }
  };
}

/** A trip's track, re-detected Overnight spots and linked Places. */
export function useTripDetail(tripId: string | null) {
  const { places, trips } = useData();
  const { fail } = useUi();
  const trip = trips.data.find((x) => x.id === tripId) ?? null;
  // Unknown ids (a stale deep link) load nothing: the page says "not found".
  const spots = useOvernightSpots(trip ? tripId : null, fail);
  const [positions, setPositions] = useState<Position[] | null>(null);
  const span = trip ? `${trip.started_at}|${trip.ended_at}` : "";

  useEffect(() => {
    if (!tripId || !span) return;
    let live = true;
    setPositions(null);
    // Like the old UI: refresh the trip's Overnight spots whenever it is opened.
    api
      .detectTripOvernightSpots(tripId)
      .then((d) => {
        if (live && d.status === "updated") {
          void spots.reload();
          void trips.reload(); // the Trip summary's nights
        }
      })
      .catch(() => {});
    api
      .tripPositions(tripId)
      .then((p) => live && setPositions(p))
      .catch((e) => {
        if (!live) return;
        setPositions([]);
        fail(e);
      });
    return () => {
      live = false;
    };
    // `spots.reload` changes with tripId only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripId, span, fail]);

  const linked = useMemo(
    () => places.data.filter((p) => tripId && p.trip_ids.includes(tripId)),
    [places.data, tripId],
  );
  const days = useMemo(
    () =>
      trip && positions
        ? buildDays({
            positions,
            spots: spots.data,
            places: linked,
            startedAt: trip.started_at,
            endedAt: trip.ended_at,
            now: new Date().toISOString(),
          })
        : [],
    [trip, positions, spots.data, linked],
  );
  const dropPosition = useCallback(
    (pid: number) => setPositions((ps) => ps && ps.filter((p) => p.id !== pid)),
    [],
  );
  return { trip, positions, spots, places: linked, days, dropPosition };
}

export function TripPage({ id }: { id: string }) {
  const { t, i18n } = useTranslation();
  const { trips, devices } = useData();
  const { open } = useUi();
  const endTrip = useEndTrip();
  const { trip, positions, spots, days } = useTripDetail(id);
  const media = useTripMedia(id);
  const spotMedia = spots.data.flatMap((s) => s.media ?? []);
  // The viewer steps through every photo of the timeline, in its order.
  const shots = useMemo(
    () =>
      days.flatMap((d) =>
        [...d.places, ...d.spots].flatMap((x) =>
          (x.media ?? []).map((m) => ({
            ...m,
            caption: shotCaption(x.name, d.n, d.date, t, i18n.language),
          })),
        ),
      ),
    [days, t, i18n.language],
  );
  const screen = useRef<HTMLElement>(null);
  useScrollMemory(screen, !!trip && positions !== null);

  if (!trip) {
    return (
      <section className="screen">
        <BackButton />
        <p className="lead mt">
          {trips.loading ? t("common.loading") : t("trip.notFound")}
        </p>
      </section>
    );
  }
  const s = trips.stats[trip.id];
  // Same count as the trip card: up to ended_at, not the last fix.
  const lastDay = tripDays(trip);
  // Until the spots are in (or if there are none), the summary from GET /trips.
  const nights = spots.data.length
    ? spots.data.reduce((n, x) => n + x.nights_count, 0)
    : trip.summary?.nights;
  const dev = devices.find((d) => d.id === trip.device_id);
  const moreSheet = () =>
    open((close) => <TripMore trip={trip} close={close} />);

  return (
    <section className="screen flush trip-page" ref={screen}>
      <div className="cover hero" style={{ background: cover(trip.id) }}>
        <CoverPhoto trip={trip} media={media} />
        <div className="bar">
          <BackButton glass />
        </div>
        <div className="in">
          <small>
            {trip.ended_at ? (
              t("trip.days", { count: lastDay })
            ) : (
              <>
                <span className="pulse" />
                {t("trip.dayLive", { n: lastDay })}
              </>
            )}
          </small>
          <h1>{trip.name}</h1>
          <p>
            {tripRange(trip, i18n.language) ??
              t("trip.since", {
                date: fmtDay(trip.started_at, i18n.language),
              })}
          </p>
        </div>
      </div>
      <div className="tb-body">
        <div className="tb-main">
          <div className="pad">
            <div className="bstats">
              <div>
                <b>{s ? Math.round(s.distance_km) : "–"}</b>
                <span>km</span>
              </div>
              <div>
                <b>{lastDay}</b>
                <span>{t("trip.daysLabel")}</span>
              </div>
              <div>
                <b>{nights ?? "–"}</b>
                <span>{t("trip.nightsLabel")}</span>
              </div>
              <PhotosTile
                tripId={trip.id}
                count={media.length + spotMedia.length}
              />
            </div>
            {trip.description && <p className="desc">{trip.description}</p>}
            {dev && (
              <p className="recorded">
                <Icon name="tracker" />
                {t("trip.recordedWith", { name: dev.name })}
              </p>
            )}
            <h2 className="big-sec">{t("trip.dayByDay")}</h2>
          </div>
          <div className="tl">
            {positions === null ? (
              <p className="muted pad-v">{t("common.loading")}</p>
            ) : (
              <ScreenPhotos shots={shots}>
                <Timeline
                  trip={trip}
                  days={days}
                  positions={positions}
                  device={dev}
                  owner
                />
              </ScreenPhotos>
            )}
          </div>
          {!trip.ended_at && (
            <div className="pad mt2">
              <button className="huge soft" onClick={() => endTrip(trip)}>
                <Icon name="stop" /> {t("trip.end")}
              </button>
            </div>
          )}
        </div>
        {/* Sticky: bottom bar on phones and tablets, side column on laptops. */}
        <div className="abar" role="toolbar" aria-label={t("trip.actions")}>
          <button
            className="ab main"
            onClick={() =>
              open((c) => <AddPhotosFlow tripId={trip.id} onClose={c} />)
            }
          >
            <Icon name="photo" />
            <span>{t("trip.addPhotos")}</span>
          </button>
          <button
            className="ab"
            onClick={() => navigate(`/trips/${trip.id}/share`)}
          >
            <Icon name="share" />
            <span>{t("trip.share")}</span>
          </button>
          <button
            className="ab"
            onClick={() => navigate(`/map?back=1&trip=${trip.id}`)}
          >
            <Icon name="map" />
            <span>{t("nav.map")}</span>
          </button>
          <button className="ab" onClick={moreSheet}>
            <Icon name="more" />
            <span>{t("common.more")}</span>
          </button>
        </div>
      </div>
    </section>
  );
}

function Row({
  dot,
  dotColor,
  title,
  sub,
  onClick,
  cls = "",
  controls,
  expanded,
}: {
  dot: ReactNode;
  dotColor?: string;
  title: string;
  sub?: string;
  onClick?: () => void;
  cls?: string;
  /** Id of the step map this row opens. */
  controls?: string;
  expanded?: boolean;
}) {
  const inner = (
    <>
      <span className="dot" style={{ background: dotColor }}>
        {dot}
      </span>
      <span className="txt">
        <b>{title}</b>
        {sub && <span>{sub}</span>}
      </span>
      {onClick && (
        <span className="go">
          <Icon name={controls ? "down" : "chev"} />
        </span>
      )}
    </>
  );
  return onClick ? (
    <button
      className={`ti ${cls} ${expanded ? "open" : ""}`}
      onClick={onClick}
      aria-controls={controls}
      aria-expanded={controls ? !!expanded : undefined}
    >
      {inner}
    </button>
  ) : (
    <div className={`ti ${cls}`}>{inner}</div>
  );
}

type ShownMedia = Pick<Media, "id" | "media_type">;
type ShownPlace = Pick<
  Place,
  "id" | "name" | "notes" | "lon" | "lat" | "place_category"
> & { media?: ShownMedia[] };
type ShownSpot = Pick<
  OvernightSpot,
  "id" | "name" | "lon" | "lat" | "nights_count"
> & { media?: ShownMedia[] };

/** Points that frame `pts` with `c` in the middle, so a step's Place or
 *  Overnight spot never sits at the map's edge. */
export function around(
  c: { lon: number; lat: number },
  pts: { lon: number; lat: number }[],
) {
  // A loop, not Math.max(...): dense days exceed the argument limit.
  let dLat = 0;
  let dLon = 0;
  for (const p of pts) {
    dLat = Math.max(dLat, Math.abs(p.lat - c.lat));
    dLon = Math.max(dLon, Math.abs(p.lon - c.lon));
  }
  if (!dLat && !dLon) return [c];
  return [
    { lon: c.lon - dLon, lat: Math.max(-90, c.lat - dLat) },
    { lon: c.lon + dLon, lat: Math.min(90, c.lat + dLat) },
  ];
}

/** An Overnight spot as others see it: a rough area, never a pin; a radius
 *  of at least 300 m even on an unblurred Share link. */
export const spotArea = (s: { lon: number; lat: number }, meters: number) => ({
  lon: s.lon,
  lat: s.lat,
  meters: Math.max(meters, 300),
});

/** A Trip's days. Tapping a drive, Place or Overnight spot opens that day's
 *  section of the track on a map right below the row, one at a time.
 *  `owner` adds what only the owner may see or do: the device, "Here now",
 *  exact Overnight spots and the buttons under the map; others see an
 *  Overnight spot as a rough area of `areaMeters`. */
export function Timeline({
  trip,
  days,
  positions,
  device,
  owner = false,
  areaMeters = 0,
  thumb,
  full,
}: {
  trip: Pick<Trip, "id" | "ended_at">;
  days: Day<ShownPlace, ShownSpot>[];
  /** The whole track, drawn grey under the day's section. */
  positions: Position[];
  device?: Device;
  owner?: boolean;
  areaMeters?: number;
  /** Photo URLs, if not the owner's. */
  thumb?: (id: string) => string;
  full?: (id: string) => string;
}) {
  const { t, i18n } = useTranslation();
  const [openKey, setOpenKey] = useState<string | null>(null);
  const lastN = days[days.length - 1]?.n;
  let prev = 0;

  /** A row that opens a step map, plus the map below it. */
  const step = (
    key: string,
    day: Day<ShownPlace, ShownSpot>,
    row: Omit<Parameters<typeof Row>[0], "onClick" | "controls" | "expanded">,
    { place, spot }: { place?: ShownPlace; spot?: ShownSpot } = {},
  ) => {
    const id = `stepmap-${key}`;
    const open = openKey === key;
    const pin = place ?? spot;
    const openPlace = () => navigate(`/places/${place!.id}`);
    const openSpot = () => navigate(`/trips/${trip.id}/spots/${spot!.id}`);
    return (
      <>
        <Row
          {...row}
          controls={id}
          expanded={open}
          onClick={() => setOpenKey(open ? null : key)}
        />
        <StepMap id={id} open={open}>
          <MapView
            inline
            className="sm-map"
            positions={positions}
            highlight={day.track}
            places={place ? [place] : undefined}
            spots={owner && spot ? [spot] : undefined}
            areas={!owner && spot ? [spotArea(spot, areaMeters)] : undefined}
            fit={pin && open ? around(pin, day.track) : day.track}
            fitKey={key}
            onPlace={owner ? openPlace : undefined}
            onSpot={owner ? openSpot : undefined}
          />
          {owner && (
            <div className="sm-acts">
              <button
                className="btn sm soft"
                onClick={() =>
                  navigate(`/map?back=1&trip=${trip.id}&day=${day.n}`)
                }
              >
                <Icon name="map" /> {t("stepmap.fullScreen")}
              </button>
              {place && (
                <button className="btn sm soft" onClick={openPlace}>
                  <Icon name="pin" /> {t("stepmap.openPlace")}
                </button>
              )}
              {spot && (
                <button className="btn sm soft" onClick={openSpot}>
                  <Icon name="moon" /> {t("stepmap.openSpot")}
                </button>
              )}
            </div>
          )}
        </StepMap>
      </>
    );
  };

  return (
    <>
      {days.map((day) => {
        const gap =
          prev && day.n - prev > 1 ? (
            <div className="gap-row">
              {day.n - prev === 2
                ? t("trip.gapOne", { n: prev + 1 })
                : t("trip.gapMany", { a: prev + 1, b: day.n - 1 })}
            </div>
          ) : null;
        prev = day.n;
        return (
          <div key={day.n}>
            {gap}
            <section className="day">
              <div className="day-h">
                <b>{t("trip.dayN", { n: day.n })}</b>
                <span>{fmtDay(day.date, i18n.language)}</span>
              </div>
              {day.n === 1 && (
                <Row
                  dot={<Icon name="flag" />}
                  title={t("trip.setOff")}
                  sub={
                    device
                      ? t("trip.withDevice", { name: device.name })
                      : undefined
                  }
                />
              )}
              {day.km >= 0.5 &&
                step(`drive-${day.n}`, day, {
                  dot: <Icon name="van" />,
                  title: t("trip.travelled", { km: Math.round(day.km) }),
                  sub: t("trip.onTheRoad", {
                    h: Math.max(1, Math.round(day.movingS / 3600)),
                  }),
                })}
              {day.places.map((p) => {
                const look = catLook(p.place_category);
                return (
                  <Fragment key={p.id}>
                    {step(
                      `place-${day.n}-${p.id}`,
                      day,
                      {
                        cls: "place",
                        dot: look.icon,
                        dotColor: look.color,
                        title: p.name,
                        sub: `${t(`places.categories.${p.place_category}`)}${p.notes ? ` · ${p.notes}` : ""}`,
                      },
                      { place: p },
                    )}
                    <Photos
                      media={p.media}
                      caption={p.name}
                      thumb={thumb}
                      full={full}
                    />
                  </Fragment>
                );
              })}
              {day.spots.map((s) => (
                <Fragment key={s.id}>
                  {step(
                    `spot-${day.n}-${s.id}`,
                    day,
                    {
                      cls: "night",
                      dot: <Icon name="moon" />,
                      title: t("trip.sleptHere", { count: s.nights_count }),
                      sub: owner
                        ? s.name
                        : t("sharePage.areaOnly", { name: s.name }),
                    },
                    { spot: s },
                  )}
                  <Photos
                    media={s.media}
                    caption={s.name}
                    thumb={thumb}
                    full={full}
                  />
                </Fragment>
              ))}
              {owner && !trip.ended_at && day.n === lastN && (
                <Row
                  cls="now"
                  dot={<Icon name="locate" />}
                  title={t("trip.hereNow")}
                  sub={
                    device?.last_seen_at
                      ? ago(device.last_seen_at, i18n.language)
                      : undefined
                  }
                  onClick={() => navigate(`/map?back=1&trip=${trip.id}`)}
                />
              )}
            </section>
          </div>
        );
      })}
      {trip.ended_at && (
        <div className="end-row">
          <Icon name="flag" />{" "}
          {t("trip.homeAgain", { date: fmtDay(trip.ended_at, i18n.language) })}
        </div>
      )}
    </>
  );
}

const reducedMotion = () =>
  matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Folds open under its row; the map inside lives only while it shows. */
function StepMap({
  id,
  open,
  children,
}: {
  id: string;
  open: boolean;
  children: ReactNode;
}) {
  const [mounted, setMounted] = useState(open);
  // Mount with the open class; unmount once the fold has closed.
  if (open && !mounted) setMounted(true);
  if (!open && mounted && reducedMotion()) setMounted(false);
  return (
    <div
      id={id}
      className={`stepmap ${open ? "open" : ""}`}
      onTransitionEnd={(e) =>
        e.target === e.currentTarget && !open && setMounted(false)
      }
    >
      <div>{mounted && children}</div>
    </div>
  );
}

/** A Place's or Overnight spot's photos, right under its row. */
function Photos({
  media,
  ...strip
}: {
  media?: ShownMedia[];
  caption: string;
  thumb?: (id: string) => string;
  full?: (id: string) => string;
}) {
  if (!media?.length) return null;
  return (
    <div className="strip-indent">
      <PhotoStrip media={media} {...strip} />
    </div>
  );
}

function TripMore({ trip, close }: { trip: Trip; close: () => void }) {
  const { t, i18n } = useTranslation();
  const { open } = useUi();
  const endTrip = useEndTrip();
  const deleteTrip = useDeleteTrip();
  const go = (to: string) => (close(), navigate(to));
  return (
    <Sheet onClose={close}>
      <h2>{trip.name}</h2>
      <p className="lead">
        {tripRange(trip, i18n.language) ?? t("trip.ongoing")}
      </p>
      <MenuRow
        icon="edit"
        title={t("trip.edit")}
        sub={t("trip.editSub")}
        onClick={() => go(`/trips/${trip.id}/edit`)}
      />
      <MenuRow
        icon="pin"
        title={t("trip.placesIn")}
        sub={t("trip.placesInSub")}
        onClick={() => go(`/places?trip=${trip.id}`)}
      />
      <MenuRow
        icon="sparkle"
        title={t("trip.story")}
        sub={t("trip.storySub")}
        onClick={() => go(`/trips/${trip.id}/story`)}
      />
      <MenuRow
        icon="download"
        title={t("export.title")}
        sub={t("export.sub")}
        onClick={() => (
          close(),
          open((c) => <ExportFlow tripId={trip.id} onClose={c} />)
        )}
      />
      {!trip.ended_at && (
        <MenuRow
          icon="stop"
          title={t("trip.endNow")}
          sub={t("trip.endNowSub")}
          onClick={() => (close(), endTrip(trip))}
        />
      )}
      <MenuRow
        danger
        icon="trash"
        title={t("trip.delete")}
        sub={t("trip.deleteSub")}
        onClick={() => (close(), deleteTrip(trip))}
      />
    </Sheet>
  );
}
