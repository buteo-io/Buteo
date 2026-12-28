// Days of a Trip, derived in the browser from the track and Overnight spots.
// A day runs from 04:00 to 04:00 local time, so an evening drive that ends
// after midnight and the night that follows stay on the evening's day: days
// split at the nights, not at midnight.

import type {
  OvernightSpot,
  Place,
  Position,
  PublicPlace,
  PublicShare,
  PublicSpot,
} from "../api";

export type Day<P = Place, S = OvernightSpot> = {
  /** 1 = the day the trip started. */
  n: number;
  /** Local midnight of the day. */
  date: Date;
  km: number;
  movingS: number;
  /** The day's section of the track. */
  track: Position[];
  places: P[];
  spots: S[];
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
    if (!d) byN.set(n, (d = emptyDay(startedAt, n)));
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
    const time = positions[closest(positions, pl)]?.time_id ?? startedAt;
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

/** Day N of a Trip, before anything is on it. */
function emptyDay<P, S>(startedAt: string, n: number): Day<P, S> {
  const date = startDay(startedAt);
  date.setDate(date.getDate() + n - 1);
  return { n, date, km: 0, movingS: 0, track: [], places: [], spots: [] };
}

/** Index of the track point closest to `pt`; -1 without a track. */
function closest(positions: Position[], pt: { lat: number; lon: number }) {
  // Only the order matters here, so a flat squared distance is enough
  // (haversine for every Place × point is slow on long trips).
  const k = Math.cos((pt.lat * Math.PI) / 180) ** 2;
  let best = -1;
  let bestD = Infinity;
  positions.forEach((p, i) => {
    const d = (p.lat - pt.lat) ** 2 + k * (p.lon - pt.lon) ** 2;
    if (d < bestD) [best, bestD] = [i, d];
  });
  return best;
}

/** A Share link's track as Positions (the public one has no ids or extras). */
export const sharePositions = (s: Pick<PublicShare, "positions">): Position[] =>
  s.positions.map((p, i) => ({
    id: i,
    altitude: null,
    speed: null,
    satellites: null,
    ...p,
  }));

/** Days of a Share link's page. A Place or Overnight spot sits on each day
 *  its photos were taken (`taken_on`) with that day's photos; one without
 *  photos on the day the track passed it. */
export function shareDays(
  share: PublicShare,
  positions: Position[],
): Day<PublicPlace, PublicSpot>[] {
  const startedAt = share.started_at;
  const end = share.ended_at ?? new Date().toISOString();
  const days: Day<PublicPlace, PublicSpot>[] = buildDays({
    positions,
    spots: [],
    places: [],
    startedAt,
    endedAt: end,
    now: end,
  }).map((d) => ({ ...d, places: [], spots: [] }));
  const byN = new Map(days.map((d) => [d.n, d]));
  const lastN = Math.max(...byN.keys());
  const first = startDay(startedAt);
  const at = (n: number) => {
    let d = byN.get(n);
    if (!d) byN.set(n, (d = emptyDay<PublicPlace, PublicSpot>(startedAt, n)));
    return d;
  };
  // A local date as Day N; the server's date may fall just outside the days.
  const nOf = (ymd: string) => {
    const [y, m, d] = ymd.split("-").map(Number);
    const n = Math.round((+new Date(y, m - 1, d) - +first) / 864e5) + 1;
    return Math.min(Math.max(n, 1), lastN);
  };
  const order = new Map<string, number>();
  // Blurred points of a parked van snap within about a grid cell of the spot.
  const nearM = ARRIVAL_M + share.blur_meters;
  const put = <T extends PublicPlace | PublicSpot>(
    x: T,
    list: (d: Day<PublicPlace, PublicSpot>) => T[],
    night = false,
  ) => {
    let i = closest(positions, x);
    // A night belongs to the day the van arrived: walk back over the points
    // parked there (the public spot has no last stay to start from).
    if (night)
      while (i > 0 && haversineKm(positions[i - 1], x) * 1000 <= nearM) i--;
    const time = positions[i]?.time_id ?? startedAt;
    order.set(x.id, Date.parse(time));
    if (!x.media.length) return list(at(dayNumber(startedAt, time))).push(x);
    const byDay = new Map<number, T["media"]>();
    for (const m of x.media) {
      const n = nOf(m.taken_on);
      byDay.set(n, [...(byDay.get(n) ?? []), m]);
    }
    for (const [n, media] of byDay) list(at(n)).push({ ...x, media });
  };
  share.places.forEach((p) => put(p, (d) => d.places));
  share.overnight_spots.forEach((s) => put(s, (d) => d.spots, true));
  const by = (a: { id: string }, b: { id: string }) =>
    order.get(a.id)! - order.get(b.id)!;
  const out = [...byN.values()].sort((a, b) => a.n - b.n);
  for (const d of out) {
    d.places.sort(by);
    d.spots.sort(by);
  }
  return out;
}

// The window end of an ongoing Trip trails the request by the delay; allow
// for clock skew between server and browser.
const SKEW_MS = 15 * 60e3;

/** Whether a Share link's window still trails now, i.e. the Trip goes on (or
 *  ended within the delay). The API has no "ongoing" flag for visitors.
 *  shortcut: a Trip that ended less than the delay ago still counts as live
 *  (a "Day N appears" line for a day that never comes); add an ongoing flag
 *  to PublicShareOut if that bites. */
export const shareLive = (
  s: Pick<PublicShare, "ended_at" | "delay_hours">,
  now: number,
) =>
  !s.ended_at ||
  Date.parse(s.ended_at) + s.delay_hours * 3600e3 >= now - SKEW_MS;

/** The day a Share link's delay holds back next: Day N and when it shows
 *  (ms). Null when nothing waits or that day hasn't begun yet. */
export function heldBack(
  s: Pick<PublicShare, "started_at" | "ended_at" | "delay_hours">,
  now: number,
): { n: number; at: number } | null {
  if (!s.delay_hours || !s.ended_at || !shareLive(s, now)) return null;
  const n = dayNumber(s.started_at, s.ended_at) + 1;
  const begins = startDay(s.started_at);
  begins.setDate(begins.getDate() + n - 1);
  begins.setHours(DAY_START_H);
  if (+begins > now) return null;
  return { n, at: +begins + s.delay_hours * 3600e3 };
}
