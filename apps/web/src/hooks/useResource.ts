import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage } from "../lib/format";

type Options<T> = {
  /** Data before the first load, and after `key` changes unless `keep`. */
  initial: T;
  onError?: (msg: string) => void;
  /** Keep the previous key's data while the new key loads, or while the key
   *  is null (default: reset to `initial`). */
  keep?: boolean;
};

/** Loads `fetcher()` whenever `key` changes (compared with Object.is; null
 *  loads nothing). Only the latest request writes, so an older response never
 *  overwrites a newer one. Load failures go to `onError`; `reload` never throws.
 *  `setData` lets mutations update the data locally. */
export function useResource<T>(
  key: unknown,
  fetcher: () => Promise<T>,
  { initial, onError, keep = false }: Options<T>,
) {
  const [empty] = useState(() => initial);
  const [data, setData] = useState<T>(empty);
  const [loading, setLoading] = useState(false);
  // The key whose request last finished: until it matches `key`, we are loading,
  // even on the first render after a key change (before the effect runs).
  const [settled, setSettled] = useState<{ key: unknown } | null>(null);
  const latest = useRef({ key, fetcher, onError });
  useEffect(() => {
    latest.current = { key, fetcher, onError };
  });
  const req = useRef(0);

  const reload = useCallback(async () => {
    const reqId = ++req.current;
    const { key, fetcher } = latest.current;
    if (key === null) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const next = await fetcher();
      if (reqId === req.current) setData(next);
    } catch (e: unknown) {
      if (reqId === req.current) latest.current.onError?.(errorMessage(e));
    } finally {
      if (reqId === req.current) {
        setLoading(false);
        setSettled({ key });
      }
    }
  }, []);

  useEffect(() => {
    if (!keep) setData(empty);
    void reload();
    // `keep` is a fixed per-call-site choice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, reload]);

  const unsettled = key !== null && !(settled && Object.is(settled.key, key));
  return { data, loading: loading || unsettled, reload, setData };
}
