import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { api, Media, Position, Trip } from "../api";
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
import { Icon, IconName } from "../components/Icon";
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
  const { trips, devices, setMap } = useData();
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
  const openMap = useCallback(() => {
    setMap({ mode: "trip", tripId: id, sel: null });
    navigate("/map?back=1");
  }, [id, setMap]);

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
                <Timeline trip={trip} days={days} onDrive={openMap} />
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
          <button className="ab" onClick={openMap}>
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
  icon,
  title,
  sub,
  onClick,
  cls = "",
}: {
  icon: IconName;
  title: string;
  sub?: string;
  onClick?: () => void;
  cls?: string;
}) {
  const inner = (
    <>
      <span className="dot">
        <Icon name={icon} />
      </span>
      <span className="txt">
        <b>{title}</b>
        {sub && <span>{sub}</span>}
      </span>
      {onClick && (
        <span className="go">
          <Icon name="chev" />
        </span>
      )}
    </>
  );
  return onClick ? (
    <button className={`ti ${cls}`} onClick={onClick}>
      {inner}
    </button>
  ) : (
    <div className={`ti ${cls}`}>{inner}</div>
  );
}

export function Timeline({
  trip,
  days,
  onDrive,
}: {
  trip: Trip;
  days: Day[];
  onDrive: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { devices } = useData();
  const dev = devices.find((d) => d.id === trip.device_id);
  const lastN = days[days.length - 1]?.n;
  let prev = 0;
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
                  icon="flag"
                  title={t("trip.setOff")}
                  sub={
                    dev ? t("trip.withDevice", { name: dev.name }) : undefined
                  }
                />
              )}
              {day.km >= 0.5 && (
                <Row
                  icon="van"
                  title={t("trip.travelled", { km: Math.round(day.km) })}
                  sub={t("trip.onTheRoad", {
                    h: Math.max(1, Math.round(day.movingS / 3600)),
                  })}
                  onClick={onDrive}
                />
              )}
              {day.places.map((p) => {
                const look = catLook(p.place_category);
                return (
                  <Fragment key={p.id}>
                    <button
                      className="ti place"
                      onClick={() => navigate(`/places/${p.id}`)}
                    >
                      <span className="dot" style={{ background: look.color }}>
                        {look.icon}
                      </span>
                      <span className="txt">
                        <b>{p.name}</b>
                        <span>
                          {t(`places.categories.${p.place_category}`)}
                          {p.notes ? ` · ${p.notes}` : ""}
                        </span>
                      </span>
                      <span className="go">
                        <Icon name="chev" />
                      </span>
                    </button>
                    <Photos media={p.media} caption={p.name} />
                  </Fragment>
                );
              })}
              {day.spots.map((s) => (
                <Fragment key={s.id}>
                  <Row
                    cls="night"
                    icon="moon"
                    title={t("trip.sleptHere", { count: s.nights_count })}
                    sub={s.name}
                    onClick={() => navigate(`/trips/${trip.id}/spots/${s.id}`)}
                  />
                  <Photos media={s.media} caption={s.name} />
                </Fragment>
              ))}
              {!trip.ended_at && day.n === lastN && (
                <Row
                  cls="now"
                  icon="locate"
                  title={t("trip.hereNow")}
                  sub={
                    dev?.last_seen_at
                      ? ago(dev.last_seen_at, i18n.language)
                      : undefined
                  }
                  onClick={onDrive}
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

/** A Place's or Overnight spot's photos, right under its row. */
function Photos({ media, caption }: { media?: Media[]; caption: string }) {
  if (!media?.length) return null;
  return (
    <div className="strip-indent">
      <PhotoStrip media={media} caption={caption} />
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
