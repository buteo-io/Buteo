import { describe, it, expect, vi, afterEach } from "vitest";
import { api, readError } from "./api";

function mockResponse(
  status: number,
  statusText: string,
  body: string,
): Response {
  return new Response(body, { status, statusText });
}

describe("readError", () => {
  it("returns statusText when body is empty", async () => {
    const r = new Response(null, { status: 500, statusText: "Server Error" });
    expect(await readError(r)).toBe("Server Error");
  });

  it("returns HTTP status when statusText is empty", async () => {
    const r = new Response(null, { status: 500 });
    expect(await readError(r)).toBe("HTTP 500");
  });

  it("returns FastAPI string detail", async () => {
    const r = mockResponse(
      400,
      "Bad Request",
      JSON.stringify({ detail: "Invalid credentials" }),
    );
    expect(await readError(r)).toBe("Invalid credentials");
  });

  it("formats Pydantic validation errors", async () => {
    const r = mockResponse(
      422,
      "Unprocessable Entity",
      JSON.stringify({
        detail: [
          { loc: ["body", "email"], msg: "field required", type: "missing" },
          {
            loc: ["body", "password"],
            msg: "Value error, too short",
            type: "value_error",
          },
        ],
      }),
    );
    expect(await readError(r)).toBe(
      "email: field required; password: too short",
    );
  });

  it("returns raw text for non-JSON responses", async () => {
    const r = mockResponse(500, "Server Error", "upstream timeout");
    expect(await readError(r)).toBe("upstream timeout");
  });

  it("returns raw text for JSON without detail", async () => {
    const r = mockResponse(400, "Bad Request", JSON.stringify({ foo: "bar" }));
    expect(await readError(r)).toBe(JSON.stringify({ foo: "bar" }));
  });
});

describe("request shape", () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubFetch(res: () => Response) {
    const f = vi.fn(async () => res());
    vi.stubGlobal("fetch", f);
    return f;
  }

  it("JSON calls send a JSON content-type and cookies", async () => {
    const f = stubFetch(() => Response.json({ id: "u1" }));
    expect(await api.me()).toEqual({ id: "u1" });
    expect(f).toHaveBeenCalledWith("/api/me", {
      headers: { "Content-Type": "application/json" },
      credentials: "include",
    });
  });

  it("uploads send FormData without a content-type", async () => {
    const f = stubFetch(() => Response.json({ id: "m1" }));
    const file = new File(["x"], "a.jpg");
    expect(await api.uploadPlaceMedia("p1", file)).toEqual({ id: "m1" });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/places/p1/media");
    expect(Object.keys(init).sort()).toEqual(["body", "credentials", "method"]);
    expect(init.credentials).toBe("include");
    expect((init.body as FormData).get("file")).toBeInstanceOf(File);
  });

  it("trip photo uploads send the UI language", async () => {
    const f = stubFetch(() => Response.json({ status: "created" }));
    await api.uploadTripPhoto("t1", new File(["x"], "a.jpg"), "de");
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/trips/t1/photos");
    expect(init.headers).toEqual({ "Accept-Language": "de" });
    expect((init.body as FormData).get("file")).toBeInstanceOf(File);
  });

  it("GPX export returns a blob and surfaces API errors", async () => {
    const f = stubFetch(() => new Response("<gpx/>"));
    const blob = await api.exportTripGpx("t1", true);
    expect(blob.size).toBe(6);
    expect(f).toHaveBeenCalledWith(
      "/api/trips/t1/export.gpx?include_metadata=true",
      { credentials: "include" },
    );
    stubFetch(() => Response.json({ detail: "nope" }, { status: 404 }));
    await expect(api.exportTripGpx("t1", false)).rejects.toThrow("nope");
  });
});
