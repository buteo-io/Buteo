import { useCallback, useMemo } from "react";
import { api, OvernightSpot } from "../api";
import { useResource } from "./useResource";

/** Overnight spots of one trip, refetched whenever `tripId` changes (empty
 *  while null or loading). `onError` receives load failures; mutations throw. */
export function useOvernightSpots(
  tripId: string | null,
  onError?: (msg: string) => void,
) {
  const { data, loading, reload } = useResource(
    tripId,
    () => api.tripOvernightSpots(tripId!),
    { initial: [] as OvernightSpot[], onError },
  );

  const update = useCallback(
    async (id: string, body: { name: string; notes: string | null }) => {
      const updated = await api.updateOvernightSpot(id, body);
      void reload();
      return updated;
    },
    [reload],
  );

  return useMemo(
    () => ({ data, loading, reload, update }),
    [data, loading, reload, update],
  );
}

/** Overnight spots of every trip, in one request. Loads each time `enabled`
 *  turns on; the last result stays meanwhile. */
export function useAllOvernightSpots(
  onError?: (msg: string) => void,
  enabled = true,
) {
  return useResource(enabled ? "all" : null, api.overnightSpots, {
    initial: [] as OvernightSpot[],
    onError,
    keep: true,
  }).data;
}
