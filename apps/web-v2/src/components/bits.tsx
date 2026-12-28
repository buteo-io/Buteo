// Small shared building blocks of the Calm design.
import { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { api, Media } from "../api";
import { useData } from "../data";
import { back, navigate } from "../lib/router";
import { useUi } from "../ui";
import { Gallery } from "./Gallery";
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

/** Horizontal strip of photo/video thumbnails; a tap opens the viewer. */
export function PhotoStrip({
  media,
  caption,
  onDelete,
  thumb = api.serveMediaThumb,
  full = api.serveMedia,
}: {
  media: Media[] | Pick<Media, "id" | "media_type">[];
  caption?: string;
  onDelete?: (m: Media) => Promise<void>;
  thumb?: (id: string) => string;
  full?: (id: string) => string;
}) {
  const { open } = useUi();
  if (!media.length) return null;
  const show = (i: number) =>
    open((close) => (
      <Gallery
        media={media}
        start={i}
        caption={caption}
        url={full}
        onClose={close}
        onDelete={
          onDelete as
            ((m: Pick<Media, "id" | "media_type">) => Promise<void>) | undefined
        }
      />
    ));
  return (
    <div className="strip">
      {media.map((m, i) => (
        <button
          key={m.id}
          className="ph"
          onClick={() => show(i)}
          aria-label={caption}
        >
          {m.media_type === "video" ? (
            <video src={full(m.id)} muted preload="metadata" />
          ) : (
            <img src={thumb(m.id)} alt="" loading="lazy" />
          )}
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
