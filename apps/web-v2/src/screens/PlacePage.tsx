import { errorMessage } from "../lib/format";
import { useTranslation } from "react-i18next";
import { api, Media, Place } from "../api";
import { useData } from "../data";
import { useUi } from "../ui";
import { BackButton, MenuRow, PhotoStrip, pickFiles } from "../components/bits";
import { Icon } from "../components/Icon";
import { Sheet } from "../components/Sheet";
import { catLook } from "../lib/look";
import { navigate } from "../lib/router";

/** Uploads picked files one by one to a Place or an Overnight spot. */
export function useAddMedia(
  upload: (file: File) => Promise<Media>,
  after: (added: Media[]) => void,
) {
  const { t } = useTranslation();
  const { toast, fail } = useUi();
  return async () => {
    const files = await pickFiles("image/*,video/*", true);
    const added: Media[] = [];
    for (const [i, f] of files.entries()) {
      toast(t("media.uploading", { n: i + 1, m: files.length }));
      try {
        added.push(await upload(f));
      } catch (e: unknown) {
        fail(`${f.name}: ${errorMessage(e)}`);
      }
    }
    if (added.length) {
      after(added);
      toast(t("media.added", { count: added.length }));
    }
  };
}

export function useDeletePlace() {
  const { t } = useTranslation();
  const { places } = useData();
  const { confirm, toast, fail } = useUi();
  return async (p: Place) => {
    if (
      !(await confirm({
        title: t("places.deleteTitle", { name: p.name }),
        text: t("places.deleteText"),
        yes: t("places.delete"),
        danger: true,
      }))
    )
      return;
    try {
      await places.remove(p.id);
      navigate("/places", true);
      toast(t("places.deleted", { name: p.name }));
    } catch (e: unknown) {
      fail(e);
    }
  };
}

export function PlacePage({ id }: { id: string }) {
  const { t } = useTranslation();
  const { places, trips, setMap } = useData();
  const { open } = useUi();
  const del = useDeletePlace();
  const place = places.data.find((p) => p.id === id);
  const media = place?.media ?? [];
  const addMedia = useAddMedia(
    (f) => api.uploadPlaceMedia(id, f),
    (added) => places.setMedia(id, [...added, ...media]),
  );
  if (!place) {
    return (
      <section className="screen">
        <BackButton to="/places" />
        <p className="lead mt">
          {places.loading ? t("common.loading") : t("places.notFound")}
        </p>
      </section>
    );
  }
  const look = catLook(place.place_category);
  const firstImage = media.find((m) => m.media_type === "image");
  const onMap = () => {
    setMap({
      mode: place.trip_ids[0] ? "trip" : "live",
      tripId: place.trip_ids[0] ?? null,
      sel: { kind: "place", id },
    });
    navigate("/map?back=1");
  };
  const removeMedia = async (m: Media) => {
    await api.deletePlaceMedia(id, m.id);
    places.setMedia(
      id,
      media.filter((x) => x.id !== m.id),
    );
  };
  const more = () =>
    open((close) => (
      <Sheet onClose={close}>
        <h2>{place.name}</h2>
        <MenuRow
          icon="edit"
          title={t("common.edit")}
          sub={t("places.editSub")}
          onClick={() => (close(), navigate(`/places/${id}/edit`))}
        />
        <MenuRow
          icon="map"
          title={t("places.onMap")}
          onClick={() => (close(), onMap())}
        />
        <MenuRow
          danger
          icon="trash"
          title={t("places.delete")}
          onClick={() => (close(), del(place))}
        />
      </Sheet>
    ));

  return (
    <section className="screen flush">
      <div className="cover hero hero-gal" style={{ background: look.color }}>
        {firstImage && (
          <img
            className="hero-img"
            src={api.serveMedia(firstImage.id)}
            alt=""
          />
        )}
        <div className="bar">
          <BackButton glass to="/places" />
          <button
            className="round glass"
            onClick={more}
            aria-label={t("common.more")}
          >
            <Icon name="more" />
          </button>
        </div>
        <div className="in">
          <small>
            {media.length
              ? t("trip.photos", { count: media.length })
              : t("places.noPhotos")}
          </small>
          <h1>{place.name}</h1>
        </div>
      </div>
      <div className="pad">
        <div className="place-meta mt">
          <span className="catdot" style={{ background: look.color }}>
            {look.icon}
          </span>
          <b>{t(`places.categories.${place.place_category}`)}</b>
        </div>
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
            onClick={() => navigate(`/places/${id}/edit`)}
          >
            <Icon name="edit" />
            {t("common.edit")}
          </button>
        </div>
        <div className={`noteblock ${place.notes ? "" : "empty"}`}>
          {place.notes || t("places.noComments")}
        </div>
      </div>
      <PhotoStrip media={media} caption={place.name} onDelete={removeMedia} />
      <div className="pad">
        <h2 className="sec">{t("places.inTrips")}</h2>
        <div className="chips">
          {place.trip_ids.map((tid) => (
            <button
              key={tid}
              className="chip"
              onClick={() => navigate(`/trips/${tid}`)}
            >
              {trips.data.find((x) => x.id === tid)?.name ?? "…"}
            </button>
          ))}
          {place.trip_ids.length === 0 && (
            <span className="muted">
              {t("places.noTrips")} ·{" "}
              <button
                className="link"
                onClick={() => navigate(`/places/${id}/edit`)}
              >
                {t("places.addToTrip")}
              </button>
            </span>
          )}
        </div>
        <button className="btn danger" onClick={() => del(place)}>
          <Icon name="trash" /> {t("places.delete")}
        </button>
      </div>
    </section>
  );
}
