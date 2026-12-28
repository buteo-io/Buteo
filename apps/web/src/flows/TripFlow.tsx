// "Start trip" (from now, ongoing) and "Add a past trip" (pick dates).
import { useTranslation } from "react-i18next";
import { useData } from "../data";
import { useUi } from "../ui";
import { Choice, Flow, Step } from "../components/Flow";
import { navigate } from "../lib/router";
import { ago, fmtShort, isLive, presets, Range } from "../lib/time";

type D = {
  name: string;
  when: "lastWeekend" | "lastMonth" | "custom";
  from: string;
  to: string;
  deviceId: string;
};
const SUGGESTIONS = ["weekend", "summer", "family"] as const;

export function TripFlow({
  mode,
  range,
  onClose,
}: {
  mode: "start" | "past";
  range?: Range;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { trips, devices, device } = useData();
  const { toast } = useUi();
  const start = mode === "start";
  const lw = presets.lastWeekend();
  const lm = presets.lastMonth();
  const rangeOf = (d: D): Range =>
    d.when === "custom"
      ? { from: d.from, to: d.to }
      : d.when === "lastWeekend"
        ? lw
        : lm;
  const fmtRange = (r: Range) =>
    `${fmtShort(r.from, i18n.language)} – ${fmtShort(r.to, i18n.language)}`;
  const devName = (id: string) => devices.find((x) => x.id === id)?.name ?? "";

  const steps: Step<D>[] = [
    ({ d, set }) => {
      return {
        title: start ? t("tripFlow.startTitle") : t("tripFlow.pastTitle"),
        sub: start ? t("tripFlow.startSub") : t("tripFlow.pastSub"),
        body: (
          <>
            <label className="field">
              <span>{t("tripFlow.nameIt")}</span>
              <input
                className="inp xl"
                autoFocus
                value={d.name}
                placeholder={t("tripFlow.namePh")}
                onChange={(e) => set({ name: e.target.value })}
              />
            </label>
            <div className="chips">
              {SUGGESTIONS.map((k) => (
                <button
                  key={k}
                  className="chip"
                  onClick={() => set({ name: t(`tripFlow.suggest.${k}`) })}
                >
                  {t(`tripFlow.suggest.${k}`)}
                </button>
              ))}
            </div>
          </>
        ),
        cta: t("flow.continue"),
        disabled: !d.name.trim(),
      };
    },
    ({ d, next }) => ({
      skip: start || !!range,
      title: t("tripFlow.when"),
      body: (
        <>
          <Choice
            on={d.when === "lastWeekend"}
            onClick={() => next({ when: "lastWeekend" })}
            title={t("range.lastWeekend")}
            small={fmtRange(lw)}
            icon="calendar"
          />
          <Choice
            on={d.when === "lastMonth"}
            onClick={() => next({ when: "lastMonth" })}
            title={t("range.lastMonth")}
            small={fmtRange(lm)}
            icon="calendar"
          />
          <Choice
            on={d.when === "custom"}
            onClick={() => next({ when: "custom" })}
            title={t("tripFlow.pickDates")}
            icon="edit"
          />
        </>
      ),
    }),
    ({ d, set }) => ({
      skip: start || d.when !== "custom",
      title: t("tripFlow.pickDates"),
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
      disabled: !d.from || !d.to || d.to <= d.from,
    }),
    ({ d, next }) => ({
      skip: devices.length < 2,
      title: t("tripFlow.whatRecords"),
      sub: t("tripFlow.whatRecordsSub"),
      body: devices.map((dv) => (
        <Choice
          key={dv.id}
          on={d.deviceId === dv.id}
          onClick={() => next({ deviceId: dv.id })}
          title={dv.name}
          small={`${isLive(dv.last_seen_at) ? t("device.live") : t("device.lastSeen")}${dv.last_seen_at ? ` · ${ago(dv.last_seen_at, i18n.language)}` : ""}`}
          icon="tracker"
        />
      )),
    }),
    ({ d }) => {
      const running = trips.data.find(
        (x) => !x.ended_at && x.device_id === d.deviceId,
      );
      return {
        title: start ? t("tripFlow.ready") : t("tripFlow.createQ"),
        sub:
          start && running
            ? t("tripFlow.endsRunning", { name: running.name })
            : undefined,
        body: (
          <div className="noteblock big">
            <b>{d.name}</b>
            <br />
            <span className="muted">
              {start ? t("tripFlow.fromNow") : fmtRange(rangeOf(d))} ·{" "}
              {devName(d.deviceId)}
            </span>
          </div>
        ),
        cta: start ? t("tripFlow.startNow") : t("tripFlow.create"),
        disabled: !d.deviceId,
        onNext: async () => {
          const r = rangeOf(d);
          // One ongoing trip per device: the running one ends first.
          if (start && running) await trips.end(running.id);
          const created = await trips.create({
            device_id: d.deviceId,
            name: d.name.trim(),
            description: null,
            started_at: start
              ? new Date().toISOString()
              : new Date(r.from).toISOString(),
            ended_at: start ? null : new Date(r.to).toISOString(),
          });
          toast(start ? t("tripFlow.started") : t("tripFlow.created"));
          onClose();
          navigate(`/trips/${created.id}`);
          return false;
        },
      };
    },
  ];

  return (
    <Flow<D>
      steps={steps}
      initial={{
        name: "",
        when: range ? "custom" : "lastWeekend",
        from: range?.from ?? lw.from,
        to: range?.to ?? lw.to,
        deviceId: device?.id ?? devices[0]?.id ?? "",
      }}
      onClose={onClose}
    />
  );
}
