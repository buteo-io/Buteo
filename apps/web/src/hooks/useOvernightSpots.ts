import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, OvernightSpot } from "../api";
import { errorMessage } from "../utils/format";

/** Overnight spots of one trip, refetched whenever `tripId` changes (empty
 *  while null). `onError` receives load failures; mutations throw. */
export function useOvernightSpots(
  tripId: string | null,
  onError?: (msg: string) => void,
) {
  const [data, setData] = useState<OvernightSpot[]>([]);
  const [error, setError] = useState<string | null>(null);
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onErrorRef.current = onError;
  });
  // Only the latest request may write, so a previous trip's late response
  // can't replace the current trip's spots.
  const req = useRef(0);

  const reload = useCallback(async () => {
    const reqId = ++req.current;
    if (!tripId) {
      setData([]);
      return;
    }
    try {
      const spots = await api.tripOvernightSpots(tripId);
      if (reqId !== req.current) return;
      setData(spots);
      setError(null);
    } catch (e: unknown) {
      if (reqId !== req.current) return;
      setError(errorMessage(e));
      onErrorRef.current?.(errorMessage(e));
    }
  }, [tripId]);

  useEffect(() => {
    // Don't show the previous trip's spots while the new ones load.
    setData([]);
    void reload();
  }, [reload]);

  const update = useCallback(
    async (id: string, body: { name: string; notes: string | null }) => {
      const updated = await api.updateOvernightSpot(id, body);
      void reload();
      return updated;
    },
    [reload],
  );

  // Server-side detection for any trip; the caller decides what to refresh.
  const detect = useCallback(
    (id: string) => api.detectTripOvernightSpots(id),
    [],
  );

  return useMemo(
    () => ({ data, error, reload, update, detect }),
    [data, error, reload, update, detect],
  );
}
