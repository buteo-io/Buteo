import { useCallback, useEffect, useMemo, useState } from "react";
import { api, Position } from "../api";
import { useData } from "../data";
import { buildDays } from "../lib/days";
import { useUi } from "../ui";
import { useOvernightSpots } from "./useOvernightSpots";

/** A trip's track, re-detected Overnight spots and linked Places. */
export function useTripDetail(tripId: string | null) {
  const { places, trips } = useData();
  const { fail } = useUi();
  const trip = trips.data.find((x) => x.id === tripId) ?? null;
  // Unknown ids (a stale deep link) load nothing: the page says "not found".
  const spots = useOvernightSpots(trip ? tripId : null, fail);
  const [positions, setPositions] = useState<Position[] | null>(null);
  const span = trip ? `${trip.started_at}|${trip.ended_at}` : "";

  useEffect(() => {
    if (!tripId || !span) return;
    let live = true;
    setPositions(null);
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
    api
      .tripPositions(tripId)
      .then((p) => live && setPositions(p))
      .catch((e) => {
        if (!live) return;
        setPositions([]);
        fail(e);
      });
    return () => {
      live = false;
    };
    // `spots.reload` changes with tripId only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripId, span, fail]);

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
  const dropPosition = useCallback(
    (pid: number) => setPositions((ps) => ps && ps.filter((p) => p.id !== pid)),
    [],
  );
  return { trip, positions, spots, places: linked, days, dropPosition };
}
