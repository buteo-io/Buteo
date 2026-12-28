import { useTranslation } from "react-i18next";
import { useData } from "../data";
import { useUi } from "../ui";
import { useOvernightSpots } from "../hooks/useOvernightSpots";
import { SubHeader } from "../components/bits";
import { Icon } from "../components/Icon";
import { Sheet } from "../components/Sheet";
import { TripPicker } from "../components/TripPicker";
import { NewPlaceFlow } from "../flows/NewPlaceFlow";
import { catLook } from "../lib/look";
import { navigate, query, useLocation } from "../lib/router";

export function Places() {
  const { t } = useTranslation();
  const { places, trips } = useData();
  const { open, fail } = useUi();
  // ?trip=<id> shows one Trip's Places, ?trip=none the Places without a Trip.
  const tripFilter = query(useLocation()).get("trip");
  const tripId = tripFilter && tripFilter !== "none" ? tripFilter : null;
  const spots = useOvernightSpots(tripId, fail);
  const loose = places.data.filter((p) => p.trip_ids.length === 0);
  const list =
    tripFilter === "none"
      ? loose
      : places.data.filter((p) => !tripId || p.trip_ids.includes(tripId));
  const tripName = (id: string) =>
    trips.data.find((x) => x.id === id)?.name ?? "…";
  const filter = (v: string | null) =>
    navigate(v ? `/places?trip=${v}` : "/places", true);
  const pickTrip = () =>
    open((close) => (
      <Sheet onClose={close}>
        <h2>{t("places.pickTrip")}</h2>
        <TripPicker
          trips={trips.data}
          selected={tripId ? [tripId] : []}
          onChange={([id]) => {
            close();
            filter(id);
          }}
        />
      </Sheet>
    ));

  return (
    <section className="screen">
      <SubHeader>
        <button
          className="link"
          onClick={() =>
            open((c) => (
              <NewPlaceFlow
                onClose={c}
                tripId={tripFilter === "none" ? null : (tripId ?? undefined)}
              />
            ))
          }
        >
          <Icon name="plus" /> {t("places.new")}
        </button>
      </SubHeader>
      <h1 className="title mb">{t("places.title")}</h1>
      <div className="chips">
        <button
          className={`chip ${tripFilter ? "" : "on"}`}
          onClick={() => filter(null)}
        >
          {t("places.all")} {places.data.length}
        </button>
        <button
          className={`chip ${tripFilter === "none" ? "on" : ""}`}
          onClick={() => filter("none")}
        >
          {t("places.noTrips")} {loose.length}
        </button>
        <button
          className={`chip pick ${tripId ? "on" : ""}`}
          onClick={pickTrip}
        >
          <Icon name="trips" />{" "}
          {tripId ? tripName(tripId) : t("places.tripFilter")}{" "}
          <Icon name="down" />
        </button>
      </div>
      <div className="group">
        {list.map((p) => {
          const look = catLook(p.place_category);
          return (
            <button
              key={p.id}
              className="row"
              onClick={() => navigate(`/places/${p.id}`)}
            >
              <span className="catdot" style={{ background: look.color }}>
                {look.icon}
              </span>
              <span className="grow">
                <b>{p.name}</b>
                <span>
                  {t(`places.categories.${p.place_category}`)} ·{" "}
                  {p.trip_ids.length
                    ? p.trip_ids.map(tripName).join(", ")
                    : t("places.noTrips")}{" "}
                  · {t("trip.photos", { count: p.media?.length ?? 0 })}
                </span>
              </span>
              <span className="chev">
                <Icon name="chev" />
              </span>
            </button>
          );
        })}
        {!places.loading && list.length === 0 && (
          <div className="row muted">
            {tripFilter === "none"
              ? t("places.noneLoose")
              : tripId
                ? t("places.noneInTrip")
                : t("places.none")}
          </div>
        )}
      </div>
      {tripId && (
        <>
          <h2 className="sec">{t("spot.plural")}</h2>
          <div className="group">
            {spots.data.map((s) => (
              <button
                key={s.id}
                className="row"
                onClick={() => navigate(`/trips/${tripId}/spots/${s.id}`)}
              >
                <span className="catdot night">
                  <Icon name="moon" />
                </span>
                <span className="grow">
                  <b>{s.name}</b>
                  <span>{t("trip.nights", { count: s.nights_count })}</span>
                </span>
                <span className="chev">
                  <Icon name="chev" />
                </span>
              </button>
            ))}
            {spots.data.length === 0 && (
              <div className="row muted">{t("spot.none")}</div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
