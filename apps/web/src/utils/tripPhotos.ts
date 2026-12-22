import { api } from "../api";
import { errorMessage } from "./format";

export type TripPhotoSummary = {
  attached: number;
  created: number;
  duplicate: number;
  failed: { file: string; reason: string }[];
};

export type GeoTag = { lat: number; lon: number };
export type GeoPhoto = { file: File; geo: GeoTag };

/** GPS position from a photo's EXIF, or null if missing. */
export async function readGeoTag(file: File): Promise<GeoTag | null> {
  // Lazy: keeps exifr out of the main bundle.
  const { default: exifr } = await import("exifr");
  // Unreadable/unsupported files count as "no location".
  const exif = await exifr.parse(file).catch(() => null);
  const lat = exif?.latitude;
  const lon = exif?.longitude;
  // Some phones write 0/0 when they have no fix.
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || (!lat && !lon))
    return null;
  return { lat, lon };
}

/** The photos whose original is already stored on the server, by SHA-256.
 *  A failed check knows nothing; the server still skips duplicates. */
export async function knownPhotos(
  tripId: string,
  files: File[],
): Promise<Set<File>> {
  if (!files.length) return new Set();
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
    // The server takes at most 1000 hashes per request.
    for (let i = 0; i < hashes.length; i += 1000) {
      const r = await api.knownHashes(tripId, hashes.slice(i, i + 1000));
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
