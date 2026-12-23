import type { Trip } from "../api";

export type Range = { from: string; to: string };

/** Value for <input type="datetime-local">. */
export function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const dayBounds = (offset: number): Range => {
  const start = new Date();
  start.setDate(start.getDate() + offset);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setHours(23, 59, 0, 0);
  return { from: toLocalInput(start), to: toLocalInput(end) };
};

// The same presets as the old UI's trip modal.
export const presets = {
  today: () => dayBounds(0),
  yesterday: () => dayBounds(-1),
  lastWeekend: (): Range => {
    const fri = new Date();
    fri.setDate(fri.getDate() - ((fri.getDay() + 2) % 7));
    fri.setHours(12, 0, 0, 0);
    const sun = new Date(fri);
    sun.setDate(fri.getDate() + 2);
    sun.setHours(23, 59, 0, 0);
    return { from: toLocalInput(fri), to: toLocalInput(sun) };
  },
  last7: (): Range => {
    const start = new Date();
    start.setDate(start.getDate() - 7);
    return { from: toLocalInput(start), to: toLocalInput(new Date()) };
  },
  lastMonth: (): Range => {
    const now = new Date();
    const from = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const to = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59);
    return { from: toLocalInput(from), to: toLocalInput(to) };
  },
};

export const fmtDay = (d: Date | string, lang: string) =>
  new Date(d).toLocaleDateString(lang, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });

export const fmtShort = (d: Date | string, lang: string) =>
  new Date(d).toLocaleDateString(lang, { month: "short", day: "numeric" });

export const fmtTime = (d: Date | string, lang: string) =>
  new Date(d).toLocaleTimeString(lang, { hour: "2-digit", minute: "2-digit" });

export const fmtDateTime = (d: Date | string, lang: string) =>
  new Date(d).toLocaleString(lang);

/** "Dec 12 – Dec 20, 2026", or null for an ongoing trip. */
export function tripRange(t: Trip, lang: string): string | null {
  if (!t.ended_at) return null;
  return `${fmtShort(t.started_at, lang)} – ${fmtShort(t.ended_at, lang)}, ${new Date(t.ended_at).getFullYear()}`;
}

/** "5 min ago" in the UI language. */
export function ago(iso: string, lang: string): string {
  const s = (Date.parse(iso) - Date.now()) / 1000;
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: "auto" });
  const abs = Math.abs(s);
  if (abs < 60) return rtf.format(Math.round(s), "second");
  if (abs < 3600) return rtf.format(Math.round(s / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(s / 3600), "hour");
  return rtf.format(Math.round(s / 86400), "day");
}

/** A device counts as live when its last fix is under 2 h old (as in the old UI). */
export const isLive = (iso: string | null | undefined) =>
  !!iso && Date.now() - Date.parse(iso) < 2 * 3600 * 1000;
