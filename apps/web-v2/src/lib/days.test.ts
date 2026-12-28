import { describe, expect, it } from "vitest";
import type { OvernightSpot, Place, Position, PublicShare } from "../api";
import {
  buildDays,
  dayNumber,
  heldBack,
  shareDays,
  shareLive,
  sharePositions,
  trackStats,
} from "./days";

// Local wall-clock time, so the tests pass in any time zone.
const at = (d: number, h: number, m = 0) =>
  new Date(2026, 11, d, h, m).toISOString();

let nextId = 1;
const pos = (time: string, lat: number, lon = 10, speed = 50): Position => ({
  id: nextId++,
  time_id: time,
  lat,
  lon,
  altitude: null,
  speed,
  satellites: null,
});
const spot = (
  id: string,
  lat: number,
  lastStay: string,
  nights = 1,
): OvernightSpot => ({
  id,
  trip_id: "t",
  name: id,
  notes: null,
  lat,
  lon: 10,
  nights_count: nights,
  last_stay_at: lastStay,
});
const place = (id: string, lat: number): Place => ({
  id,
  name: id,
  lat,
  lon: 10,
  notes: null,
  place_category: "POI",
  trip_ids: ["t"],
});

// 0.01° latitude ≈ 1.11 km.
const KM_PER_CENTIDEG = 1.112;

describe("buildDays", () => {
  it("numbers days from the trip start and sums km per day", () => {
    const days = buildDays({
      positions: [
        pos(at(20, 9), 47.0),
        pos(at(20, 10), 47.1),
        pos(at(21, 9), 47.1),
        pos(at(21, 10), 47.3),
      ],
      spots: [],
      places: [],
      startedAt: at(20, 8),
      endedAt: at(21, 18),
      now: at(23, 12),
    });
    expect(days.map((d) => d.n)).toEqual([1, 2]);
    expect(days[0].km).toBeCloseTo(10 * KM_PER_CENTIDEG, 0);
    expect(days[1].km).toBeCloseTo(20 * KM_PER_CENTIDEG, 0);
    expect(days[0].date.getDate()).toBe(20);
  });

  it("counts a late arrival after midnight to the evening's day", () => {
    const days = buildDays({
      positions: [pos(at(20, 23, 40), 47.0), pos(at(21, 0, 30), 47.1)],
      spots: [spot("o1", 47.1, at(21, 0, 30))],
      places: [],
      startedAt: at(20, 8),
      endedAt: at(22, 18),
      now: at(23, 12),
    });
    expect(days).toHaveLength(1);
    expect(days[0].spots.map((s) => s.id)).toEqual(["o1"]);
    expect(days[0].km).toBeGreaterThan(10);
  });

  it("puts an Overnight spot on the day the van arrived there", () => {
    const days = buildDays({
      positions: [
        pos(at(20, 9), 47.0),
        pos(at(20, 18), 47.2),
        pos(at(21, 9), 47.2, 10, 0),
        pos(at(21, 12), 47.4),
      ],
      // Two nights; the last one started on day 2.
      spots: [spot("o1", 47.2, at(21, 18), 2)],
      places: [],
      startedAt: at(20, 8),
      endedAt: at(22, 18),
      now: at(23, 12),
    });
    expect(days.find((d) => d.n === 1)?.spots.map((s) => s.id)).toEqual(["o1"]);
    expect(days.find((d) => d.n === 2)?.spots).toEqual([]);
  });

  it("ignores passing an Overnight spot before the stay that ends there", () => {
    const days = buildDays({
      positions: [
        pos(at(20, 9), 47.2),
        pos(at(20, 12), 47.4),
        pos(at(21, 19), 47.2),
        pos(at(22, 9), 47.2, 10, 0),
      ],
      spots: [spot("o1", 47.2, at(22, 9))],
      places: [],
      startedAt: at(20, 8),
      endedAt: at(22, 18),
      now: at(23, 12),
    });
    expect(days.find((d) => d.n === 2)?.spots.map((s) => s.id)).toEqual(["o1"]);
    expect(days.find((d) => d.n === 1)?.spots).toEqual([]);
  });

  it("falls back to the last night at the Overnight spot when the track never reaches the spot", () => {
    const days = buildDays({
      positions: [pos(at(20, 9), 47.0)],
      spots: [spot("far", 48.0, at(22, 20))],
      places: [],
      startedAt: at(20, 8),
      endedAt: at(23, 8),
      now: at(23, 12),
    });
    expect(days.map((d) => [d.n, d.spots.length])).toEqual([
      [1, 0],
      [3, 1],
    ]);
  });

  it("puts a Place on the day of the nearest track point", () => {
    const days = buildDays({
      positions: [
        pos(at(20, 9), 47.0),
        pos(at(21, 9), 47.5),
        pos(at(22, 9), 48.0),
      ],
      spots: [],
      places: [place("p1", 47.49), place("p2", 48.2)],
      startedAt: at(20, 8),
      endedAt: at(22, 18),
      now: at(23, 12),
    });
    expect(days.map((d) => d.places.map((p) => p.id))).toEqual([
      [],
      ["p1"],
      ["p2"],
    ]);
  });

  it("orders a day's Places by when the track passed them", () => {
    const days = buildDays({
      positions: [
        pos(at(20, 9), 47.0),
        pos(at(20, 11), 47.2),
        pos(at(20, 13), 47.4),
      ],
      spots: [],
      places: [place("late", 47.4), place("early", 47.0), place("mid", 47.2)],
      startedAt: at(20, 8),
      endedAt: at(20, 18),
      now: at(23, 12),
    });
    expect(days[0].places.map((p) => p.id)).toEqual(["early", "mid", "late"]);
  });

  it("puts Places on day 1 when there is no track", () => {
    const days = buildDays({
      positions: [],
      spots: [],
      places: [place("p1", 47)],
      startedAt: at(20, 8),
      endedAt: at(22, 18),
      now: at(23, 12),
    });
    expect(days).toHaveLength(1);
    expect(days[0].places.map((p) => p.id)).toEqual(["p1"]);
  });

  it("always has day 1 and, while ongoing, today", () => {
    const days = buildDays({
      positions: [],
      spots: [],
      places: [],
      startedAt: at(20, 8),
      endedAt: null,
      now: at(23, 12),
    });
    expect(days.map((d) => d.n)).toEqual([1, 4]);
  });

  it("starts day 1 on the start date, even before 04:00", () => {
    // A trip set to start "on the 14th" is stored as midnight: in UTC+1
    // that is 01:00 local, which the 04:00 rule alone put on the 13th.
    const days = buildDays({
      positions: [pos(at(14, 2), 47.0), pos(at(14, 10), 47.1)],
      spots: [],
      places: [],
      startedAt: at(14, 1),
      endedAt: at(14, 18),
      now: at(23, 12),
    });
    expect(days.map((d) => [d.n, d.date.getDate()])).toEqual([[1, 14]]);
    expect(dayNumber(at(14, 1), at(15, 1))).toBe(1);
    expect(dayNumber(at(14, 1), at(15, 9))).toBe(2);
  });

  it("gives each day its section of the track, from where the day began", () => {
    const track = [
      pos(at(20, 9), 47.0),
      pos(at(20, 10), 47.1),
      pos(at(21, 9), 47.1),
      pos(at(21, 10), 47.3),
    ];
    const days = buildDays({
      positions: track,
      spots: [],
      places: [],
      startedAt: at(20, 8),
      endedAt: at(21, 18),
      now: at(23, 12),
    });
    expect(days.map((d) => d.track)).toEqual([
      track.slice(0, 2),
      track.slice(1),
    ]);
  });

  it("skips GPS jumps and long gaps when counting km", () => {
    expect(
      trackStats([
        pos(at(20, 9), 47.0),
        pos(at(20, 9, 1), 48.0), // 111 km in a minute
        pos(at(20, 12), 48.1), // 3 h gap
      ]),
    ).toEqual({ km: 0, movingS: 0 });
  });

  it("measures moving time from segments faster than walking", () => {
    const [day] = buildDays({
      positions: [
        pos(at(20, 9), 47.0),
        pos(at(20, 10), 47.5), // ~55 km/h for 1 h
        pos(at(20, 10, 30), 47.5), // parked for 30 min
      ],
      spots: [],
      places: [],
      startedAt: at(20, 8),
      endedAt: at(20, 18),
      now: at(23, 12),
    });
    expect(day.movingS).toBe(3600);
  });
});

describe("shareDays", () => {
  const media = (id: string, taken_on: string) => ({
    id,
    media_type: "image" as const,
    mime_type: "image/jpeg",
    taken_on,
  });
  const share = (over: Partial<PublicShare> = {}): PublicShare => ({
    trip_name: "T",
    trip_description: null,
    started_at: at(1, 9),
    ended_at: at(3, 20),
    blur_meters: 0,
    delay_hours: 0,
    positions: [
      { time_id: at(1, 10), lat: 50, lon: 10 },
      { time_id: at(2, 10), lat: 51, lon: 10 },
      { time_id: at(3, 10), lat: 52, lon: 10 },
    ],
    places: [],
    overnight_spots: [],
    ...over,
  });
  const days = (s: PublicShare) => shareDays(s, sharePositions(s));

  it("puts photos on the day they were taken, a Place on each of its days", () => {
    const s = share({
      places: [
        {
          id: "p",
          name: "Lake",
          notes: null,
          lat: 52,
          lon: 10,
          place_category: "POI",
          media: [media("a", "2026-12-01"), media("b", "2026-12-03")],
        },
      ],
      overnight_spots: [
        {
          id: "s",
          name: "Bay",
          notes: null,
          lat: 51,
          lon: 10,
          nights_count: 1,
          media: [media("c", "2026-12-02")],
        },
      ],
    });
    const d = days(s);
    expect(d.map((x) => x.n)).toEqual([1, 2, 3]);
    expect(d[0].places.map((p) => p.media.map((m) => m.id))).toEqual([["a"]]);
    expect(d[2].places.map((p) => p.media.map((m) => m.id))).toEqual([["b"]]);
    expect(d[1].places).toEqual([]);
    expect(d[1].spots.map((x) => x.id)).toEqual(["s"]);
  });

  it("puts one without photos on the day the track passed it", () => {
    const s = share({
      overnight_spots: [
        {
          id: "s",
          name: "Bay",
          notes: null,
          lat: 51,
          lon: 10,
          nights_count: 2,
          media: [],
        },
      ],
    });
    expect(days(s)[1].spots.map((x) => x.id)).toEqual(["s"]);
  });
  it("puts a night without photos on the day the van arrived", () => {
    // Parked at lat 51 from Day 2 evening until Day 3 morning.
    const s = share({
      positions: [
        { time_id: at(1, 10), lat: 50, lon: 10 },
        // The morning point is the closest one: it would say Day 3.
        { time_id: at(2, 18), lat: 51.0006, lon: 10 },
        { time_id: at(2, 23), lat: 51.0004, lon: 10 },
        { time_id: at(3, 8), lat: 51, lon: 10 },
        { time_id: at(3, 12), lat: 52, lon: 10 },
      ],
      overnight_spots: [
        {
          id: "s",
          name: "Bay",
          notes: null,
          lat: 51,
          lon: 10,
          nights_count: 1,
          media: [],
        },
      ],
    });
    const d = days(s);
    expect(d.find((x) => x.spots.length)?.n).toBe(2);
  });
});

describe("heldBack", () => {
  const s = (ended: string, delay = 24) => ({
    started_at: at(1, 9),
    ended_at: ended,
    delay_hours: delay,
  });

  it("names the next day and when the delay lets it show", () => {
    // Now Dec 3, 15:00; the window ends 24 h earlier, on Day 2.
    const now = Date.parse(at(3, 15));
    expect(heldBack(s(at(2, 15)), now)).toEqual({
      n: 3,
      at: Date.parse(at(4, 4)),
    });
    expect(shareLive(s(at(2, 15)), now)).toBe(true);
  });

  it("holds nothing back for a Trip that ended before the delay", () => {
    expect(heldBack(s(at(2, 15)), Date.parse(at(5, 15)))).toBeNull();
    expect(shareLive(s(at(2, 15)), Date.parse(at(5, 15)))).toBe(false);
  });

  it("holds nothing back without a delay or before the next day began", () => {
    expect(heldBack(s(at(3, 15), 0), Date.parse(at(3, 15)))).toBeNull();
    // Window ends Dec 3 02:00 (Day 2), now 03:00 — Day 3 starts at 04:00.
    expect(heldBack(s(at(3, 2), 1), Date.parse(at(3, 3)))).toBeNull();
  });
});
