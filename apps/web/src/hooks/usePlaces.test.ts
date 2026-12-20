import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { Place } from "../api";

const api = vi.hoisted(() => ({
  places: vi.fn(),
  createPlace: vi.fn(),
  updatePlace: vi.fn(),
  deletePlace: vi.fn(),
}));
vi.mock("../api", () => ({ api }));

import { usePlaces } from "./usePlaces";

const p = (id: string, name = id): Place => ({
  id,
  name,
  lon: 0,
  lat: 0,
  notes: null,
  place_category: "POI",
  trip_ids: [],
});

beforeEach(() => vi.resetAllMocks());

async function loaded(initial: Place[]) {
  api.places.mockResolvedValue(initial);
  const hook = renderHook(() => usePlaces());
  await waitFor(() => expect(hook.result.current.data).toEqual(initial));
  return hook.result;
}

describe("usePlaces", () => {
  it("reports load errors via error and onError", async () => {
    api.places.mockRejectedValue(new Error("nope"));
    const onError = vi.fn();
    const { result } = renderHook(() => usePlaces(onError));
    await waitFor(() => expect(result.current.error).toBe("nope"));
    expect(onError).toHaveBeenCalledWith("nope");
  });

  it("create prepends the created place", async () => {
    const result = await loaded([p("a")]);
    api.createPlace.mockResolvedValue(p("b"));
    await act(() => result.current.create(p("x")));
    expect(result.current.data.map((x) => x.id)).toEqual(["b", "a"]);
  });

  it("update replaces the place in place", async () => {
    const result = await loaded([p("a"), p("b")]);
    api.updatePlace.mockResolvedValue(p("a", "A2"));
    await act(() => result.current.update("a", p("a", "A2")));
    expect(result.current.data.map((x) => x.name)).toEqual(["A2", "b"]);
  });

  it("remove drops the place only after the API succeeds", async () => {
    const result = await loaded([p("a"), p("b")]);
    api.deletePlace.mockRejectedValueOnce(new Error("409"));
    await act(async () => {
      await expect(result.current.remove("a")).rejects.toThrow("409");
    });
    expect(result.current.data).toHaveLength(2);
    api.deletePlace.mockResolvedValue(undefined);
    await act(() => result.current.remove("a"));
    expect(result.current.data.map((x) => x.id)).toEqual(["b"]);
  });

  it("setMedia mirrors media onto the place", async () => {
    const result = await loaded([p("a")]);
    const media = [{ id: "m" }] as Place["media"];
    act(() => result.current.setMedia("a", media!));
    expect(result.current.data[0].media).toBe(media);
  });
});
