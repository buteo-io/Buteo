// The Share link page: public route without a session, password gate,
// owner preview, photos on their day, rough areas and held-back days.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { PublicShare } from "../api";

type MapProps = {
  places?: { id: string }[];
  spots?: { id: string }[];
  areas?: { meters: number }[];
};
vi.mock("../components/MapView", () => ({
  MapView: (p: MapProps) => (
    <div
      data-testid="map"
      data-places={p.places?.map((x) => x.id).join(",")}
      data-spots={p.spots?.map((x) => x.id).join(",")}
      data-areas={p.areas?.map((x) => x.meters).join(",")}
    />
  ),
}));

import i18n from "../i18n";
import { App } from "../App";
import { UiProvider } from "../ui";
import { navigate } from "../lib/router";
import { SharePreview } from "../components/SharePreview";

// Local wall-clock time, so the tests pass in any time zone.
const at = (d: number, h: number) => new Date(2026, 11, d, h).toISOString();
const img = (id: string, taken_on: string) => ({
  id,
  media_type: "image" as const,
  mime_type: "image/jpeg",
  taken_on,
});
const share = (over: Partial<PublicShare> = {}): PublicShare => ({
  trip_name: "Norway",
  trip_description: "Fjords",
  started_at: at(1, 9),
  ended_at: at(3, 20),
  blur_meters: 500,
  delay_hours: 0,
  ongoing: false,
  positions: [
    { time_id: at(1, 10), lat: 60, lon: 10 },
    { time_id: at(2, 10), lat: 61, lon: 10 },
    { time_id: at(3, 10), lat: 62, lon: 10 },
  ],
  places: [
    {
      id: "p1",
      name: "Lake",
      notes: null,
      lat: 62,
      lon: 10,
      place_category: "POI",
      media: [img("a", "2026-12-01"), img("b", "2026-12-03")],
    },
  ],
  overnight_spots: [
    {
      id: "s1",
      name: "Quiet bay",
      notes: null,
      lat: 61,
      lon: 10,
      nights_count: 2,
      media: [],
    },
  ],
  language: null,
  ...over,
});

let data = share();
let password: string | null = null;
let unlocked = false;
const calls: string[] = [];

beforeEach(async () => {
  data = share();
  password = null;
  unlocked = false;
  calls.length = 0;
  await i18n.changeLanguage("en");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const path = url.replace(/^\/api/, "");
      calls.push(`${method} ${path}`);
      const json = (status: number, body: unknown) =>
        new Response(JSON.stringify(body), { status });
      if (path === "/share/tok/verify") {
        const ok = JSON.parse(String(init?.body)).password === password;
        unlocked ||= ok;
        return ok
          ? json(200, { ok: true })
          : json(401, { detail: "Incorrect password" });
      }
      if (path === "/share/tok")
        return password && !unlocked
          ? json(401, { detail: "PASSWORD_REQUIRED" })
          : json(200, data);
      if (path === "/share-links/l1/preview") return json(200, data);
      return json(404, { detail: "not in the fake API" });
    }),
  );
});
afterEach(() => vi.useRealTimers());

const settle = async () => {
  for (let k = 0; k < 5; k++)
    await act(() => new Promise((r) => setTimeout(r, 0)));
};
async function showPublic() {
  navigate("/share/tok", true);
  render(<App />);
  await settle();
}
const section = (day: string) =>
  screen.getByText(day).closest("section") as HTMLElement;
const thumbs = (el: HTMLElement) =>
  [...el.querySelectorAll(".ph img")].map((i) => i.getAttribute("src"));

describe("public Share link page", () => {
  it("shows the link's language without changing the viewer's own", async () => {
    data = share({ language: "de" });
    await showPublic();
    expect(screen.getByText("Tag für Tag")).toBeVisible();
    expect(screen.getByText("Tag für Tag").closest("[lang]")).toHaveAttribute(
      "lang",
      "de",
    );
    expect(document.documentElement.lang).toBe("en");
    expect(i18n.language).toBe("en");
    expect(localStorage.getItem("i18nextLng")).toBe("en");
  });

  it("renders without a session and asks no owner endpoint", async () => {
    await showPublic();
    expect(screen.getByRole("heading", { name: "Norway" })).toBeVisible();
    expect(screen.getByText("Fjords")).toBeVisible();
    expect(screen.queryByText("Sign in")).toBeNull();
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(calls.every((c) => c.startsWith("GET /share/tok"))).toBe(true);
  });

  it("asks for the password, verifies it, then shows the page", async () => {
    password = "secret";
    await showPublic();
    expect(screen.getByText(/This trip is protected/)).toBeVisible();
    const input = screen.getByPlaceholderText("Password");
    fireEvent.change(input, { target: { value: "nope" } });
    fireEvent.submit(input.closest("form")!);
    await settle();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "That password doesn't fit.",
    );
    fireEvent.change(input, { target: { value: "secret" } });
    fireEvent.submit(input.closest("form")!);
    await settle();
    expect(calls).toContain("POST /share/tok/verify");
    expect(screen.getByRole("heading", { name: "Norway" })).toBeVisible();
  });

  it("says when a link doesn't work", async () => {
    navigate("/share/gone", true);
    render(<App />);
    await settle();
    expect(screen.getByText(/This link doesn't work/)).toBeVisible();
  });

  it("puts photos on the day they were taken, from the share URLs", async () => {
    await showPublic();
    expect(thumbs(section("Day 1"))).toEqual(["/api/share/tok/media/a/thumb"]);
    expect(thumbs(section("Day 3"))).toEqual(["/api/share/tok/media/b/thumb"]);
    expect(within(section("Day 2")).queryByText("Lake")).toBeNull();
    // The viewer steps through every photo of the page, without delete.
    await act(
      () => void fireEvent.click(section("Day 1").querySelector(".ph")!),
    );
    const viewer = within(screen.getByRole("dialog"));
    expect(viewer.getByText(/^Lake · Day 1, /)).toBeVisible();
    expect(viewer.queryByRole("button", { name: /Remove/ })).toBeNull();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(viewer.getByText(/^Lake · Day 3, /)).toBeVisible();
  });

  it("shows Overnight spots as areas, never pins, and no edit buttons", async () => {
    await showPublic();
    const route = screen.getByTestId("map");
    expect(route).toHaveAttribute("data-areas", "500");
    expect(route).not.toHaveAttribute("data-spots");
    expect(route).toHaveAttribute("data-places", "p1");
    await act(
      () => void fireEvent.click(screen.getByRole("button", { name: /Slept/ })),
    );
    const step = screen.getAllByTestId("map")[1];
    expect(step).toHaveAttribute("data-areas", "500");
    expect(step).not.toHaveAttribute("data-spots");
    for (const name of [/Full screen/, /Open/, /Edit/, /Here now/])
      expect(screen.queryByRole("button", { name })).toBeNull();
    expect(document.querySelector("a[href]")).toBeNull();
  });

  it("folds the route map away", async () => {
    await showPublic();
    const tog = screen.getByRole("button", { name: /Route/ });
    expect(tog).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(tog);
    expect(tog).toHaveAttribute("aria-expanded", "false");
    expect(tog).toHaveTextContent("Show");
    expect(document.querySelector(".share")).toHaveClass("nomap");
  });
});

describe("held-back days", () => {
  const showAt = async (
    now: string,
    ended: string,
    delay: number,
    ongoing = true,
  ) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(now));
    data = share({ ended_at: ended, delay_hours: delay, ongoing });
    await showPublic();
  };

  it("says in how many hours the next day appears", async () => {
    // Window ends Dec 2, 15:00; Day 3 (from 04:00) shows at Dec 4, 04:00.
    await showAt(at(3, 15), at(2, 15), 24);
    expect(screen.getByText("Day 3 appears here in 13 h")).toBeVisible();
    expect(screen.queryByText(/Home again/)).toBeNull();
  });

  it("says tomorrow when it is a day or more away", async () => {
    // 48 h delay at Dec 3, 02:00: Day 2 began Dec 2, 04:00 and shows
    // Dec 4, 04:00, 26 h from now.
    await showAt(at(3, 2), at(1, 2), 48);
    expect(screen.getByText("Day 2 appears here tomorrow")).toBeVisible();
  });

  it("holds nothing back once the Trip has ended", async () => {
    await showAt(at(9, 15), at(3, 20), 24, false);
    expect(screen.queryByText(/appears here/)).toBeNull();
    expect(screen.getByText(/Home again/)).toBeVisible();
  });

  it("trusts the API over the clock: no next day when not ongoing", async () => {
    // The window end trails now by the delay, but the link's share range ended there.
    await showAt(at(3, 15), at(2, 15), 24, false);
    expect(screen.queryByText(/appears here/)).toBeNull();
  });
});

describe("owner preview", () => {
  it("loads the preview endpoint and the owner's media URLs", async () => {
    const onClose = vi.fn();
    render(
      <UiProvider>
        <SharePreview linkId="l1" onClose={onClose} />
      </UiProvider>,
    );
    await settle();
    expect(calls).toEqual(["GET /share-links/l1/preview"]);
    expect(thumbs(section("Day 1"))).toEqual(["/api/media/a/thumb"]);
    expect(screen.getByTestId("map")).toHaveAttribute("data-areas", "500");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalled();
  });
});
