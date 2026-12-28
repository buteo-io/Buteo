import { useCallback, useEffect, useMemo } from "react";
import { api, Position } from "../api";
import { useData } from "../data";
import { buildDays } from "../lib/days";
import { useUi } from "../ui";
import { useOvernightSpots } from "./useOvernightSpots";
import { useResource } from "./useResource";

/** A trip's track, re-detected Overnight spots and linked Places. */
export function useTripDetail(tripId: string | null) {
  const { places, trips } = useData();
  const { fail } = useUi();
  const trip = trips.data.find((x) => x.id === tripId) ?? null;
  // Unknown ids (a stale deep link) load nothing: the page says "not found".
  const spots = useOvernightSpots(trip ? tripId : null, fail);
  const span = trip ? `${trip.started_at}|${trip.ended_at}` : "";
  // null while loading; a failed load shows an empty track.
  const track = useResource(
    tripId && span ? `${tripId}|${span}` : null,
    () => api.tripPositions(tripId!),
    {
      initial: null as Position[] | null,
      onError: (msg) => {
        track.setData([]);
        fail(msg);
      },
    },
  );
  const positions = track.data;

  useEffect(() => {
    if (!tripId || !span) return;
    let live = true;
    // Refresh the trip's Overnight spots whenever it is opened.
    api
      .detectTripOvernightSpots(tripId)
      .then((d) => {
        if (live && d.status === "updated") {
          void spots.reload();
          void trips.reload(); // the Trip summary's nights
        }
      })
      .catch(() => {});
    return () => {
      live = false;
    };
    // `spots.reload` and `trips.reload` never change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripId, span]);

  const linked = useMemo(
    () => places.data.filter((p) => tripId && p.trip_ids.includes(tripId)),
    [places.data, tripId],
  );
  const days = useMemo(
    () =>
      trip && positions
        ? buildDays({
            positions,
            spots: spots.data,
            places: linked,
            startedAt: trip.started_at,
            endedAt: trip.ended_at,
            now: new Date().toISOString(),
          })
        : [],
    [trip, positions, spots.data, linked],
  );
  const { setData: setPositions } = track;
  const dropPosition = useCallback(
    (pid: number) => setPositions((ps) => ps && ps.filter((p) => p.id !== pid)),
    [setPositions],
  );
  return { trip, positions, spots, places: linked, days, dropPosition };
}
