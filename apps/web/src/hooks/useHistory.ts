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

  /** Resolves to the loaded positions, or undefined if skipped or failed. */
  const reload = useCallback(async () => {
    if (!deviceId) return undefined;
    setLoading(true);
    setError(null);
    try {
      const pts = await api.history(deviceId, from, to);
      setData(pts);
      return pts;
    } catch (e: unknown) {
      setError(errorMessage(e));
      onErrorRef.current?.(errorMessage(e));
      return undefined;
    } finally {
      setLoading(false);
    }
  }, [deviceId, from, to]);

  // Throws to the caller and leaves `loading` alone: the range picker's busy
  // state only reflects device history loads.
  const loadTrip = useCallback(async (tripId: string) => {
    const pts = await api.tripPositions(tripId);
    setData(pts);
    return pts;
  }, []);

  const clear = useCallback(() => setData([]), []);

  return useMemo(
    () => ({ data, loading, error, reload, loadTrip, clear }),
    [data, loading, error, reload, loadTrip, clear],
  );
}
