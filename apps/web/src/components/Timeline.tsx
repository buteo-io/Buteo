// A Trip's day-by-day timeline, for the owner's trip page and Share links.
import { Fragment, ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { Device, Media, OvernightSpot, Place, Position, Trip } from "../api";
import { Day } from "../lib/days";
import { around, spotArea } from "../lib/geo";
import { catLook } from "../lib/look";
import { navigate } from "../lib/router";
import { ago, fmtDay } from "../lib/time";
import { Icon } from "./Icon";
import { MapView } from "./MapView";
import { PhotoStrip } from "./photos";

function Row({
  dot,
  dotColor,
  title,
  sub,
  onClick,
  cls = "",
  controls,
  expanded,
}: {
  dot: ReactNode;
  dotColor?: string;
  title: string;
  sub?: string;
  onClick?: () => void;
  cls?: string;
  /** Id of the step map this row opens. */
  controls?: string;
  expanded?: boolean;
}) {
  const inner = (
    <>
      <span className="dot" style={{ background: dotColor }}>
        {dot}
      </span>
      <span className="txt">
        <b>{title}</b>
        {sub && <span>{sub}</span>}
      </span>
      {onClick && (
        <span className="go">
          <Icon name={controls ? "down" : "chev"} />
        </span>
      )}
    </>
  );
  return onClick ? (
    <button
      className={`ti ${cls} ${expanded ? "open" : ""}`}
      onClick={onClick}
      aria-controls={controls}
      aria-expanded={controls ? !!expanded : undefined}
    >
      {inner}
    </button>
  ) : (
    <div className={`ti ${cls}`}>{inner}</div>
  );
}

type ShownMedia = Pick<Media, "id" | "media_type">;
type ShownPlace = Pick<
  Place,
  "id" | "name" | "notes" | "lon" | "lat" | "place_category"
> & { media?: ShownMedia[] };
type ShownSpot = Pick<
  OvernightSpot,
  "id" | "name" | "lon" | "lat" | "nights_count"
> & { media?: ShownMedia[] };

/** A Trip's days. Tapping a drive, Place or Overnight spot opens that day's
 *  section of the track on a map right below the row, one at a time.
 *  `owner` adds what only the owner may see or do: the device, "Here now",
 *  exact Overnight spots and the buttons under the map; others see an
 *  Overnight spot as a rough area of `areaMeters`. */
export function Timeline({
  trip,
  days,
  positions,
  device,
  owner = false,
  areaMeters = 0,
  thumb,
  full,
}: {
  trip: Pick<Trip, "id" | "ended_at">;
  days: Day<ShownPlace, ShownSpot>[];
  /** The whole track, drawn grey under the day's section. */
  positions: Position[];
  device?: Device;
  owner?: boolean;
  areaMeters?: number;
  /** Photo URLs, if not the owner's. */
  thumb?: (id: string) => string;
  full?: (id: string) => string;
}) {
  const { t, i18n } = useTranslation();
  const [openKey, setOpenKey] = useState<string | null>(null);
  const lastN = days[days.length - 1]?.n;
  let prev = 0;

  /** A row that opens a step map, plus the map below it. */
  const step = (
    key: string,
    day: Day<ShownPlace, ShownSpot>,
    row: Omit<Parameters<typeof Row>[0], "onClick" | "controls" | "expanded">,
    { place, spot }: { place?: ShownPlace; spot?: ShownSpot } = {},
  ) => {
    const id = `stepmap-${key}`;
    const open = openKey === key;
    const pin = place ?? spot;
    const openPlace = () => navigate(`/places/${place!.id}`);
    const openSpot = () => navigate(`/trips/${trip.id}/spots/${spot!.id}`);
    return (
      <>
        <Row
          {...row}
          controls={id}
          expanded={open}
          onClick={() => setOpenKey(open ? null : key)}
        />
        <StepMap id={id} open={open}>
          <MapView
            inline
            className="sm-map"
            positions={positions}
            highlight={day.track}
            places={place ? [place] : undefined}
            spots={owner && spot ? [spot] : undefined}
            areas={!owner && spot ? [spotArea(spot, areaMeters)] : undefined}
            fit={pin && open ? around(pin, day.track) : day.track}
            fitKey={key}
            onPlace={owner ? openPlace : undefined}
            onSpot={owner ? openSpot : undefined}
          />
          {owner && (
            <div className="sm-acts">
              <button
                className="btn sm soft"
                onClick={() =>
                  navigate(`/map?back=1&trip=${trip.id}&day=${day.n}`)
                }
              >
                <Icon name="map" /> {t("stepmap.fullScreen")}
              </button>
              {place && (
                <button className="btn sm soft" onClick={openPlace}>
                  <Icon name="pin" /> {t("stepmap.openPlace")}
                </button>
              )}
              {spot && (
                <button className="btn sm soft" onClick={openSpot}>
                  <Icon name="moon" /> {t("stepmap.openSpot")}
                </button>
              )}
            </div>
          )}
        </StepMap>
      </>
    );
  };

  return (
    <>
      {days.map((day) => {
        const gap =
          prev && day.n - prev > 1 ? (
            <div className="gap-row">
              {day.n - prev === 2
                ? t("trip.gapOne", { n: prev + 1 })
                : t("trip.gapMany", { a: prev + 1, b: day.n - 1 })}
            </div>
          ) : null;
        prev = day.n;
        return (
          <div key={day.n}>
            {gap}
            <section className="day">
              <div className="day-h">
                <b>{t("trip.dayN", { n: day.n })}</b>
                <span>{fmtDay(day.date, i18n.language)}</span>
              </div>
              {day.n === 1 && (
                <Row
                  dot={<Icon name="flag" />}
                  title={t("trip.setOff")}
                  sub={
                    device
                      ? t("trip.withDevice", { name: device.name })
                      : undefined
                  }
                />
              )}
              {day.km >= 0.5 &&
                step(`drive-${day.n}`, day, {
                  dot: <Icon name="van" />,
                  title: t("trip.travelled", { km: Math.round(day.km) }),
                  sub: t("trip.onTheRoad", {
                    h: Math.max(1, Math.round(day.movingS / 3600)),
                  }),
                })}
              {day.places.map((p) => {
                const look = catLook(p.place_category);
                return (
                  <Fragment key={p.id}>
                    {step(
                      `place-${day.n}-${p.id}`,
                      day,
                      {
                        cls: "place",
                        dot: look.icon,
                        dotColor: look.color,
                        title: p.name,
                        sub: `${t(`places.categories.${p.place_category}`)}${p.notes ? ` · ${p.notes}` : ""}`,
                      },
                      { place: p },
                    )}
                    <Photos
                      media={p.media}
                      caption={p.name}
                      thumb={thumb}
                      full={full}
                    />
                  </Fragment>
                );
              })}
              {day.spots.map((s) => (
                <Fragment key={s.id}>
                  {step(
                    `spot-${day.n}-${s.id}`,
                    day,
                    {
                      cls: "night",
                      dot: <Icon name="moon" />,
                      title: t("trip.sleptHere", { count: s.nights_count }),
                      sub: s.name,
                    },
                    { spot: s },
                  )}
                  <Photos
                    media={s.media}
                    caption={s.name}
                    thumb={thumb}
                    full={full}
                  />
                </Fragment>
              ))}
              {owner && !trip.ended_at && day.n === lastN && (
                <Row
                  cls="now"
                  dot={<Icon name="locate" />}
                  title={t("trip.hereNow")}
                  sub={
                    device?.last_seen_at
                      ? ago(device.last_seen_at, i18n.language)
                      : undefined
                  }
                  onClick={() => navigate(`/map?back=1&trip=${trip.id}`)}
                />
              )}
            </section>
          </div>
        );
      })}
      {trip.ended_at && (
        <div className="end-row">
          <Icon name="flag" />{" "}
          {t("trip.homeAgain", { date: fmtDay(trip.ended_at, i18n.language) })}
        </div>
      )}
    </>
  );
}

const reducedMotion = () =>
  matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Folds open under its row; the map inside lives only while it shows. */
function StepMap({
  id,
  open,
  children,
}: {
  id: string;
  open: boolean;
  children: ReactNode;
}) {
  const [mounted, setMounted] = useState(open);
  // Mount with the open class; unmount once the fold has closed.
  if (open && !mounted) setMounted(true);
  if (!open && mounted && reducedMotion()) setMounted(false);
  return (
    <div
      id={id}
      className={`stepmap ${open ? "open" : ""}`}
      onTransitionEnd={(e) =>
        e.target === e.currentTarget && !open && setMounted(false)
      }
    >
      <div>{mounted && children}</div>
    </div>
  );
}

/** A Place's or Overnight spot's photos, right under its row. */
function Photos({
  media,
  ...strip
}: {
  media?: ShownMedia[];
  caption: string;
  thumb?: (id: string) => string;
  full?: (id: string) => string;
}) {
  if (!media?.length) return null;
  return (
    <div className="strip-indent">
      <PhotoStrip media={media} {...strip} />
    </div>
  );
}
