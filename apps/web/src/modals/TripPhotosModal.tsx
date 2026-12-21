import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Modal } from "../components/Modal";
import { GeoPhoto, GeoTag, readGeoTag } from "../utils/tripPhotos";

type Props = {
  tripName: string;
  files: File[];
  onClose: () => void;
  onUpload: (photos: GeoPhoto[]) => Promise<void>;
};

/** Preview picked photos, flag the ones without GPS, upload on confirm. */
export function TripPhotosModal({ tripName, files, onClose, onUpload }: Props) {
  const { t } = useTranslation();
  const [geos, setGeos] = useState<(GeoTag | null)[] | null>(null);
  const [urls, setUrls] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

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

  const ready = files.flatMap((file, i) => {
    const geo = geos?.[i];
    return geo ? [{ file, geo }] : [];
  });
  const missing = geos ? files.length - ready.length : 0;

  return (
    <Modal
      open
      title={t("trips.photosTitle", { name: tripName })}
      onClose={busy ? () => {} : onClose}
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
        {files.map((f, i) => {
          const noGeo = geos !== null && !geos[i];
          return (
            <li key={i} className={noGeo ? "no-geo" : undefined}>
              {/* HEIC only previews in Safari; alt shows the name elsewhere. */}
              {urls[i] && <img src={urls[i]} alt={f.name} />}
              {noGeo && (
                <span
                  className="photo-geo-badge"
                  title={t("trips.photoMissingLocation")}
                  aria-label={t("trips.photoMissingLocation")}
                >
                  !
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}
