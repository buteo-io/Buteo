import { useTranslation } from "react-i18next";
import { useData } from "../data";
import { useUi } from "../ui";
import { useOvernightSpots } from "../hooks/useOvernightSpots";
import { SubHeader } from "../components/bits";
import { Icon } from "../components/Icon";
import { NewPlaceFlow } from "../flows/NewPlaceFlow";
import { catLook } from "../lib/look";
import { navigate, query, useLocation } from "../lib/router";

export function Places() {
  const { t } = useTranslation();
  const { places, trips } = useData();
  const { open, fail } = useUi();
  const tripId = query(useLocation()).get("trip");
  const spots = useOvernightSpots(tripId, fail);
  const list = places.data.filter(
    (p) => !tripId || p.trip_ids.includes(tripId),
  );
  const filter = (id: string | null) =>
    navigate(id ? `/places?trip=${id}` : "/places", true);

  return (
    <section className="screen">
      <SubHeader>
        <button
          className="link"
          onClick={() =>
            open((c) => (
              <NewPlaceFlow onClose={c} tripId={tripId ?? undefined} />
            ))
          }
        >
          <Icon name="plus" /> {t("places.new")}
        </button>
      </SubHeader>
      <h1 className="title mb">{t("places.title")}</h1>
      <div className="chips">
        <button
          className={`chip ${tripId ? "" : "on"}`}
          onClick={() => filter(null)}
        >
          {t("places.all")}
        </button>
        {trips.data.map((x) => (
          <button
            key={x.id}
            className={`chip ${tripId === x.id ? "on" : ""}`}
            onClick={() => filter(x.id)}
          >
            {x.name}
          </button>
        ))}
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
                  {t("trip.photos", { count: p.media?.length ?? 0 })}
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
            {tripId ? t("places.noneInTrip") : t("places.none")}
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
