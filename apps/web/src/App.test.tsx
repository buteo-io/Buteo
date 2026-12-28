// Characterization tests for App: pin current behaviour of the main flows so
// refactors of App's state handling can be checked against them.
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { Place, ShareLink, Trip } from "./api";

const { apiMock, mapHandle } = vi.hoisted(() => {
  const fns: Record<string, ReturnType<typeof vi.fn>> = {};
  // Any MapHandle method resolves to a lazily created vi.fn.
  const mapHandle = new Proxy(fns, {
    get: (target, key: string) => (target[key] ??= vi.fn()),
  });
  return { apiMock: {} as Record<string, ReturnType<typeof vi.fn>>, mapHandle };
});

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return { ...actual, api: apiMock };
});
vi.mock("./components/Map", () => ({
  useTrackMap: () => ({ map: { current: mapHandle }, ready: true }),
}));
vi.mock("./auth", () => ({
  useAuth: () => ({
    me: { id: "u1", email: "a@b.c", features: [] },
    logout: vi.fn(),
  }),
}));

import i18n from "./i18n";
import App from "./App";
import { DateRangeProvider } from "./contexts/DateRangeContext";
import { EntityProvider } from "./contexts/EntityContext";
import { MapStateProvider } from "./contexts/MapStateContext";
import { toLocalInput } from "./utils/time";

const trip: Trip = {
  id: "t1",
  device_id: "d1",
  name: "Norway",
  description: null,
  started_at: "2025-06-01T00:00:00Z",
  ended_at: "2025-06-10T00:00:00Z",
};
const place: Place = {
  id: "p1",
  name: "Lake",
  lon: 1,
  lat: 2,
  notes: null,
  place_category: "POI",
  trip_ids: ["t1"],
};
const link: ShareLink = {
  id: "s1",
  trip_id: "t1",
  name: "Family",
  description: null,
  share_started_at: null,
  share_ended_at: null,
  delay_hours: 72,
  blur_meters: 0,
  is_active: true,
  place_ids: [],
  overnight_spot_ids: [],
  created_at: "2025-06-01T00:00:00Z",
  updated_at: "2025-06-01T00:00:00Z",
};
const pos = {
  time_id: "2025-06-02T00:00:00Z",
  lon: 5,
  lat: 6,
  altitude: null,
  speed: null,
  satellites: null,
};
const spot = {
  id: "o1",
  trip_id: "t1",
  name: "Camp",
  notes: null,
  lon: 5,
  lat: 6,
  nights_count: 1,
};

function mapFn(name: string) {
  return (mapHandle as unknown as Record<string, ReturnType<typeof vi.fn>>)[
    name
  ];
}
function lastCb<T>(name: string): T {
  return mapFn(name).mock.lastCall![0] as T;
}

beforeEach(() => {
  vi.clearAllMocks();
  for (const k of Object.keys(apiMock)) delete apiMock[k];
  Object.assign(apiMock, {
    entities: vi.fn().mockResolvedValue([
      {
        id: "e1",
        type: "car",
        name: "Van",
        devices: [{ id: "d1", imei: "123", name: "Van GPS" }],
      },
    ]),
    places: vi.fn().mockResolvedValue([place]),
    trips: vi.fn().mockResolvedValue([trip]),
    tripStats: vi.fn().mockResolvedValue({
      distance_km: 12,
      duration_s: 86400,
      moving_s: 0,
      max_speed_kmh: 0,
      avg_speed_kmh: 0,
      moving_avg_speed_kmh: 0,
      overnights: 0,
      points: 1,
    }),
    shareLinks: vi.fn().mockResolvedValue([link]),
    history: vi.fn().mockResolvedValue([]),
    latest: vi.fn().mockResolvedValue(null),
    placeMedia: vi.fn().mockResolvedValue([]),
    tripPlaces: vi.fn().mockResolvedValue([]),
    tripOvernightSpots: vi.fn().mockResolvedValue([spot]),
    tripPositions: vi.fn().mockResolvedValue([pos]),
    detectTripOvernightSpots: vi.fn().mockResolvedValue({
      status: "updated",
      created: 2,
      updated: 0,
      last_checked_position_time: null,
    }),
    createPlace: vi.fn(async (body: Omit<Place, "id">) => ({
      ...body,
      id: "p2",
    })),
    updatePlace: vi.fn(async (id: string, body: Omit<Place, "id">) => ({
      ...body,
      id,
    })),
    deletePlace: vi.fn().mockResolvedValue(undefined),
    createShareLink: vi.fn().mockResolvedValue({ ...link, token: "tok" }),
    deleteShareLink: vi.fn().mockResolvedValue(undefined),
    rotateShareLink: vi.fn().mockResolvedValue({ ...link, token: "tok2" }),
  });
  vi.stubGlobal(
    "confirm",
    vi.fn(() => true),
  );
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText: vi.fn().mockResolvedValue(undefined) },
    configurable: true,
  });
  void i18n.changeLanguage("en");
});

async function renderApp() {
  render(
    <DateRangeProvider>
      <EntityProvider>
        <MapStateProvider>
          <App />
        </MapStateProvider>
      </EntityProvider>
    </DateRangeProvider>,
  );
  await waitFor(() => expect(apiMock.tripStats).toHaveBeenCalled());
  await waitFor(() => expect(apiMock.history).toHaveBeenCalled());
}

function openTab(label: string) {
  fireEvent.click(screen.getByRole("button", { name: label }));
}

describe("App", () => {
  it("loads places, trips with stats and share links on mount", async () => {
    await renderApp();
    expect(apiMock.places).toHaveBeenCalledTimes(1);
    expect(apiMock.trips).toHaveBeenCalledTimes(1);
    expect(apiMock.tripStats).toHaveBeenCalledWith("t1");
    expect(apiMock.shareLinks).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(mapFn("setPlaces")).toHaveBeenLastCalledWith([place]),
    );
    openTab("Trips");
    expect(await screen.findByText("Norway")).toBeInTheDocument();
  });

  it("shows the API error in a dismissable banner when a load fails", async () => {
    apiMock.history.mockRejectedValue(new Error("boom"));
    // A successful live poll clears the banner (useLivePoll calls onError(null)),
    // so keep the poll pending to observe the error.
    apiMock.latest.mockReturnValue(new Promise(() => {}));
    await renderApp();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("boom");
    fireEvent.click(within(alert).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("opening a trip loads its track and overnight spots onto the map", async () => {
    await renderApp();
    openTab("Trips");
    fireEvent.click(await screen.findByRole("button", { name: /Norway/ }));
    await waitFor(() =>
      expect(mapFn("setOvernightSpots")).toHaveBeenLastCalledWith([spot]),
    );
    expect(apiMock.detectTripOvernightSpots).toHaveBeenCalledWith("t1");
    expect(apiMock.tripPositions).toHaveBeenCalledWith("t1");
    expect(mapFn("setHistory")).toHaveBeenLastCalledWith([pos]);
    expect(screen.getByText("Detected 2 overnight spots")).toBeInTheDocument();
    // stats count saved spots, so the trip list refetches them after a scan
    await waitFor(() => expect(apiMock.tripStats).toHaveBeenCalledTimes(2));
    expect(document.querySelector(".map-active-trip-name")).toHaveTextContent(
      "Norway",
    );
    // place filter for the selected trip is on
    expect(mapFn("setPlaces")).toHaveBeenLastCalledWith([place]);
  });

  it("creates a place by picking a point on the map", async () => {
    await renderApp();
    openTab("Places");
    fireEvent.click(screen.getByRole("button", { name: "+ Add" }));
    const onClick = lastCb<(lon: number, lat: number) => void>("onMapClick");
    act(() => {
      onClick(10, 20);
    });
    const dialog = await screen.findByRole("dialog", { name: "New Place" });
    fireEvent.change(within(dialog).getAllByRole("textbox")[0], {
      target: { value: "Cafe" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    await waitFor(() =>
      expect(apiMock.createPlace).toHaveBeenCalledWith({
        name: "Cafe",
        notes: null,
        lon: 10,
        lat: 20,
        place_category: "POI",
        trip_ids: [],
      }),
    );
    expect(await screen.findByText('Saved "Cafe"')).toBeInTheDocument();
    // modal flips to edit mode for the created place
    expect(
      await screen.findByRole("dialog", { name: "Edit Place" }),
    ).toBeInTheDocument();
    expect(mapFn("setPlaces")).toHaveBeenLastCalledWith([
      expect.objectContaining({ id: "p2" }),
      place,
    ]);
  });

  it("edits a place from the places panel", async () => {
    await renderApp();
    openTab("Places");
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit Place" });
    fireEvent.change(within(dialog).getAllByRole("textbox")[0], {
      target: { value: "Lake 2" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save changes" }),
    );
    await waitFor(() =>
      expect(apiMock.updatePlace).toHaveBeenCalledWith(
        "p1",
        expect.objectContaining({ name: "Lake 2" }),
      ),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(screen.getByText('Updated "Lake 2"')).toBeInTheDocument();
    expect(screen.getByText("Lake 2")).toBeInTheDocument();
  });

  it("deletes a place from the places panel", async () => {
    await renderApp();
    openTab("Places");
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    await waitFor(() => expect(apiMock.deletePlace).toHaveBeenCalledWith("p1"));
    await waitFor(() =>
      expect(screen.queryByText("Lake")).not.toBeInTheDocument(),
    );
  });

  it("opens place details from the map and deletes from there", async () => {
    await renderApp();
    const onAction =
      lastCb<(a: string, p: Place | null) => void>("onPlaceAction");
    act(() => {
      void onAction("view", place);
    });
    const dialog = await screen.findByRole("dialog", { name: "Lake" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(apiMock.deletePlace).toHaveBeenCalledWith("p1"));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(screen.getByText('Deleted "Lake"')).toBeInTheDocument();
    expect(mapFn("setSelectedMarker")).toHaveBeenCalledWith(null, null);
  });

  it("a background map click closes the details modal", async () => {
    await renderApp();
    act(() => {
      lastCb<(a: string, s: unknown) => void>("onOvernightAction")(
        "view",
        spot,
      );
    });
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    act(() => {
      void lastCb<(a: string, p: Place | null) => void>("onPlaceAction")(
        "view",
        null,
      );
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("creates a share link prefilled from a trip and refetches links", async () => {
    await renderApp();
    openTab("Trips");
    fireEvent.click(await screen.findByRole("button", { name: "Expand trip" }));
    fireEvent.click(screen.getByRole("button", { name: /SHARE/ }));
    fireEvent.click(screen.getByRole("button", { name: "+ Add share link" }));
    const nameInput = await screen.findByPlaceholderText("My shared trip");
    fireEvent.change(nameInput, { target: { value: "Friends" } });
    fireEvent.click(screen.getByRole("button", { name: "Create Share Link" }));
    await waitFor(() =>
      expect(apiMock.createShareLink).toHaveBeenCalledWith(
        expect.objectContaining({ name: "Friends", trip_id: "t1" }),
      ),
    );
    await waitFor(() => expect(apiMock.shareLinks).toHaveBeenCalledTimes(2));
  });

  it("deletes a share link and refetches links", async () => {
    await renderApp();
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("button", { name: /Share/ }));
    const item = (await screen.findByText("Family")).closest("li")!;
    fireEvent.click(within(item).getByRole("button", { name: "Edit" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    await waitFor(() =>
      expect(apiMock.deleteShareLink).toHaveBeenCalledWith("s1"),
    );
    await waitFor(() => expect(apiMock.shareLinks).toHaveBeenCalledTimes(2));
  });

  it("copying a trip share link rotates it and refetches links", async () => {
    await renderApp();
    openTab("Trips");
    fireEvent.click(await screen.findByRole("button", { name: "Expand trip" }));
    fireEvent.click(screen.getByRole("button", { name: /SHARE/ }));
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    await waitFor(() =>
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        `${window.location.origin}/v2/share/tok2`,
      ),
    );
    await waitFor(() => expect(apiMock.shareLinks).toHaveBeenCalledTimes(2));
  });

  it("opens and closes the history range modal; apply reloads history", async () => {
    await renderApp();
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    const dialog = await screen.findByRole("dialog", { name: "History" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "History" }));
    const again = await screen.findByRole("dialog", { name: "History" });
    fireEvent.click(within(again).getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(apiMock.history).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("opens and closes the new-trip modal", async () => {
    await renderApp();
    openTab("Trips");
    fireEvent.click(screen.getByRole("button", { name: "+ Create" }));
    const dialog = await screen.findByRole("dialog", { name: "New Trip" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("App trip flows on the open trip", () => {
  const cooldown = {
    status: "cooldown",
    created: 0,
    updated: 0,
    last_checked_position_time: null,
  };

  async function openTrip() {
    await renderApp();
    openTab("Trips");
    fireEvent.click(await screen.findByRole("button", { name: /Norway/ }));
    await waitFor(() =>
      expect(mapFn("setOvernightSpots")).toHaveBeenLastCalledWith([spot]),
    );
    apiMock.detectTripOvernightSpots.mockResolvedValue(cooldown);
  }

  it("ending it reloads the track without the cooldown toast", async () => {
    apiMock.trips.mockResolvedValue([{ ...trip, ended_at: null }]);
    apiMock.endTrip = vi.fn().mockResolvedValue({ ...trip });
    await openTrip();
    fireEvent.click(screen.getByRole("button", { name: "Expand trip" }));
    fireEvent.click(screen.getByRole("button", { name: "End trip now" }));
    await waitFor(() => expect(apiMock.tripPositions).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(apiMock.tripOvernightSpots).toHaveBeenCalledTimes(2),
    );
    expect(apiMock.endTrip).toHaveBeenCalledWith("t1");
    expect(apiMock.trips).toHaveBeenCalledTimes(2);
    expect(
      screen.queryByText("Detection on cooldown, will retry later"),
    ).not.toBeInTheDocument();
  });

  it("editing it saves and reloads the track", async () => {
    apiMock.updateTrip = vi.fn().mockResolvedValue({ ...trip });
    await openTrip();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit Trip" });
    // the edit modal lists the trip's overnight spots
    await waitFor(() =>
      expect(apiMock.tripOvernightSpots).toHaveBeenCalledTimes(2),
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save changes" }),
    );
    await waitFor(() =>
      expect(apiMock.updateTrip).toHaveBeenCalledWith(
        "t1",
        expect.objectContaining({ name: "Norway" }),
      ),
    );
    await waitFor(() => expect(apiMock.tripPositions).toHaveBeenCalledTimes(2));
    // The detection toast is immediately replaced by "Trip updated"
    // (single toast slot), so the cooldown message is never visible.
    expect(await screen.findByText("Trip updated")).toBeInTheDocument();
    expect(apiMock.detectTripOvernightSpots).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(apiMock.trips).toHaveBeenCalledTimes(2);
  });

  async function newTripFrom() {
    fireEvent.click(screen.getByRole("button", { name: "+ Create" }));
    const dialog = await screen.findByRole("dialog", { name: "New Trip" });
    const [from] = within(dialog).getAllByDisplayValue(/T/);
    return (from as HTMLInputElement).value;
  }

  it("a new trip does not inherit the open trip's window", async () => {
    await openTrip();
    expect(await newTripFrom()).not.toBe(
      toLocalInput(new Date(trip.started_at)),
    );
  });

  it("a new trip does not inherit the window after leaving the trip for live", async () => {
    await openTrip();
    fireEvent.click(screen.getByRole("button", { name: /Live/ }));
    await waitFor(() =>
      expect(
        document.querySelector(".map-active-trip-name"),
      ).not.toBeInTheDocument(),
    );
    openTab("Trips");
    expect(await newTripFrom()).not.toBe(
      toLocalInput(new Date(trip.started_at)),
    );
  });

  it("a slow earlier trip load does not overwrite the newer trip", async () => {
    const other: Trip = { ...trip, id: "t2", name: "Sweden" };
    const otherPos = { ...pos, lon: 7 };
    const otherSpot = { ...spot, id: "o2", trip_id: "t2" };
    apiMock.trips.mockResolvedValue([trip, other]);
    await openTrip();
    let resolveDetect!: (v: unknown) => void;
    apiMock.detectTripOvernightSpots.mockReturnValueOnce(
      new Promise((r) => (resolveDetect = r)),
    );
    fireEvent.click(screen.getByRole("button", { name: /Norway/ }));
    await waitFor(() =>
      expect(apiMock.detectTripOvernightSpots).toHaveBeenCalledTimes(2),
    );
    apiMock.tripPositions.mockResolvedValue([otherPos]);
    apiMock.tripOvernightSpots.mockResolvedValue([otherSpot]);
    fireEvent.click(screen.getByRole("button", { name: /Sweden/ }));
    await waitFor(() =>
      expect(mapFn("setOvernightSpots")).toHaveBeenLastCalledWith([otherSpot]),
    );
    // Norway's detection finishes last; its load must stop there.
    resolveDetect(cooldown);
    await act(async () => {});
    expect(apiMock.tripPositions).toHaveBeenCalledTimes(2);
    expect(mapFn("setHistory")).toHaveBeenLastCalledWith([otherPos]);
    expect(mapFn("setOvernightSpots")).toHaveBeenLastCalledWith([otherSpot]);
  });

  it("switching trips clears the old track and spots before detection", async () => {
    const other: Trip = { ...trip, id: "t2", name: "Sweden" };
    apiMock.trips.mockResolvedValue([trip, other]);
    await openTrip();
    let resolveDetect!: (v: unknown) => void;
    apiMock.detectTripOvernightSpots.mockReturnValue(
      new Promise((r) => (resolveDetect = r)),
    );
    fireEvent.click(screen.getByRole("button", { name: /Sweden/ }));
    await waitFor(() =>
      expect(apiMock.detectTripOvernightSpots).toHaveBeenCalledWith("t2"),
    );
    expect(mapFn("setOvernightSpots")).toHaveBeenLastCalledWith([]);
    await waitFor(() =>
      expect(mapFn("setHistory")).toHaveBeenLastCalledWith([]),
    );
    expect(apiMock.tripPositions).not.toHaveBeenCalledWith("t2");
    resolveDetect(cooldown);
    await waitFor(() =>
      expect(apiMock.tripPositions).toHaveBeenCalledWith("t2"),
    );
  });

  it("deleting it clears the selection and the map track", async () => {
    apiMock.deleteTrip = vi.fn().mockResolvedValue(undefined);
    await openTrip();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog", { name: "Edit Trip" });
    mapFn("clearHistory").mockClear();
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(apiMock.deleteTrip).toHaveBeenCalledWith("t1"));
    await waitFor(() =>
      expect(
        document.querySelector(".map-active-trip-name"),
      ).not.toBeInTheDocument(),
    );
    expect(mapFn("setOvernightSpots")).toHaveBeenLastCalledWith([]);
    expect(mapFn("clearHistory")).toHaveBeenCalled();
    expect(apiMock.trips).toHaveBeenCalledTimes(2);
  });
});
