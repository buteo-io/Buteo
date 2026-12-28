import type { ShareLinkBody } from "../api";

/** A new Share link's fields: a day's delay, about 2 km blur, active, and
 *  every Place and Overnight spot of the Trip (the API stores explicit ids). */
export const defaultBody = (
  tripId: string,
  places: { id: string }[],
  spots: { id: string }[],
): ShareLinkBody => ({
  trip_id: tripId,
  name: "",
  description: null,
  share_started_at: null,
  share_ended_at: null,
  delay_hours: 24,
  blur_meters: 2000,
  is_active: true,
  include_all: true,
  language: null,
  place_ids: places.map((p) => p.id),
  overnight_spot_ids: spots.map((s) => s.id),
});
