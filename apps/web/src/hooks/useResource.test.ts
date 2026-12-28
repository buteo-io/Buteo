import { describe, it, expect, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useResource } from "./useResource";

const deferred = <T>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};

describe("useResource", () => {
  it("loads on mount", async () => {
    const fetcher = vi.fn().mockResolvedValue(["a"]);
    const { result } = renderHook(() =>
      useResource("k", fetcher, { initial: [] as string[] }),
    );
    await waitFor(() => expect(result.current.data).toEqual(["a"]));
    expect(result.current.loading).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("does not fetch while the key is null", () => {
    const fetcher = vi.fn();
    const { result } = renderHook(() =>
      useResource(null, fetcher, { initial: 0 }),
    );
    expect(fetcher).not.toHaveBeenCalled();
    expect(result.current.data).toBe(0);
    expect(result.current.loading).toBe(false);
  });

  it("is loading from the first render", () => {
    const fetcher = vi.fn(() => new Promise<number>(() => {}));
    const seen: boolean[] = [];
    renderHook(() => {
      const r = useResource("k", fetcher, { initial: 0 });
      seen.push(r.loading);
      return r;
    });
    expect(seen[0]).toBe(true);
  });

  it("is loading from the first render after the key changes", async () => {
    const fetcher = vi.fn().mockResolvedValue(1);
    const seen: [string, boolean][] = [];
    const { rerender, result } = renderHook(
      ({ k }) => {
        const r = useResource(k, fetcher, { initial: 0 });
        seen.push([k, r.loading]);
        return r;
      },
      { initialProps: { k: "a" } },
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    fetcher.mockReturnValue(new Promise(() => {}));
    rerender({ k: "b" });
    expect(seen.find(([k]) => k === "b")?.[1]).toBe(true);
  });

  it("refetches when the key changes and resets in between", async () => {
    const fetcher = vi.fn((k: string) => Promise.resolve(k));
    const { result, rerender } = renderHook(
      ({ k }) => useResource(k, () => fetcher(k), { initial: "" }),
      { initialProps: { k: "a" } },
    );
    await waitFor(() => expect(result.current.data).toBe("a"));
    fetcher.mockReturnValueOnce(new Promise(() => {}));
    rerender({ k: "b" });
    expect(result.current.data).toBe("");
    expect(fetcher).toHaveBeenLastCalledWith("b");
  });

  it("keeps the previous data while the new key loads with keep", async () => {
    const fetcher = vi.fn((k: string) => Promise.resolve(k));
    const { result, rerender } = renderHook(
      ({ k }) => useResource(k, () => fetcher(k), { initial: "", keep: true }),
      { initialProps: { k: "a" } },
    );
    await waitFor(() => expect(result.current.data).toBe("a"));
    fetcher.mockReturnValueOnce(new Promise(() => {}));
    rerender({ k: "b" });
    expect(result.current.data).toBe("a");
    expect(result.current.loading).toBe(true);
  });

  it("keeps the data while the key is null with keep", async () => {
    const fetcher = vi.fn().mockResolvedValue("a");
    const { result, rerender } = renderHook(
      ({ k }) => useResource(k, fetcher, { initial: "", keep: true }),
      { initialProps: { k: "a" as string | null } },
    );
    await waitFor(() => expect(result.current.data).toBe("a"));
    rerender({ k: null });
    expect(result.current.data).toBe("a");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("ignores an older response that lands after a newer one", async () => {
    const old = deferred<string>();
    const fetcher = vi
      .fn()
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce("new");
    const { result, rerender } = renderHook(
      ({ k }) => useResource(k, fetcher, { initial: "" }),
      { initialProps: { k: "a" } },
    );
    rerender({ k: "b" });
    await waitFor(() => expect(result.current.data).toBe("new"));
    await act(async () => old.resolve("old"));
    expect(result.current.data).toBe("new");
    expect(result.current.loading).toBe(false);
  });

  it("reload refetches with the latest fetcher", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(2);
    const { result } = renderHook(() =>
      useResource("k", fetcher, { initial: 0 }),
    );
    await waitFor(() => expect(result.current.data).toBe(1));
    await act(() => result.current.reload());
    expect(result.current.data).toBe(2);
  });

  it("sends errors to onError and keeps the data", async () => {
    const onError = vi.fn();
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(1)
      .mockRejectedValueOnce(new Error("down"));
    const { result } = renderHook(() =>
      useResource("k", fetcher, { initial: 0, onError }),
    );
    await waitFor(() => expect(result.current.data).toBe(1));
    await act(() => result.current.reload());
    expect(onError).toHaveBeenCalledWith("down");
    expect(result.current.data).toBe(1);
    expect(result.current.loading).toBe(false);
  });
});
