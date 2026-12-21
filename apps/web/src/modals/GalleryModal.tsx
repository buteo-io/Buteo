import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, Media } from "../api";

type Props = {
  media: Pick<Media, "id" | "filename_original" | "media_type">[];
  initialIdx: number;
  getMediaUrl?: (id: string) => string;
  onClose: () => void;
};

export function GalleryModal({
  media,
  initialIdx,
  getMediaUrl = (id) => api.serveMedia(id),
  onClose,
}: Props) {
  const { t } = useTranslation();
  const [idx, setIdx] = useState(initialIdx);

  const prev = () => setIdx((i) => (i > 0 ? i - 1 : media.length - 1));
  const next = () => setIdx((i) => (i < media.length - 1 ? i + 1 : 0));

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") prev();
      else if (e.key === "ArrowRight") next();
      else if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [media.length, onClose]); // eslint-disable-line react-hooks/exhaustive-deps

  if (media.length === 0) return null;

  const curr = media[idx];
  const isVideo = curr.media_type === "video";

  return (
    <div className="gallery-overlay" onClick={onClose}>
      <button
        className="gallery-close"
        onClick={onClose}
        aria-label={t("common.close")}
      >
        ×
      </button>
      <div className="gallery-content" onClick={(e) => e.stopPropagation()}>
        {isVideo ? (
          <video src={getMediaUrl(curr.id)} controls autoPlay />
        ) : (
          <img src={getMediaUrl(curr.id)} alt={curr.filename_original} />
        )}
        <div className="gallery-info">
          <div className="gallery-filename">
            {curr.filename_original ||
              (curr as { entityName?: string }).entityName}
          </div>
          {media.length > 1 && (
            <div className="gallery-counter">
              {idx + 1} / {media.length}
            </div>
          )}
        </div>
        {media.length > 1 && (
          <>
            <button
              className="gallery-nav gallery-prev"
              onClick={(e) => {
                e.stopPropagation();
                prev();
              }}
              aria-label={t("gallery.prev")}
            >
              ‹
            </button>
            <button
              className="gallery-nav gallery-next"
              onClick={(e) => {
                e.stopPropagation();
                next();
              }}
              aria-label={t("gallery.next")}
            >
              ›
            </button>
          </>
        )}
      </div>
    </div>
  );
}
