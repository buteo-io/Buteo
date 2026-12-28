// Photo overviews: photos of Places and Overnight spots grouped by the day
// they were taken: inside a Trip the timeline's day (lib/days.ts, 04:00 cut),
// outside one the plain local date.

import type { TFunction } from "i18next";
import type { Media } from "../api";
import { dayOf, startDay } from "./days";
import { fmtDay } from "./time";

/** Where photos hang: a Place or an Overnight spot. */
export type PhotoSource = {
  id: string;
  name: string;
  /** Category icon of a Place, moon of an Overnight spot. */
  icon: string;
  /** Its page. */
  to: string;
  media?: Media[];
};
export type PhotoGroup = { source: PhotoSource; media: Media[] };
export type PhotoDay = {
  date: Date;
  /** Day N of the Trip; null outside it or without a Trip. */
  n: number | null;
  groups: PhotoGroup[];
};

/** When a photo was taken: its Capture time, else when it was uploaded. */
export const shotTime = (m: Pick<Media, "taken_at" | "created_at">) =>
  m.taken_at ?? m.created_at;

const ms = (m: Media) => Date.parse(shotTime(m));

/** Local midnight of the day a photo was taken. */
export function photoDate(m: Pick<Media, "taken_at" | "created_at">): Date {
  const d = new Date(shotTime(m));
  d.setHours(0, 0, 0, 0);
  return d;
}

/** "Lake · Day 3, Wed 25 Feb", or without Day N outside a Trip. */
export const shotCaption = (
  name: string,
  n: number | null,
  date: Date,
  t: TFunction,
  lang: string,
) => `${name} · ${n ? `${t("trip.dayN", { n })}, ` : ""}${fmtDay(date, lang)}`;

/** Photos in all `groups`. */
export const photoCount = (groups: { media: Media[] }[]) =>
  groups.reduce((a, g) => a + g.media.length, 0);

/** Photos of `sources` by day, oldest first; within a day one group per
 *  source, ordered by its first photo. */
export function photoDays(
  sources: PhotoSource[],
  trip?: { started_at: string; ended_at: string | null },
): PhotoDay[] {
  const days = new Map<number, Map<PhotoSource, Media[]>>();
  const first = trip && startDay(trip.started_at).getTime();
  for (const s of sources)
    for (const m of s.media ?? []) {
      // Same day as the timeline: 04:00 cut, but never before Day 1.
      const k = trip
        ? Date.parse(shotTime(m)) >= Date.parse(trip.started_at)
          ? Math.max(dayOf(shotTime(m)).getTime(), first!)
          : dayOf(shotTime(m)).getTime()
        : photoDate(m).getTime();
      const day = days.get(k) ?? new Map<PhotoSource, Media[]>();
      days.set(k, day);
      day.set(s, [...(day.get(s) ?? []), m]);
    }
  const last = trip?.ended_at ? dayOf(trip.ended_at).getTime() : Infinity;
  return [...days]
    .sort(([a], [b]) => a - b)
    .map(([k, day]) => ({
      date: new Date(k),
      // Round: DST days are 23 or 25 hours long.
      n:
        first !== undefined && k >= first && k <= last
          ? Math.round((k - first) / 864e5) + 1
          : null,
      groups: [...day]
        .map(([source, media]) => ({
          source,
          media: media.sort((a, b) => ms(a) - ms(b)),
        }))
        .sort((a, b) => ms(a.media[0]) - ms(b.media[0])),
    }));
}
