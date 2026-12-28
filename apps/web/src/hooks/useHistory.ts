import { useCallback, useMemo } from "react";
import { api, Position } from "../api";
import { useResource } from "./useResource";

/** A device's positions in [from, to], refetched whenever any of them changes
 *  (nothing loads while `deviceId` is null). The previous track stays until
 *  the next one is in. `onError` receives load failures. */
export function useHistory(
  deviceId: string | null,
  from: string,
  to: string,
  onError?: (msg: string) => void,
) {
  const { data, loading, reload, setData } = useResource(
    deviceId && `${deviceId}|${from}|${to}`,
    () => api.history(deviceId!, from, to),
    { initial: [] as Position[], onError, keep: true },
  );

  // Deletes one fix (e.g. a GPS outlier) and drops it from the shown track.
  // Takes the device explicitly. Throws to the caller.
  const remove = useCallback(
    async (devId: string, positionId: number) => {
      await api.deletePosition(devId, positionId);
      setData((pts) => pts.filter((p) => p.id !== positionId));
    },
    [setData],
  );

  return useMemo(
    () => ({ data, loading, reload, remove }),
    [data, loading, reload, remove],
  );
}
