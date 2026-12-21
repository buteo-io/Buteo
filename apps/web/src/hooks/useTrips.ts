import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, Trip, TripStats } from "../api";
import { errorMessage } from "../utils/format";

type TripBody = Omit<Trip, "id">;

/** The user's trips plus per-trip stats. Loads on mount; every mutation
 *  refetches in the background. `onError` receives load failures (mutations
 *  throw to the caller instead). */
export function useTrips(onError?: (msg: string) => void) {
  const [data, setData] = useState<Trip[]>([]);
  const [stats, setStats] = useState<Record<string, TripStats>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onErrorRef.current = onError;
  });
  // Only the latest reload writes; ids refreshed by refreshStats while it is
  // in flight keep their fresher stats.
  const req = useRef(0);
  const refreshed = useRef(new Set<string>());

  const reload = useCallback(async () => {
    const reqId = ++req.current;
    refreshed.current.clear();
    setLoading(true);
    try {
      const ts = await api.trips();
      if (reqId !== req.current) return;
      setData(ts);
      // Stats are best effort: a trip whose stats fail is simply left out.
      const results = await Promise.all(
        ts.map((t) =>
          api
            .tripStats(t.id)
            .then((s) => [t.id, s] as const)
            .catch(() => null),
        ),
      );
      if (reqId !== req.current) return;
      const next: Record<string, TripStats> = {};
      for (const r of results) if (r) next[r[0]] = r[1];
      setStats((prev) => {
        for (const t of refreshed.current) if (t in prev) next[t] = prev[t];
        return next;
      });
      setError(null);
    } catch (e: unknown) {
      if (reqId !== req.current) return;
      setError(errorMessage(e));
      onErrorRef.current?.(errorMessage(e));
    } finally {
      if (reqId === req.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  // Refetches one trip's stats, e.g. after overnight detection saved spots.
  const refreshStats = useCallback(async (id: string) => {
    const s = await api.tripStats(id);
    refreshed.current.add(id);
    setStats((prev) => ({ ...prev, [id]: s }));
  }, []);

  const create = useCallback(
    async (body: TripBody) => {
      const created = await api.createTrip(body);
      void reload();
      return created;
    },
    [reload],
  );

  const update = useCallback(
    async (id: string, body: TripBody) => {
      const updated = await api.updateTrip(id, body);
      void reload();
      return updated;
    },
    [reload],
  );

  const remove = useCallback(
    async (id: string) => {
      await api.deleteTrip(id);
      void reload();
    },
    [reload],
  );

  const end = useCallback(
    async (id: string) => {
      const ended = await api.endTrip(id);
      void reload();
      return ended;
    },
    [reload],
  );

  return useMemo(
    () => ({
      data,
      stats,
      loading,
      error,
      reload,
      refreshStats,
      create,
      update,
      remove,
      end,
    }),
    [
      data,
      stats,
      loading,
      error,
      reload,
      refreshStats,
      create,
      update,
      remove,
      end,
    ],
  );
}
