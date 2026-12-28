import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({
  shareLinks: vi.fn(),
  rotateShareLink: vi.fn(),
  createShareLink: vi.fn(),
  updateShareLink: vi.fn(),
  deleteShareLink: vi.fn(),
}));
vi.mock("../api", () => ({ api }));

import { useShareLinks } from "./useShareLinks";

beforeEach(() => vi.resetAllMocks());

describe("useShareLinks", () => {
  it("loads on mount", async () => {
    api.shareLinks.mockResolvedValue([{ id: "s1" }]);
    const { result } = renderHook(() => useShareLinks(vi.fn()));
    await waitFor(() => expect(result.current.data).toEqual([{ id: "s1" }]));
    expect(result.current.loading).toBe(false);
  });

  it("reports load errors via onError", async () => {
    api.shareLinks.mockRejectedValue(new Error("nope"));
    const onError = vi.fn();
    renderHook(() => useShareLinks(vi.fn(), onError));
    await waitFor(() => expect(onError).toHaveBeenCalledWith("nope"));
  });

  it("rotate returns the secret and refetches", async () => {
    api.shareLinks.mockResolvedValue([]);
    api.rotateShareLink.mockResolvedValue({ id: "s1", token: "tok" });
    const { result } = renderHook(() => useShareLinks(vi.fn()));
    await waitFor(() => expect(api.shareLinks).toHaveBeenCalledTimes(1));
    let rotated;
    await act(async () => {
      rotated = await result.current.rotate("s1");
    });
    expect(rotated).toEqual({ id: "s1", token: "tok" });
    expect(api.shareLinks).toHaveBeenCalledTimes(2);
  });

  it("create remembers the token and waits for the refetch", async () => {
    api.shareLinks.mockResolvedValue([]);
    api.createShareLink.mockResolvedValue({ id: "s1", token: "tok" });
    const remember = vi.fn();
    const { result } = renderHook(() => useShareLinks(remember));
    await waitFor(() => expect(api.shareLinks).toHaveBeenCalledTimes(1));
    api.shareLinks.mockResolvedValue([{ id: "s1" }]);
    const body = { name: "N" } as never;
    await act(async () => {
      await result.current.create(body);
    });
    expect(api.createShareLink).toHaveBeenCalledWith(body);
    expect(remember).toHaveBeenCalledWith("s1", "tok");
    expect(result.current.data).toEqual([{ id: "s1" }]);
  });

  it.each([
    ["update", "updateShareLink", ["s1", { is_active: false }]],
    ["remove", "deleteShareLink", ["s1"]],
  ] as const)("%s calls %s and refetches", async (op, call, args) => {
    api.shareLinks.mockResolvedValue([]);
    api[call].mockResolvedValue(undefined);
    const { result } = renderHook(() => useShareLinks(vi.fn()));
    await waitFor(() => expect(api.shareLinks).toHaveBeenCalledTimes(1));
    await act(async () => {
      await (result.current[op] as (...a: unknown[]) => Promise<unknown>)(
        ...args,
      );
    });
    expect(api[call]).toHaveBeenCalledWith(...args);
    expect(api.shareLinks).toHaveBeenCalledTimes(2);
  });

  it("a failed mutation throws and does not refetch", async () => {
    api.shareLinks.mockResolvedValue([]);
    api.createShareLink.mockRejectedValue(new Error("nope"));
    const remember = vi.fn();
    const { result } = renderHook(() => useShareLinks(remember));
    await waitFor(() => expect(api.shareLinks).toHaveBeenCalledTimes(1));
    await expect(result.current.create({} as never)).rejects.toThrow("nope");
    expect(remember).not.toHaveBeenCalled();
    expect(api.shareLinks).toHaveBeenCalledTimes(1);
  });
});
