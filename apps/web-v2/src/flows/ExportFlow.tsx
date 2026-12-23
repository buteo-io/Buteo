// Export GPX: a trip (with or without details) or any date range of a device.
import { useTranslation } from "react-i18next";
import { api } from "../api";
import { useData } from "../data";
import { Choice, Flow, Step } from "../components/Flow";
import { Icon } from "../components/Icon";
import { presets, tripRange } from "../lib/time";

type D = { what: string; from: string; to: string; meta: boolean };

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 100);
}

export function ExportFlow({
  tripId,
  onClose,
}: {
  tripId?: string;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { trips, device } = useData();
  const last7 = presets.last7();

  const steps: Step<D>[] = [
    ({ d, next }) => ({
      skip: !!tripId,
      title: t("export.what"),
      body: (
        <>
          {trips.data.map((x) => (
            <Choice
              key={x.id}
              on={d.what === x.id}
              onClick={() => next({ what: x.id })}
              title={x.name}
              small={tripRange(x, i18n.language) ?? t("trip.ongoing")}
              icon="trips"
            />
          ))}
          <Choice
            on={d.what === "range"}
            onClick={() => next({ what: "range" })}
            title={t("export.range")}
            small={
              device ? t("export.rangeSub", { name: device.name }) : undefined
            }
            icon="calendar"
          />
        </>
      ),
    }),
    ({ d, set }) => ({
      skip: d.what !== "range",
      title: t("export.which"),
      body: (
        <div className="two">
          <label className="field">
            <span>{t("tripEdit.from")}</span>
            <input
              className="inp"
              type="datetime-local"
              value={d.from}
              onChange={(e) => set({ from: e.target.value })}
            />
          </label>
          <label className="field">
            <span>{t("tripEdit.to")}</span>
            <input
              className="inp"
              type="datetime-local"
              value={d.to}
              onChange={(e) => set({ to: e.target.value })}
            />
          </label>
        </div>
      ),
      cta: t("flow.continue"),
      disabled: !device || !d.from || !d.to || d.to <= d.from,
    }),
    ({ d, next }) => ({
      // The device export has no metadata switch: it always includes details.
      skip: d.what === "range",
      title: t("export.details"),
      sub: t("export.detailsSub"),
      body: (
        <>
          <Choice
            rec
            on={d.meta}
            onClick={() => next({ meta: true })}
            title={t("export.withDetails")}
            small={t("export.withDetailsSub")}
            icon="info"
          />
          <Choice
            on={!d.meta}
            onClick={() => next({ meta: false })}
            title={t("export.justLine")}
            small={t("export.justLineSub")}
            icon="map"
          />
        </>
      ),
    }),
    ({ d }) => ({
      final: true,
      body: (
        <>
          <div className="done-mark">
            <Icon name="download" />
          </div>
          <h1>{t("export.ready")}</h1>
          <div className="urlbox">
            <Icon name="map" />
            <span>
              {d.what === "range"
                ? device?.name
                : trips.data.find((x) => x.id === d.what)?.name}
              .gpx
            </span>
          </div>
        </>
      ),
      cta: t("export.download"),
      onNext: async () => {
        if (d.what === "range") {
          if (!device) return false;
          download(
            await api.exportDeviceGpx(
              device.id,
              new Date(d.from).toISOString(),
              new Date(d.to).toISOString(),
            ),
            `${device.name}_export.gpx`,
          );
        } else {
          const trip = trips.data.find((x) => x.id === d.what);
          download(
            await api.exportTripGpx(d.what, d.meta),
            `${trip?.name ?? "trip"}_export.gpx`,
          );
        }
      },
    }),
  ];

  return (
    <Flow
      steps={steps}
      initial={{
        what: tripId ?? trips.data[0]?.id ?? "range",
        from: last7.from,
        to: last7.to,
        meta: true,
      }}
      onClose={onClose}
    />
  );
}
