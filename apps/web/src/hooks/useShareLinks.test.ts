import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({
  shareLinks: vi.fn(),
  rotateShareLink: vi.fn(),
}));
vi.mock("../api", () => ({ api }));

import { useShareLinks } from "./useShareLinks";

beforeEach(() => vi.resetAllMocks());

describe("useShareLinks", () => {
  it("loads on mount", async () => {
    api.shareLinks.mockResolvedValue([{ id: "s1" }]);
    const { result } = renderHook(() => useShareLinks());
    await waitFor(() => expect(result.current.data).toEqual([{ id: "s1" }]));
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it("reports load errors via error and onError", async () => {
    api.shareLinks.mockRejectedValue(new Error("nope"));
    const onError = vi.fn();
    const { result } = renderHook(() => useShareLinks(onError));
    await waitFor(() => expect(result.current.error).toBe("nope"));
    expect(onError).toHaveBeenCalledWith("nope");
  });

  it("rotate returns the secret and refetches", async () => {
    api.shareLinks.mockResolvedValue([]);
    api.rotateShareLink.mockResolvedValue({ id: "s1", token: "tok" });
    const { result } = renderHook(() => useShareLinks());
    await waitFor(() => expect(api.shareLinks).toHaveBeenCalledTimes(1));
    let rotated;
    await act(async () => {
      rotated = await result.current.rotate("s1");
    });
    expect(rotated).toEqual({ id: "s1", token: "tok" });
    expect(api.shareLinks).toHaveBeenCalledTimes(2);
  });
});
