import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { ColorMode } from "./Map";
import { MapGearIcon } from "./MapGearIcon";

type Props = {
  visible: boolean;
  colorMode: ColorMode;
  setColorMode: (mode: ColorMode) => void;
};

const LEGENDS: Partial<
  Record<ColorMode, { title: string; stops: [string, string][] }>
> = {
  speed: {
    title: "map.speedUnit",
    stops: [
      ["#1e3a8a", "0"],
      ["#1d4ed8", "<30"],
      ["#0891b2", "<60"],
      ["#16a34a", "<90"],
      ["#ca8a04", "<120"],
      ["#dc2626", "120+"],
    ],
  },
  altitude: {
    title: "map.altitudeUnit",
    stops: [
      ["#0284c7", "<100"],
      ["#16a34a", "<300"],
      ["#ca8a04", "<700"],
      ["#ea580c", "<1200"],
      ["#dc2626", "<1800"],
      ["#78716c", "1800+"],
    ],
  },
  weekday: {
    title: "map.dayOfWeek",
    stops: [
      ["#e63946", "Mon"],
      ["#457b9d", "Tue"],
      ["#2a9d8f", "Wed"],
      ["#e9c46a", "Thu"],
      ["#9b5de5", "Fri"],
      ["#d62828", "Sat"],
      ["#1d3557", "Sun"],
    ],
  },
};

/** Track color-mode menu (gear button) plus the matching legend. */
export function TrackColorControls({
  visible,
  colorMode,
  setColorMode,
}: Props) {
  const { t } = useTranslation();
  // Kept while hidden, so the menu reopens as the user left it.
  const [open, setOpen] = useState(false);
  if (!visible) return null;
  const legend = LEGENDS[colorMode];
  return (
    <>
      <div className="map-settings-container">
        <button
          type="button"
          className={`map-settings-btn ${open ? "active" : ""}`}
          onClick={() => setOpen((prev) => !prev)}
          aria-label="Map Settings"
        >
          <MapGearIcon />
        </button>
        {open && (
          <div className="map-settings-dropdown">
            <div className="map-settings-dropdown-header">
              {t("map.colorBy")}
            </div>
            <div className="map-settings-dropdown-list">
              {(["none", "speed", "altitude", "weekday"] as ColorMode[]).map(
                (id) => (
                  <button
                    key={id}
                    type="button"
                    className={`map-settings-dropdown-item ${colorMode === id ? "active" : ""}`}
                    onClick={() => {
                      setColorMode(id);
                      setOpen(false);
                    }}
                  >
                    {t(`map.${id}`)}
                  </button>
                ),
              )}
            </div>
          </div>
        )}
      </div>
      {legend && <Legend title={t(legend.title)} stops={legend.stops} />}
    </>
  );
}

function Legend({
  title,
  stops,
}: {
  title: string;
  stops: [string, string][];
}) {
  return (
    <div className="legend">
      <span className="legend-title">{title}</span>
      {stops.map(([color, label]) => (
        <div key={label} className="legend-row">
          <i style={{ background: color }} />
          <span>{label}</span>
        </div>
      ))}
    </div>
  );
}
