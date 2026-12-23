import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({
  trips: vi.fn(),
  tripStats: vi.fn(),
  createTrip: vi.fn(),
  updateTrip: vi.fn(),
  deleteTrip: vi.fn(),
  endTrip: vi.fn(),
}));
vi.mock("../api", () => ({ api }));

import { useTrips } from "./useTrips";

const body = {
  device_id: "d1",
  name: "T",
  description: null,
  started_at: "2025-01-01T00:00:00Z",
  ended_at: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  api.trips.mockResolvedValue([{ id: "t1" }, { id: "t2" }]);
  api.tripStats.mockImplementation(async (id: string) => {
    if (id === "t2") throw new Error("no stats");
    return { distance_km: 1 };
  });
});

async function loaded() {
  const hook = renderHook(() => useTrips());
  await waitFor(() => expect(hook.result.current.stats).toHaveProperty("t1"));
  return hook.result;
}

describe("useTrips", () => {
  it("loads trips and best-effort stats on mount", async () => {
    const result = await loaded();
    expect(result.current.data).toEqual([{ id: "t1" }, { id: "t2" }]);
    expect(result.current.stats).toEqual({ t1: { distance_km: 1 } });
    expect(result.current.error).toBeNull();
  });

  it("reports load errors via error and onError", async () => {
    api.trips.mockRejectedValue(new Error("nope"));
    const onError = vi.fn();
    const { result } = renderHook(() => useTrips(onError));
    await waitFor(() => expect(result.current.error).toBe("nope"));
    expect(onError).toHaveBeenCalledWith("nope");
  });

  it.each([
    ["create", "createTrip", [body], [body]],
    ["update", "updateTrip", ["t1", body], ["t1", body]],
    ["remove", "deleteTrip", ["t1"], ["t1"]],
    ["end", "endTrip", ["t1"], ["t1"]],
  ] as const)(
    "%s calls the API and refetches",
    async (fn, apiFn, args, expected) => {
      const result = await loaded();
      api[apiFn].mockResolvedValue({ id: "t1" });
      await act(async () => {
        await (result.current[fn] as (...a: unknown[]) => Promise<unknown>)(
          ...args,
        );
      });
      expect(api[apiFn]).toHaveBeenCalledWith(...expected);
      expect(api.trips).toHaveBeenCalledTimes(2);
    },
  );

  it("refreshStats refetches one trip's stats without reloading the list", async () => {
    const result = await loaded();
    api.tripStats.mockResolvedValue({ distance_km: 2 });
    await act(async () => {
      await result.current.refreshStats("t1");
    });
    expect(result.current.stats).toEqual({ t1: { distance_km: 2 } });
    expect(api.trips).toHaveBeenCalledTimes(1);
  });

  it("mutation errors propagate and skip the refetch", async () => {
    const result = await loaded();
    api.deleteTrip.mockRejectedValue(new Error("403"));
    await act(async () => {
      await expect(result.current.remove("t1")).rejects.toThrow("403");
    });
    expect(api.trips).toHaveBeenCalledTimes(1);
  });

  it("a slow reload keeps stats refreshed while it was in flight", async () => {
    const result = await loaded();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    api.tripStats.mockImplementation(async () => {
      await gate;
      return { distance_km: 1 };
    });
    let reloading!: Promise<void>;
    act(() => {
      reloading = result.current.reload();
    });
    api.tripStats.mockResolvedValueOnce({ distance_km: 9 });
    await act(() => result.current.refreshStats("t1"));
    release();
    await act(() => reloading);
    expect(result.current.stats.t1).toEqual({ distance_km: 9 });
  });

  it("only the latest of overlapping reloads writes", async () => {
    const result = await loaded();
    let releaseOld!: (v: unknown) => void;
    api.trips.mockReturnValueOnce(new Promise((r) => (releaseOld = r)));
    api.trips.mockResolvedValueOnce([{ id: "new" }]);
    let older!: Promise<void>;
    act(() => {
      older = result.current.reload();
    });
    await act(() => result.current.reload());
    releaseOld([{ id: "old" }]);
    await act(() => older);
    expect(result.current.data).toEqual([{ id: "new" }]);
  });
});
