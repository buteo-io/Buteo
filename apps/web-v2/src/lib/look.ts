// Colours and labels that are pure presentation.
import type { Position } from "../api";

export const CATEGORIES = [
  "POI",
  "Drinking Water",
  "Camping",
  "Parking",
] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_LOOK: Record<string, { icon: string; color: string }> = {
  POI: { icon: "★", color: "#e76f51" },
  "Drinking Water": { icon: "💧", color: "#2a9d8f" },
  Camping: { icon: "⛺", color: "#6a994e" },
  Parking: { icon: "P", color: "#457b9d" },
};
export const catLook = (c: string) => CATEGORY_LOOK[c] ?? CATEGORY_LOOK.POI;

// Forest & Sun: the colours of the Buteo logo.
const COVERS = [
  "linear-gradient(160deg,#f0c987,#d9a441 30%,#6b7f6f 65%,#284c3e)",
  "linear-gradient(160deg,#eae4d8,#94a595 45%,#1d2a36)",
  "linear-gradient(160deg,#f5dfb4,#5c8a64 55%,#162029)",
  "linear-gradient(160deg,#d9a441,#6b7f6f 45%,#162029)",
  "linear-gradient(160deg,#c9d2c4,#4d6153 50%,#1d2a36)",
];
/** A stable cover gradient per trip, under or instead of its cover photo. */
export function cover(id: string): string {
  let h = 7;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) % 997;
  return COVERS[h % COVERS.length];
}

// Track colours: the same buckets as the old UI.
export type ColorMode = "none" | "weekday" | "speed" | "altitude";
// Sun Gold, a bit deeper so the track reads on light and dark maps.
export const NEUTRAL = "#c98e2b";
export const WEEKDAY_COLORS = [
  "#e63946",
  "#457b9d",
  "#2a9d8f",
  "#e9c46a",
  "#9b5de5",
  "#d62828",
  "#1d3557",
];
const SPEED: [number, string][] = [
  [0, "#1e3a8a"],
  [30, "#1d4ed8"],
  [60, "#0891b2"],
  [90, "#16a34a"],
  [120, "#ca8a04"],
  [Infinity, "#dc2626"],
];
const ALTITUDE: [number, string][] = [
  [100, "#0284c7"],
  [300, "#16a34a"],
  [700, "#ca8a04"],
  [1200, "#ea580c"],
  [1800, "#dc2626"],
  [Infinity, "#78716c"],
];

export function colorOf(mode: ColorMode, p: Position): string {
  if (mode === "weekday") {
    // Monday first, like the legend.
    return WEEKDAY_COLORS[(new Date(p.time_id).getDay() + 6) % 7];
  }
  if (mode === "speed") {
    const v = p.speed ?? 0;
    return v <= 0 ? SPEED[0][1] : SPEED.find(([max]) => v < max)![1];
  }
  if (mode === "altitude") {
    if (p.altitude == null) return NEUTRAL;
    return ALTITUDE.find(([max]) => p.altitude! < max)![1];
  }
  return NEUTRAL;
}

/** Swatches and labels for the legend. */
export function legend(mode: ColorMode): { color: string; label: string }[] {
  if (mode === "speed")
    return SPEED.map(([max, color], i) => ({
      color,
      label: i === 0 ? "0" : max === Infinity ? "120+" : `<${max}`,
    }));
  if (mode === "altitude")
    return ALTITUDE.map(([max, color]) => ({
      color,
      label: max === Infinity ? "1800+" : `<${max}`,
    }));
  if (mode === "weekday")
    return WEEKDAY_COLORS.map((color, i) => ({ color, label: String(i) }));
  return [{ color: NEUTRAL, label: "" }];
}
