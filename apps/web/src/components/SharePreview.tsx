// The Share link page body, shown on the public route and in the owner's preview.
import { ReactNode, useEffect, useMemo, useState } from "react";
import { I18nextProvider, useTranslation } from "react-i18next";
import { api, PublicShare } from "../api";
import { fixedI18n } from "../i18n";
import { heldBack, shareDays, sharePositions } from "../lib/days";
import { errorMessage } from "../lib/format";
import { spotArea } from "../lib/geo";
import { cover as coverOf } from "../lib/look";
import { shotCaption } from "../lib/photos";
import { fmtDay, fmtShort } from "../lib/time";
import { Icon } from "./Icon";
import { MapView } from "./MapView";
import { Ridge, ScreenPhotos } from "./photos";
import { Timeline } from "./Timeline";

type Urls = {
  thumb: (id: string) => string;
  full: (id: string) => string;
};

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
export function SharePage(props: PageProps) {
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
    <div
      className={`share ${mapOn ? "" : "nomap"}`}
      lang={data.language ?? undefined}
    >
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
