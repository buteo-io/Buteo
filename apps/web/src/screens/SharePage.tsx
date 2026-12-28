// The Share link page: what people with a link see. Public and login-free
// at /share/:token; the owner previews a link with the same page.
import {
  FormEvent,
  ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { I18nextProvider, useTranslation } from "react-i18next";
import { api, PublicShare } from "../api";
import { fixedI18n } from "../i18n";
import { Ridge, ScreenPhotos } from "../components/bits";
import { Icon } from "../components/Icon";
import { MapView } from "../components/MapView";
import { heldBack, shareDays, sharePositions } from "../lib/days";
import { errorMessage } from "../lib/format";
import { shotCaption } from "../lib/photos";
import { cover as coverOf } from "../lib/look";
import { fmtDay, fmtShort } from "../lib/time";
import { spotArea, Timeline } from "./TripPage";

type Urls = {
  thumb: (id: string) => string;
  full: (id: string) => string;
};

/** The public route: password gate if the link has one, then the page. */
export function SharePublic({ token }: { token: string }) {
  const { t } = useTranslation();
  const [data, setData] = useState<PublicShare | null>(null);
  const [locked, setLocked] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [password, setPassword] = useState("");

  const load = useCallback(() => {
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
          : setErr(t("sharePage.notFound")),
      );
  }, [token, t]);
  useEffect(load, [load]);
  useEffect(() => {
    if (data?.language) document.documentElement.lang = data.language;
  }, [data?.language]);

  const unlock = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api.unlockShare(token, password);
      load();
    } catch {
      setErr(t("sharePage.wrongPassword"));
    }
  };
  const urls = useMemo(
    () => ({
      thumb: (id: string) => api.shareMediaThumb(token, id),
      full: (id: string) => api.shareMedia(token, id),
    }),
    [token],
  );

  if (data) return <SharePage data={data} urls={urls} />;
  return (
    <div className="share">
      <form className="share-gate" onSubmit={unlock}>
        <div className="empty-ill">
          <div className="glyph">
            <Icon name={locked ? "lock" : "share"} />
          </div>
          {locked && <p className="lead">{t("sharePage.locked")}</p>}
        </div>
        {err && (
          <p className="form-err" role="alert">
            {err}
          </p>
        )}
        {locked && (
          <>
            <label className="field">
              <input
                className="inp"
                type="password"
                autoComplete="current-password"
                aria-label={t("auth.password")}
                placeholder={t("auth.password")}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <button className="btn">{t("sharePage.open")}</button>
          </>
        )}
      </form>
    </div>
  );
}

const ownerUrls: Urls = { thumb: api.serveMediaThumb, full: api.serveMedia };

/** The owner's preview of a link, over the Share links screen. */
export function SharePreview({
  linkId,
  onClose,
}: {
  linkId: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [data, setData] = useState<PublicShare | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api
      .shareLinkPreview(linkId)
      .then(setData)
      .catch((e: unknown) => setErr(errorMessage(e)));
  }, [linkId]);

  return (
    <div className="layer" role="dialog" aria-modal="true">
      <SharePage
        data={data}
        urls={ownerUrls}
        banner={
          <div className="share-banner">
            <Icon name="eye" />
            <span className="grow">
              <b>{t("sharePage.previewTitle")}</b>
              <span>{t("sharePage.previewSub")}</span>
            </span>
            <button className="btn sm soft" onClick={onClose}>
              {t("common.close")}
            </button>
          </div>
        }
      >
        {err && (
          <p className="form-err" role="alert">
            {err}
          </p>
        )}
      </SharePage>
    </div>
  );
}

type PageProps = {
  data: PublicShare | null;
  urls: Urls;
  banner?: ReactNode;
  children?: ReactNode;
};

/** In the link's language if it has one, without touching the viewer's own choice. */
function SharePage(props: PageProps) {
  const lng = props.data?.language;
  const fixed = useMemo(() => (lng ? fixedI18n(lng) : null), [lng]);
  const page = <SharePageBody {...props} />;
  return fixed ? <I18nextProvider i18n={fixed}>{page}</I18nextProvider> : page;
}

function SharePageBody({ data, urls, banner, children }: PageProps) {
  const { t, i18n } = useTranslation();
  const [mapOn, setMapOn] = useState(true);
  // When the page loaded: the delay counts from here.
  const [now] = useState(Date.now);
  const positions = useMemo(() => (data ? sharePositions(data) : []), [data]);
  const days = useMemo(
    () => (data ? shareDays(data, positions) : []),
    [data, positions],
  );
  const shots = useMemo(
    () =>
      days.flatMap((d) =>
        [...d.places, ...d.spots].flatMap((x) =>
          x.media.map((m) => ({
            ...m,
            caption: shotCaption(x.name, d.n, d.date, t, i18n.language),
          })),
        ),
      ),
    [days, t, i18n.language],
  );
  const areas = useMemo(
    () => data?.overnight_spots.map((s) => spotArea(s, data.blur_meters)) ?? [],
    [data],
  );
  const fit = useMemo(
    () => (data ? [...data.positions, ...data.places, ...areas] : []),
    [data, areas],
  );

  if (!data)
    return (
      <div className="share">
        {banner}
        <div className="share-gate">
          {children ?? <p className="muted">{t("common.loading")}</p>}
        </div>
      </div>
    );

  const next = heldBack(data, now);
  const cover = shots.find((m) => m.media_type === "image");
  const range = data.ongoing
    ? t("trip.since", { date: fmtDay(data.started_at, i18n.language) })
    : `${fmtShort(data.started_at, i18n.language)} – ${fmtShort(data.ended_at!, i18n.language)}`;
  const hint = [
    data.delay_hours > 0
      ? t("sharePage.delay", { count: data.delay_hours })
      : t("sharePage.noDelay"),
    data.blur_meters > 0 && t("sharePage.blurred", { m: data.blur_meters }),
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className={`share ${mapOn ? "" : "nomap"}`}>
      {banner}
      <div className="share-wrap">
        <div className="share-head">
          <div
            className="cover hero share-cover"
            style={{ background: coverOf(data.trip_name) }}
          >
            {cover ? (
              <img className="hero-img" src={urls.thumb(cover.id)} alt="" />
            ) : (
              <Ridge />
            )}
            <div className="in">
              <h1>{data.trip_name}</h1>
              <p>{range}</p>
            </div>
          </div>
          {data.trip_description && (
            <p className="desc flat">{data.trip_description}</p>
          )}
          <p className="share-hint">
            <Icon name="clock" />
            <span>{hint}</span>
          </p>
          <button
            className="share-tog"
            aria-expanded={mapOn}
            aria-controls="share-map"
            onClick={() => setMapOn(!mapOn)}
          >
            <Icon name="map" />
            <span className="grow">
              <b>{t("sharePage.route")}</b>
              <span>{t("sharePage.routeSub")}</span>
            </span>
            <span className="share-tog-l">
              {mapOn ? t("sharePage.hide") : t("sharePage.show")}
            </span>
            <Icon name="down" />
          </button>
        </div>
        <div className="share-map" id="share-map">
          <div>
            <MapView
              inline
              className="share-map-m"
              positions={positions}
              places={data.places}
              areas={areas}
              fit={fit}
              fitKey="route"
            />
          </div>
        </div>
        <div className="share-body">
          <h2 className="big-sec">{t("trip.dayByDay")}</h2>
          <div className="tl">
            <ScreenPhotos shots={shots}>
              <Timeline
                trip={{ id: "", ended_at: data.ongoing ? null : data.ended_at }}
                days={days}
                positions={positions}
                areaMeters={data.blur_meters}
                thumb={urls.thumb}
                full={urls.full}
              />
            </ScreenPhotos>
            {next && (
              <div className="end-row">
                <Icon name="clock" /> <HeldBack {...next} now={now} />
              </div>
            )}
          </div>
          <p className="muted share-foot">{t("sharePage.footer")}</p>
        </div>
      </div>
    </div>
  );
}

/** "Day 5 appears here in 6 h / tomorrow / on Mon 29 Dec". */
function HeldBack({ n, at, now }: { n: number; at: number; now: number }) {
  const { t, i18n } = useTranslation();
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (at - now < 24 * 3600e3)
    return t("sharePage.inHours", { n, h: Math.ceil((at - now) / 3600e3) });
  if (new Date(at).toDateString() === tomorrow.toDateString())
    return t("sharePage.tomorrow", { n });
  return t("sharePage.onDay", { n, date: fmtDay(new Date(at), i18n.language) });
}
