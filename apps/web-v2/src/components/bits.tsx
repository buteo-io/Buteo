// Small shared building blocks of the Calm design.
import { createContext, ReactNode, useContext } from "react";
import { useTranslation } from "react-i18next";
import { api, Media } from "../api";
import { useData } from "../data";
import { back, navigate } from "../lib/router";
import { photoDate, shotCaption } from "../lib/photos";
import { useUi } from "../ui";
import { Gallery, Shot } from "./Gallery";
import { Icon, IconName } from "./Icon";

export function MenuRow({
  icon,
  title,
  sub,
  onClick,
  danger,
}: {
  icon: IconName;
  title: ReactNode;
  sub?: ReactNode;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button className={`menu-row ${danger ? "danger" : ""}`} onClick={onClick}>
      <i>
        <Icon name={icon} />
      </i>
      <span>
        <b>{title}</b>
        {sub && <span>{sub}</span>}
      </span>
    </button>
  );
}

export function BackButton({
  glass,
  to = "/",
}: {
  glass?: boolean;
  to?: string;
}) {
  const { t } = useTranslation();
  return (
    <button
      className={`round ${glass ? "glass" : ""}`}
      onClick={() => back(to)}
      aria-label={t("common.back")}
    >
      <Icon name="back" />
    </button>
  );
}

export function AvatarButton() {
  const { t } = useTranslation();
  const { me } = useData();
  return (
    <button
      className="avatar"
      onClick={() => navigate("/me")}
      aria-label={t("me.title")}
    >
      {me.email[0]?.toUpperCase()}
    </button>
  );
}

/** Photo count tile; the only way into the Trip's photos. */
export function PhotosTile({
  tripId,
  count,
}: {
  tripId: string;
  count?: number | null;
}) {
  const { t } = useTranslation();
  return (
    <button onClick={() => navigate(`/trips/${tripId}/photos`)}>
      <b>{count ?? "–"}</b>
      <span>{t("trip.photosLabel")} ›</span>
    </button>
  );
}

/** Header of a sub screen: back on the left, optional action on the right. */
export function SubHeader({
  to,
  children,
}: {
  to?: string;
  children?: ReactNode;
}) {
  return (
    <header className="top sub">
      <BackButton to={to} />
      {children}
    </header>
  );
}

// All photos of the screen, in order, for the viewer; null: each strip alone.
const ScreenShots = createContext<Shot[] | null>(null);

/** Strips inside open the viewer over `shots` (every photo on the screen)
 *  instead of only their own photos. */
export function ScreenPhotos({
  shots,
  children,
}: {
  shots: Shot[];
  children: ReactNode;
}) {
  return <ScreenShots.Provider value={shots}>{children}</ScreenShots.Provider>;
}

/** One photo/video thumbnail. */
function Thumb({
  m,
  thumb,
  full,
}: {
  m: Pick<Media, "id" | "media_type">;
  thumb: (id: string) => string;
  full: (id: string) => string;
}) {
  return m.media_type === "video" ? (
    <video src={full(m.id)} muted preload="metadata" />
  ) : (
    <img src={thumb(m.id)} alt="" loading="lazy" />
  );
}

/** Horizontal strip of photo/video thumbnails, the last of `max` showing
 *  "+N" for the rest; a tap opens the viewer on all of them (or on the
 *  screen's photos inside ScreenPhotos). */
export function PhotoStrip({
  media,
  caption,
  onDelete,
  max = 8,
  thumb = api.serveMediaThumb,
  full = api.serveMedia,
}: {
  media: Media[] | Pick<Media, "id" | "media_type">[];
  caption?: string;
  onDelete?: (m: Media) => Promise<void>;
  max?: number;
  thumb?: (id: string) => string;
  full?: (id: string) => string;
}) {
  const { t, i18n } = useTranslation();
  const { open } = useUi();
  const screenShots = useContext(ScreenShots);
  if (!media.length) return null;
  const shown = media.slice(0, max);
  const rest = media.length - shown.length;
  const show = (i: number) => {
    // Own photos: "name · date" (shared ones carry no dates).
    const dated = (ms: Shot[]) =>
      ms.map((m) =>
        caption && m.created_at
          ? {
              ...m,
              caption: shotCaption(
                caption,
                null,
                photoDate(m as Media),
                t,
                i18n.language,
              ),
            }
          : m,
      );
    const at = screenShots?.findIndex((s) => s.id === media[i].id) ?? -1;
    open((close) => (
      <Gallery
        media={at < 0 ? dated(media) : screenShots!}
        start={at < 0 ? i : at}
        caption={caption}
        url={full}
        thumb={thumb}
        onClose={close}
        onDelete={onDelete as ((m: Shot) => Promise<void>) | undefined}
      />
    ));
  };
  return (
    <div className="strip">
      {shown.map((m, i) => {
        const more = i === shown.length - 1 && rest > 0;
        return (
          <button
            key={m.id}
            className={`ph ${more ? "more" : ""}`}
            onClick={() => show(i)}
            aria-label={
              more ? t("viewer.more", { name: caption, n: rest }) : caption
            }
          >
            <Thumb m={m} thumb={thumb} full={full} />
            {more && <em>+{rest}</em>}
          </button>
        );
      })}
    </div>
  );
}

/** Every photo of a group in a grid; `onOpen(i)` gets the tapped index. */
export function PhotoGrid({
  media,
  label,
  onOpen,
}: {
  media: Media[];
  label: string;
  onOpen: (i: number) => void;
}) {
  return (
    <div className="photo-grid">
      {media.map((m, i) => (
        <button
          key={m.id}
          className="ph"
          onClick={() => onOpen(i)}
          aria-label={label}
        >
          <Thumb m={m} thumb={api.serveMediaThumb} full={api.serveMedia} />
        </button>
      ))}
    </div>
  );
}

/** A trip's cover: its chosen photo, else the first of `media` (its Places'
 *  photos, the ones every screen has), else the ridge. */
export function CoverPhoto({
  trip,
  media,
}: {
  trip: { cover_media_id?: string | null };
  media: Pick<Media, "id" | "media_type">[];
}) {
  const id =
    trip.cover_media_id ?? media.find((m) => m.media_type === "image")?.id;
  if (!id) return <Ridge />;
  return (
    <img
      className="hero-img"
      src={api.serveMedia(id)}
      alt=""
      // A deleted cover photo: show the plain gradient.
      onError={(e) => (e.currentTarget.hidden = true)}
    />
  );
}

/** "Mountains behind" decoration on covers. */
export function Ridge() {
  return (
    <svg
      className="ridge"
      viewBox="0 0 400 200"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path
        d="M0 200 L0 120 L60 70 L110 110 L170 40 L230 100 L280 60 L340 115 L400 80 L400 200Z"
        fill="#fff"
      />
    </svg>
  );
}

/** Pick files with the system picker, e.g. to add photos. */
export function pickFiles(accept: string, multiple: boolean): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.multiple = multiple;
    input.onchange = () => resolve(Array.from(input.files ?? []));
    input.click();
  });
}
