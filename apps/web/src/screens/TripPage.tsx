import { useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Trip } from "../api";
import { useData } from "../data";
import { useUi } from "../ui";
import { useDeleteTrip, useEndTrip } from "../hooks/useTripActions";
import { useTripDetail } from "../hooks/useTripDetail";
import { useTripMedia } from "../hooks/useTripMedia";
import { BackButton, MenuRow } from "../components/nav";
import { CoverPhoto, PhotosTile, ScreenPhotos } from "../components/photos";
import { Icon } from "../components/Icon";
import { Timeline } from "../components/Timeline";
import { Sheet } from "../components/Sheet";
import { AddPhotosFlow } from "../flows/AddPhotosFlow";
import { ExportFlow } from "../flows/ExportFlow";
import { tripDays } from "../lib/days";
import { shotCaption } from "../lib/photos";
import { cover } from "../lib/look";
import { navigate, useScrollMemory } from "../lib/router";
import { fmtDay, tripRange } from "../lib/time";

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
