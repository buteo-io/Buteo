import { errorMessage } from "../lib/format";
// Every Share link field on one screen: "Advanced" from the wizard, and edit.
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, OvernightSpot, Place, ShareLinkBody } from "../api";
import { useData } from "../data";
import { LANGUAGES } from "../i18n";
import { useUi } from "../ui";
import { Check } from "../components/Flow";
import { SubHeader } from "../components/bits";
import { Icon } from "../components/Icon";
import { back } from "../lib/router";
import { SharePreview } from "./SharePage";
import { shareUrl, useDeleteLink } from "./ShareLinks";

type Pick3 = "all" | "selected" | "none";
const BLUR_PRESETS_M = [50, 100, 500, 2000];

// shortcut: the wizard hands its answers over in memory, so a reload of the
// "new link" screen starts from defaults; move into the URL if that bites.
let draft: Partial<ShareLinkBody> | null = null;
export function setShareDraft(d: Partial<ShareLinkBody>) {
  draft = d;
}

const modeOf = (ids: string[], all: { id: string }[]): Pick3 =>
  ids.length === 0
    ? "none"
    : all.length > 0 && all.every((x) => ids.includes(x.id))
      ? "all"
      : "selected";

export function ShareEdit({
  tripId,
  linkId,
}: {
  tripId?: string;
  linkId?: string;
}) {
  const { t } = useTranslation();
  const { me, shareLinks, trips, rememberToken } = useData();
  const accountLanguage = LANGUAGES.find(([v]) => v === me.language)?.[1];
  const { toast, open } = useUi();
  const del = useDeleteLink();
  const link = shareLinks.data.find((l) => l.id === linkId);
  const trip = trips.data.find((x) => x.id === (link?.trip_id ?? tripId));
  const [places, setPlaces] = useState<Place[] | null>(null);
  const [spots, setSpots] = useState<OvernightSpot[] | null>(null);
  const [f, setF] = useState<
    (ShareLinkBody & { usePw: boolean; pm: Pick3; sm: Pick3 }) | null
  >(null);
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!trip) return;
    void Promise.all([api.tripPlaces(trip.id), api.tripOvernightSpots(trip.id)])
      .then(([p, s]) => {
        setPlaces(p);
        setSpots(s);
      })
      .catch((e) => setErr(String(e?.message ?? e)));
  }, [trip]);

  useEffect(() => {
    if (f || !trip || !places || !spots || (linkId && !link)) return;
    const base: ShareLinkBody = link ?? {
      trip_id: trip.id,
      name: "",
      description: null,
      share_started_at: null,
      share_ended_at: null,
      delay_hours: 24,
      blur_meters: 2000,
      is_active: true,
      include_all: true,
      language: null,
      place_ids: places.map((p) => p.id),
      overnight_spot_ids: spots.map((s) => s.id),
      ...draft,
    };
    draft = null;
    setF({
      ...base,
      password: link ? "" : (base.password ?? ""),
      usePw: link ? !!link.has_password : !!base.password,
      pm: modeOf(base.place_ids, places),
      sm: modeOf(base.overnight_spot_ids, spots),
    });
  }, [f, trip, places, spots, link, linkId]);

  if (!trip || !f || !places || !spots)
    return (
      <section className="screen">
        <SubHeader />
        {err && <p className="form-err">{err}</p>}
      </section>
    );
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  const toggleId = (k: "place_ids" | "overnight_spot_ids", id: string) =>
    set({
      [k]: f[k].includes(id) ? f[k].filter((x) => x !== id) : [...f[k], id],
    });

  const save = async () => {
    if (!f.name.trim()) return setErr(t("shareEdit.errName"));
    const body: Partial<ShareLinkBody> = {
      trip_id: trip.id,
      name: f.name.trim(),
      description: f.description?.trim() || null,
      delay_hours: Math.max(0, Math.round(f.delay_hours) || 0),
      blur_meters: f.blur_meters,
      is_active: f.is_active,
      include_all: f.include_all,
      language: f.language,
      place_ids:
        f.pm === "all"
          ? places.map((p) => p.id)
          : f.pm === "none"
            ? []
            : f.place_ids,
      overnight_spot_ids:
        f.sm === "all"
          ? spots.map((s) => s.id)
          : f.sm === "none"
            ? []
            : f.overnight_spot_ids,
    };
    // A new password replaces, blank keeps, switching off removes.
    if (f.usePw && f.password) body.password = f.password;
    else if (!f.usePw && link?.has_password) body.password = "";
    setSaving(true);
    setErr(null);
    try {
      if (link) {
        await api.updateShareLink(link.id, body);
        toast(t("shareEdit.saved"));
      } else {
        const created = await api.createShareLink(body as ShareLinkBody);
        rememberToken(created.id, created.token);
        await navigator.clipboard.writeText(shareUrl(created.token)).then(
          () => toast(t("shareEdit.createdCopied")),
          () => toast(t("shareEdit.created")),
        );
      }
      await shareLinks.reload();
      back(`/trips/${trip.id}/share`);
    } catch (e: unknown) {
      setErr(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const seg = (v: Pick3, on: (m: Pick3) => void) => (
    <div className="seg">
      {(["all", "selected", "none"] as const).map((m) => (
        <button key={m} className={v === m ? "on" : ""} onClick={() => on(m)}>
          {t(`shareEdit.${m}`)}
        </button>
      ))}
    </div>
  );
  const blurOptions =
    BLUR_PRESETS_M.includes(f.blur_meters) || f.blur_meters === 0
      ? BLUR_PRESETS_M
      : [f.blur_meters, ...BLUR_PRESETS_M];

  return (
    <section className="screen">
      <SubHeader to={`/trips/${trip.id}/share`}>
        <button className="link" onClick={save} disabled={saving}>
          {saving ? t("common.saving") : t("common.save")}
        </button>
      </SubHeader>
      <h1 className="title">
        {link ? t("shareEdit.editTitle") : t("shareEdit.newTitle")}
      </h1>
      <p className="lead mb">
        {t("shareEdit.allSettings", { name: trip.name })}
      </p>
      {err && (
        <p className="form-err" role="alert">
          {err}
        </p>
      )}
      <label className="field">
        <span>{t("shareEdit.name")}</span>
        <input
          className="inp"
          value={f.name}
          maxLength={200}
          onChange={(e) => set({ name: e.target.value })}
        />
      </label>
      <label className="field">
        <span>{t("shareEdit.description")}</span>
        <input
          className="inp"
          value={f.description ?? ""}
          maxLength={2000}
          placeholder={t("shareEdit.descriptionHint")}
          onChange={(e) => set({ description: e.target.value })}
        />
      </label>
      <div className="field">
        <span>{t("shareEdit.language")}</span>
        <div className="seg">
          {(
            [
              [
                null,
                [t("shareEdit.languageAccount"), accountLanguage]
                  .filter(Boolean)
                  .join(" · "),
              ],
              ...LANGUAGES,
            ] as const
          ).map(([v, label]) => (
            <button
              key={label}
              className={f.language === v ? "on" : ""}
              onClick={() => set({ language: v })}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <label className="field">
        <span>{t("shareEdit.delay")}</span>
        <input
          className="inp"
          type="number"
          min={0}
          step={1}
          value={f.delay_hours}
          onChange={(e) => set({ delay_hours: Number(e.target.value) })}
        />
      </label>
      <div className="group">
        <label className="row">
          <span className="grow">
            <b>{t("shareEdit.blur")}</b>
            <span>{t("shareEdit.blurSub")}</span>
          </span>
          <input
            type="checkbox"
            className="switch"
            checked={f.blur_meters > 0}
            onChange={(e) => set({ blur_meters: e.target.checked ? 2000 : 0 })}
          />
        </label>
        {f.blur_meters > 0 && (
          <label className="row">
            <span className="grow">
              <b>{t("shareEdit.blurHow")}</b>
            </span>
            <select
              className="inp sel"
              value={f.blur_meters}
              onChange={(e) => set({ blur_meters: Number(e.target.value) })}
            >
              {blurOptions.map((m) => (
                <option key={m} value={m}>
                  {m >= 1000 ? `${m / 1000} km` : `${m} m`}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="row">
          <span className="grow">
            <b>{t("shareEdit.password")}</b>
            <span>{t("shareEdit.passwordSub")}</span>
          </span>
          <input
            type="checkbox"
            className="switch"
            checked={f.usePw}
            onChange={(e) => set({ usePw: e.target.checked, password: "" })}
          />
        </label>
        {f.usePw && (
          <div className="row">
            <input
              className="inp"
              type="password"
              maxLength={256}
              aria-label={t("shareEdit.password")}
              placeholder={
                link?.has_password
                  ? t("shareEdit.passwordKeep")
                  : t("auth.password")
              }
              value={f.password ?? ""}
              onChange={(e) => set({ password: e.target.value })}
            />
          </div>
        )}
        <label className="row">
          <span className="grow">
            <b>{t("shareEdit.active")}</b>
            <span>{t("shareEdit.activeSub")}</span>
          </span>
          <input
            type="checkbox"
            className="switch"
            checked={f.is_active}
            onChange={(e) => set({ is_active: e.target.checked })}
          />
        </label>
      </div>
      <div className="group mt">
        <label className="row">
          <span className="grow">
            <b>{t("shareEdit.includeAll")}</b>
            <span>{t("shareEdit.includeAllSub")}</span>
          </span>
          <input
            type="checkbox"
            className="switch"
            checked={f.include_all}
            onChange={(e) => set({ include_all: e.target.checked })}
          />
        </label>
      </div>
      {!f.include_all && (
        <>
          <div className="field mt">
            <span>{t("shareEdit.places")}</span>
            {seg(f.pm, (pm) => set({ pm }))}
            {f.pm === "selected" && (
              <div className="group checklist">
                {places.length === 0 && (
                  <p className="muted small pad-v">{t("shareEdit.noPlaces")}</p>
                )}
                {places.map((p) => (
                  <Check
                    key={p.id}
                    on={f.place_ids.includes(p.id)}
                    onClick={() => toggleId("place_ids", p.id)}
                    label={p.name}
                  />
                ))}
              </div>
            )}
          </div>
          <div className="field">
            <span>{t("shareEdit.spots")}</span>
            {seg(f.sm, (sm) => set({ sm }))}
            {f.sm === "selected" && (
              <div className="group checklist">
                {spots.length === 0 && (
                  <p className="muted small pad-v">{t("shareEdit.noSpots")}</p>
                )}
                {spots.map((s) => (
                  <Check
                    key={s.id}
                    on={f.overnight_spot_ids.includes(s.id)}
                    onClick={() => toggleId("overnight_spot_ids", s.id)}
                    label={s.name}
                    sub={t("trip.nights", { count: s.nights_count })}
                  />
                ))}
              </div>
            )}
          </div>
        </>
      )}
      {link && (
        <button
          className="btn soft"
          onClick={() =>
            open((c) => <SharePreview linkId={link.id} onClose={c} />)
          }
        >
          <Icon name="eye" /> {t("share.preview")}
        </button>
      )}
      {link && (
        <button
          className="btn danger mt"
          onClick={async () =>
            (await del(link)) && back(`/trips/${trip.id}/share`)
          }
        >
          <Icon name="trash" /> {t("share.delete")}
        </button>
      )}
    </section>
  );
}
