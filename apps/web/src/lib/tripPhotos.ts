import { api, ExifTime, PhotoMeta } from "../api";
import { errorMessage } from "./format";

export type TripPhotoSummary = {
  attached: number;
  created: number;
  duplicate: number;
  failed: { file: string; reason: string }[];
};

/** Where photos go: a fixed Trip's id, or `POST /photos` with `trip` auto|none. */
export type Dest = string | { trip: "auto" | "none" };

const send = (to: Dest, file: File, lang: string, meta?: PhotoMeta) =>
  typeof to === "string"
    ? api.uploadTripPhoto(to, file, lang, meta)
    : api.uploadPhoto(file, lang, to.trip, meta);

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

async function sha256Hex(file: File): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    await file.arrayBuffer(),
  );
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

// The server's MAX_LONG_EDGE: it re-encodes every photo, but need not resize.
const MAX_LONG_EDGE = 2560;
// Above the server's JPEG quality 85, so its re-encode loses little more.
const JPEG_QUALITY = 0.9;

/** `file` as a JPEG of at most MAX_LONG_EDGE without metadata, or null when that
 *  is no smaller or the browser cannot decode it (HEIC outside Safari). */
async function shrink(file: File): Promise<File | null> {
  let bmp: ImageBitmap | undefined;
  const canvas = document.createElement("canvas");
  try {
    // from-image: the pixels come upright, as the EXIF orientation is lost.
    bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = MAX_LONG_EDGE / Math.max(bmp.width, bmp.height);
    if (scale >= 1) return null;
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) =>
      canvas.toBlob(r, "image/jpeg", JPEG_QUALITY),
    );
    return blob && blob.size < file.size
      ? new File([blob], file.name, { type: "image/jpeg" })
      : null;
  } catch {
    return null;
  } finally {
    bmp?.close();
    // iOS Safari caps total canvas memory and frees it late: release it now.
    canvas.width = canvas.height = 0;
  }
}

/** A geotagged photo goes up resized when that makes it smaller, with its
 *  original's hash and EXIF, so duplicate checks and naming work as before.
 *  Videos and photos without GPS go up as they are. */
async function uploadOne(to: Dest, file: File, lang: string) {
  const geo = file.type.startsWith("video/") ? null : await readGeoTag(file);
  if (!geo) return send(to, file, lang);
  const { lat, lon, time } = geo;
  const meta = { sha256: await sha256Hex(file), lat, lon, ...time };
  return send(to, (await shrink(file)) ?? file, lang, meta);
}

/** The photos already stored on the server: by SHA-256, or by Capture time and
 *  exact position, which survive iPhone Safari re-encoding HEIC on every pick.
 *  Without a fixed Trip it checks all the user's photos.
 *  A failed check knows nothing; the server still skips duplicates. */
export async function knownPhotos(
  to: Dest,
  photos: GeoPhoto[],
): Promise<Set<File>> {
  if (!photos.length) return new Set();
  const files = photos.map((p) => p.file);
  try {
    const hashes: string[] = [];
    // One file at a time: a batch of full-size photos won't fit in memory at once.
    for (const f of files) hashes.push(await sha256Hex(f));
    const known = new Set<string>();
    // The server takes at most 1000 hashes and 1000 captures per request.
    for (let i = 0; i < hashes.length; i += 1000) {
      const captures = photos
        .slice(i, i + 1000)
        .flatMap(({ geo: { lat, lon, time } }, j) =>
          time ? [{ sha256: hashes[i + j], lat, lon, ...time }] : [],
        );
      const batch = hashes.slice(i, i + 1000);
      const r = await (typeof to === "string"
        ? api.knownHashes(to, batch, captures)
        : api.knownHashesAll(batch, captures));
      r.known.forEach((h) => known.add(h));
    }
    return new Set(files.filter((_, i) => known.has(hashes[i])));
  } catch {
    return new Set();
  }
}

/** Upload photos and videos one request each; the server attaches each to a
 *  nearby Place (on the Trip, if any) or creates one. Sequential so files of one batch
 *  group with each other. `lang` names new Places. */
export async function uploadTripPhotos(
  to: Dest,
  files: File[],
  lang: string,
  onProgress?: (n: number, m: number) => void,
): Promise<TripPhotoSummary> {
  const summary: TripPhotoSummary = {
    attached: 0,
    created: 0,
    duplicate: 0,
    failed: [],
  };
  for (const [i, file] of files.entries()) {
    onProgress?.(i + 1, files.length);
    try {
      summary[(await uploadOne(to, file, lang)).status]++;
    } catch (e: unknown) {
      summary.failed.push({ file: file.name, reason: errorMessage(e) });
    }
  }
  return summary;
}
