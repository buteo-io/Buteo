// Map geometry shared by the timeline and the Share link page.

/** Points that frame `pts` with `c` in the middle, so a step's Place or
 *  Overnight spot never sits at the map's edge. */
export function around(
  c: { lon: number; lat: number },
  pts: { lon: number; lat: number }[],
) {
  // A loop, not Math.max(...): dense days exceed the argument limit.
  let dLat = 0;
  let dLon = 0;
  for (const p of pts) {
    dLat = Math.max(dLat, Math.abs(p.lat - c.lat));
    dLon = Math.max(dLon, Math.abs(p.lon - c.lon));
  }
  if (!dLat && !dLon) return [c];
  return [
    { lon: c.lon - dLon, lat: Math.max(-90, c.lat - dLat) },
    { lon: c.lon + dLon, lat: Math.min(90, c.lat + dLat) },
  ];
}

/** An Overnight spot as others see it: a rough area, never a pin; a radius
 *  of at least 300 m even on an unblurred Share link. */
export const spotArea = (s: { lon: number; lat: number }, meters: number) => ({
  lon: s.lon,
  lat: s.lat,
  meters: Math.max(meters, 300),
});
