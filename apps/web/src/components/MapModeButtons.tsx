import { useTranslation } from "react-i18next";
import type { Position } from "../api";

type Props = {
  active: "live" | "history" | "trip";
  latest: Position | null;
  onLive: () => void;
  onHistory: () => void;
  onTrips: () => void;
};

const STALE_MS = 2 * 60 * 60 * 1000;

/** Live / History / Trip segment switch on the map. */
export function MapModeButtons({
  active,
  latest,
  onLive,
  onHistory,
  onTrips,
}: Props) {
  const { t } = useTranslation();
  const stale =
    latest && Date.now() - new Date(latest.time_id).getTime() > STALE_MS;
  return (
    <div className="map-mode-buttons">
      <button
        type="button"
        className={`map-mode-btn live ${active === "live" ? "active" : ""}`}
        onClick={onLive}
      >
        <span
          className="dot"
          style={
            stale
              ? {
                  background: "var(--bad)",
                  boxShadow: "0 0 0 0 rgba(239,68,68,0.6)",
                  animationName: "pulse-red",
                }
              : undefined
          }
        />
        {t("devices.live")}
      </button>
      <button
        type="button"
        className={`map-mode-btn historic ${active === "history" ? "active" : ""}`}
        onClick={onHistory}
      >
        {t("devices.history")}
      </button>
      <button
        type="button"
        className={`map-mode-btn historic ${active === "trip" ? "active" : ""}`}
        onClick={onTrips}
      >
        {t("trip.title")}
      </button>
    </div>
  );
}
