// Smoke tests: every main screen, the Login screen and the wizards render
// against a fake API (fetch stub, real api.ts) and the main buttons work.
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type {
  Media,
  OvernightSpot,
  Place,
  Position,
  ShareLink,
  Trip,
} from "./api";

type Pin = { id?: string | number; lon: number; lat: number };
vi.mock("./components/MapView", () => ({
  MapView: (p: {
    fitKey?: string;
    fit?: Pin[];
    leftInset?: number;
    places?: Pin[];
    spots?: Pin[];
    devices?: Pin[];
    positions?: Pin[];
    cluster?: boolean;
    onPosition?: (p: Pin) => void;
  }) => (
    <div
      data-testid="map"
      data-fit={p.fitKey}
      data-target={p.fit?.length === 1 ? `${p.fit[0].lon},${p.fit[0].lat}` : ""}
      data-left={p.leftInset}
      data-places={p.places?.map((x) => x.id).join(",")}
      data-spots={p.spots?.map((x) => x.id).join(",")}
      data-devices={p.devices?.length ?? 0}
      data-track={p.positions?.length ?? 0}
      data-cluster={String(!!p.cluster)}
    >
      {p.onPosition && p.positions?.length ? (
        <button onClick={() => p.onPosition!(p.positions![0])}>
          track point
        </button>
      ) : null}
    </div>
  ),
}));
// Every picked photo is geotagged, with a Capture time.
vi.mock("exifr", () => ({
  default: {
    parse: async () => ({
      latitude: 60,
      longitude: 10,
      DateTimeOriginal: "2026:01:14 15:30:00",
    }),
  },
}));

import i18n from "./i18n";
import { AuthProvider } from "./auth";
import { Root } from "./App";
import { shareUrl } from "./lib/share";
import { navigate } from "./lib/router";

const hoursAgo = (h: number) =>
  new Date(Date.now() - h * 3600_000).toISOString();
const media: Media = {
  id: "m1",
  filename_original: "lake.jpg",
  media_type: "image",
  mime_type: "image/jpeg",
  size_bytes: 1,
  created_at: hoursAgo(5),
  taken_at: hoursAgo(6),
};
const trips: Trip[] = [
  {
    id: "t1",
    device_id: "d1",
    name: "Norway",
    description: "Fjords",
    started_at: hoursAgo(50),
    ended_at: null,
    summary: {
      distance_km: 120,
      moving_s: 7200,
      photos: 7,
      overnight_spots: 1,
      nights: 3,
    },
  },
  {
    id: "t2",
    device_id: "d1",
    name: "Alps",
    description: null,
    started_at: "2025-06-01T08:00:00Z",
    ended_at: "2025-06-05T18:00:00Z",
  },
];
const place: Place = {
  id: "p1",
  name: "Lake",
  lon: 10,
  lat: 60,
  notes: "Nice",
  place_category: "Drinking Water",
  trip_ids: ["t1"],
  media: [media],
};
const loose: Place = {
  ...place,
  id: "p2",
  name: "Bench",
  notes: null,
  trip_ids: [],
  media: [],
};
const spot: OvernightSpot = {
  id: "s1",
  trip_id: "t1",
  name: "Quiet bay",
  notes: null,
  lon: 10.1,
  lat: 60.1,
  nights_count: 2,
  last_stay_at: hoursAgo(30),
  media: [],
};
const otherSpot: OvernightSpot = {
  ...spot,
  id: "s2",
  trip_id: "t2",
  name: "Pine camp",
  lon: 11,
  lat: 47,
  nights_count: 1,
};
const link: ShareLink = {
  id: "l1",
  trip_id: "t1",
  name: "Family",
  description: null,
  share_started_at: null,
  share_ended_at: null,
  delay_hours: 24,
  blur_meters: 2000,
  is_active: true,
  has_password: false,
  include_all: false,
  language: null,
  place_ids: ["p1"],
  overnight_spot_ids: ["s1"],
  created_at: hoursAgo(10),
  updated_at: hoursAgo(10),
};
const positions: Position[] = [0, 1, 2, 3].map((i) => ({
  id: i + 1,
  time_id: hoursAgo(40 - i),
  lon: 10 + i * 0.01,
  lat: 60,
  altitude: 100,
  speed: 50,
  satellites: 9,
}));

let loggedIn = true;
let language: string | null = null;
let morePlaces: Place[] = [];
const calls: string[] = [];
const sent: Record<string, unknown> = {};
const unknown: string[] = [];

function reply(method: string, path: string): [number, unknown] {
  const p = path.split("?")[0];
  if (p === "/me" && method === "PATCH")
    return (
      (language = (sent["PATCH /me"] as { language: string }).language),
      [200, { id: "u1", email: "ana@example.com", features: [], language }]
    );
  if (p === "/me")
    return loggedIn
      ? [200, { id: "u1", email: "ana@example.com", features: [], language }]
      : [401, { detail: "Not authenticated" }];
  if (p === "/auth/login")
    return ((loggedIn = true), [200, { access_token: "x" }]);
  if (p === "/auth/logout") return ((loggedIn = false), [204, null]);
  if (p === "/entities")
    return [
      200,
      [
        {
          id: "e1",
          type: "van",
          name: "Van",
          devices: [
            {
              id: "d1",
              imei: "123",
              name: "Camper",
              last_seen_at: hoursAgo(0.01),
            },
          ],
        },
      ],
    ];
  if (p === "/devices/d1/positions/latest") return [200, positions[3]];
  if (p === "/devices/d1/positions") return [200, positions];
  if (p === "/trips" && method === "GET") return [200, trips];
  if (p === "/trips" && method === "POST")
    return [201, { ...trips[1], id: "t3", name: "New" }];
  if (/^\/trips\/t\d\/stats$/.test(p))
    return [
      200,
      {
        distance_km: 120,
        duration_s: 1,
        moving_s: 7200,
        max_speed_kmh: 90,
        avg_speed_kmh: 50,
        moving_avg_speed_kmh: 60,
        overnights: 2,
        points: 4,
      },
    ];
  if (/^\/trips\/t\d\/positions$/.test(p)) return [200, positions];
  if (/^\/trips\/t\d\/places$/.test(p)) return [200, [place]];
  if (/^\/trips\/t\d\/overnight-spots\/detect$/.test(p))
    return [
      200,
      {
        status: "ok",
        created: 0,
        updated: 0,
        last_checked_position_time: null,
      },
    ];
  if (/^\/trips\/t\d\/overnight-spots$/.test(p)) return [200, [spot]];
  if (p === "/overnight-spots") return [200, [spot, otherSpot]];
  if (p === "/places") return [200, [place, loose, ...morePlaces]];
  if (p === "/places/p1" && method === "PATCH") return [200, place];
  if (p === "/places/p1/media" || p === "/overnight-spots/s1/media")
    return [200, p.startsWith("/places") ? [media] : []];
  if (
    method === "POST" &&
    (p === "/media/known-hashes" ||
      /^\/trips\/t\d\/media\/known-hashes$/.test(p))
  )
    return [200, { known: [] }];
  if (
    method === "POST" &&
    (p === "/photos" || /^\/trips\/t\d\/photos$/.test(p))
  )
    return [
      200,
      { status: "created", place_id: "p9", media_id: "m9", trip_id: null },
    ];
  if (p === "/share-links" && method === "GET") return [200, [link]];
  if (p === "/share-links/l1" && method === "PATCH") return [200, link];
  if (p === "/share-links" && method === "POST")
    return [201, { ...link, id: "l2", token: "tok" }];
  if (p === "/share-links/l1/preview")
    return [
      200,
      {
        trip_name: "Norway",
        trip_description: null,
        started_at: trips[0].started_at,
        ended_at: hoursAgo(24),
        blur_meters: 2000,
        delay_hours: 24,
        ongoing: true,
        positions: [],
        places: [],
        overnight_spots: [],
        language: null,
      },
    ];
  unknown.push(`${method} ${path}`);
  return [404, { detail: "not in the fake API" }];
}

beforeEach(async () => {
  loggedIn = true;
  language = null;
  morePlaces = [];
  calls.length = 0;
  for (const k in sent) delete sent[k];
  unknown.length = 0;
  await i18n.changeLanguage("en");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const path = url.replace(/^\/api/, "");
      calls.push(`${method} ${path}`);
      if (typeof init?.body === "string")
        sent[`${method} ${path}`] = JSON.parse(init.body);
      if (init?.body instanceof FormData)
        sent[`${method} ${path}`] = Object.fromEntries(
          [...init.body].filter(([, v]) => typeof v === "string"),
        );
      const [status, body] = reply(method, path);
      return new Response(body === null ? null : JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
});

async function show(path: string) {
  navigate(path, true);
  render(
    <AuthProvider>
      <Root />
    </AuthProvider>,
  );
  // Let the API promises and their re-renders settle.
  for (let k = 0; k < 5; k++)
    await act(() => new Promise((r) => setTimeout(r, 0)));
}

const click = (el: Element) => act(() => void fireEvent.click(el));
const dialog = () => within(screen.getByRole("dialog"));

describe("Login", () => {
  it("signs in and shows the trips", async () => {
    loggedIn = false;
    await show("/");
    fireEvent.change(screen.getByPlaceholderText("Email"), {
      target: { value: "ana@example.com" },
    });
    fireEvent.change(screen.getByPlaceholderText("Password"), {
      target: { value: "pw" },
    });
    await act(
      async () =>
        void fireEvent.submit(screen.getByRole("button", { name: "Sign in" })),
    );
    expect(await screen.findAllByText("Norway")).not.toHaveLength(0);
    expect(calls).toContain("POST /auth/login");
  });
});

describe("language", () => {
  it("shows the account language after loading the session", async () => {
    language = "de";
    await show("/");
    expect(screen.getByText("Vergangene Reisen")).toBeInTheDocument();
  });

  it("saves the shown language once when the account has none", async () => {
    await show("/");
    expect(sent["PATCH /me"]).toEqual({ language: "en" });
    expect(language).toBe("en");
  });

  it("settings saves the language to the account", async () => {
    await show("/settings");
    await click(screen.getByRole("button", { name: "Deutsch" }));
    expect(sent["PATCH /me"]).toEqual({ language: "de" });
    expect(i18n.language).toBe("de");
  });

  it("a share link follows the account language unless one is picked", async () => {
    await show("/share-links/l1/edit");
    expect(
      screen.getByRole("button", { name: "Like my account · English" }),
    ).toHaveClass("on");
    await click(screen.getByRole("button", { name: "Deutsch" }));
    await click(screen.getByRole("button", { name: "Save" }));
    expect(sent["PATCH /share-links/l1"]).toMatchObject({ language: "de" });
  });
});

describe("screens", () => {
  const cases: [string, string | RegExp][] = [
    ["/", "Past trips"],
    ["/trips/t1", "Fjords"],
    ["/trips/t1/edit", "Edit trip"],
    ["/trips/t1/share", "Family"],
    ["/trips/t1/share/new", "New share link"],
    ["/share-links/l1/edit", "Edit share link"],
    ["/trips/t1/story", "API not ready yet."],
    ["/trips/t1/spots/s1", "Quiet bay"],
    ["/trips/t1/spots/s1/edit", "Notes"],
    ["/trips/t1/photos", "Lake"],
    [
      "/photos",
      "All trips, newest first. Tap any photo to see it full screen.",
    ],
    ["/places", "Lake"],
    ["/places/p1", "Nice"],
    ["/places/p1/edit", "Edit Place"],
    ["/map", "Camper"],
    ["/me", "ana@example.com"],
    ["/devices/d1", "Show on map"],
    ["/plugins/none", "Plugins"],
    ["/settings", "Appearance"],
    ["/alarms", "Coming soon"],
    ["/nowhere", "This page doesn't exist."],
  ];
  it.each(cases)("%s renders", async (path, text) => {
    await show(path);
    expect(screen.getAllByText(text).length).toBeGreaterThan(0);
    expect(unknown).toEqual([]);
  });

  it("trip page lists the days", async () => {
    await show("/trips/t1");
    expect(screen.getAllByText(/Day 1/).length).toBeGreaterThan(0);
    expect(calls).toContain("POST /trips/t1/overnight-spots/detect");
  });

  it("map switches to History and Trip", async () => {
    await show("/map");
    await click(screen.getByRole("button", { name: "History" }));
    expect(screen.getByText("Where was the van?")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Trip" }));
    for (let k = 0; k < 3; k++)
      await act(() => new Promise((r) => setTimeout(r, 0)));
    expect(screen.getByText("Open trip page")).toBeInTheDocument();
  });

  it("position details show no Created at row", async () => {
    await show("/map?back=1&trip=t1&day=1");
    for (let k = 0; k < 3; k++)
      await act(() => new Promise((r) => setTimeout(r, 0)));
    await click(screen.getByRole("button", { name: "track point" }));
    expect(screen.getByText("Satellites")).toBeInTheDocument();
    expect(screen.queryByText("Created at")).toBeNull();
  });

  it("map opens a trip from the Full screen link", async () => {
    await show("/map?back=1&trip=t1&day=1");
    for (let k = 0; k < 3; k++)
      await act(() => new Promise((r) => setTimeout(r, 0)));
    expect(screen.getByRole("button", { name: "Trip" })).toHaveClass("on");
    expect(screen.getByTestId("map").dataset.fit).toMatch(/^day:t1:1:/);
    expect(screen.getByTestId("map").dataset.cluster).toBe("false");
    // Used once, so Back to the map keeps what the user picked since.
    expect(window.location.search).toBe("?back=1");
  });

  describe("map overview", () => {
    const map = () => screen.getByTestId("map").dataset;
    const settle = async () => {
      for (let k = 0; k < 3; k++)
        await act(() => new Promise((r) => setTimeout(r, 0)));
    };

    it("opens on every Place, Overnight spot and device", async () => {
      await show("/map");
      expect(calls).toContain("GET /overnight-spots");
      expect(map().places).toBe("p1,p2");
      expect(map().spots).toBe("s1,s2");
      expect(map().devices).toBe("1");
      expect(map().track).toBe("0");
      expect(map().cluster).toBe("true");
      expect(screen.getByRole("button", { name: "All" })).toHaveClass("on");
      expect(screen.getByText("2 Places · 2 Overnight spots")).toBeVisible();
    });

    it("filters toggle the layers", async () => {
      await show("/map");
      await click(screen.getByRole("button", { name: "Places" }));
      expect(map().places).toBe("");
      expect(map().spots).toBe("s1,s2");
      await click(screen.getByRole("button", { name: "Overnight spots" }));
      expect(map().spots).toBe("");
      expect(screen.getByRole("button", { name: "Tracks" })).toBeDisabled();
    });

    it("a Trip filter shows its pins and only then its track", async () => {
      await show("/map");
      await click(screen.getByRole("button", { name: /All trips/ }));
      await click(dialog().getByRole("radio", { name: /Norway/ }));
      await settle();
      expect(map().places).toBe("p1");
      expect(map().spots).toBe("s1");
      expect(map().track).toBe("4");
      const tracks = screen.getByRole("button", { name: "Tracks" });
      expect(tracks).toHaveAttribute("aria-pressed", "true");
      await click(tracks);
      expect(map().track).toBe("0");
    });

    it("an entry flies there, clear of the side panel on wide screens", async () => {
      const mm = vi.spyOn(window, "matchMedia").mockImplementation(
        (q: string) =>
          ({
            matches: q === "(min-width: 768px)",
            addEventListener: () => {},
            removeEventListener: () => {},
          }) as unknown as MediaQueryList,
      );
      try {
        await show("/map");
        await click(screen.getByRole("button", { name: /Pine camp/ }));
        expect(map().target).toBe("11,47");
        expect(map().left).toBe("436");
        expect(screen.getByText(/Alps · /)).toBeVisible();
        expect(screen.getByRole("button", { name: "Open" })).toBeVisible();
      } finally {
        mm.mockRestore();
      }
    });

    it("phones keep the full width", async () => {
      await show("/map");
      await click(screen.getByRole("button", { name: /Lake/ }));
      expect(map().target).toBe("10,60");
      expect(map().left).toBe("0");
    });
  });

  it("settings switch the language", async () => {
    await show("/settings");
    await click(screen.getByRole("button", { name: "Deutsch" }));
    expect(screen.getByText("Darstellung")).toBeInTheDocument();
  });
});

describe("wizards", () => {
  const plus = () => click(screen.getByRole("button", { name: "Add" }));

  it("start trip asks for a name, then confirms", async () => {
    await show("/");
    await plus();
    await click(dialog().getByText("Start a new trip"));
    fireEvent.change(dialog().getByPlaceholderText("Weekend away"), {
      target: { value: "Coast" },
    });
    await click(dialog().getByRole("button", { name: "Continue" }));
    expect(dialog().getByText("Ready when you are")).toBeInTheDocument();
  });

  it("add a past trip goes to the dates", async () => {
    await show("/");
    await plus();
    await click(dialog().getByText("Add a past trip"));
    await click(dialog().getByRole("button", { name: "Summer trip" }));
    await click(dialog().getByRole("button", { name: "Continue" }));
    expect(dialog().getByText("When was it?")).toBeInTheDocument();
  });

  it("add photos from + asks where they go, Sort by date first", async () => {
    await show("/");
    await plus();
    await click(dialog().getByText("Add photos"));
    expect(dialog().getByText("Where should they go?")).toBeInTheDocument();
    expect(
      dialog().getByRole("button", { name: /Sort by date/ }),
    ).toHaveAttribute("aria-pressed", "true");
    await click(dialog().getByRole("button", { name: "Choose photos" }));
    expect(dialog().getByText("Pick photos and videos")).toBeInTheDocument();
  });

  it("new Place walks name → kind → trips → where", async () => {
    await show("/");
    await plus();
    await click(dialog().getByText("New Place"));
    fireEvent.change(dialog().getByPlaceholderText("Lake view"), {
      target: { value: "View" },
    });
    await click(dialog().getByRole("button", { name: "Continue" }));
    await click(dialog().getByRole("button", { name: /Camping/ }));
    await click(dialog().getByRole("button", { name: "Continue" }));
    expect(dialog().getByText("Where is it?")).toBeInTheDocument();
  });

  it("share link wizard creates a link", async () => {
    await show("/trips/t1/share");
    await click(screen.getByRole("button", { name: /New share link/ }));
    await click(dialog().getByRole("button", { name: "Continue" }));
    await click(dialog().getByRole("button", { name: /One day later/ }));
    await click(dialog().getByRole("button", { name: /Rough area/ }));
    await act(
      async () =>
        void fireEvent.click(
          dialog().getByRole("button", { name: "Create link" }),
        ),
    );
    for (let k = 0; k < 3; k++)
      await act(() => new Promise((r) => setTimeout(r, 0)));
    expect(dialog().getByText("Done – your link is ready")).toBeInTheDocument();
    expect(calls).toContain("POST /share-links");
  });

  it("share link Preview shows the link's page from the preview endpoint", async () => {
    await show("/trips/t1/share");
    await click(screen.getAllByRole("button", { name: /Preview/ })[1]);
    for (let k = 0; k < 3; k++)
      await act(() => new Promise((r) => setTimeout(r, 0)));
    expect(calls).toContain("GET /share-links/l1/preview");
    expect(
      dialog().getByText("Preview: what people with this link see"),
    ).toBeInTheDocument();
    expect(dialog().getByRole("heading", { name: "Norway" })).toBeVisible();
  });

  it("copied links point at the new Share link page", () => {
    expect(shareUrl("tok")).toBe(`${window.location.origin}/share/tok`);
  });

  it("a new share link shares everything by default", async () => {
    await show("/trips/t1/share/new");
    expect(
      screen.getByRole("checkbox", {
        name: /Everything in this trip, including new Places/,
      }),
    ).toBeChecked();
  });

  it("a new share link with the password switch on needs a password", async () => {
    await show("/trips/t1/share/new");
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Family" },
    });
    await click(screen.getByRole("checkbox", { name: /Password protect/ }));
    await click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Enter a password or turn password protection off.",
    );
    expect(calls).not.toContain("POST /share-links");
  });

  it("share link 'everything' hides the per-item selection", async () => {
    await show("/share-links/l1/edit");
    expect(screen.getByText("Share Places")).toBeInTheDocument();
    await click(
      screen.getByRole("checkbox", {
        name: /Everything in this trip, including new Places/,
      }),
    );
    expect(screen.queryByText("Share Places")).not.toBeInTheDocument();
    expect(screen.queryByText("Share Overnight spots")).not.toBeInTheDocument();
  });

  it("export offers trips and a date range", async () => {
    await show("/me");
    await click(screen.getByText("Export GPX"));
    expect(dialog().getByText("A date range")).toBeInTheDocument();
    await click(dialog().getByRole("button", { name: /Alps/ }));
    expect(dialog().getByText("Your GPX is ready")).toBeInTheDocument();
  });

  it("add a device ends at ApiNotReady", async () => {
    await show("/me");
    await click(screen.getByText("Show welcome again"));
    await click(dialog().getByRole("button", { name: "Get started" }));
    await click(dialog().getByRole("button", { name: /A phone/ }));
    expect(dialog().getByText("API not ready yet.")).toBeInTheDocument();
  });
});

describe("Add photos", () => {
  const plus = () => click(screen.getByRole("button", { name: "Add" }));
  const fromPlus = async () => {
    await show("/");
    await plus();
    await click(dialog().getByText("Add photos"));
  };
  // Picks one photo and uploads it.
  const addOne = async () => {
    const photo = Object.assign(
      new File(["x"], "a.jpg", { type: "image/jpeg" }),
      // jsdom's File lacks arrayBuffer(), which browsers have.
      { arrayBuffer: async () => new TextEncoder().encode("x").buffer },
    );
    vi.spyOn(HTMLInputElement.prototype, "click").mockImplementationOnce(
      function (this: HTMLInputElement) {
        Object.defineProperty(this, "files", { value: [photo] });
        this.onchange?.(new Event("change"));
      },
    );
    // Picking, EXIF, hashing and the requests resolve over many ticks.
    const tap = async (el: Element) => {
      await act(async () => void fireEvent.click(el));
      for (let k = 0; k < 20; k++)
        await act(() => new Promise((r) => setTimeout(r, 1)));
    };
    await tap(dialog().getByText("Pick photos and videos"));
    await tap(dialog().getByRole("button", { name: "Add 1 photo" }));
    expect(dialog().getByText("Added 1 photo")).toBeInTheDocument();
  };
  const posts = () =>
    calls.filter((c) => c.startsWith("POST ") && /photos|hashes/.test(c));

  it("Sort by date sends trip=auto and checks all photos", async () => {
    await fromPlus();
    await click(dialog().getByRole("button", { name: "Choose photos" }));
    await addOne();
    expect(posts()).toEqual(["POST /media/known-hashes", "POST /photos"]);
    expect(sent["POST /photos"]).toMatchObject({ trip: "auto" });
    expect(dialog().getByRole("button", { name: "Done" })).toBeInTheDocument();
  });

  it("No trip sends trip=none", async () => {
    await fromPlus();
    await click(
      dialog().getByRole("button", { name: /No trip – just Places/ }),
    );
    await click(dialog().getByRole("button", { name: "Choose photos" }));
    await addOne();
    expect(posts()).toEqual(["POST /media/known-hashes", "POST /photos"]);
    expect(sent["POST /photos"]).toMatchObject({ trip: "none" });
  });

  it("Into one trip uses the Trip picker and that Trip's endpoints", async () => {
    await fromPlus();
    await click(dialog().getByRole("button", { name: /Into one trip/ }));
    // Starts at the ongoing Trip.
    expect(dialog().getByText("Currently: Norway")).toBeInTheDocument();
    await click(dialog().getByRole("radio", { name: /Alps/ }));
    await click(dialog().getByRole("button", { name: "Choose photos" }));
    expect(dialog().getByText("Adding to Alps.")).toBeInTheDocument();
    await addOne();
    expect(posts()).toEqual([
      "POST /trips/t2/media/known-hashes",
      "POST /trips/t2/photos",
    ]);
    expect(sent["POST /trips/t2/photos"]).not.toHaveProperty("trip");
  });

  it.each([
    ["the trip page", "/trips/t1", "Trip actions"],
    ["the home Now card", "/", null],
  ])("from %s goes straight to that Trip, no choice", async (_, at, bar) => {
    await show(at);
    const area = bar
      ? within(screen.getByRole("toolbar", { name: bar }))
      : screen;
    await click(area.getByRole("button", { name: "Add photos" }));
    expect(dialog().queryByText("Where should they go?")).toBeNull();
    expect(dialog().getByText("Adding to Norway.")).toBeInTheDocument();
    await addOne();
    expect(posts()).toEqual([
      "POST /trips/t1/media/known-hashes",
      "POST /trips/t1/photos",
    ]);
  });
});

describe("Places and the Trip picker", () => {
  it.each([
    [["Remove Norway"], []],
    [["Remove Norway", "Alps"], ["t2"]],
    [["Alps"], ["t1", "t2"]],
  ])("Place edit %j saves trip_ids %j", async (taps, ids) => {
    await show("/places/p1/edit");
    for (const name of taps)
      await click(
        name.startsWith("Remove")
          ? screen.getByRole("button", { name })
          : screen.getByRole("checkbox", { name: new RegExp(name) }),
      );
    await click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(sent["PATCH /places/p1"]).toMatchObject({ trip_ids: ids }),
    );
  });

  it("Places filter: Not in a trip, then one Trip", async () => {
    await show("/places");
    expect(screen.getByText("Lake")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Not in a trip 1" }));
    expect(window.location.search).toBe("?trip=none");
    expect(screen.getByText("Bench")).toBeInTheDocument();
    expect(screen.queryByText("Lake")).toBeNull();
    await click(screen.getByRole("button", { name: /Trip…/ }));
    await click(dialog().getByRole("radio", { name: /Alps/ }));
    expect(window.location.search).toBe("?trip=t2");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("No Places in this trip yet.")).toBeInTheDocument();
  });

  it("leaving the map ends picking a spot for a new Place", async () => {
    await show("/places?trip=none");
    await click(screen.getByRole("button", { name: /New/ }));
    fireEvent.change(dialog().getByPlaceholderText("Lake view"), {
      target: { value: "View" },
    });
    await click(dialog().getByRole("button", { name: "Continue" }));
    await click(dialog().getByRole("button", { name: /Camping/ }));
    await click(dialog().getByRole("button", { name: "Continue" }));
    await click(dialog().getByText("Pick on the map"));
    expect(
      screen.getByText("Tap the map where the Place is."),
    ).toBeInTheDocument();
    const nav = within(screen.getByRole("navigation"));
    await click(nav.getByRole("button", { name: "Trips" }));
    await click(nav.getByRole("button", { name: "Map" }));
    expect(screen.queryByText("Tap the map where the Place is.")).toBeNull();
  });

  it("New Place from 'Not in a trip' starts without a Trip", async () => {
    await show("/places?trip=none");
    await click(screen.getByRole("button", { name: /New/ }));
    fireEvent.change(dialog().getByPlaceholderText("Lake view"), {
      target: { value: "View" },
    });
    await click(dialog().getByRole("button", { name: "Continue" }));
    await click(dialog().getByRole("button", { name: /Camping/ }));
    expect(
      dialog().getByText("Not in a trip yet – that’s fine."),
    ).toBeInTheDocument();
  });

  it("a Place without a Trip offers to add one", async () => {
    await show("/places/p2");
    expect(screen.getByText(/Not in a trip/)).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Add to a trip" }));
    expect(window.location.pathname).toMatch(/\/places\/p2\/edit$/);
  });
});

describe("navigation and look", () => {
  const tabbar = () => within(screen.getByRole("navigation"));
  const path = () => window.location.pathname;

  it("tab bar is Trips · Map · + · Me, without a Photos tab", async () => {
    await show("/");
    const labels = tabbar()
      .getAllByRole("button")
      .map((b) => b.textContent || b.getAttribute("aria-label"));
    expect(labels).toEqual(["Trips", "Map", "Add", "Me"]);
    await click(tabbar().getByRole("button", { name: "Me" }));
    expect(screen.getByText("ana@example.com")).toBeInTheDocument();
  });

  it.each(["/me", "/places", "/photos", "/settings", "/devices/d1"])(
    "%s highlights the Me tab",
    async (p) => {
      await show(p);
      expect(tabbar().getByRole("button", { name: "Me" })).toHaveClass("on");
      expect(tabbar().getByRole("button", { name: "Trips" })).not.toHaveClass(
        "on",
      );
    },
  );

  it("home Now card: nights, photos link, one Add photos button", async () => {
    await show("/");
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Add photos" })).toHaveLength(
      1,
    );
    expect(screen.queryByRole("button", { name: /Share/ })).toBeNull();
    await click(screen.getByRole("button", { name: /7\s*photos ›/ }));
    expect(path()).toBe("/trips/t1/photos");
  });

  it("trip page: tiles, device, Travelled wording, action bar", async () => {
    await show("/trips/t1");
    // Phones hide the tab bar here (CSS); the rail stays on wider screens.
    expect(screen.getByRole("navigation")).toHaveClass("immersive");
    expect(screen.getByText("Recorded with Camper")).toBeInTheDocument();
    expect(screen.getByText("Day by day")).toBeInTheDocument();
    expect(screen.getAllByText(/^Travelled \d+ km$/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Drove/)).toBeNull();
    expect(screen.queryByText(/See all photos/)).toBeNull();
    const toolbar = screen.getByRole("toolbar", { name: "Trip actions" });
    // Last in the page body, so position: sticky keeps it in view.
    expect(toolbar.parentElement).toHaveClass("tb-body");
    expect(toolbar.nextElementSibling).toBeNull();
    const bar = within(toolbar);
    expect(bar.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Add photos",
      "Share",
      "Map",
      "More",
    ]);
    expect(
      screen.getByRole("button", { name: "End trip" }),
    ).toBeInTheDocument();
    // Place media (1) + Overnight spot media (0).
    await click(screen.getByRole("button", { name: /1\s*photos ›/ }));
    expect(path()).toBe("/trips/t1/photos");
  });

  it("German says zurückgelegt", async () => {
    await i18n.changeLanguage("de");
    await show("/trips/t1");
    expect(screen.getAllByText(/^\d+ km zurückgelegt$/).length).toBeGreaterThan(
      0,
    );
  });

  it("Me → All photos: by Trip and day, then Not in a trip", async () => {
    morePlaces = [
      {
        ...place,
        id: "p2",
        name: "Old quarry",
        trip_ids: [],
        media: [{ ...media, id: "m2", taken_at: null }],
      },
    ];
    await show("/me");
    await click(screen.getByRole("button", { name: "All photos" }));
    expect(path()).toBe("/photos");
    const trip = screen.getByRole("button", { name: /^Norway/ });
    const loose = screen.getByText("Not in a trip");
    expect(
      trip.compareDocumentPosition(loose) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getAllByText(/^Day \d+$/)).toHaveLength(1);
    // The viewer walks through both, the loose one without Day N.
    const [cap, photo] = screen.getAllByRole("button", { name: "Lake" });
    expect(cap).toHaveClass("pd-cap");
    await click(photo);
    expect(dialog().getByText("1 / 2")).toBeInTheDocument();
    expect(dialog().getByText(/^Lake · Day \d+, /)).toBeInTheDocument();
    await act(() => void fireEvent.keyDown(window, { key: "ArrowRight" }));
    expect(dialog().getByText(/^Old quarry · \D/)).toBeInTheDocument();
  });

  it("trip page: a timeline photo opens the viewer with Day N", async () => {
    await show("/trips/t1");
    await click(screen.getByRole("button", { name: "Lake" }));
    expect(dialog().getByText("1 / 1")).toBeInTheDocument();
    expect(dialog().getByText(/^Lake · Day \d+, /)).toBeInTheDocument();
  });
});
