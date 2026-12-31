import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, Device, Position } from "../api";
import { fmtDateTime, isLive } from "../lib/time";
import { ApiNotReady } from "./ApiNotReady";
import { Sheet } from "./Sheet";

/** One fix in plain numbers: cells for a `.tele` grid. */
export function Telemetry({ fix }: { fix: Position }) {
  const { t, i18n } = useTranslation();
  return (
    <>
      <div className="wide">
        <b>{fmtDateTime(fix.time_id, i18n.language)}</b>
        <span>{t("position.timestamp")}</span>
      </div>
      <div className="wide">
        <b>
          {fix.lat.toFixed(5)}, {fix.lon.toFixed(5)}
        </b>
        <span>{t("position.coordinates")}</span>
      </div>
      <div>
        <b>{fix.speed != null ? `${fix.speed.toFixed(1)} km/h` : "—"}</b>
        <span>{t("position.speed")}</span>
      </div>
      <div>
        {/* GPS altitude is off by metres, so no decimals. */}
        <b>{fix.altitude != null ? `${Math.round(fix.altitude)} m` : "—"}</b>
        <span>{t("position.altitude")}</span>
      </div>
      <div>
        <b>{fix.satellites ?? "—"}</b>
        <span>{t("position.satellites")}</span>
      </div>
    </>
  );
}

export const POLL_LIVE_MS = 5000;

/** Last fix of a device in plain numbers: only in this secondary sheet. */
export function FixDetails({
  device,
  fix: known = null,
  close,
}: {
  device: Device;
  /** Shown until the sheet's own poll answers. */
  fix?: Position | null;
  close: () => void;
}) {
  const { t } = useTranslation();
  // Polls itself: open() renders this once, so props from the opener go stale.
  const [fix, setFix] = useState(known);
  useEffect(() => {
    let live = true;
    const tick = () =>
      api
        .latest(device.id)
        .then((p) => live && setFix(p))
        .catch(() => {});
    tick();
    const id = setInterval(tick, POLL_LIVE_MS);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [device.id]);
  return (
    <Sheet onClose={close}>
      <h2>{device.name}</h2>
      <p className="lead">{t("device.lastPosition")}</p>
      {fix ? (
        <div className="tele">
          <Telemetry fix={fix} />
          <div>
            <b>
              {isLive(fix.time_id) ? t("device.live") : t("device.offline")}
            </b>
            <span>{t("device.status")}</span>
          </div>
          <div className="wide">
            <b className="mono">{device.imei}</b>
            <span>{t("device.imei")}</span>
          </div>
        </div>
      ) : (
        <p className="muted">{t("device.noFix")}</p>
      )}
      <ApiNotReady>{t("device.battery")}</ApiNotReady>
    </Sheet>
  );
}
