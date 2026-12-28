import { useUi } from "../ui";
import { useOvernightSpots } from "./useOvernightSpots";

/** One Overnight spot; the API lists them per trip only. */
export function useSpot(tripId: string, id: string) {
  const { fail } = useUi();
  const spots = useOvernightSpots(tripId, fail);
  return { spots, spot: spots.data.find((s) => s.id === id) };
}
