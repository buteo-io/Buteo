// Photo overviews: one Trip's photos, and all photos. Built from the Places
// and Overnight spots the client loads anyway (a paged /media is deferred).
import { Fragment, useEffect, useMemo, useState } from "react";
import { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { api, OvernightSpot, Place, Trip } from "../api";
import { useData } from "../data";
import { useUi } from "../ui";
import { useOvernightSpots } from "../hooks/useOvernightSpots";
import { SubHeader } from "../components/nav";
import { PhotoGrid } from "../components/photos";
import { Gallery, Shot } from "../components/Gallery";
import { Icon } from "../components/Icon";
import { AddPhotosFlow } from "../flows/AddPhotosFlow";
import { catLook } from "../lib/look";
import {
  photoCount,
  photoDays,
  PhotoDay,
  PhotoSource,
  shotCaption,
} from "../lib/photos";
import { navigate } from "../lib/router";
import { fmtDay, tripRange } from "../lib/time";

const placeSource = (p: Place): PhotoSource => ({
  id: p.id,
  name: p.name,
  icon: catLook(p.place_category).icon,
  to: `/places/${p.id}`,
  media: p.media,
});
const spotSource = (s: OvernightSpot): PhotoSource => ({
  id: s.id,
  name: s.name,
  icon: "☾",
  to: `/trips/${s.trip_id}/spots/${s.id}`,
  media: s.media,
});

const tripPhotoDays = (trip: Trip, places: Place[], spots: OvernightSpot[]) =>
  photoDays(
    [
      ...places.filter((p) => p.trip_ids.includes(trip.id)).map(placeSource),
      ...spots.filter((s) => s.trip_id === trip.id).map(spotSource),
    ],
    trip,
  );

/** Every photo of `days` in display order, captioned for the viewer. */
const shotsOf = (days: PhotoDay[], t: TFunction, lang: string): Shot[] =>
  days.flatMap((d) =>
    d.groups.flatMap((g) =>
      g.media.map((m) => ({
        ...m,
        caption: shotCaption(g.source.name, d.n, d.date, t, lang),
      })),
    ),
  );

/** Opens the viewer over all of `shots` at index i. */
function useViewer(shots: Shot[]) {
  const { open } = useUi();
  return (i: number) =>
    open((close) => (
      <Gallery
        media={shots}
        start={i}
        url={api.serveMedia}
        thumb={api.serveMediaThumb}
        onClose={close}
      />
    ));
}

/** Day sections; photo k of them is shot `first + k` of the screen. */
function Days({
  days,
  first,
  onOpen,
}: {
  days: PhotoDay[];
  first: number;
  onOpen: (i: number) => void;
}) {
  const { t, i18n } = useTranslation();
  let k = first;
  return days.map((d) => (
    <section className="pdays" key={d.date.getTime()}>
      <h3 className="pd-h">
        <b>
          {d.n ? t("trip.dayN", { n: d.n }) : fmtDay(d.date, i18n.language)}
        </b>{" "}
        <span>
          {d.n ? `${fmtDay(d.date, i18n.language)} · ` : ""}
          {t("trip.photos", { count: photoCount(d.groups) })}
        </span>
      </h3>
      {d.groups.map((g) => {
        const at = k;
        k += g.media.length;
        return (
          <Fragment key={g.source.id}>
            <button className="pd-cap" onClick={() => navigate(g.source.to)}>
              <span aria-hidden="true">{g.source.icon}</span> {g.source.name}
            </button>
            <PhotoGrid
              media={g.media}
              label={g.source.name}
              onOpen={(i) => onOpen(at + i)}
            />
          </Fragment>
        );
      })}
    </section>
  ));
}

const count = (days: PhotoDay[]) => photoCount(days.flatMap((d) => d.groups));

/** All photos of one Trip, by day. */
export function TripPhotos({ id }: { id: string }) {
  const { t, i18n } = useTranslation();
  const { trips, places } = useData();
  const { open, fail } = useUi();
  const trip = trips.data.find((x) => x.id === id);
  const spots = useOvernightSpots(trip ? id : null, fail);
  const days = useMemo(
    () => (trip ? tripPhotoDays(trip, places.data, spots.data) : []),
    [trip, places.data, spots.data],
  );
  const shots = useMemo(
    () => shotsOf(days, t, i18n.language),
    [days, t, i18n.language],
  );
  const view = useViewer(shots);
  if (!trip) {
    return (
      <section className="screen">
        <SubHeader to="/" />
        <p className="lead mt">
          {trips.loading ? t("common.loading") : t("trip.notFound")}
        </p>
      </section>
    );
  }
  return (
    <section className="screen photos">
      <SubHeader to={`/trips/${id}`} />
      <h1 className="title">{t("trip.photos", { count: shots.length })}</h1>
      <p className="lead">
        {trip.name} ·{" "}
        {tripRange(trip, i18n.language) ??
          t("trip.since", { date: fmtDay(trip.started_at, i18n.language) })}
      </p>
      <button
        className="btn soft mt"
        onClick={() => open((c) => <AddPhotosFlow tripId={id} onClose={c} />)}
      >
        <Icon name="photo" /> {t("trip.addPhotos")}
      </button>
      {!shots.length && !places.loading && (
        <p className="muted mt">{t("allPhotos.none")}</p>
      )}
      <Days days={days} first={0} onOpen={view} />
    </section>
  );
}

/** Overnight spots of all Trips; the API lists them per Trip. */
function useAllSpots(trips: Trip[]) {
  const { fail } = useUi();
  const [spots, setSpots] = useState<OvernightSpot[]>([]);
  const ids = trips.map((x) => x.id).join();
  useEffect(() => {
    let live = true;
    // One failing Trip must not hide the others' spots.
    void Promise.allSettled(
      ids.split(",").filter(Boolean).map(api.tripOvernightSpots),
    ).then((rs) => {
      if (!live) return;
      setSpots(rs.flatMap((r) => (r.status === "fulfilled" ? r.value : [])));
      const bad = rs.find((r) => r.status === "rejected");
      if (bad) fail(bad.reason);
    });
    return () => {
      live = false;
    };
  }, [ids, fail]);
  return spots;
}

/** Photos of every Trip, newest Trip first, then those not in a Trip. */
export function AllPhotos() {
  const { t, i18n } = useTranslation();
  const { trips, places } = useData();
  const spots = useAllSpots(trips.data);
  const { sections, shots } = useMemo(() => {
    const sections: { trip: Trip | null; days: PhotoDay[]; first: number }[] = [
      ...trips.data,
    ]
      .sort((a, b) => b.started_at.localeCompare(a.started_at))
      .map((trip) => ({
        trip,
        days: tripPhotoDays(trip, places.data, spots),
        first: 0,
      }));
    sections.push({
      trip: null,
      days: photoDays(
        places.data.filter((p) => !p.trip_ids.length).map(placeSource),
      ),
      first: 0,
    });
    const shots: Shot[] = [];
    for (const s of sections) {
      s.first = shots.length;
      shots.push(...shotsOf(s.days, t, i18n.language));
    }
    return { sections: sections.filter((s) => s.days.length), shots };
  }, [trips.data, places.data, spots, t, i18n.language]);
  const view = useViewer(shots);
  return (
    <section className="screen photos">
      <SubHeader to="/me" />
      {/* A Place in two Trips shows in both; count it once. */}
      <h1 className="title">
        {t("trip.photos", { count: new Set(shots.map((s) => s.id)).size })}
      </h1>
      <p className="lead">{t("allPhotos.lead")}</p>
      {!shots.length && !places.loading && (
        <p className="muted mt">{t("allPhotos.none")}</p>
      )}
      {sections.map((s) => (
        <section className="ptrip" key={s.trip?.id ?? ""}>
          {s.trip ? (
            <button
              className="pt-h"
              onClick={() => navigate(`/trips/${s.trip!.id}`)}
            >
              <b>{s.trip.name}</b>
              <span>
                {tripRange(s.trip, i18n.language) ?? t("trip.ongoing")} ·{" "}
                {t("trip.photos", { count: count(s.days) })}
              </span>
              <Icon name="chev" />
            </button>
          ) : (
            <div className="pt-h">
              <b>{t("allPhotos.notInTrip")}</b>
              <span>{t("trip.photos", { count: count(s.days) })}</span>
            </div>
          )}
          <Days days={s.days} first={s.first} onOpen={view} />
        </section>
      ))}
    </section>
  );
}
