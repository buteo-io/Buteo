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
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onErrorRef.current = onError;
  });
  // Only the latest request may write, so a previous trip's late response
  // can't replace the current trip's spots.
  const req = useRef(0);

  const reload = useCallback(async () => {
    const id = ++req.current;
    if (!tripId) {
      setData([]);
      return;
    }
    setLoading(true);
    try {
      const spots = await api.tripOvernightSpots(tripId);
      if (id !== req.current) return;
      setData(spots);
      setError(null);
    } catch (e: unknown) {
      if (id !== req.current) return;
      setError(errorMessage(e));
      onErrorRef.current?.(errorMessage(e));
    } finally {
      if (id === req.current) setLoading(false);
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
    () => ({ data, loading, error, reload, update, detect }),
    [data, loading, error, reload, update, detect],
  );
}
