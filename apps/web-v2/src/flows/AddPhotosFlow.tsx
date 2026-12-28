// Add photos to a trip: pick → check (location, already uploaded) → review → upload → summary.
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useCurrentTrip, useData } from "../data";
import { Choice, Flow, Step } from "../components/Flow";
import { Icon } from "../components/Icon";
import { pickFiles } from "../components/bits";
import {
  GeoTag,
  knownPhotos,
  readGeoTag,
  TripPhotoSummary,
  uploadTripPhotos,
} from "../lib/tripPhotos";
import { navigate } from "../lib/router";
import { tripRange } from "../lib/time";

type Status = "ok" | "noloc" | "dup";
type D = {
  tripId: string;
  files: File[];
  status: Status[] | null;
  removed: number[];
  result: TripPhotoSummary | null;
  expanded: boolean;
};

const isVideo = (f: File) => f.type.startsWith("video/");

/** Files that will go up: not removed, with a location (videos unchecked), not already there. */
export function readyFiles(d: Pick<D, "files" | "status" | "removed">): File[] {
  return d.files.filter(
    (_, i) => !d.removed.includes(i) && d.status?.[i] === "ok",
  );
}

function Checking({ d, next }: { d: D; next: (p: Partial<D>) => void }) {
  const { t } = useTranslation();
  useEffect(() => {
    let live = true;
    void (async () => {
      const geos: (GeoTag | null)[] = await Promise.all(
        d.files.map((f) => (isVideo(f) ? null : readGeoTag(f))),
      );
      const known = await knownPhotos(
        d.tripId,
        d.files.flatMap((file, i) =>
          geos[i] ? [{ file, geo: geos[i]! }] : [],
        ),
      );
      const status = d.files.map((f, i): Status =>
        isVideo(f) ? "ok" : !geos[i] ? "noloc" : known.has(f) ? "dup" : "ok",
      );
      if (live) next({ status });
    })();
    return () => {
      live = false;
    };
    // Runs once per pick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d.files]);
  return (
    <>
      <div className="pbar indeterminate">
        <i />
      </div>
      <p className="muted">{t("photos.reading")}</p>
    </>
  );
}

function Uploading({ d, next }: { d: D; next: (p: Partial<D>) => void }) {
  const { t, i18n } = useTranslation();
  const { places, trips } = useData();
  const files = useMemo(() => readyFiles(d), [d]);
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    void uploadTripPhotos(
      d.tripId,
      files,
      i18n.language,
      (k) => live && setN(k),
    ).then(async (result) => {
      // trips too: the Trip summary carries the photo count.
      await Promise.all([places.reload(), trips.reload()]);
      if (live) next({ result });
    });
    return () => {
      live = false;
    };
    // Runs once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <>
      <div className="big-num mt">{n}</div>
      <p className="muted">{t("photos.ofN", { count: files.length })}</p>
      <div className="pbar">
        <i
          style={{ width: `${files.length ? (n / files.length) * 100 : 0}%` }}
        />
      </div>
      <p className="muted small">{t("photos.keepOpen")}</p>
    </>
  );
}

export function AddPhotosFlow({
  tripId,
  onClose,
}: {
  tripId?: string;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { trips } = useData();
  const current = useCurrentTrip();
  const name = (id: string) => trips.data.find((x) => x.id === id)?.name ?? "";
  const urls = useMemo(() => new Map<File, string>(), []);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);
  const url = (f: File) => {
    if (!urls.has(f)) urls.set(f, URL.createObjectURL(f));
    return urls.get(f)!;
  };

  const steps: Step<D>[] = [
    ({ d, next }) => ({
      skip: !!tripId || trips.data.length < 2,
      title: t("photos.whichTrip"),
      body: trips.data.map((x) => (
        <Choice
          key={x.id}
          on={d.tripId === x.id}
          onClick={() => next({ tripId: x.id })}
          title={x.name}
          small={tripRange(x, i18n.language) ?? t("trip.ongoing")}
          icon="trips"
        />
      )),
    }),
    ({ d, next }) => ({
      title: t("photos.choose"),
      noProgress: true,
      sub: t("photos.addingTo", { name: name(d.tripId) }),
      body: (
        <button
          className="pick-tile"
          onClick={async () => {
            const files = await pickFiles("image/*,video/*", true);
            if (files.length) next({ files, status: null, removed: [] });
          }}
        >
          <Icon name="photo" />
          <b>{t("photos.pick")}</b>
          <span className="muted small">{t("photos.pickSub")}</span>
        </button>
      ),
    }),
    ({ d, next }) => ({
      // Done once per pick, so "back" from the review returns to the picker.
      skip: !!d.status,
      title: t("photos.checking"),
      noProgress: true,
      body: <Checking d={d} next={next} />,
    }),
    ({ d, set }) => {
      const kept = d.files
        .map((f, i) => ({ f, i, s: d.status?.[i] ?? "ok" }))
        .filter((x) => !d.removed.includes(x.i));
      const count = (s: Status) => kept.filter((x) => x.s === s).length;
      const ready = readyFiles(d).length;
      return {
        title: t("photos.readyTitle"),
        noProgress: true,
        body: (
          <>
            <div className="summary">
              <div className="sum ok">
                <b>{count("ok")}</b>
                <span>{t("photos.ready")}</span>
              </div>
              <div className="sum warn">
                <b>{count("noloc")}</b>
                <span>
                  {t("photos.noLocation")}
                  <small>{t("photos.noLocationHint")}</small>
                </span>
              </div>
              <div className="sum dup">
                <b>{count("dup")}</b>
                <span>
                  {t("photos.already")}
                  <small>{t("photos.alreadyHint")}</small>
                </span>
              </div>
            </div>
            <button
              className="link"
              onClick={() => set({ expanded: !d.expanded })}
            >
              {d.expanded
                ? t("photos.hide")
                : t("photos.showAll", { count: kept.length })}{" "}
              <Icon name={d.expanded ? "back" : "down"} />
            </button>
            {d.expanded && (
              <div className="plist">
                {kept.map(({ f, i, s }) => (
                  <div key={i} className="prow">
                    {isVideo(f) ? (
                      <span className="thumb video-thumb" />
                    ) : (
                      <img className="thumb" src={url(f)} alt="" />
                    )}
                    <span className="grow">
                      {f.name}
                      <small>
                        {s === "noloc"
                          ? t("photos.noLocationOne")
                          : s === "dup"
                            ? t("photos.alreadyOne")
                            : t("photos.hasLocation")}
                      </small>
                    </span>
                    <span
                      className={`badge ${s === "ok" ? "green" : s === "noloc" ? "amber" : "grey"}`}
                    >
                      {t(`photos.badge.${s}`)}
                    </span>
                    <button
                      className="x"
                      onClick={() => set({ removed: [...d.removed, i] })}
                      aria-label={t("photos.remove", { name: f.name })}
                    >
                      <Icon name="close" />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <p className="muted small mt">{t("photos.defaultNameHint")}</p>
          </>
        ),
        cta: t("photos.addN", { count: ready }),
        disabled: ready === 0,
      };
    },
    ({ d, next }) => ({
      skip: !!d.result,
      title: t("photos.uploading"),
      noProgress: true,
      body: <Uploading d={d} next={next} />,
    }),
    ({ d }) => {
      const r = d.result;
      const added = r ? r.attached + r.created : 0;
      return {
        final: true,
        noProgress: true,
        body: (
          <>
            <div className="done-mark">
              <Icon name="check" />
            </div>
            <h1>{t("photos.added", { count: added })}</h1>
            {r && (
              <p className="sub">
                {t("photos.summary", {
                  name: name(d.tripId),
                  attached: r.attached,
                  created: r.created,
                  duplicate: r.duplicate,
                })}
              </p>
            )}
            {r?.failed.map((f) => (
              <p key={f.file} className="form-err">
                {f.file}: {f.reason}
              </p>
            ))}
          </>
        ),
        cta: t("photos.seeTrip"),
      };
    },
  ];

  return (
    <Flow
      steps={steps}
      initial={{
        tripId: tripId ?? current?.id ?? trips.data[0]?.id ?? "",
        files: [],
        status: null,
        removed: [],
        result: null,
        expanded: false,
      }}
      onClose={onClose}
      onDone={(d) => navigate(`/trips/${d.tripId}`)}
    />
  );
}
