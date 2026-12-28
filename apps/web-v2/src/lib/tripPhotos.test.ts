import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const api = vi.hoisted(() => ({
  uploadTripPhoto: vi.fn(),
  uploadPhoto: vi.fn(),
  knownHashes: vi.fn(),
  knownHashesAll: vi.fn(),
}));
vi.mock("../api", () => ({ api }));

// EXIF per file name; missing entry = no EXIF.
const exif = vi.hoisted(() => ({}) as Record<string, unknown>);
vi.mock("exifr", () => ({
  default: { parse: async (f: File) => exif[f.name] },
}));

import { knownPhotos, readGeoTag, uploadTripPhotos } from "./tripPhotos";

const TRIP = "trp_1";
const at = (lat: number, lon = 10) => ({ latitude: lat, longitude: lon });
const file = (name: string) => new File(["x"], name, { type: "image/jpeg" });
const photos = (...names: string[]) => names.map(file);

// jsdom's File lacks arrayBuffer(), which browsers have.
const withBytes = (text: string) =>
  Object.assign(file(`${text}.jpg`), {
    arrayBuffer: async () => new TextEncoder().encode(text).buffer,
  });
// SHA-256 of "x" and "y".
const HX = "2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881";
const HY = "a1fce4363854ff888cff4b8e7875d600c2682390412a8cf79b37d0b11148b0fa";

beforeEach(() => {
  vi.resetAllMocks();
  for (const k of Object.keys(exif)) delete exif[k];
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("readGeoTag", () => {
  it("returns the position", async () => {
    exif["a.jpg"] = at(50);
    expect(await readGeoTag(file("a.jpg"))).toEqual({ lat: 50, lon: 10 });
  });

  it("keeps the raw EXIF Capture time for the duplicate pre-check", async () => {
    exif["a.jpg"] = {
      ...at(50),
      DateTimeOriginal: "2026:01:14 15:30:00",
      OffsetTimeOriginal: "+02:00",
      SubSecTimeOriginal: "123",
    };
    exif["b.jpg"] = { ...at(50), DateTimeOriginal: "2026:01:14 15:30:00" };
    expect(await readGeoTag(file("a.jpg"))).toEqual({
      lat: 50,
      lon: 10,
      time: {
        datetime_original: "2026:01:14 15:30:00",
        offset_time_original: "+02:00",
        subsec_time_original: "123",
      },
    });
    expect((await readGeoTag(file("b.jpg")))?.time).toEqual({
      datetime_original: "2026:01:14 15:30:00",
    });
  });

  it("is null without GPS or with 0/0", async () => {
    exif["zero.jpg"] = at(0, 0);
    expect(await readGeoTag(file("none.jpg"))).toBeNull();
    expect(await readGeoTag(file("zero.jpg"))).toBeNull();
  });
});

describe("uploadTripPhotos", () => {
  it("sends one request per photo, in order, in the UI language", async () => {
    api.uploadTripPhoto.mockResolvedValue({ status: "created" });
    await uploadTripPhotos(TRIP, photos("a.jpg", "b.jpg", "c.jpg"), "de");
    expect(
      api.uploadTripPhoto.mock.calls.map(([trip, f, lang]) => [
        trip,
        f.name,
        lang,
      ]),
    ).toEqual([
      [TRIP, "a.jpg", "de"],
      [TRIP, "b.jpg", "de"],
      [TRIP, "c.jpg", "de"],
    ]);
  });

  it("waits for each upload before starting the next", async () => {
    let release: () => void = () => {};
    api.uploadTripPhoto.mockImplementationOnce(
      () => new Promise((r) => (release = () => r({ status: "created" }))),
    );
    api.uploadTripPhoto.mockResolvedValue({ status: "attached" });
    const done = uploadTripPhotos(TRIP, photos("a.jpg", "b.jpg"), "en");
    await new Promise((r) => setTimeout(r)); // let the first file's EXIF read finish
    expect(api.uploadTripPhoto).toHaveBeenCalledTimes(1);
    release();
    await done;
    expect(api.uploadTripPhoto).toHaveBeenCalledTimes(2);
  });

  it("reports progress as n of m", async () => {
    api.uploadTripPhoto.mockResolvedValue({ status: "created" });
    const onProgress = vi.fn();
    await uploadTripPhotos(TRIP, photos("a", "b", "c"), "en", onProgress);
    expect(onProgress.mock.calls).toEqual([
      [1, 3],
      [2, 3],
      [3, 3],
    ]);
  });

  it("counts each status and keeps going after a failure", async () => {
    api.uploadTripPhoto
      .mockResolvedValueOnce({ status: "created" })
      .mockResolvedValueOnce({ status: "attached" })
      .mockRejectedValueOnce(
        new Error("no GPS position in this photo or video"),
      )
      .mockResolvedValueOnce({ status: "attached" })
      .mockResolvedValueOnce({ status: "duplicate" });
    const r = await uploadTripPhotos(
      TRIP,
      photos("a", "b", "c", "d", "e"),
      "en",
    );
    expect(r).toEqual({
      attached: 2,
      created: 1,
      duplicate: 1,
      failed: [{ file: "c", reason: "no GPS position in this photo or video" }],
    });
  });
});

describe("uploadTripPhotos without a fixed Trip", () => {
  it("sends POST /photos with the trip mode and the original's metadata", async () => {
    api.uploadPhoto.mockResolvedValue({ status: "created", trip_id: null });
    exif["x.jpg"] = at(50);
    const x = withBytes("x");
    const r = await uploadTripPhotos({ trip: "none" }, [x], "de");
    expect(api.uploadPhoto).toHaveBeenCalledWith(x, "de", "none", {
      sha256: HX,
      lat: 50,
      lon: 10,
    });
    expect(api.uploadTripPhoto).not.toHaveBeenCalled();
    expect(r.created).toBe(1);
  });
});

describe("uploadTripPhotos resizing", () => {
  const time = {
    datetime_original: "2026:01:14 15:30:00",
    offset_time_original: "+02:00",
  };
  const meta = { sha256: HX, lat: 50, lon: 10, ...time };
  const drawn = vi.fn();

  // A browser that decodes a 4:3 photo `width` wide and encodes `size` bytes.
  const browser = (width: number, size = 0) => {
    vi.stubGlobal("createImageBitmap", async () => ({
      width,
      height: (width * 3) / 4,
      close: () => {},
    }));
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: (_: unknown, ...box: number[]) => drawn(box),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(
      (cb, type) => cb(new Blob(["s".repeat(size)], { type })),
    );
  };
  const sent = () => {
    const [, f, , m] = api.uploadTripPhoto.mock.calls[0];
    return { name: f.name, type: f.type, size: f.size, meta: m };
  };

  beforeEach(() => {
    api.uploadTripPhoto.mockResolvedValue({ status: "created" });
    exif["x.jpg"] = {
      ...at(50),
      DateTimeOriginal: time.datetime_original,
      OffsetTimeOriginal: "+02:00",
    };
  });

  it("sends a large photo at 2560 px with its original's hash and EXIF", async () => {
    browser(4000);
    await uploadTripPhotos(TRIP, [withBytes("x")], "en");
    expect(drawn).toHaveBeenCalledWith([0, 0, 2560, 1920]);
    expect(sent()).toEqual({
      name: "x.jpg",
      type: "image/jpeg",
      size: 0,
      meta,
    });
  });

  it("sends the original when the browser cannot decode it", async () => {
    // jsdom has no createImageBitmap, like HEIC outside Safari.
    const x = withBytes("x");
    await uploadTripPhotos(TRIP, [x], "en");
    expect(api.uploadTripPhoto).toHaveBeenCalledWith(TRIP, x, "en", meta);
  });

  it("sends the original when resizing would not shrink it", async () => {
    browser(2000); // within 2560 px
    const x = withBytes("x");
    await uploadTripPhotos(TRIP, [x], "en");
    browser(4000, 1); // no smaller than the 1-byte original
    await uploadTripPhotos(TRIP, [x], "en");
    expect(api.uploadTripPhoto.mock.calls.map(([, f]) => f)).toEqual([x, x]);
  });
});

describe("knownPhotos", () => {
  const geo = { lat: 50, lon: 10 };
  const geoPhoto = (text: string) => ({ file: withBytes(text), geo });

  it("asks the server by SHA-256 and returns the photos it already has", async () => {
    api.knownHashes.mockResolvedValue({ known: [HX] });
    const x = geoPhoto("x");
    const y = geoPhoto("y");
    expect(await knownPhotos(TRIP, [x, y])).toEqual(new Set([x.file]));
    expect(api.knownHashes).toHaveBeenCalledWith(TRIP, [HX, HY], []);
  });

  it("also asks by Capture time and position, which survive re-encoding", async () => {
    // iPhone Safari re-encodes HEIC on every pick: only the EXIF identifies the photo.
    api.knownHashes.mockResolvedValue({ known: [HY] });
    const time = { datetime_original: "2026:01:14 15:30:00" };
    const x = geoPhoto("x");
    const y = { file: withBytes("y"), geo: { ...geo, time } };
    expect(await knownPhotos(TRIP, [x, y])).toEqual(new Set([y.file]));
    expect(api.knownHashes).toHaveBeenCalledWith(
      TRIP,
      [HX, HY],
      [{ sha256: HY, lat: 50, lon: 10, ...time }],
    );
  });

  it("checks all the user's photos without a fixed Trip", async () => {
    api.knownHashesAll.mockResolvedValue({ known: [HX] });
    const x = geoPhoto("x");
    expect(await knownPhotos({ trip: "auto" }, [x])).toEqual(new Set([x.file]));
    expect(api.knownHashesAll).toHaveBeenCalledWith([HX], []);
    expect(api.knownHashes).not.toHaveBeenCalled();
  });

  it("asks in requests of at most 1000 hashes", async () => {
    api.knownHashes.mockResolvedValue({ known: [] });
    await knownPhotos(
      TRIP,
      Array.from({ length: 1001 }, () => geoPhoto("x")),
    );
    expect(api.knownHashes.mock.calls.map(([, h]) => h.length)).toEqual([
      1000, 1,
    ]);
  });

  it("knows nothing when the check fails", async () => {
    api.knownHashes.mockRejectedValue(new Error("offline"));
    expect(await knownPhotos(TRIP, [{ file: file("a.jpg"), geo }])).toEqual(
      new Set(),
    );
  });

  it("skips the request without photos", async () => {
    expect(await knownPhotos(TRIP, [])).toEqual(new Set());
    expect(api.knownHashes).not.toHaveBeenCalled();
  });
});
