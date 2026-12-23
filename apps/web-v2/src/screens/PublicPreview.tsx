// "Preview as family": what a Share link shows, from the public endpoint.
import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, PublicShare } from "../api";
import { ApiNotReady } from "../components/ApiNotReady";
import { PhotoStrip, Ridge } from "../components/bits";
import { Icon } from "../components/Icon";
import { MapView } from "../components/MapView";
import { errorMessage } from "../lib/format";
import { catLook } from "../lib/look";
import { fmtDay, fmtShort } from "../lib/time";

export function PublicPreview({
  token,
  onClose,
}: {
  token?: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [data, setData] = useState<PublicShare | null>(null);
  const [locked, setLocked] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [password, setPassword] = useState("");

  const load = useCallback(() => {
    if (!token) return;
    setErr(null);
    api
      .publicShare(token)
      .then((d) => {
        setLocked(false);
        setData(d);
      })
      .catch((e: unknown) =>
        errorMessage(e) === "PASSWORD_REQUIRED"
          ? setLocked(true)
          : setErr(errorMessage(e)),
      );
  }, [token]);
  useEffect(load, [load]);

  const unlock = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api.unlockShare(token!, password);
      load();
    } catch (e: unknown) {
      setErr(errorMessage(e));
    }
  };

  return (
    <div className="layer pub open" role="dialog" aria-modal="true">
      <div className="pub-bar">
        <span className="pub-tag">{t("share.preview")}</span>
        <button
          className="round"
          onClick={onClose}
          aria-label={t("common.close")}
        >
          <Icon name="close" />
        </button>
      </div>
      <div className="pad">
        {!token && <ApiNotReady>{t("preview.noToken")}</ApiNotReady>}
        {err && (
          <p className="form-err" role="alert">
            {err}
          </p>
        )}
        {locked && (
          <form onSubmit={unlock}>
            <div className="empty-ill">
              <div className="glyph">
                <Icon name="lock" />
              </div>
              <p className="lead">{t("preview.locked")}</p>
            </div>
            <label className="field">
              <input
                className="inp"
                type="password"
                aria-label={t("auth.password")}
                placeholder={t("auth.password")}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <button className="btn">{t("preview.open")}</button>
          </form>
        )}
      </div>
      {data && token && <SharedTrip data={data} token={token} />}
    </div>
  );
}

function SharedTrip({ data, token }: { data: PublicShare; token: string }) {
  const { t, i18n } = useTranslation();
  const thumb = (id: string) => api.shareMediaThumb(token, id);
  const full = (id: string) => `/api/share/${token}/media/${id}`;
  const fit = useMemo(
    () => [...data.positions, ...data.places, ...data.overnight_spots],
    [data],
  );
  const positions = useMemo(
    () =>
      data.positions.map((p, i) => ({
        id: i,
        altitude: null,
        speed: null,
        satellites: null,
        ...p,
      })),
    [data.positions],
  );
  const range = data.ended_at
    ? `${fmtShort(data.started_at, i18n.language)} – ${fmtShort(data.ended_at, i18n.language)}`
    : t("trip.since", { date: fmtDay(data.started_at, i18n.language) });
  return (
    <>
      <div className="cover hero pub-hero">
        <Ridge />
        <div className="in">
          <small>{t("preview.sharedWithYou")}</small>
          <h1>{data.trip_name}</h1>
          <p>{range}</p>
        </div>
      </div>
      <div className="pad">
        <div className="note-bar">
          <Icon name="clock" />
          <span>
            {data.blur_meters > 0
              ? t("preview.blurred", { m: data.blur_meters })
              : t("preview.exact")}
          </span>
        </div>
        {data.trip_description && (
          <p className="desc flat">{data.trip_description}</p>
        )}
        <div className="mapsnip">
          <MapView
            className="map"
            positions={positions}
            places={data.places}
            spots={data.overnight_spots}
            fit={fit}
            fitKey={token}
            interactive={false}
          />
        </div>
        {data.places.map((p) => (
          <section key={p.id} className="chapter">
            <div className="ti">
              <span
                className="dot"
                style={{
                  background: catLook(p.place_category).color,
                  color: "#fff",
                }}
              >
                {catLook(p.place_category).icon}
              </span>
              <span className="txt">
                <b>{p.name}</b>
                <span>
                  {p.notes ?? t(`places.categories.${p.place_category}`)}
                </span>
              </span>
            </div>
            <PhotoStrip
              media={p.media}
              caption={p.name}
              thumb={thumb}
              full={full}
            />
          </section>
        ))}
        {data.overnight_spots.map((s) => (
          <section key={s.id} className="chapter">
            <div className="ti night">
              <span className="dot">
                <Icon name="moon" />
              </span>
              <span className="txt">
                <b>{s.name}</b>
                <span>{t("trip.nights", { count: s.nights_count })}</span>
              </span>
            </div>
            <PhotoStrip
              media={s.media}
              caption={s.name}
              thumb={thumb}
              full={full}
            />
          </section>
        ))}
        {!data.ended_at && (
          <p className="muted mt2 center-text">{t("preview.moreToCome")}</p>
        )}
        <div className="spacer" />
      </div>
    </>
  );
}
