// New Place: name → kind → trips → where (the device's position or a map tap).
import { useTranslation } from "react-i18next";
import { api } from "../api";
import { useCurrentTrip, useData } from "../data";
import { useUi } from "../ui";
import { Check, Choice, Flow, Step } from "../components/Flow";
import { Category, CATEGORIES, catLook } from "../lib/look";
import { navigate } from "../lib/router";
import { tripRange } from "../lib/time";

type D = { name: string; category: Category; trips: string[] };

export function NewPlaceFlow({
  tripId,
  onClose,
}: {
  tripId?: string;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { trips, places, device, setMap } = useData();
  const { toast, fail } = useUi();
  const current = useCurrentTrip();
  const initialTrip = tripId ?? current?.id;

  const create = async (d: D, lon: number, lat: number) => {
    const created = await places.create({
      name: d.name.trim(),
      notes: null,
      lon,
      lat,
      place_category: d.category,
      trip_ids: d.trips,
    });
    toast(t("newPlace.saved", { name: created.name }));
    navigate(`/places/${created.id}`);
  };

  const steps: Step<D>[] = [
    ({ d, set }) => ({
      title: t("newPlace.what"),
      body: (
        <label className="field">
          <input
            className="inp xl"
            autoFocus
            aria-label={t("placeEdit.name")}
            placeholder={t("newPlace.namePh")}
            value={d.name}
            maxLength={200}
            onChange={(e) => set({ name: e.target.value })}
          />
        </label>
      ),
      cta: t("flow.continue"),
      disabled: !d.name.trim(),
    }),
    ({ d, next }) => ({
      title: t("newPlace.kind"),
      body: (
        <div className="tiles">
          {CATEGORIES.map((c) => (
            <button
              key={c}
              className={`tile ${d.category === c ? "on" : ""}`}
              onClick={() => next({ category: c })}
              aria-pressed={d.category === c}
            >
              <span className="catdot" style={{ background: catLook(c).color }}>
                {catLook(c).icon}
              </span>
              {t(`places.categories.${c}`)}
            </button>
          ))}
        </div>
      ),
    }),
    ({ d, set }) => ({
      skip: trips.data.length === 0,
      title: t("newPlace.trips"),
      sub: t("newPlace.tripsSub"),
      body: (
        <div className="group">
          {trips.data.map((x) => (
            <Check
              key={x.id}
              on={d.trips.includes(x.id)}
              onClick={() =>
                set({
                  trips: d.trips.includes(x.id)
                    ? d.trips.filter((y) => y !== x.id)
                    : [...d.trips, x.id],
                })
              }
              label={x.name}
              sub={tripRange(x, i18n.language) ?? t("trip.ongoing")}
            />
          ))}
        </div>
      ),
      cta: t("flow.continue"),
    }),
    ({ d }) => ({
      title: t("newPlace.where"),
      body: (
        <>
          {device && (
            <Choice
              rec
              icon="locate"
              title={t("newPlace.here")}
              small={device.name}
              onClick={async () => {
                try {
                  const p = await api.latest(device.id);
                  if (!p) return fail(t("device.noFix"));
                  onClose();
                  await create(d, p.lon, p.lat);
                } catch (e: unknown) {
                  fail(e);
                }
              }}
            />
          )}
          <Choice
            icon="map"
            title={t("newPlace.pick")}
            small={t("newPlace.pickSub")}
            onClick={() => {
              onClose();
              setMap({
                sel: null,
                pick: (lon, lat) => {
                  setMap({ pick: null });
                  create(d, lon, lat).catch(fail);
                },
              });
              navigate("/map?back=1");
            }}
          />
        </>
      ),
    }),
  ];

  return (
    <Flow<D>
      steps={steps}
      initial={{
        name: "",
        category: "POI",
        trips: initialTrip ? [initialTrip] : [],
      }}
      onClose={onClose}
    />
  );
}
