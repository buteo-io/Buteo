import { errorMessage } from "../lib/format";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../api";
import { useData } from "../data";
import { useUi } from "../ui";
import { useOvernightSpots } from "../hooks/useOvernightSpots";
import { SubHeader } from "../components/nav";
import { Icon } from "../components/Icon";
import { back } from "../lib/router";
import { presets, Range, toLocalInput } from "../lib/time";
import { useDeleteTrip } from "../hooks/useTripActions";
import { useTripMedia } from "../hooks/useTripMedia";

const PRESETS = ["today", "yesterday", "lastWeekend", "last7"] as const;

export function TripEdit({ id }: { id: string }) {
  const { t } = useTranslation();
  const { trips, devices } = useData();
  const { toast, confirm } = useUi();
  const deleteTrip = useDeleteTrip();
  const trip = trips.data.find((x) => x.id === id);
  const spots = useOvernightSpots(trip ? id : null);
  const placeMedia = useTripMedia(id);
  const photos = [
    ...placeMedia,
    ...spots.data.flatMap((s) => s.media ?? []),
  ].filter((m) => m.media_type === "image");
  // What CoverPhoto shows while no cover is chosen.
  const fallback = placeMedia.find((m) => m.media_type === "image")?.id;
  const [f, setF] = useState<{
    name: string;
    description: string;
    deviceId: string;
    from: string;
    to: string;
    ongoing: boolean;
    cover: string | null;
  } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (trip && !f)
      setF({
        name: trip.name,
        description: trip.description ?? "",
        deviceId: trip.device_id,
        from: toLocalInput(new Date(trip.started_at)),
        to: toLocalInput(trip.ended_at ? new Date(trip.ended_at) : new Date()),
        ongoing: !trip.ended_at,
        cover: trip.cover_media_id ?? null,
      });
  }, [trip, f]);

  if (!trip || !f) return <section className="screen" />;
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  const applyPreset = (r: Range) => set({ ...r, ongoing: false });

  const save = async () => {
    // Same checks as the old trip modal.
    const from = new Date(f.from);
    const to = new Date(f.to);
    if (!f.name.trim()) return setErr(t("tripEdit.errName"));
    if (isNaN(from.getTime())) return setErr(t("tripEdit.errFrom"));
    if (!f.ongoing && isNaN(to.getTime())) return setErr(t("tripEdit.errTo"));
    if (!f.ongoing && to <= from) return setErr(t("tripEdit.errOrder"));
    const end = f.ongoing ? null : to;
    // Narrowing the window deletes Overnight spots outside it, with their media.
    const lost = spots.data.filter((s) => {
      if (!s.media?.length) return false;
      const at = new Date(s.last_stay_at);
      return at < from || (end !== null && at > end);
    });
    if (
      lost.length &&
      !(await confirm({
        title: t("tripEdit.mediaLoss", { count: lost.length }),
        yes: t("common.save"),
        danger: true,
      }))
    )
      return;
    setSaving(true);
    setErr(null);
    try {
      await trips.update(id, {
        device_id: f.deviceId,
        name: f.name.trim(),
        description: f.description.trim() || null,
        started_at: from.toISOString(),
        ended_at: end ? end.toISOString() : null,
        // Only when changed: an unchanged cover may point at a deleted photo.
        ...(f.cover !== (trip.cover_media_id ?? null) && {
          cover_media_id: f.cover,
        }),
      });
      toast(t("tripEdit.saved"));
      back(`/trips/${id}`);
    } catch (e: unknown) {
      setErr(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="screen">
      <SubHeader to={`/trips/${id}`}>
        <button className="link" onClick={save} disabled={saving}>
          {saving ? t("common.saving") : t("common.save")}
        </button>
      </SubHeader>
      <h1 className="title mb">{t("trip.edit")}</h1>
      {err && (
        <p className="form-err" role="alert">
          {err}
        </p>
      )}
      <label className="field">
        <span>{t("tripEdit.name")}</span>
        <input
          className="inp"
          value={f.name}
          onChange={(e) => set({ name: e.target.value })}
        />
      </label>
      <label className="field">
        <span>{t("tripEdit.description")}</span>
        <textarea
          className="inp"
          value={f.description}
          placeholder={t("tripEdit.descriptionHint")}
          onChange={(e) => set({ description: e.target.value })}
        />
      </label>
      {photos.length > 0 && (
        <div className="field">
          <span>{t("tripEdit.cover")}</span>
          <div className="cover-pick">
            {photos.map((m) => (
              <button
                key={m.id}
                className={(f.cover ?? fallback) === m.id ? "on" : undefined}
                aria-pressed={(f.cover ?? fallback) === m.id}
                aria-label={m.filename_original}
                onClick={() => set({ cover: m.id })}
              >
                <img src={api.serveMediaThumb(m.id)} alt="" loading="lazy" />
              </button>
            ))}
          </div>
        </div>
      )}
      {devices.length > 1 && (
        <div className="field">
          <span>{t("tripEdit.device")}</span>
          <div className="seg">
            {devices.map((d) => (
              <button
                key={d.id}
                className={f.deviceId === d.id ? "on" : ""}
                onClick={() => set({ deviceId: d.id })}
              >
                {d.name}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="field">
        <span>{t("tripEdit.quickDates")}</span>
        <div className="chips">
          {PRESETS.map((k) => (
            <button
              key={k}
              className="chip"
              onClick={() => applyPreset(presets[k]())}
            >
              {t(`range.${k}`)}
            </button>
          ))}
        </div>
      </div>
      <div className="two">
        <label className="field">
          <span>{t("tripEdit.from")}</span>
          <input
            className="inp"
            type="datetime-local"
            value={f.from}
            onChange={(e) => set({ from: e.target.value })}
          />
        </label>
        <label className="field">
          <span>{t("tripEdit.to")}</span>
          <input
            className="inp"
            type="datetime-local"
            value={f.to}
            disabled={f.ongoing}
            onChange={(e) => set({ to: e.target.value })}
          />
        </label>
      </div>
      <div className="group">
        <label className="row">
          <span className="grow">
            <b>{t("tripEdit.ongoing")}</b>
            <span>{t("tripEdit.ongoingSub")}</span>
          </span>
          <input
            type="checkbox"
            className="switch"
            checked={f.ongoing}
            onChange={(e) => set({ ongoing: e.target.checked })}
          />
        </label>
      </div>
      <button className="btn danger mt" onClick={() => deleteTrip(trip)}>
        <Icon name="trash" /> {t("trip.delete")}
      </button>
    </section>
  );
}
