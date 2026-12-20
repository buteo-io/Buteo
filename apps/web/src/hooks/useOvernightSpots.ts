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

  const reload = useCallback(async () => {
    if (!tripId) {
      setData([]);
      return;
    }
    setLoading(true);
    try {
      setData(await api.tripOvernightSpots(tripId));
      setError(null);
    } catch (e: unknown) {
      setError(errorMessage(e));
      onErrorRef.current?.(errorMessage(e));
    } finally {
      setLoading(false);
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
