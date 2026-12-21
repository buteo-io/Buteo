import { api, Place } from "../api";
import { errorMessage } from "./format";

// Photos within this distance of an existing trip place join that place.
const GROUP_RADIUS_M = 200;

export type TripPhotoResult = {
  placed: number;
  created: number;
  rejected: { file: string; reason: string }[];
};

export function distanceM(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

function nearestPlace(
  places: Place[],
  pos: { lat: number; lon: number },
): Place | undefined {
  let best: Place | undefined;
  let bestDist = GROUP_RADIUS_M;
  for (const p of places) {
    const d = distanceM(p, pos);
    if (d <= bestDist) {
      best = p;
      bestDist = d;
    }
  }
  return best;
}

async function readGeoTag(
  file: File,
): Promise<{ lat: number; lon: number; date: Date } | null> {
  // Lazy: keeps exifr out of the main bundle.
  const { default: exifr } = await import("exifr");
  // Unreadable/unsupported files count as "no location".
  const exif = await exifr.parse(file).catch(() => null);
  const lat = exif?.latitude;
  const lon = exif?.longitude;
  // Some phones write 0/0 when they have no fix.
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || (!lat && !lon))
    return null;
  // No capture date: name the place after the upload day.
  const date =
    exif.DateTimeOriginal instanceof Date ? exif.DateTimeOriginal : new Date();
  return { lat, lon, date };
}

/** Place each photo at its EXIF GPS position on the given trip: attach it to
 *  the nearest trip place within GROUP_RADIUS_M, else create a new POI. Runs
 *  sequentially so photos of one batch group with each other. */
export async function uploadTripPhotos(
  tripId: string,
  files: File[],
  placeName: (date: Date) => string,
  noLocationReason: string,
): Promise<TripPhotoResult> {
  // Fresh from the server: the app's place list may not be loaded yet.
  const tripPlaces = await api.tripPlaces(tripId);
  const result: TripPhotoResult = { placed: 0, created: 0, rejected: [] };
  for (const file of files) {
    const exif = await readGeoTag(file);
    if (!exif) {
      result.rejected.push({ file: file.name, reason: noLocationReason });
      continue;
    }
    let place = nearestPlace(tripPlaces, exif);
    const isNew = !place;
    try {
      if (!place) {
        place = await api.createPlace({
          name: placeName(exif.date),
          notes: null,
          place_category: "POI",
          lat: exif.lat,
          lon: exif.lon,
          trip_ids: [tripId],
        });
      }
      await api.uploadPlaceMedia(place.id, file);
    } catch (e: unknown) {
      // Don't leave an empty place behind when its first upload fails.
      if (isNew && place) await api.deletePlace(place.id).catch(() => {});
      result.rejected.push({ file: file.name, reason: errorMessage(e) });
      continue;
    }
    if (isNew) {
      tripPlaces.push(place);
      result.created++;
    }
    result.placed++;
  }
  return result;
}
