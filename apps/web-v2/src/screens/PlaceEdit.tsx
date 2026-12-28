import { errorMessage } from "../lib/format";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Place } from "../api";
import { useData } from "../data";
import { useUi } from "../ui";
import { SubHeader } from "../components/bits";
import { TripPicker } from "../components/TripPicker";
import { CATEGORIES, catLook } from "../lib/look";
import { back } from "../lib/router";

export function PlaceEdit({ id }: { id: string }) {
  const { t } = useTranslation();
  const { places, trips } = useData();
  const { toast } = useUi();
  const place = places.data.find((p) => p.id === id);
  const [f, setF] = useState<Omit<Place, "id" | "media"> | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (place && !f)
      setF({
        name: place.name,
        notes: place.notes,
        lon: place.lon,
        lat: place.lat,
        place_category: place.place_category,
        trip_ids: place.trip_ids,
      });
  }, [place, f]);
  if (!f) return <section className="screen" />;
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });

  const save = async () => {
    if (!f.name.trim()) return setErr(t("placeEdit.errName"));
    setSaving(true);
    setErr(null);
    try {
      const updated = await places.update(id, {
        ...f,
        name: f.name.trim(),
        notes: f.notes?.trim() || null,
      });
      toast(t("placeEdit.saved", { name: updated.name }));
      back(`/places/${id}`);
    } catch (e: unknown) {
      setErr(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="screen">
      <SubHeader to={`/places/${id}`}>
        <button className="link" onClick={save} disabled={saving}>
          {saving ? t("common.saving") : t("common.save")}
        </button>
      </SubHeader>
      <h1 className="title mb">{t("placeEdit.title")}</h1>
      {err && (
        <p className="form-err" role="alert">
          {err}
        </p>
      )}
      <label className="field">
        <span>{t("placeEdit.name")}</span>
        <input
          className="inp"
          value={f.name}
          maxLength={200}
          onChange={(e) => set({ name: e.target.value })}
        />
      </label>
      <div className="field">
        <span>{t("placeEdit.category")}</span>
        <div className="tiles">
          {CATEGORIES.map((c) => (
            <button
              key={c}
              className={`tile ${f.place_category === c ? "on" : ""}`}
              onClick={() => set({ place_category: c })}
              aria-pressed={f.place_category === c}
            >
              <span className="catdot" style={{ background: catLook(c).color }}>
                {catLook(c).icon}
              </span>
              {t(`places.categories.${c}`)}
            </button>
          ))}
        </div>
      </div>
      <label className="field">
        <span>{t("placeEdit.comments")}</span>
        <textarea
          className="inp"
          value={f.notes ?? ""}
          onChange={(e) => set({ notes: e.target.value })}
        />
      </label>
      <div className="field">
        <span>{t("placeEdit.trips")}</span>
        <TripPicker
          multi
          trips={trips.data}
          selected={f.trip_ids}
          onChange={(trip_ids) => set({ trip_ids })}
        />
      </div>
    </section>
  );
}
