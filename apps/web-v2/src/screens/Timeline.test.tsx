// The trip page's Timeline: rows open their day's section on a step map.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { OvernightSpot, Place, Position } from "../api";
import type { Day } from "../lib/days";

vi.mock("../components/MapView", () => ({
  MapView: (p: {
    highlight?: Position[];
    places?: Place[];
    spots?: OvernightSpot[];
  }) => (
    <div
      data-testid="map"
      data-highlight={p.highlight?.map((x) => x.id).join(",")}
      data-places={p.places?.map((x) => x.id).join(",")}
      data-spots={p.spots?.map((x) => x.id).join(",")}
    />
  ),
}));

import "../i18n";
import { Timeline } from "./TripPage";

const pos = (id: number): Position => ({
  id,
  time_id: new Date(2026, 1, 14 + id).toISOString(),
  lat: 47 + id / 10,
  lon: 10,
  altitude: null,
  speed: 50,
  satellites: null,
});
const track = [1, 2, 3, 4].map(pos);
const place: Place = {
  id: "p1",
  name: "Lake",
  lon: 10,
  lat: 47.3,
  notes: null,
  place_category: "POI",
  trip_ids: ["t1"],
};
const spot: OvernightSpot = {
  id: "s1",
  trip_id: "t1",
  name: "Quiet bay",
  notes: null,
  lon: 10,
  lat: 47.4,
  nights_count: 1,
  last_stay_at: track[3].time_id,
};
const day = (n: number, t: Position[], extra: Partial<Day> = {}): Day => ({
  n,
  date: new Date(2026, 1, 13 + n),
  km: 20,
  movingS: 3600,
  track: t,
  places: [],
  spots: [],
  ...extra,
});
const days = [
  day(1, track.slice(0, 2)),
  day(2, track.slice(1), { places: [place], spots: [spot] }),
];

const renderTimeline = (owner: boolean) =>
  render(
    <Timeline
      trip={{ id: "t1", ended_at: null }}
      days={days}
      positions={track}
      owner={owner}
    />,
  );
const rows = () =>
  screen.getAllByRole("button", { name: /Travelled|Lake|Slept/ });

describe("Timeline step maps", () => {
  beforeEach(() => window.history.replaceState(null, "", "/"));

  it("opens the day's section under the row, one at a time", () => {
    renderTimeline(true);
    const [drive1, drive2] = rows();
    expect(drive1).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("map")).toBeNull();

    fireEvent.click(drive1);
    expect(drive1).toHaveAttribute("aria-expanded", "true");
    const box = document.getElementById(drive1.getAttribute("aria-controls")!);
    expect(box).toHaveClass("open");
    expect(screen.getByTestId("map")).toHaveAttribute("data-highlight", "1,2");

    fireEvent.click(drive2);
    expect(drive1).toHaveAttribute("aria-expanded", "false");
    expect(drive2).toHaveAttribute("aria-expanded", "true");
    expect(box).not.toHaveClass("open");
    // The closing map goes once its fold has closed.
    fireEvent.transitionEnd(box!);
    expect(screen.getAllByTestId("map")).toHaveLength(1);
    expect(screen.getByTestId("map")).toHaveAttribute(
      "data-highlight",
      "2,3,4",
    );
  });

  it("closes on a second tap", () => {
    renderTimeline(true);
    const [drive1] = rows();
    fireEvent.click(drive1);
    fireEvent.click(drive1);
    expect(drive1).toHaveAttribute("aria-expanded", "false");
    expect(
      document.getElementById(drive1.getAttribute("aria-controls")!),
    ).not.toHaveClass("open");
  });

  it("shows the Place and the owner's Overnight spot on their maps", () => {
    renderTimeline(true);
    fireEvent.click(screen.getByRole("button", { name: /Lake/ }));
    expect(screen.getByTestId("map")).toHaveAttribute("data-places", "p1");
    fireEvent.click(screen.getByRole("button", { name: /Slept/ }));
    fireEvent.transitionEnd(document.getElementById("stepmap-place-p1")!);
    expect(screen.getByTestId("map")).toHaveAttribute("data-spots", "s1");
  });

  it("gives the owner Full screen and Open buttons", () => {
    renderTimeline(true);
    fireEvent.click(screen.getByRole("button", { name: /Slept/ }));
    expect(
      screen.getByRole("button", { name: "Open Overnight spot" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Full screen" }));
    expect(window.location.pathname + window.location.search).toBe(
      "/map?back=1&trip=t1&day=2",
    );
  });

  it("shows no buttons, no Here now and no exact Overnight spot to others", () => {
    renderTimeline(false);
    expect(screen.queryByRole("button", { name: /Here now/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Slept/ }));
    expect(screen.getByTestId("map")).not.toHaveAttribute("data-spots");
    expect(screen.queryByRole("button", { name: "Full screen" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Open Overnight spot" }),
    ).toBeNull();
  });
});
