import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook } from "@testing-library/react";

const api = vi.hoisted(() => ({
  history: vi.fn(),
  tripPositions: vi.fn(),
  deletePosition: vi.fn(),
}));
vi.mock("../api", () => ({ api }));

import { useHistory } from "./useHistory";

const pt = { id: 1, time_id: "t", lon: 1, lat: 2 };

beforeEach(() => vi.resetAllMocks());

describe("useHistory", () => {
  it("does not fetch on its own", () => {
    renderHook(() => useHistory("d1", "a", "b"));
    expect(api.history).not.toHaveBeenCalled();
  });

  it("reload fetches the device range and returns the points", async () => {
    api.history.mockResolvedValue([pt]);
    const { result } = renderHook(() => useHistory("d1", "a", "b"));
    let pts;
    await act(async () => {
      pts = await result.current.reload();
    });
    expect(api.history).toHaveBeenCalledWith("d1", "a", "b");
    expect(pts).toEqual([pt]);
    expect(result.current.data).toEqual([pt]);
    expect(result.current.loading).toBe(false);
  });

  it("reload is a no-op without a device", async () => {
    const { result } = renderHook(() => useHistory(null, "a", "b"));
    await act(async () => {
      expect(await result.current.reload()).toBeUndefined();
    });
    expect(api.history).not.toHaveBeenCalled();
  });

  it("reload reports errors and resolves undefined", async () => {
    api.history.mockRejectedValue(new Error("cap"));
    const onError = vi.fn();
    const { result } = renderHook(() => useHistory("d1", "a", "b", onError));
    await act(async () => {
      expect(await result.current.reload()).toBeUndefined();
    });
    expect(result.current.error).toBe("cap");
    expect(onError).toHaveBeenCalledWith("cap");
  });

  it("loadTrip replaces the track without toggling loading; clear empties it", async () => {
    api.tripPositions.mockResolvedValue([pt]);
    const { result } = renderHook(() => useHistory("d1", "a", "b"));
    const pending = act(() => result.current.loadTrip("t1"));
    expect(result.current.loading).toBe(false);
    await pending;
    expect(api.tripPositions).toHaveBeenCalledWith("t1");
    expect(result.current.data).toEqual([pt]);
    act(() => result.current.clear());
    expect(result.current.data).toEqual([]);
  });

  it("an older response does not overwrite a newer load", async () => {
    let releaseOld!: (v: unknown) => void;
    api.history.mockReturnValueOnce(new Promise((r) => (releaseOld = r)));
    api.tripPositions.mockResolvedValue([pt]);
    const { result } = renderHook(() => useHistory("d1", "a", "b"));
    let older!: Promise<unknown>;
    act(() => {
      older = result.current.reload();
    });
    await act(() => result.current.loadTrip("t1"));
    releaseOld([{ ...pt, time_id: "old" }]);
    await act(async () => {
      expect(await older).toBeUndefined();
    });
    expect(result.current.data).toEqual([pt]);
    expect(result.current.loading).toBe(false);
  });

  it("a superseded loadTrip resolves undefined", async () => {
    let releaseOld!: (v: unknown) => void;
    api.tripPositions.mockReturnValueOnce(new Promise((r) => (releaseOld = r)));
    api.tripPositions.mockResolvedValueOnce([pt]);
    const { result } = renderHook(() => useHistory("d1", "a", "b"));
    let older!: Promise<unknown>;
    act(() => {
      older = result.current.loadTrip("old");
    });
    await act(() => result.current.loadTrip("new"));
    releaseOld([{ ...pt, time_id: "old" }]);
    await act(async () => {
      expect(await older).toBeUndefined();
    });
    expect(result.current.data).toEqual([pt]);
  });

  it("loading stays on until the latest of overlapping reloads finishes", async () => {
    let releaseA!: (v: unknown) => void;
    let releaseB!: (v: unknown) => void;
    api.history
      .mockReturnValueOnce(new Promise((r) => (releaseA = r)))
      .mockReturnValueOnce(new Promise((r) => (releaseB = r)));
    const { result, rerender } = renderHook(
      ({ d }) => useHistory(d, "a", "b"),
      {
        initialProps: { d: "A" },
      },
    );
    let a!: Promise<unknown>;
    act(() => {
      a = result.current.reload();
    });
    rerender({ d: "B" });
    let b!: Promise<unknown>;
    act(() => {
      b = result.current.reload();
    });
    releaseA([]);
    await act(() => a);
    expect(result.current.loading).toBe(true);
    releaseB([pt]);
    await act(() => b);
    expect(result.current.loading).toBe(false);
    expect(result.current.data).toEqual([pt]);
  });

  it("opening a trip during a device load clears loading", async () => {
    api.history.mockReturnValueOnce(new Promise(() => {}));
    api.tripPositions.mockResolvedValue([pt]);
    const { result } = renderHook(() => useHistory("d1", "a", "b"));
    act(() => {
      void result.current.reload();
    });
    expect(result.current.loading).toBe(true);
    await act(() => result.current.loadTrip("t1"));
    expect(result.current.loading).toBe(false);
  });

  it("remove deletes the fix on the server and drops it from the track", async () => {
    const other = { ...pt, id: 2 };
    api.tripPositions.mockResolvedValue([pt, other]);
    api.deletePosition.mockResolvedValue(undefined);
    const { result } = renderHook(() => useHistory("d1", "a", "b"));
    await act(() => result.current.loadTrip("t1"));
    await act(() => result.current.remove("d2", 1));
    expect(api.deletePosition).toHaveBeenCalledWith("d2", 1);
    expect(result.current.data).toEqual([other]);
  });

  it("remove keeps the track when the server rejects", async () => {
    api.tripPositions.mockResolvedValue([pt]);
    api.deletePosition.mockRejectedValue(new Error("nope"));
    const { result } = renderHook(() => useHistory("d1", "a", "b"));
    await act(() => result.current.loadTrip("t1"));
    await expect(result.current.remove("d1", 1)).rejects.toThrow("nope");
    expect(result.current.data).toEqual([pt]);
  });
});
