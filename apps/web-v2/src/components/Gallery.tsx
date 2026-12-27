import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Media } from "../api";
import { fmtDateTime } from "../lib/time";
import { useUi } from "../ui";
import { Icon } from "./Icon";

type Item = Pick<Media, "id" | "media_type"> & Partial<Media>;

/** Full-screen photo/video viewer with prev/next; optional delete. */
export function Gallery({
  media,
  start,
  caption,
  url,
  onClose,
  onDelete,
}: {
  media: Item[];
  start: number;
  caption?: string;
  url: (id: string) => string;
  onClose: () => void;
  onDelete?: (m: Item) => Promise<void>;
}) {
  const { t, i18n } = useTranslation();
  const { confirm, fail } = useUi();
  const [i, setI] = useState(start);
  const n = media.length;
  const prev = () => setI((x) => (x - 1 + n) % n);
  const next = () => setI((x) => (x + 1) % n);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") setI((x) => (x - 1 + n) % n);
      else if (e.key === "ArrowRight") setI((x) => (x + 1) % n);
      else if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [n, onClose]);

  const m = media[i];
  if (!m) return null;
  const remove = async () => {
    if (!onDelete) return;
    const ok = await confirm({
      title: t("gallery.deleteTitle"),
      yes: t("gallery.delete"),
      danger: true,
    });
    if (!ok) return;
    try {
      await onDelete(m);
      onClose();
    } catch (e: unknown) {
      fail(e);
    }
  };
  return (
    <div className="layer viewer open" role="dialog" aria-modal="true">
      <div className="vh">
        <button
          className="round"
          onClick={onClose}
          aria-label={t("common.close")}
        >
          <Icon name="close" />
        </button>
        <b>
          {i + 1} / {n}
        </b>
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
      <div className="img">
        {m.media_type === "video" ? (
          <video key={m.id} src={url(m.id)} controls autoPlay playsInline />
        ) : (
          <img src={url(m.id)} alt={m.filename_original ?? ""} />
        )}
      </div>
      <div className="vf">
        <button
          className="round"
          onClick={prev}
          aria-label={t("gallery.prev")}
          disabled={n < 2}
        >
          <Icon name="back" />
        </button>
        <div className="cap">
          <b>{caption}</b>
          {m.filename_original && (
            <div className="tiny dim">{m.filename_original}</div>
          )}
          {m.taken_at && (
            <time
              className="tiny dim"
              dateTime={m.taken_at}
              title={t("gallery.captureTime")}
            >
              {fmtDateTime(m.taken_at, i18n.language)}
            </time>
          )}
        </div>
        <button
          className="round"
          onClick={next}
          aria-label={t("gallery.next")}
          disabled={n < 2}
        >
          <Icon name="chev" />
        </button>
      </div>
    </div>
  );
}
