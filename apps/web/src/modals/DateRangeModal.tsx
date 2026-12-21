import { useTranslation } from "react-i18next";
import { MAX_ANALYTICS_POINTS } from "../api";
import { Modal } from "../components/Modal";
import { useDateRange } from "../contexts/DateRangeContext";
import { getRangePresets } from "../utils/time";

type Props = {
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onApply: () => void;
};

/** Picks the history time range (presets or from/to) and applies it. */
export function DateRangeModal({ open, busy, onClose, onApply }: Props) {
  const { t } = useTranslation();
  const { range, setRange } = useDateRange();
  return (
    <Modal
      open={open}
      title={t("devices.history")}
      onClose={onClose}
      width={360}
    >
      <div className="range date-range">
        <div className="presets">
          {getRangePresets(t).map((preset) => (
            <button
              key={preset.label}
              type="button"
              className="chip"
              onClick={() => setRange(preset.calc())}
            >
              {preset.label}
            </button>
          ))}
        </div>
        <div className="date-range-fields">
          <label>{t("devices.from")}</label>
          <input
            type="datetime-local"
            value={range.from}
            onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))}
          />
          <label>{t("devices.to")}</label>
          <input
            type="datetime-local"
            value={range.to}
            onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))}
          />
        </div>
        <button className="primary" onClick={onApply} disabled={busy}>
          {busy ? t("common.loading") : t("devices.apply")}
        </button>
        <p className="muted small date-range-note">
          Analytics + exports cap at {MAX_ANALYTICS_POINTS.toLocaleString()}{" "}
          positions per request. Pick a smaller window if you hit the limit.
        </p>
      </div>
    </Modal>
  );
}
