import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({
  tripOvernightSpots: vi.fn(),
  updateOvernightSpot: vi.fn(),
  detectTripOvernightSpots: vi.fn(),
}));
vi.mock("../api", () => ({ api }));

import { useOvernightSpots } from "./useOvernightSpots";

beforeEach(() => vi.resetAllMocks());

describe("useOvernightSpots", () => {
  it("is empty and does not fetch without a trip", () => {
    const { result } = renderHook(() => useOvernightSpots(null));
    expect(result.current.data).toEqual([]);
    expect(api.tripOvernightSpots).not.toHaveBeenCalled();
  });

  it("refetches when the trip changes and clears in between", async () => {
    api.tripOvernightSpots.mockResolvedValueOnce([{ id: "a" }]);
    const { result, rerender } = renderHook(({ id }) => useOvernightSpots(id), {
      initialProps: { id: "t1" as string | null },
    });
    await waitFor(() => expect(result.current.data).toEqual([{ id: "a" }]));
    api.tripOvernightSpots.mockReturnValueOnce(new Promise(() => {}));
    rerender({ id: "t2" });
    expect(result.current.data).toEqual([]);
    expect(api.tripOvernightSpots).toHaveBeenLastCalledWith("t2");
  });

  it("reports load errors", async () => {
    api.tripOvernightSpots.mockRejectedValue(new Error("down"));
    const onError = vi.fn();
    const { result } = renderHook(() => useOvernightSpots("t1", onError));
    await waitFor(() => expect(result.current.error).toBe("down"));
    expect(onError).toHaveBeenCalledWith("down");
  });

  it("update saves and refetches the current trip", async () => {
    api.tripOvernightSpots.mockResolvedValue([]);
    api.updateOvernightSpot.mockResolvedValue({ id: "o1", name: "N" });
    const { result } = renderHook(() => useOvernightSpots("t1"));
    await waitFor(() =>
      expect(api.tripOvernightSpots).toHaveBeenCalledTimes(1),
    );
    await act(async () => {
      await result.current.update("o1", { name: "N", notes: null });
    });
    expect(api.updateOvernightSpot).toHaveBeenCalledWith("o1", {
      name: "N",
      notes: null,
    });
    expect(api.tripOvernightSpots).toHaveBeenCalledTimes(2);
  });

  it("detect passes through to the API", async () => {
    api.detectTripOvernightSpots.mockResolvedValue({ status: "updated" });
    const { result } = renderHook(() => useOvernightSpots(null));
    await expect(result.current.detect("t9")).resolves.toEqual({
      status: "updated",
    });
    expect(api.detectTripOvernightSpots).toHaveBeenCalledWith("t9");
  });

  it("ignores a previous trip's late response", async () => {
    let releaseOld!: (v: unknown) => void;
    api.tripOvernightSpots.mockReturnValueOnce(
      new Promise((r) => (releaseOld = r)),
    );
    api.tripOvernightSpots.mockResolvedValueOnce([{ id: "b" }]);
    const { result, rerender } = renderHook(({ id }) => useOvernightSpots(id), {
      initialProps: { id: "t1" as string | null },
    });
    rerender({ id: "t2" });
    await waitFor(() => expect(result.current.data).toEqual([{ id: "b" }]));
    await act(async () => releaseOld([{ id: "a" }]));
    expect(result.current.data).toEqual([{ id: "b" }]);
  });
});
