import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ShareLink } from "../api";
import { errorMessage } from "../utils/format";

/** Share links of the current user. Loads on mount; `onError` receives load
 *  failures (mutations throw to the caller instead). */
export function useShareLinks(onError?: (msg: string) => void) {
  const [data, setData] = useState<ShareLink[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onErrorRef.current = onError;
  });

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api.shareLinks());
      setError(null);
    } catch (e: unknown) {
      setError(errorMessage(e));
      onErrorRef.current?.(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  // Rotating issues a new token (shown once), so return the secret to the caller.
  const rotate = useCallback(
    async (id: string) => {
      const rotated = await api.rotateShareLink(id);
      void reload();
      return rotated;
    },
    [reload],
  );

  return useMemo(
    () => ({ data, loading, error, reload, rotate }),
    [data, loading, error, reload, rotate],
  );
}
