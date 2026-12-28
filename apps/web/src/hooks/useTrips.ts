import { useCallback, useMemo, useRef } from "react";
import { api, Trip, TripStats } from "../api";
import { useResource } from "./useResource";

type TripBody = Omit<Trip, "id">;

/** The user's trips plus per-trip stats. Loads on mount; every mutation
 *  refetches in the background. `onError` receives load failures (mutations
 *  throw to the caller instead). */
export function useTrips(onError?: (msg: string) => void) {
  const list = useResource("trips", api.trips, {
    initial: [] as Trip[],
    onError,
  });
  const { data, reload } = list;
  // Stats reload after every trips load (each yields a new array); the old
  // ones stay shown meanwhile. Stats refreshed by refreshStats while a load
  // is in flight win over the load's.
  const fresh = useRef<Record<string, TripStats>>({});
  const {
    data: stats,
    loading: statsLoading,
    setData: setStats,
  } = useResource(
    data,
    async () => {
      fresh.current = {};
      // Stats are best effort: a trip whose stats fail is simply left out.
      const results = await Promise.all(
        data.map((t) =>
          api
            .tripStats(t.id)
            .then((s) => [t.id, s] as const)
            .catch(() => null),
        ),
      );
      const next: Record<string, TripStats> = {};
      for (const r of results) if (r) next[r[0]] = r[1];
      return { ...next, ...fresh.current };
    },
    { initial: {} as Record<string, TripStats>, keep: true },
  );

  const loading = list.loading || statsLoading;

  // Refetches one trip's stats, e.g. after overnight detection saved spots.
  const refreshStats = useCallback(
    async (id: string) => {
      const s = await api.tripStats(id);
      fresh.current[id] = s;
      setStats((prev) => ({ ...prev, [id]: s }));
    },
    [setStats],
  );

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
      reload,
      refreshStats,
      create,
      update,
      remove,
      end,
    }),
    [data, stats, loading, reload, refreshStats, create, update, remove, end],
  );
}
