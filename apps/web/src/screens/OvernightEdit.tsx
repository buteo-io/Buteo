import { errorMessage } from "../lib/format";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useUi } from "../ui";
import { SubHeader } from "../components/bits";
import { back } from "../lib/router";
import { useSpot } from "./OvernightPage";

export function OvernightEdit({ tripId, id }: { tripId: string; id: string }) {
  const { t } = useTranslation();
  const { toast } = useUi();
  const { spots, spot } = useSpot(tripId, id);
  const [f, setF] = useState<{ name: string; notes: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (spot && !f) setF({ name: spot.name, notes: spot.notes ?? "" });
  }, [spot, f]);
  if (!f) return <section className="screen" />;

  const save = async () => {
    if (!f.name.trim()) return setErr(t("placeEdit.errName"));
    setSaving(true);
    setErr(null);
    try {
      const updated = await spots.update(id, {
        name: f.name.trim(),
        notes: f.notes.trim() || null,
      });
      toast(t("placeEdit.saved", { name: updated.name }));
      back(`/trips/${tripId}/spots/${id}`);
    } catch (e: unknown) {
      setErr(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="screen">
      <SubHeader to={`/trips/${tripId}/spots/${id}`}>
        <button className="link" onClick={save} disabled={saving}>
          {saving ? t("common.saving") : t("common.save")}
        </button>
      </SubHeader>
      <h1 className="title mb">{t("spot.title")}</h1>
      {err && (
        <p className="form-err" role="alert">
          {err}
        </p>
      )}
      <label className="field">
        <span>{t("placeEdit.name")}</span>
        <input
          className="inp xl"
          value={f.name}
          maxLength={200}
          onChange={(e) => setF({ ...f, name: e.target.value })}
        />
      </label>
      <label className="field">
        <span>{t("spot.notes")}</span>
        <textarea
          className="inp"
          value={f.notes}
          placeholder={t("spot.notesHint")}
          onChange={(e) => setF({ ...f, notes: e.target.value })}
        />
      </label>
    </section>
  );
}
