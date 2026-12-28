import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({
  history: vi.fn(),
  deletePosition: vi.fn(),
}));
vi.mock("../api", () => ({ api }));

import { useHistory } from "./useHistory";

const pt = { id: 1, time_id: "t", lon: 1, lat: 2 };

beforeEach(() => vi.resetAllMocks());

async function loaded(pts: unknown[]) {
  api.history.mockResolvedValue(pts);
  const hook = renderHook(() => useHistory("d1", "a", "b"));
  await waitFor(() => expect(hook.result.current.data).toEqual(pts));
  return hook.result;
}

describe("useHistory", () => {
  it("does not fetch without a device", () => {
    const { result } = renderHook(() => useHistory(null, "a", "b"));
    expect(api.history).not.toHaveBeenCalled();
    expect(result.current.data).toEqual([]);
  });

  it("loads the device range", async () => {
    const result = await loaded([pt]);
    expect(api.history).toHaveBeenCalledWith("d1", "a", "b");
    expect(result.current.loading).toBe(false);
  });

  it("reports errors via onError", async () => {
    api.history.mockRejectedValue(new Error("cap"));
    const onError = vi.fn();
    renderHook(() => useHistory("d1", "a", "b", onError));
    await waitFor(() => expect(onError).toHaveBeenCalledWith("cap"));
  });

  it("refetches when the range changes and keeps the track meanwhile", async () => {
    api.history.mockResolvedValueOnce([pt]);
    const { result, rerender } = renderHook(
      ({ to }) => useHistory("d1", "a", to),
      { initialProps: { to: "b" } },
    );
    await waitFor(() => expect(result.current.data).toEqual([pt]));
    api.history.mockReturnValueOnce(new Promise(() => {}));
    rerender({ to: "c" });
    expect(api.history).toHaveBeenLastCalledWith("d1", "a", "c");
    expect(result.current.data).toEqual([pt]);
    expect(result.current.loading).toBe(true);
  });

  it("loading stays on until the latest of overlapping loads finishes", async () => {
    let releaseA!: (v: unknown) => void;
    let releaseB!: (v: unknown) => void;
    api.history
      .mockReturnValueOnce(new Promise((r) => (releaseA = r)))
      .mockReturnValueOnce(new Promise((r) => (releaseB = r)));
    const { result, rerender } = renderHook(
      ({ d }) => useHistory(d, "a", "b"),
      { initialProps: { d: "A" } },
    );
    rerender({ d: "B" });
    await act(async () => releaseA([{ ...pt, time_id: "old" }]));
    expect(result.current.loading).toBe(true);
    await act(async () => releaseB([pt]));
    expect(result.current.loading).toBe(false);
    expect(result.current.data).toEqual([pt]);
  });

  it("remove deletes the fix on the server and drops it from the track", async () => {
    const other = { ...pt, id: 2 };
    const result = await loaded([pt, other]);
    api.deletePosition.mockResolvedValue(undefined);
    await act(() => result.current.remove("d2", 1));
    expect(api.deletePosition).toHaveBeenCalledWith("d2", 1);
    expect(result.current.data).toEqual([other]);
  });

  it("remove keeps the track when the server rejects", async () => {
    const result = await loaded([pt]);
    api.deletePosition.mockRejectedValue(new Error("nope"));
    await expect(result.current.remove("d1", 1)).rejects.toThrow("nope");
    expect(result.current.data).toEqual([pt]);
  });
});
