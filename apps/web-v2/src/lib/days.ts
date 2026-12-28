// Days of a Trip, derived in the browser from the track and Overnight spots.
// A day runs from 04:00 to 04:00 local time, so an evening drive that ends
// after midnight and the night that follows stay on the evening's day: days
// split at the nights, not at midnight.

import type { OvernightSpot, Place, Position } from "../api";

export type Day = {
  /** 1 = the day the trip started. */
  n: number;
  /** Local midnight of the day. */
  date: Date;
  km: number;
  movingS: number;
  /** The day's section of the track. */
  track: Position[];
  places: Place[];
  spots: OvernightSpot[];
};

type Input = {
  positions: Position[];
  spots: OvernightSpot[];
  places: Place[];
  startedAt: string;
  endedAt: string | null;
  now: string;
};

const DAY_START_H = 4;
// Like the server's mileage: longer gaps aren't travel, faster jumps are GPS glitches.
const MAX_GAP_S = 3600;
const MAX_KMH = 250;
const MOVING_KMH = 5;
// A track point this close to an Overnight spot counts as arriving there.
const ARRIVAL_M = 300;

export function haversineKm(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/** Local midnight of the day `iso` belongs to. */
export function dayOf(iso: string): Date {
  const d = new Date(iso);
  d.setHours(d.getHours() - DAY_START_H);
  d.setHours(0, 0, 0, 0);
  return d;
}

/** Local midnight of the trip's start date: Day 1 is the date the trip page
 *  shows as its start, even when it started before 04:00. */
export function startDay(startedAt: string): Date {
  const d = new Date(startedAt);
  d.setHours(0, 0, 0, 0);
  return d;
}

/** Which day of the trip `iso` is on, 1 = the start date. */
export function dayNumber(startedAt: string, iso: string): number {
  const ms = dayOf(iso).getTime() - startDay(startedAt).getTime();
  // Round: DST days are 23 or 25 hours long.
  return Math.max(1, Math.round(ms / 864e5) + 1);
}

type Segment = { km: number; s: number; valid: boolean };

function segment(a: Position, b: Position): Segment {
  const km = haversineKm(a, b);
  const s = (Date.parse(b.time_id) - Date.parse(a.time_id)) / 1000;
  const valid = s > 0 && s <= MAX_GAP_S && km / (s / 3600) <= MAX_KMH;
  return { km, s, valid };
}

/** Distance and moving time along a track, without gaps and GPS jumps. */
export function trackStats(positions: Position[]): {
  km: number;
  movingS: number;
} {
  let km = 0;
  let movingS = 0;
  for (let i = 1; i < positions.length; i++) {
    const seg = segment(positions[i - 1], positions[i]);
    if (!seg.valid) continue;
    km += seg.km;
    if (seg.km / (seg.s / 3600) >= MOVING_KMH) movingS += seg.s;
  }
  return { km, movingS };
}

export function buildDays({
  positions,
  spots,
  places,
  startedAt,
  endedAt,
  now,
}: Input): Day[] {
  const byN = new Map<number, Day>();
  const day = (iso: string): Day => {
    const n = dayNumber(startedAt, iso);
    let d = byN.get(n);
    if (!d) {
      const date = startDay(startedAt);
      date.setDate(date.getDate() + n - 1);
      d = { n, date, km: 0, movingS: 0, track: [], places: [], spots: [] };
      byN.set(n, d);
    }
    return d;
  };

  day(startedAt);
  if (!endedAt) day(now);
  positions.forEach((p, i) => {
    const d = day(p.time_id);
    // From the previous day's last point: the drive that begins the day.
    if (!d.track.length && i > 0) d.track.push(positions[i - 1]);
    d.track.push(p);
    if (i === 0) return;
    const seg = segment(positions[i - 1], p);
    if (!seg.valid) return;
    d.km += seg.km;
    if (seg.km / (seg.s / 3600) >= MOVING_KMH) d.movingS += seg.s;
  });

  // last_stay_at ends the last stay there: walk back through the points near
  // the spot to its arrival, so passing by earlier in the trip doesn't count.
  const near = (p: Position, s: OvernightSpot) =>
    haversineKm(p, s) * 1000 <= ARRIVAL_M;
  for (const s of spots) {
    const end = Date.parse(s.last_stay_at);
    let i = positions.length - 1;
    while (
      i >= 0 &&
      !(Date.parse(positions[i].time_id) <= end && near(positions[i], s))
    )
      i--;
    while (i > 0 && near(positions[i - 1], s)) i--;
    day(i >= 0 ? positions[i].time_id : s.last_stay_at).spots.push(s);
  }

  // When the track passed each Place: orders a day's Places as visited.
  const passed = new Map<Place, string>();
  for (const pl of places) {
    // Only the order matters here, so a flat squared distance is enough
    // (haversine for every Place × point is slow on long trips).
    const k = Math.cos((pl.lat * Math.PI) / 180) ** 2;
    let best: Position | undefined;
    let bestD = Infinity;
    for (const p of positions) {
      const d = (p.lat - pl.lat) ** 2 + k * (p.lon - pl.lon) ** 2;
      if (d < bestD) [best, bestD] = [p, d];
    }
    const time = best?.time_id ?? startedAt;
    passed.set(pl, time);
    day(time).places.push(pl);
  }

  const out = [...byN.values()].sort((a, b) => a.n - b.n);
  for (const d of out)
    d.places.sort(
      (a, b) => Date.parse(passed.get(a)!) - Date.parse(passed.get(b)!),
    );
  return out;
}
