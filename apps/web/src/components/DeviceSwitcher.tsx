import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { Device } from "../api";

type Props = {
  device: Device | null;
  devices: Device[];
  onPick: (device: Device) => void;
};

/** Current-device badge on the map with a dropdown to switch devices. */
export function DeviceSwitcher({ device, devices, onPick }: Props) {
  const { t } = useTranslation();
  // Kept while the badge is hidden (no device), as before the extraction.
  const [open, setOpen] = useState(false);
  if (!device) return null;
  return (
    <>
      <button
        type="button"
        className="map-device-badge"
        onClick={() => setOpen((prev) => !prev)}
      >
        {device.name}
        <span className="dropdown-arrow">▼</span>
      </button>
      {open && (
        <>
          <div className="dropdown-backdrop" onClick={() => setOpen(false)} />
          <div className="map-device-dropdown">
            <div className="map-device-dropdown-subtitle">
              {t("devices.availableDevices")}
            </div>
            <div className="map-device-dropdown-list">
              {devices.length > 0 ? (
                devices.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    className={`map-device-dropdown-item ${device?.id === d.id ? "active" : ""}`}
                    onClick={() => {
                      onPick(d);
                      setOpen(false);
                    }}
                  >
                    <span className="name">{d.name}</span>
                    <span className="imei">{d.imei}</span>
                  </button>
                ))
              ) : (
                <div
                  className="empty"
                  style={{
                    textAlign: "center",
                    padding: "12px 0",
                    fontSize: "12px",
                  }}
                >
                  {t("devices.noDevices")}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </>
  );
}
