import { useTranslation } from "react-i18next";
import { api, Media, OvernightSpot } from "../api";
import { useData } from "../data";
import { useUi } from "../ui";
import { useOvernightSpots } from "../hooks/useOvernightSpots";
import { BackButton, PhotoStrip } from "../components/bits";
import { Icon } from "../components/Icon";
import { Sheet } from "../components/Sheet";
import { navigate } from "../lib/router";
import { fmtDateTime, fmtDay } from "../lib/time";
import { useAddMedia } from "./PlacePage";

/** One Overnight spot; the API lists them per trip only. */
export function useSpot(tripId: string, id: string) {
  const { fail } = useUi();
  const spots = useOvernightSpots(tripId, fail);
  return { spots, spot: spots.data.find((s) => s.id === id) };
}

export function OvernightPage({ tripId, id }: { tripId: string; id: string }) {
  const { t, i18n } = useTranslation();
  const { trips, setMap } = useData();
  const { open } = useUi();
  const { spots, spot } = useSpot(tripId, id);
  const trip = trips.data.find((x) => x.id === tripId);
  const addMedia = useAddMedia(
    (f) => api.uploadOvernightSpotMedia(id, f),
    () => void spots.reload(),
  );
  if (!spot) {
    return (
      <section className="screen">
        <BackButton to={`/trips/${tripId}`} />
        <p className="lead mt">{t("common.loading")}</p>
      </section>
    );
  }
  const media = spot.media ?? [];
  const onMap = () => {
    setMap({ mode: "trip", tripId, sel: { kind: "spot", id } });
    navigate("/map?back=1");
  };
  const removeMedia = async (m: Media) => {
    await api.deleteOvernightSpotMedia(id, m.id);
    await spots.reload();
  };
  const details = () =>
    open((close) => <SpotDetails spot={spot} close={close} />);

  return (
    <section className="screen flush">
      <div className="cover hero night-hero">
        <div className="bar">
          <BackButton glass to={`/trips/${tripId}`} />
          <button
            className="round glass"
            onClick={details}
            aria-label={t("spot.details")}
          >
            <Icon name="info" />
          </button>
        </div>
        <div className="in">
          <small>
            <Icon name="moon" />{" "}
            {t("trip.sleptHere", { count: spot.nights_count })}
          </small>
          <h1>{spot.name}</h1>
          <p>
            {fmtDay(spot.last_stay_at, i18n.language)}
            {trip ? ` · ${trip.name}` : ""}
          </p>
        </div>
      </div>
      <div className="pad mt">
        <div className="row3">
          <button className="big-act" onClick={addMedia}>
            <Icon name="photo" />
            {t("trip.addPhotos")}
          </button>
          <button className="big-act" onClick={onMap}>
            <Icon name="map" />
            {t("places.onMapShort")}
          </button>
          <button
            className="big-act"
            onClick={() => navigate(`/trips/${tripId}/spots/${id}/edit`)}
          >
            <Icon name="edit" />
            {t("spot.rename")}
          </button>
        </div>
        <div className={`noteblock ${spot.notes ? "" : "empty"}`}>
          {spot.notes || t("spot.noNotes")}
        </div>
      </div>
      <PhotoStrip media={media} caption={spot.name} onDelete={removeMedia} />
      <div className="pad">
        <p className="muted small mt">{t("spot.foundAuto")}</p>
        <button className="btn soft mt" onClick={details}>
          {t("spot.details")}
        </button>
      </div>
    </section>
  );
}

function SpotDetails({
  spot,
  close,
}: {
  spot: OvernightSpot;
  close: () => void;
}) {
  const { t, i18n } = useTranslation();
  return (
    <Sheet onClose={close}>
      <h2>{t("spot.details")}</h2>
      <p className="lead">{spot.name}</p>
      <div className="tele">
        <div>
          <b>{spot.nights_count}</b>
          <span>{t("trip.nightsLabel")}</span>
        </div>
        <div>
          <b>{spot.media?.length ?? 0}</b>
          <span>{t("trip.photosLabel")}</span>
        </div>
        <div className="wide">
          <b>
            {spot.last_stay_at && fmtDateTime(spot.last_stay_at, i18n.language)}
          </b>
          <span>{t("spot.lastStay")}</span>
        </div>
        {spot.created_at && (
          <div className="wide">
            <b>{fmtDateTime(spot.created_at, i18n.language)}</b>
            <span>{t("spot.createdAt")}</span>
          </div>
        )}
        <div className="wide">
          <b>
            {spot.lat.toFixed(5)}, {spot.lon.toFixed(5)}
          </b>
          <span>{t("position.coordinates")}</span>
        </div>
      </div>
    </Sheet>
  );
}
