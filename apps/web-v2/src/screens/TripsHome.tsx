import { useTranslation } from "react-i18next";
import { Trip } from "../api";
import { useCurrentTrip, useData } from "../data";
import { useUi } from "../ui";
import { CoverPhoto, PhotosTile } from "../components/bits";
import { Icon } from "../components/Icon";
import { AddPhotosFlow } from "../flows/AddPhotosFlow";
import { TripFlow } from "../flows/TripFlow";
import { cover } from "../lib/look";
import { navigate } from "../lib/router";
import { dayOf } from "../lib/days";
import { ago, isLive, tripRange } from "../lib/time";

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
    <section className="screen home">
      <header className="top">
        <div className="brand">
          <img
            className="mark"
            src={`${import.meta.env.BASE_URL}buteo-pwa-192.png`}
            alt=""
          />
          <h1 className="title">{t("nav.trips")}</h1>
        </div>
      </header>
      {now ? <NowCard trip={now} /> : <StartCard />}
      {past.length > 0 && <h2 className="big-sec">{t("home.pastTrips")}</h2>}
      {!trips.loading && trips.data.length === 0 && (
        <p className="muted center-text">{t("home.noTrips")}</p>
      )}
      <div className="tgrid">
        {past.map((x) => (
          <TripCard key={x.id} trip={x} />
        ))}
        <button
          className="huge soft add-past"
          onClick={() => open((c) => <TripFlow mode="past" onClose={c} />)}
        >
          <Icon name="calendar" /> {t("home.addPast")}
        </button>
      </div>
    </section>
  );
}

function NowCard({ trip }: { trip: Trip }) {
  const { t, i18n } = useTranslation();
  const { devices } = useData();
  const { open } = useUi();
  const media = useTripMedia(trip.id);
  const sum = trip.summary;
  const dev = devices.find((d) => d.id === trip.device_id);
  return (
    <article className="now-card">
      <button
        className="cover now-cover"
        style={{ background: cover(trip.id) }}
        onClick={() => navigate(`/trips/${trip.id}`)}
      >
        <CoverPhoto trip={trip} media={media} />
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
          <small>
            {t("trip.dayN", { n: tripDays(trip) })}
            {/* Without a fix the live pill already says "On the road". */}
            {dev?.last_seen_at && ` · ${t("home.onTheRoad")}`}
          </small>
          <b>{trip.name}</b>
        </span>
      </button>
      <div className="bstats three">
        <div>
          <b>{sum ? Math.round(sum.distance_km) : "–"}</b>
          <span>km</span>
        </div>
        <div>
          {/* null: Overnight spot detection hasn't run yet. */}
          <b>{sum?.nights ?? "–"}</b>
          <span>{t("trip.nightsLabel")}</span>
        </div>
        <PhotosTile tripId={trip.id} count={sum?.photos} />
      </div>
      <button
        className="huge"
        onClick={() =>
          open((c) => <AddPhotosFlow tripId={trip.id} onClose={c} />)
        }
      >
        <Icon name="photo" />
        {t("trip.addPhotos")}
      </button>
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
        className="huge"
        onClick={() => open((c) => <TripFlow mode="start" onClose={c} />)}
      >
        <Icon name="play" /> {t("trip.start")}
      </button>
    </div>
  );
}

function TripCard({ trip }: { trip: Trip }) {
  const { t, i18n } = useTranslation();
  const media = useTripMedia(trip.id);
  const km = trip.summary ? Math.round(trip.summary.distance_km) : "–";
  const range = tripRange(trip, i18n.language) ?? t("trip.ongoing");
  return (
    <button className="trip-card" onClick={() => navigate(`/trips/${trip.id}`)}>
      <div className="cover" style={{ background: cover(trip.id) }}>
        <CoverPhoto trip={trip} media={media} />
        <span className="in">
          <b>{trip.name}</b>
        </span>
      </div>
      <span className="meta">
        <b>{range}</b>
        <span>
          {t("trip.days", { count: tripDays(trip) })} ·{" "}
          {t("trip.kmShort", { km })}
        </span>
      </span>
    </button>
  );
}
