import { useData } from "../data";

/** Photos of a trip known without extra requests: its Places' media. */
export function useTripMedia(tripId: string) {
  const { places } = useData();
  return places.data
    .filter((p) => p.trip_ids.includes(tripId))
    .flatMap((p) => p.media ?? []);
}
