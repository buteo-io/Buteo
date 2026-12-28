import { describe, expect, it } from "vitest";
import type { Media } from "../api";
import { photoDays, PhotoSource } from "./photos";

// Local wall-clock time, so the tests pass in any time zone.
const at = (d: number, h: number) => new Date(2026, 11, d, h).toISOString();
const photo = (id: string, taken: string | null, created = at(28, 12)) =>
  ({
    id,
    media_type: "image",
    taken_at: taken,
    created_at: created,
  }) as Media;
const src = (id: string, media: Media[]): PhotoSource => ({
  id,
  name: id,
  icon: "",
  to: `/places/${id}`,
  media,
});
const ids = (days: ReturnType<typeof photoDays>) =>
  days.map((d) => [
    d.n,
    d.groups.map((g) => [g.source.id, g.media.map((m) => m.id)]),
  ]);

describe("photoDays", () => {
  const trip = { started_at: at(10, 9), ended_at: at(12, 18) };

  it("groups by day and source, oldest first, numbered from the trip start", () => {
    const lake = src("lake", [photo("b", at(11, 15)), photo("a", at(10, 10))]);
    const bay = src("bay", [photo("c", at(11, 9))]);
    expect(ids(photoDays([lake, bay], trip))).toEqual([
      [1, [["lake", ["a"]]]],
      [
        2,
        [
          ["bay", ["c"]],
          ["lake", ["b"]],
        ],
      ],
    ]);
  });

  it("falls back to the upload time without a Capture time", () => {
    const days = photoDays([src("x", [photo("a", null, at(12, 10))])], trip);
    expect(days[0].n).toBe(3);
    expect(days[0].date).toEqual(new Date(2026, 11, 12));
  });

  it("files a photo after midnight on the evening's day, like the timeline", () => {
    const days = photoDays([src("x", [photo("a", at(11, 1))])], trip);
    expect(days[0].n).toBe(1);
    expect(days[0].date).toEqual(new Date(2026, 11, 10));
  });

  it("uses the plain local date outside a Trip", () => {
    const days = photoDays([src("x", [photo("a", at(11, 1))])]);
    expect(days[0].date).toEqual(new Date(2026, 11, 11));
  });

  it("has no Day N outside the trip or without one", () => {
    const x = src("x", [photo("a", at(9, 12)), photo("b", at(14, 12))]);
    expect(photoDays([x], trip).map((d) => d.n)).toEqual([null, null]);
    expect(photoDays([src("y", [photo("c", at(11, 12))])])[0].n).toBeNull();
  });
});
