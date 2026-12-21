import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Place } from "../api";

const api = vi.hoisted(() => ({
  tripPlaces: vi.fn(),
  createPlace: vi.fn(),
  uploadPlaceMedia: vi.fn(),
  deletePlace: vi.fn(),
}));
vi.mock("../api", () => ({ api }));

// EXIF per file name; missing entry = no EXIF.
const exif = vi.hoisted(() => ({}) as Record<string, unknown>);
vi.mock("exifr", () => ({
  default: { parse: async (f: File) => exif[f.name] },
}));

import { distanceM, readGeoTag, uploadTripPhotos } from "./tripPhotos";

const TRIP = "trp_1";
// ~111 m per 0.001° latitude.
const at = (lat: number, lon = 10) => ({
  latitude: lat,
  longitude: lon,
  DateTimeOriginal: new Date("2026-07-01T12:00:00Z"),
});
const file = (name: string) => new File(["x"], name, { type: "image/jpeg" });
const place = (id: string, lat: number): Place => ({
  id,
  name: id,
  lat,
  lon: 10,
  notes: null,
  place_category: "Camping",
  trip_ids: [TRIP],
});
// Reads each file's GeoTag like the preview does, then uploads.
const run = async (files: File[], places: Place[] = []) => {
  api.tripPlaces.mockResolvedValue(places);
  const photos = [];
  for (const f of files) photos.push({ file: f, geo: (await readGeoTag(f))! });
  return uploadTripPhotos(TRIP, photos, () => "Photo");
};

beforeEach(() => {
  vi.resetAllMocks();
  for (const k of Object.keys(exif)) delete exif[k];
  let n = 0;
  api.createPlace.mockImplementation(async (b) => ({ ...b, id: `new${++n}` }));
  api.uploadPlaceMedia.mockResolvedValue({});
  api.deletePlace.mockResolvedValue(undefined);
});

describe("distanceM", () => {
  it("is ~111 m per 0.001° latitude", () => {
    expect(
      distanceM({ lat: 50, lon: 10 }, { lat: 50.001, lon: 10 }),
    ).toBeCloseTo(111.2, 0);
  });
});

describe("readGeoTag", () => {
  it("returns position and date", async () => {
    exif["a.jpg"] = at(50);
    expect(await readGeoTag(file("a.jpg"))).toEqual({
      lat: 50,
      lon: 10,
      date: new Date("2026-07-01T12:00:00Z"),
    });
  });

  it("is null without GPS or with 0/0", async () => {
    exif["zero.jpg"] = at(0, 0);
    expect(await readGeoTag(file("none.jpg"))).toBeNull();
    expect(await readGeoTag(file("zero.jpg"))).toBeNull();
  });
});

describe("uploadTripPhotos", () => {
  it("attaches to the nearest trip place within 200 m, any category", async () => {
    exif["a.jpg"] = at(50.0015);
    const r = await run(
      [file("a.jpg")],
      [place("far", 50), place("near", 50.002)],
    );
    expect(api.tripPlaces).toHaveBeenCalledWith(TRIP);
    expect(api.createPlace).not.toHaveBeenCalled();
    expect(api.uploadPlaceMedia).toHaveBeenCalledWith("near", expect.any(File));
    expect(r).toEqual({ placed: 1, created: 0, rejected: [] });
  });

  it("creates a POI linked to the trip when nothing is within 200 m", async () => {
    exif["a.jpg"] = at(50.0025);
    const r = await run([file("a.jpg")], [place("p", 50)]);
    expect(api.createPlace).toHaveBeenCalledWith({
      name: "Photo",
      notes: null,
      place_category: "POI",
      lat: 50.0025,
      lon: 10,
      trip_ids: [TRIP],
    });
    expect(api.uploadPlaceMedia).toHaveBeenCalledWith("new1", expect.any(File));
    expect(r.created).toBe(1);
  });

  it("groups photos of one batch around the first photo's point", async () => {
    exif["a.jpg"] = at(50);
    exif["b.jpg"] = at(50.0015); // 167 m from a -> joins
    exif["c.jpg"] = at(50.003); // 333 m from a -> new place
    const r = await run([file("a.jpg"), file("b.jpg"), file("c.jpg")]);
    expect(api.uploadPlaceMedia.mock.calls.map((c) => c[0])).toEqual([
      "new1",
      "new1",
      "new2",
    ]);
    expect(r).toEqual({ placed: 3, created: 2, rejected: [] });
  });

  it("removes a just-created place when its upload fails", async () => {
    exif["a.jpg"] = at(50);
    api.uploadPlaceMedia.mockRejectedValue(new Error("too big"));
    const r = await run([file("a.jpg")]);
    expect(api.deletePlace).toHaveBeenCalledWith("new1");
    expect(r).toEqual({
      placed: 0,
      created: 0,
      rejected: [{ file: "a.jpg", reason: "too big" }],
    });
  });

  it("keeps going after a failed upload without reusing the deleted place", async () => {
    exif["a.jpg"] = at(50);
    exif["b.jpg"] = at(50);
    api.uploadPlaceMedia
      .mockRejectedValueOnce(new Error("429"))
      .mockResolvedValue({});
    const r = await run([file("a.jpg"), file("b.jpg")]);
    expect(api.deletePlace).toHaveBeenCalledWith("new1");
    expect(api.uploadPlaceMedia).toHaveBeenLastCalledWith(
      "new2",
      expect.any(File),
    );
    expect(r).toEqual({
      placed: 1,
      created: 1,
      rejected: [{ file: "a.jpg", reason: "429" }],
    });
  });
});
