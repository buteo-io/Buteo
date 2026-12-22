import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Modal } from "../components/Modal";
import { GalleryModal } from "./GalleryModal";
import { GeoTag, knownPhotos, readGeoTag } from "../utils/tripPhotos";

type Props = {
  tripId: string;
  tripName: string;
  files: File[];
  onClose: () => void;
  onUpload: (
    files: File[],
    onProgress: (n: number, m: number) => void,
  ) => Promise<void>;
};

const isVideo = (f: File) => f.type.startsWith("video/");
// shortcut: videos get no "no location" / "already uploaded" badge before upload;
// the server rejects or skips them. Upgrade if users upload many unlocated videos.

/** Preview picked photos and videos, flag the photos without GPS and the ones
 *  already uploaded, let the user drop or enlarge single files, upload on confirm.
 *  Videos go up unchecked: the browser cannot read their location, the server can. */
export function TripPhotosModal({
  tripId,
  tripName,
  files,
  onClose,
  onUpload,
}: Props) {
  const { t } = useTranslation();
  const [geos, setGeos] = useState<(GeoTag | null)[] | null>(null);
  const [known, setKnown] = useState<Set<File>>(new Set());
  const [urls, setUrls] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ n: number; m: number } | null>(
    null,
  );
  const [removed, setRemoved] = useState<Set<number>>(new Set());
  // Position in `kept` of the photo shown large, or null.
  const [viewing, setViewing] = useState<number | null>(null);

  useEffect(() => {
    const u = files.map((f) => URL.createObjectURL(f));
    setUrls(u);
    return () => u.forEach((x) => URL.revokeObjectURL(x));
  }, [files]);

  useEffect(() => {
    let live = true;
    void Promise.all(
      files.map((f) => (isVideo(f) ? null : readGeoTag(f))),
    ).then(async (g) => {
      if (!live) return;
      setGeos(g);
      // Upload may start before this answers: the server still skips duplicates.
      const k = await knownPhotos(
        tripId,
        files.flatMap((file, i) => {
          const geo = g[i];
          return geo ? [{ file, geo }] : [];
        }),
      );
      if (live) setKnown(k);
    });
    return () => {
      live = false;
    };
  }, [tripId, files]);

  const kept = files.flatMap((_, i) => (removed.has(i) ? [] : [i]));
  const ready = kept
    .map((i) => files[i])
    .filter((f, j) => isVideo(f) || (geos?.[kept[j]] && !known.has(f)));
  const noGeo = (i: number) => geos !== null && !geos[i] && !isVideo(files[i]);
  const missing = kept.filter(noGeo).length;

  const remove = (i: number) => {
    if (kept.length === 1) return onClose();
    setRemoved((r) => new Set(r).add(i));
  };

  return (
    <Modal
      open
      title={t("trips.photosTitle", { name: tripName })}
      // Escape while the large view is open closes only that view.
      onClose={busy || viewing !== null ? () => {} : onClose}
      width={520}
      footer={
        <>
          <button
            type="button"
            className="ghost"
            onClick={onClose}
            disabled={busy}
          >
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className="primary"
            disabled={!geos || busy || ready.length === 0}
            onClick={async () => {
              setBusy(true);
              try {
                await onUpload(ready, (n, m) => setProgress({ n, m }));
              } finally {
                setBusy(false);
                setProgress(null);
              }
            }}
          >
            {progress
              ? t("trips.uploadingPhotos", progress)
              : t("trips.uploadPhotos", { count: ready.length })}
          </button>
        </>
      }
    >
      {!geos && <div className="muted small">{t("trips.checkingPhotos")}</div>}
      {missing > 0 && (
        <div className="photo-warning" role="alert">
          <strong>{t("trips.photosNoLocation", { count: missing })}</strong>{" "}
          {t("trips.photoNoLocationHint")}
        </div>
      )}
      <ul className="photo-grid">
        {kept.map((i, pos) => {
          const f = files[i];
          const uploaded = known.has(f);
          return (
            <li
              key={i}
              className={noGeo(i) ? "no-geo" : uploaded ? "known" : undefined}
            >
              <button
                type="button"
                className="photo-view"
                onClick={() => setViewing(pos)}
                aria-label={t("trips.viewPhoto", { name: f.name })}
              >
                {/* HEIC only previews in Safari; alt shows the name elsewhere. */}
                {urls[i] &&
                  (isVideo(f) ? (
                    // #t: iOS Safari shows no first frame with preload="metadata" alone.
                    <video
                      src={`${urls[i]}#t=0.1`}
                      muted
                      playsInline
                      preload="metadata"
                    />
                  ) : (
                    <img src={urls[i]} alt={f.name} />
                  ))}
              </button>
              {noGeo(i) && (
                <span
                  className="photo-geo-badge"
                  role="img"
                  title={t("trips.photoMissingLocation")}
                  aria-label={t("trips.photoMissingLocation")}
                >
                  !
                </span>
              )}
              {uploaded && (
                <span
                  className="photo-geo-badge photo-known-badge"
                  role="img"
                  title={t("trips.photoAlreadyUploaded")}
                  aria-label={t("trips.photoAlreadyUploaded")}
                >
                  ✓
                </span>
              )}
              <button
                type="button"
                className="photo-remove"
                onClick={() => remove(i)}
                disabled={busy}
                aria-label={t("trips.removePhoto", { name: f.name })}
              >
                ×
              </button>
            </li>
          );
        })}
      </ul>
      {/* Portal: the modal backdrop's filter would trap a fixed overlay. */}
      {viewing !== null &&
        createPortal(
          <GalleryModal
            media={kept.map((i) => ({
              id: String(i),
              filename_original: files[i].name,
              media_type: isVideo(files[i]) ? "video" : "image",
            }))}
            initialIdx={viewing}
            getMediaUrl={(id) => urls[Number(id)]}
            onClose={() => setViewing(null)}
          />,
          document.body,
        )}
    </Modal>
  );
}
