import { useTranslation } from "react-i18next";
import { api, Trip } from "../api";
import { useCurrentTrip, useData } from "../data";
import { useUi } from "../ui";
import { AvatarButton, Ridge } from "../components/bits";
import { Icon } from "../components/Icon";
import { AddPhotosFlow } from "../flows/AddPhotosFlow";
import { TripFlow } from "../flows/TripFlow";
import { cover } from "../lib/look";
import { navigate } from "../lib/router";
import { dayOf } from "../lib/days";
import { ago, isLive, tripRange } from "../lib/time";
import { useEndTrip } from "./TripPage";

/** Photos of a trip known without extra requests: its Places' media. */
export function useTripMedia(tripId: string) {
  const { places } = useData();
  return places.data
    .filter((p) => p.trip_ids.includes(tripId))
    .flatMap((p) => p.media ?? []);
}

/** Days of a trip with the same 04:00 cut as the trip page's timeline. */
export function tripDays(t: Trip): number {
  const a = dayOf(t.started_at);
  const b = dayOf(t.ended_at ?? new Date().toISOString());
  // Round: DST days are 23 or 25 hours long.
  return Math.round((b.getTime() - a.getTime()) / 864e5) + 1;
}

export function TripsHome() {
  const { t } = useTranslation();
  const { trips } = useData();
  const { open } = useUi();
  const now = useCurrentTrip();
  const past = trips.data.filter((x) => x.id !== now?.id);
  return (
    <section className="screen">
      <header className="top">
        <h1 className="title">{t("nav.trips")}</h1>
        <AvatarButton />
      </header>
      {now ? <NowCard trip={now} /> : <StartCard />}
      {past.length > 0 && <h2 className="sec">{t("home.pastTrips")}</h2>}
      {past.map((x) => (
        <TripCard key={x.id} trip={x} />
      ))}
      {!trips.loading && trips.data.length === 0 && (
        <p className="muted center-text">{t("home.noTrips")}</p>
      )}
      <button
        className="link center"
        onClick={() => open((c) => <TripFlow mode="past" onClose={c} />)}
      >
        <Icon name="plus" /> {t("home.addPast")}
      </button>
    </section>
  );
}

function NowCard({ trip }: { trip: Trip }) {
  const { t, i18n } = useTranslation();
  const { trips, devices } = useData();
  const { open } = useUi();
  const endTrip = useEndTrip();
  const media = useTripMedia(trip.id);
  const s = trips.stats[trip.id];
  const dev = devices.find((d) => d.id === trip.device_id);
  const photo = media.find((m) => m.media_type === "image");
  return (
    <article className="now-card">
      <button
        className="cover now-cover"
        style={{ background: cover(trip.id) }}
        onClick={() => navigate(`/trips/${trip.id}`)}
      >
        {photo ? (
          <img className="hero-img" src={api.serveMedia(photo.id)} alt="" />
        ) : (
          <Ridge />
        )}
        <span className="live">
          {isLive(dev?.last_seen_at) && <span className="pulse" />}
          {!dev?.last_seen_at
            ? t("home.onTheRoad")
            : isLive(dev.last_seen_at)
              ? t("home.liveAgo", {
                  when: ago(dev.last_seen_at, i18n.language),
                })
              : t("device.lastSeenAgo", {
                  when: ago(dev.last_seen_at, i18n.language),
                })}
        </span>
        <span className="in">
          <small>{t("trip.dayN", { n: tripDays(trip) })}</small>
          <b>{trip.name}</b>
        </span>
      </button>
      <div className="now-meta">
        {t("trip.kmShort", { km: Math.round(s?.distance_km ?? 0) })} ·{" "}
        {t("trip.nights", { count: s?.overnights ?? 0 })} ·{" "}
        {t("trip.photos", { count: media.length })}
      </div>
      <div className="now-actions">
        <button
          className="big-act primary"
          onClick={() =>
            open((c) => <AddPhotosFlow tripId={trip.id} onClose={c} />)
          }
        >
          <Icon name="photo" />
          {t("trip.addPhotos")}
        </button>
        <button
          className="big-act"
          onClick={() => navigate(`/trips/${trip.id}/share`)}
        >
          <Icon name="share" />
          {t("trip.share")}
        </button>
        <button className="big-act" onClick={() => endTrip(trip)}>
          <Icon name="stop" />
          {t("trip.end")}
        </button>
      </div>
    </article>
  );
}

function StartCard() {
  const { t } = useTranslation();
  const { open } = useUi();
  return (
    <div className="start-card">
      <div className="glyph">
        <Icon name="van" />
      </div>
      <h2 className="title2">{t("home.noTripNow")}</h2>
      <p className="lead">{t("home.noTripNowSub")}</p>
      <button
        className="btn"
        onClick={() => open((c) => <TripFlow mode="start" onClose={c} />)}
      >
        <Icon name="play" /> {t("trip.start")}
      </button>
    </div>
  );
}

function TripCard({ trip }: { trip: Trip }) {
  const { t, i18n } = useTranslation();
  const { trips } = useData();
  const media = useTripMedia(trip.id).filter((m) => m.media_type === "image");
  const s = trips.stats[trip.id];
  const range = tripRange(trip, i18n.language) ?? t("trip.ongoing");
  return (
    <button className="trip-card" onClick={() => navigate(`/trips/${trip.id}`)}>
      <div className="cover" style={{ background: cover(trip.id) }}>
        <Ridge />
        {media.length > 0 && (
          <span className="mosaic">
            {media.slice(0, 3).map((m) => (
              <img
                key={m.id}
                src={api.serveMediaThumb(m.id)}
                alt=""
                loading="lazy"
              />
            ))}
          </span>
        )}
        <span className="in">
          <b>{trip.name}</b>
          <span>
            {range} ·{" "}
            {t("trip.kmShort", { km: Math.round(s?.distance_km ?? 0) })} ·{" "}
            {t("trip.days", { count: tripDays(trip) })}
          </span>
        </span>
      </div>
    </button>
  );
}
