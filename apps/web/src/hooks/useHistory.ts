import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, Position } from "../api";
import { errorMessage } from "../utils/format";

/** Track shown in history mode: either a device's positions in [from, to]
 *  (`reload`) or a trip's positions (`loadTrip`). Does not fetch on its own;
 *  the caller decides when. `onError` receives `reload` failures. */
export function useHistory(
  deviceId: string | null,
  from: string,
  to: string,
  onError?: (msg: string) => void,
) {
  const [data, setData] = useState<Position[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onErrorRef.current = onError;
  });
  // Bumped by every load and clear; a response only lands if still latest
  // (device switches and trip opens can overlap).
  const req = useRef(0);

  /** Resolves to the loaded positions, or undefined if skipped or failed. */
  const reload = useCallback(async () => {
    if (!deviceId) return undefined;
    const reqId = ++req.current;
    setLoading(true);
    setError(null);
    try {
      const pts = await api.history(deviceId, from, to);
      if (reqId !== req.current) return undefined;
      setData(pts);
      return pts;
    } catch (e: unknown) {
      if (reqId !== req.current) return undefined;
      setError(errorMessage(e));
      onErrorRef.current?.(errorMessage(e));
      return undefined;
    } finally {
      if (reqId === req.current) setLoading(false);
    }
  }, [deviceId, from, to]);

  // Throws to the caller. Never sets `loading` (the range picker's busy state
  // only reflects device history loads) but ends a device load it supersedes.
  // Resolves undefined if a newer load or clear superseded it.
  const loadTrip = useCallback(async (tripId: string) => {
    const reqId = ++req.current;
    setLoading(false);
    const pts = await api.tripPositions(tripId);
    if (reqId !== req.current) return undefined;
    setData(pts);
    return pts;
  }, []);

  const clear = useCallback(() => {
    req.current++;
    setLoading(false);
    setData([]);
  }, []);

  // Deletes one fix (e.g. a GPS outlier) and drops it from the shown track.
  // Takes the device explicitly: an opened trip may belong to another device.
  // Throws to the caller.
  const remove = useCallback(async (devId: string, positionId: number) => {
    await api.deletePosition(devId, positionId);
    setData((pts) => pts.filter((p) => p.id !== positionId));
  }, []);

  return useMemo(
    () => ({ data, loading, error, reload, loadTrip, clear, remove }),
    [data, loading, error, reload, loadTrip, clear, remove],
  );
}
