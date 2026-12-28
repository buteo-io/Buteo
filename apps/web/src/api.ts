// Cookie-based auth: backend sets an httpOnly Secure SameSite=Strict cookie
// at /auth/login. Browser auto-attaches it on subsequent requests via
// `credentials: 'include'`. We never read or store the token in JS.
//
// Resource IDs in the public API are UUID strings (public_id), not integers.

// Cookie-authenticated fetch that throws the API's error message on non-2xx.
// No default headers: uploads must let the browser set the multipart type.
async function raw(path: string, init?: RequestInit): Promise<Response> {
  const r = await fetch(`/api${path}`, { ...init, credentials: "include" });
  if (!r.ok) throw new Error(await readError(r));
  return r;
}

async function http<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(init?.headers as Record<string, string> | undefined),
  };
  const r = await raw(path, { ...init, headers });
  if (r.status === 204) return undefined as T;
  return (await r.json()) as T;
}

function upload<T>(
  path: string,
  file: File,
  headers?: Record<string, string>,
  fields?: Record<string, string | number | undefined>,
): Promise<T> {
  const body = new FormData();
  body.append("file", file);
  for (const [k, v] of Object.entries(fields ?? {}))
    if (v !== undefined) body.append(k, String(v));
  return raw(path, { method: "POST", body, ...(headers && { headers }) }).then(
    (r) => r.json(),
  );
}

// FastAPI errors come in two shapes:
//   - HTTPException:  {"detail": "string"}
//   - Pydantic 422:   {"detail": [{loc, msg, type, ...}, ...]}
// Either way, we want a single human-readable line, not raw JSON.
type FastApiValidationError = {
  loc?: (string | number)[];
  msg?: string;
  type?: string;
};

type FastApiError = {
  detail?: string | FastApiValidationError[];
};

export async function readError(r: Response): Promise<string> {
  const text = await r.text();
  if (!text) return r.statusText || `HTTP ${r.status}`;
  try {
    const j = JSON.parse(text) as FastApiError;
    const d = j.detail;
    if (typeof d === "string") return d;
    if (Array.isArray(d) && d.length > 0) {
      // Drop the "body."/"query." prefix from loc; keep just the field name.
      // Also strip Pydantic's "Value error, " prefix that wraps custom messages.
      return d
        .map((e: FastApiValidationError) => {
          const field = Array.isArray(e.loc) ? e.loc.slice(1).join(".") : "";
          const msg = String(e.msg || "").replace(/^Value error,\s*/i, "");
          return field ? `${field}: ${msg}` : msg;
        })
        .join("; ");
    }
  } catch {
    // not JSON — fall through to raw
  }
  return text;
}

export type Language = "en" | "de";
/** `language`: null until the user picks one; the browser decides meanwhile. */
export type Me = {
  id: string;
  email: string;
  features: string[];
  language: Language | null;
};
export type Device = {
  id: string;
  imei: string;
  name: string;
  last_seen_at?: string | null;
};
export type Entity = {
  id: string;
  type: string;
  name: string;
  avatar_icon?: string | null;
  metadata?: Record<string, unknown> | null;
  devices: Device[];
};
export type Position = {
  id: number;
  time_id: string;
  lon: number;
  lat: number;
  altitude: number | null;
  speed: number | null;
  satellites: number | null;
};

export type Place = {
  id: string;
  name: string;
  lon: number;
  lat: number;
  notes: string | null;
  place_category: "POI" | "Drinking Water" | "Camping" | "Parking";
  // public ids of trips this place is linked to (many-to-many)
  trip_ids: string[];
  // media attached to this place
  media?: Media[];
};

/** Raw EXIF Capture time; the server converts it the same way as on upload. */
export type ExifTime = {
  datetime_original: string;
  offset_time_original?: string;
  subsec_time_original?: string;
};

/** A resized photo's original: its SHA-256, position and raw EXIF Capture time. */
export type PhotoMeta = Partial<ExifTime> & {
  sha256: string;
  lat: number;
  lon: number;
};

export type TripPhotoResult = {
  status: "created" | "attached" | "duplicate";
  place_id: string;
  media_id: string;
};

/** `trip_id`: the Trip the photo went on; null without one and for duplicates. */
export type PhotoResult = TripPhotoResult & { trip_id: string | null };

export type Media = {
  id: string;
  filename_original: string;
  media_type: "image" | "video";
  mime_type: string;
  size_bytes: number;
  created_at: string;
  /** Capture time (UTC); owner-only, null when unknown. */
  taken_at: string | null;
};

export type OvernightSpot = {
  id: string;
  trip_id: string;
  name: string;
  notes: string | null;
  lon: number;
  lat: number;
  nights_count: number;
  last_stay_at: string;
  created_at?: string;
  // media attached to this overnight spot
  media?: Media[];
};

export type OvernightSpotDetect = {
  status: string;
  created: number;
  updated: number;
  last_checked_position_time: string | null;
};

export type Trip = {
  id: string;
  device_id: string;
  name: string;
  description: string | null;
  started_at: string;
  // null = ongoing trip (effective end is "now" until closed via /end)
  ended_at: string | null;
  /** A photo of the trip's Places or Overnight spots; may point at a deleted one. */
  cover_media_id?: string | null;
  /** Only on GET /trips; null there if computing it failed. */
  summary?: TripSummary | null;
};

export type TripSummary = {
  distance_km: number;
  moving_s: number;
  /** Media of the Trip's Places and Overnight spots. */
  photos: number;
  /** null = Overnight spot detection never ran for this Trip. */
  overnight_spots: number | null;
  nights: number | null;
};

export type TripStats = {
  distance_km: number;
  duration_s: number;
  moving_s: number;
  max_speed_kmh: number;
  avg_speed_kmh: number;
  moving_avg_speed_kmh: number;
  overnights: number;
  points: number;
};

export type ShareLink = {
  id: string;
  trip_id: string;
  name: string;
  description: string | null;
  share_started_at: string | null;
  share_ended_at: string | null;
  delay_hours: number;
  blur_meters: number;
  is_active: boolean;
  has_password?: boolean;
  /** Share every Place and Overnight spot of the Trip, including new ones; the id lists are then ignored. */
  include_all: boolean;
  /** The public page's language; null follows the account language. */
  language: Language | null;
  place_ids: string[];
  overnight_spot_ids: string[];
  created_at: string;
  updated_at: string;
};

/** `password`: set or change it; "" removes it; omitted keeps it. */
export type ShareLinkBody = Omit<
  ShareLink,
  "id" | "created_at" | "updated_at" | "has_password"
> & { password?: string };

export type ShareLinkSecret = ShareLink & {
  token: string;
};

function qs(params: Record<string, string | number | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : "";
}

export const api = {
  login: (email: string, password: string) =>
    http<{ access_token: string }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  logout: () => http<void>("/auth/logout", { method: "POST" }),
  me: () => http<Me>("/me"),
  setLanguage: (language: Language | null) =>
    http<Me>("/me", { method: "PATCH", body: JSON.stringify({ language }) }),
  entities: () => http<Entity[]>("/entities"),
  latest: (id: string) =>
    http<Position | null>(`/devices/${id}/positions/latest`),
  history: (id: string, from?: string, to?: string, limit = 50000) =>
    http<Position[]>(`/devices/${id}/positions${qs({ from, to, limit })}`),
  deletePosition: (deviceId: string, positionId: number) =>
    http<void>(`/devices/${deviceId}/positions/${positionId}`, {
      method: "DELETE",
    }),

  trips: () => http<Trip[]>("/trips"),
  createTrip: (body: Omit<Trip, "id">) =>
    http<Trip>("/trips", { method: "POST", body: JSON.stringify(body) }),
  updateTrip: (id: string, body: Omit<Trip, "id">) =>
    http<Trip>(`/trips/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteTrip: (id: string) => http<void>(`/trips/${id}`, { method: "DELETE" }),
  endTrip: (id: string, ended_at?: string) =>
    http<Trip>(`/trips/${id}/end`, {
      method: "POST",
      body: JSON.stringify(ended_at ? { ended_at } : {}),
    }),
  tripStats: (id: string) => http<TripStats>(`/trips/${id}/stats`),
  tripPositions: (id: string) => http<Position[]>(`/trips/${id}/positions`),
  tripPlaces: (id: string) => http<Place[]>(`/trips/${id}/places`),
  // `lang` picks the language of a new Place's Default name.
  uploadTripPhoto: (
    tripId: string,
    file: File,
    lang: string,
    meta?: PhotoMeta,
  ) =>
    upload<TripPhotoResult>(
      `/trips/${tripId}/photos`,
      file,
      { "Accept-Language": lang },
      meta,
    ),
  // `trip`: "auto" puts the photo on the Trip spanning its Capture time, else on no Trip.
  uploadPhoto: (
    file: File,
    lang: string,
    trip: "auto" | "none",
    meta?: PhotoMeta,
  ) =>
    upload<PhotoResult>(
      "/photos",
      file,
      { "Accept-Language": lang },
      { ...meta, trip },
    ),
  knownHashesAll: (hashes: string[], captures: (PhotoMeta & ExifTime)[]) =>
    http<{ known: string[] }>("/media/known-hashes", {
      method: "POST",
      body: JSON.stringify({ hashes, captures }),
    }),
  knownHashes: (
    tripId: string,
    hashes: string[],
    captures: (PhotoMeta & ExifTime)[],
  ) =>
    http<{ known: string[] }>(`/trips/${tripId}/media/known-hashes`, {
      method: "POST",
      body: JSON.stringify({ hashes, captures }),
    }),
  tripOvernightSpots: (id: string) =>
    http<OvernightSpot[]>(`/trips/${id}/overnight-spots`),
  /** Every Overnight spot of every Trip, most recent stay first. */
  overnightSpots: () => http<OvernightSpot[]>("/overnight-spots"),
  detectTripOvernightSpots: (id: string) =>
    http<OvernightSpotDetect>(`/trips/${id}/overnight-spots/detect`, {
      method: "POST",
    }),
  exportTripGpx: async (tripId: string, includeMetadata: boolean) => {
    const r = await raw(
      `/trips/${tripId}/export.gpx${qs({ include_metadata: includeMetadata ? "true" : "false" })}`,
    );
    return await r.blob();
  },
  exportDeviceGpx: async (deviceId: string, from: string, to: string) => {
    const r = await raw(`/devices/${deviceId}/export.gpx${qs({ from, to })}`);
    return await r.blob();
  },

  places: () => http<Place[]>("/places"),
  createPlace: (body: Omit<Place, "id">) =>
    http<Place>("/places", { method: "POST", body: JSON.stringify(body) }),
  updatePlace: (id: string, body: Omit<Place, "id">) =>
    http<Place>(`/places/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  deletePlace: (id: string) =>
    http<void>(`/places/${id}`, { method: "DELETE" }),

  uploadPlaceMedia: (placeId: string, file: File) =>
    upload<Media>(`/places/${placeId}/media`, file),
  deletePlaceMedia: (placeId: string, mediaId: string) =>
    http<void>(`/places/${placeId}/media/${mediaId}`, { method: "DELETE" }),
  serveMedia: (mediaId: string) => `/api/media/${mediaId}/serve`,
  serveMediaThumb: (mediaId: string) => `/api/media/${mediaId}/thumb`,

  updateOvernightSpot: (
    id: string,
    body: { name: string; notes: string | null },
  ) =>
    http<OvernightSpot>(`/overnight-spots/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),

  uploadOvernightSpotMedia: (spotId: string, file: File) =>
    upload<Media>(`/overnight-spots/${spotId}/media`, file),
  deleteOvernightSpotMedia: (spotId: string, mediaId: string) =>
    http<void>(`/overnight-spots/${spotId}/media/${mediaId}`, {
      method: "DELETE",
    }),

  shareLinks: () => http<ShareLink[]>("/share-links"),
  createShareLink: (body: ShareLinkBody) =>
    http<ShareLinkSecret>("/share-links", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateShareLink: (id: string, body: Partial<ShareLinkBody>) =>
    http<ShareLink>(`/share-links/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  rotateShareLink: (id: string) =>
    http<ShareLinkSecret>(`/share-links/${id}/rotate`, { method: "POST" }),
  deleteShareLink: (id: string) =>
    http<void>(`/share-links/${id}`, { method: "DELETE" }),

  // What a Share link's visitor sees. Throws "PASSWORD_REQUIRED" until unlocked.
  publicShare: (token: string) => http<PublicShare>(`/share/${token}`),
  unlockShare: (token: string, password: string) =>
    http<{ ok: boolean }>(`/share/${token}/verify`, {
      method: "POST",
      body: JSON.stringify({ password }),
    }),
  shareMedia: (token: string, mediaId: string) =>
    `/api/share/${token}/media/${mediaId}`,
  shareMediaThumb: (token: string, mediaId: string) =>
    `/api/share/${token}/media/${mediaId}/thumb`,
  // The owner's view of the same page: any state, no password.
  shareLinkPreview: (id: string) =>
    http<PublicShare>(`/share-links/${id}/preview`),
};

/** `taken_on`: local day (from 04:00, like the timeline) of the Capture time (upload time if unknown), YYYY-MM-DD. */
export type PublicMedia = Pick<Media, "id" | "media_type" | "mime_type"> & {
  taken_on: string;
};
export type PublicPlace = Omit<Place, "trip_ids" | "media"> & {
  media: PublicMedia[];
};
export type PublicSpot = Pick<
  OvernightSpot,
  "id" | "name" | "notes" | "lon" | "lat" | "nights_count"
> & { media: PublicMedia[] };
export type PublicShare = {
  trip_name: string;
  trip_description: string | null;
  started_at: string;
  /** End of what the link shows: the Trip's end, or now minus the delay. */
  ended_at: string | null;
  blur_meters: number;
  delay_hours: number;
  /** More track can still appear through this link: the end trails now minus the delay. */
  ongoing: boolean;
  positions: { time_id: string; lon: number; lat: number }[];
  places: PublicPlace[];
  overnight_spots: PublicSpot[];
  /** The link's, else the owner's language; null: the viewer's browser decides. */
  language: Language | null;
};
