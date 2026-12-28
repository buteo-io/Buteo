import { PointerEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Media } from "../api";
import { fmtDateTime } from "../lib/time";
import { useUi } from "../ui";
import { Icon } from "./Icon";

/** A photo or video; `caption` overrides the viewer's `caption` for it. */
export type Shot = Pick<Media, "id" | "media_type"> &
  Partial<Media> & { caption?: string };

// Thumbnails shown in the filmstrip around the current photo.
const FILM = 15;

/** Full-screen photo/video viewer: ← / → buttons and keys, swipe, filmstrip,
 *  Esc closes; optional delete. */
export function Gallery({
  media,
  start,
  caption,
  url,
  thumb = url,
  onClose,
  onDelete,
}: {
  media: Shot[];
  start: number;
  caption?: string;
  url: (id: string) => string;
  thumb?: (id: string) => string;
  onClose: () => void;
  onDelete?: (m: Shot) => Promise<void>;
}) {
  const { t, i18n } = useTranslation();
  const { confirm, fail } = useUi();
  const [i, setI] = useState(start);
  const [dx, setDx] = useState(0);
  const x0 = useRef<number | null>(null);
  // While "Remove?" is open, Escape belongs to that sheet.
  const asking = useRef(false);
  const film = useRef<HTMLDivElement>(null);
  const n = media.length;
  const step = (d: number) => setI((x) => (x + d + n) % n);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (asking.current) return;
      if (e.key === "ArrowLeft") setI((x) => (x - 1 + n) % n);
      else if (e.key === "ArrowRight") setI((x) => (x + 1) % n);
      else if (e.key === "Escape") onClose();
      else return;
      // A sheet below must not close on the same Escape.
      e.stopPropagation();
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [n, onClose]);

  useEffect(() => {
    // Optional call: jsdom has no scrollIntoView.
    film.current
      ?.querySelector(".on")
      ?.scrollIntoView?.({ inline: "center", block: "nearest" });
  }, [i]);

  const m = media[i];
  if (!m) return null;
  const remove = async () => {
    if (!onDelete) return;
    asking.current = true;
    const ok = await confirm({
      title: t("gallery.deleteTitle"),
      yes: t("gallery.delete"),
      danger: true,
    }).finally(() => (asking.current = false));
    if (!ok) return;
    try {
      await onDelete(m);
      onClose();
    } catch (e: unknown) {
      fail(e);
    }
  };
  // Swipe: the photo follows the finger, then steps. Not from buttons or a
  // video, so their controls (the seek bar) keep working.
  const down = (e: PointerEvent) => {
    if (!(e.target as Element).closest("button, video")) x0.current = e.clientX;
  };
  const cancel = () => {
    x0.current = null;
    setDx(0);
  };
  const move = (e: PointerEvent) => {
    if (x0.current === null) return;
    // Released outside the stage: its pointerup never reached us.
    if (!e.buttons) cancel();
    else setDx(e.clientX - x0.current);
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    if (x0.current === null) return;
    const d = e.clientX - x0.current;
    cancel();
    if (n > 1 && Math.abs(d) > Math.min(80, e.currentTarget.clientWidth * 0.18))
      step(d < 0 ? 1 : -1);
  };
  const from = Math.max(0, Math.min(n - FILM, i - (FILM >> 1)));

  return (
    <div
      className="layer viewer open"
      role="dialog"
      aria-modal="true"
      aria-label={t("viewer.title")}
    >
      <div className="vh">
        <button
          className="round"
          onClick={onClose}
          aria-label={t("common.close")}
        >
          <Icon name="close" />
        </button>
        <div className="cap" aria-live="polite">
          <b>
            {i + 1} / {n}
          </b>
          {(m.caption ?? caption) && <span>{m.caption ?? caption}</span>}
          {m.taken_at && (
            <time dateTime={m.taken_at} title={t("gallery.captureTime")}>
              {fmtDateTime(m.taken_at, i18n.language)}
            </time>
          )}
        </div>
        {onDelete ? (
          <button
            className="round"
            onClick={remove}
            aria-label={t("gallery.delete")}
          >
            <Icon name="trash" />
          </button>
        ) : (
          <span className="round-spacer" />
        )}
      </div>
      <div
        className="img"
        data-testid="stage"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={cancel}
      >
        <div
          className="v-pic"
          style={dx ? { transform: `translateX(${dx}px)` } : undefined}
        >
          {m.media_type === "video" ? (
            <video key={m.id} src={url(m.id)} controls autoPlay playsInline />
          ) : (
            <img
              key={m.id}
              src={url(m.id)}
              alt={m.filename_original ?? ""}
              draggable={false}
            />
          )}
        </div>
        {n > 1 && (
          <>
            <button
              className="v-nav prev"
              onClick={() => step(-1)}
              aria-label={t("gallery.prev")}
            >
              <Icon name="back" />
            </button>
            <button
              className="v-nav next"
              onClick={() => step(1)}
              aria-label={t("gallery.next")}
            >
              <Icon name="chev" />
            </button>
          </>
        )}
      </div>
      {n > 1 && (
        <div className="v-film" ref={film}>
          {media.slice(from, from + FILM).map((x, k) => (
            <button
              key={x.id + (from + k)}
              className={from + k === i ? "on" : ""}
              aria-current={from + k === i}
              aria-label={t("viewer.photoN", { n: from + k + 1 })}
              onClick={() => setI(from + k)}
            >
              {x.media_type === "video" ? (
                <Icon name="play" />
              ) : (
                <img src={thumb(x.id)} alt="" />
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
