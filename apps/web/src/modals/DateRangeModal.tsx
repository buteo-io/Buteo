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
      <div className="range">
        <div
          className="presets"
          style={{
            display: "flex",
            gap: "8px",
            marginBottom: "12px",
            flexWrap: "wrap",
          }}
        >
          {getRangePresets(t).map((preset) => (
            <button
              key={preset.label}
              type="button"
              className="chip"
              style={{
                padding: "4px 10px",
                fontSize: "12px",
                borderRadius: "999px",
              }}
              onClick={() => setRange(preset.calc())}
            >
              {preset.label}
            </button>
          ))}
        </div>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "8px",
            marginBottom: "16px",
          }}
        >
          <label style={{ fontWeight: 600, fontSize: "13px" }}>
            {t("devices.from")}
          </label>
          <input
            type="datetime-local"
            value={range.from}
            onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))}
            style={{
              width: "100%",
              padding: "8px",
              borderRadius: "6px",
              border: "1px solid var(--line)",
              background: "var(--bg-1)",
              color: "var(--text)",
            }}
          />
          <label style={{ fontWeight: 600, fontSize: "13px" }}>
            {t("devices.to")}
          </label>
          <input
            type="datetime-local"
            value={range.to}
            onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))}
            style={{
              width: "100%",
              padding: "8px",
              borderRadius: "6px",
              border: "1px solid var(--line)",
              background: "var(--bg-1)",
              color: "var(--text)",
            }}
          />
        </div>
        <button
          className="primary"
          onClick={onApply}
          disabled={busy}
          style={{
            width: "100%",
            padding: "10px",
            borderRadius: "6px",
            fontWeight: 600,
          }}
        >
          {busy ? t("common.loading") : t("devices.apply")}
        </button>
        <p
          className="muted small"
          style={{ marginTop: "12px", fontSize: "11px", lineHeight: "1.4" }}
        >
          Analytics + exports cap at {MAX_ANALYTICS_POINTS.toLocaleString()}{" "}
          positions per request. Pick a smaller window if you hit the limit.
        </p>
      </div>
    </Modal>
  );
}
