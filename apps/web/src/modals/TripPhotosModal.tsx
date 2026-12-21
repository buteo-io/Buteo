import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Modal } from "../components/Modal";
import { GalleryModal } from "./GalleryModal";
import { GeoPhoto, GeoTag, readGeoTag } from "../utils/tripPhotos";

type Props = {
  tripName: string;
  files: File[];
  onClose: () => void;
  onUpload: (photos: GeoPhoto[]) => Promise<void>;
};

/** Preview picked photos, flag the ones without GPS, let the user drop or
 *  enlarge single photos, upload on confirm. */
export function TripPhotosModal({ tripName, files, onClose, onUpload }: Props) {
  const { t } = useTranslation();
  const [geos, setGeos] = useState<(GeoTag | null)[] | null>(null);
  const [urls, setUrls] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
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
    void Promise.all(files.map(readGeoTag)).then((g) => live && setGeos(g));
    return () => {
      live = false;
    };
  }, [files]);

  const kept = files.flatMap((_, i) => (removed.has(i) ? [] : [i]));
  const ready = kept.flatMap((i) => {
    const geo = geos?.[i];
    return geo ? [{ file: files[i], geo }] : [];
  });
  const missing = geos ? kept.length - ready.length : 0;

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
                await onUpload(ready);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy
              ? t("trips.uploadingPhotos")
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
          const noGeo = geos !== null && !geos[i];
          return (
            <li key={i} className={noGeo ? "no-geo" : undefined}>
              <button
                type="button"
                className="photo-view"
                onClick={() => setViewing(pos)}
                aria-label={t("trips.viewPhoto", { name: f.name })}
              >
                {/* HEIC only previews in Safari; alt shows the name elsewhere. */}
                {urls[i] && <img src={urls[i]} alt={f.name} />}
              </button>
              {noGeo && (
                <span
                  className="photo-geo-badge"
                  title={t("trips.photoMissingLocation")}
                  aria-label={t("trips.photoMissingLocation")}
                >
                  !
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
              media_type: "image",
              mime_type: files[i].type,
              size_bytes: files[i].size,
              created_at: "",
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
