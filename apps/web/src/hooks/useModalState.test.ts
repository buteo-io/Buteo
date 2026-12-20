import { describe, it, expect } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { OvernightSpot, Place } from "../api";
import { useModalState } from "./useModalState";

const place = { id: "p1", name: "Lake" } as Place;
const spot = { id: "o1" } as OvernightSpot;

describe("useModalState", () => {
  it("starts closed", () => {
    const { result } = renderHook(() => useModalState());
    expect(result.current.modal).toEqual({ kind: "none" });
    expect(result.current.gallery).toBeNull();
  });

  it("opening a modal replaces the current one", () => {
    const { result } = renderHook(() => useModalState());
    act(() =>
      result.current.open({
        kind: "details",
        state: { type: "place", place },
      }),
    );
    act(() => result.current.open({ kind: "overnightSpot", spot }));
    expect(result.current.modal).toEqual({ kind: "overnightSpot", spot });
  });

  it("close only closes the named modal", () => {
    const { result } = renderHook(() => useModalState());
    act(() =>
      result.current.open({
        kind: "place",
        state: { mode: "create", lon: 1, lat: 2 },
      }),
    );
    act(() => result.current.close("details"));
    expect(result.current.modal.kind).toBe("place");
    act(() => result.current.close("place"));
    expect(result.current.modal).toEqual({ kind: "none" });
  });

  it("gallery stacks on top of the open modal", () => {
    const { result } = renderHook(() => useModalState());
    act(() => result.current.open({ kind: "dateRange" }));
    act(() => result.current.openGallery([], 3));
    expect(result.current.modal.kind).toBe("dateRange");
    expect(result.current.gallery).toEqual({ media: [], idx: 3 });
    act(() => result.current.closeGallery());
    expect(result.current.gallery).toBeNull();
    expect(result.current.modal.kind).toBe("dateRange");
  });

  it("actions are stable across renders", () => {
    const { result } = renderHook(() => useModalState());
    const { open, close } = result.current;
    act(() => open({ kind: "dateRange" }));
    expect(result.current.open).toBe(open);
    expect(result.current.close).toBe(close);
  });
});
