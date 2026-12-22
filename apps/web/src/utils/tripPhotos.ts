import { api, ExifTime } from "../api";
import { errorMessage } from "./format";

export type TripPhotoSummary = {
  attached: number;
  created: number;
  duplicate: number;
  failed: { file: string; reason: string }[];
};

export type GeoTag = { lat: number; lon: number; time?: ExifTime };
export type GeoPhoto = { file: File; geo: GeoTag };

const text = (v: unknown) => (typeof v === "string" ? v : undefined);

/** GPS position and raw Capture time from a photo's EXIF, or null without GPS. */
export async function readGeoTag(file: File): Promise<GeoTag | null> {
  // Lazy: keeps exifr out of the main bundle.
  const { default: exifr } = await import("exifr");
  // Raw strings: revived dates lose the EXIF offset.
  // Unreadable/unsupported files count as "no location".
  const exif = await exifr
    .parse(file, { reviveValues: false })
    .catch(() => null);
  const lat = exif?.latitude;
  const lon = exif?.longitude;
  // Some phones write 0/0 when they have no fix.
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || (!lat && !lon))
    return null;
  const taken = text(exif.DateTimeOriginal);
  const time = taken && {
    datetime_original: taken,
    offset_time_original: text(exif.OffsetTimeOriginal),
    subsec_time_original: text(exif.SubSecTimeOriginal),
  };
  return { lat, lon, ...(time && { time }) };
}

/** The photos already stored on the server: by SHA-256, or by Capture time and
 *  exact position, which survive iPhone Safari re-encoding HEIC on every pick.
 *  A failed check knows nothing; the server still skips duplicates. */
export async function knownPhotos(
  tripId: string,
  photos: GeoPhoto[],
): Promise<Set<File>> {
  if (!photos.length) return new Set();
  const files = photos.map((p) => p.file);
  try {
    const hashes: string[] = [];
    // One file at a time: a batch of full-size photos won't fit in memory at once.
    for (const f of files) {
      const digest = await crypto.subtle.digest(
        "SHA-256",
        await f.arrayBuffer(),
      );
      hashes.push(
        Array.from(new Uint8Array(digest), (b) =>
          b.toString(16).padStart(2, "0"),
        ).join(""),
      );
    }
    const known = new Set<string>();
    // The server takes at most 1000 hashes and 1000 captures per request.
    for (let i = 0; i < hashes.length; i += 1000) {
      const captures = photos
        .slice(i, i + 1000)
        .flatMap(({ geo: { lat, lon, time } }, j) =>
          time ? [{ sha256: hashes[i + j], lat, lon, ...time }] : [],
        );
      const r = await api.knownHashes(
        tripId,
        hashes.slice(i, i + 1000),
        captures,
      );
      r.known.forEach((h) => known.add(h));
    }
    return new Set(files.filter((_, i) => known.has(hashes[i])));
  } catch {
    return new Set();
  }
}

/** Upload photos one request each; the server attaches each to a nearby
 *  Place on the Trip or creates one. Sequential so photos of one batch
 *  group with each other. `lang` names new Places. */
export async function uploadTripPhotos(
  tripId: string,
  photos: GeoPhoto[],
  lang: string,
  onProgress?: (n: number, m: number) => void,
): Promise<TripPhotoSummary> {
  const summary: TripPhotoSummary = {
    attached: 0,
    created: 0,
    duplicate: 0,
    failed: [],
  };
  for (const [i, { file }] of photos.entries()) {
    onProgress?.(i + 1, photos.length);
    try {
      summary[(await api.uploadTripPhoto(tripId, file, lang)).status]++;
    } catch (e: unknown) {
      summary.failed.push({ file: file.name, reason: errorMessage(e) });
    }
  }
  return summary;
}
