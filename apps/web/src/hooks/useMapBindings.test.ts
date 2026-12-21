import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import type { Place, Position } from "../api";

const state = vi.hoisted(() => ({
  map: { current: null as Record<string, ReturnType<typeof vi.fn>> | null },
  ready: true,
  mode: "live" as "live" | "history",
  colorMode: "none",
  pinned: null,
  setPinned: vi.fn(),
  setPinnedXY: vi.fn(),
}));
vi.mock("../contexts/MapStateContext", () => ({ useMapState: () => state }));

import { useMapBindings } from "./useMapBindings";

const handle = () =>
  new Proxy({} as Record<string, ReturnType<typeof vi.fn>>, {
    get: (t, k: string) => (t[k] ??= vi.fn()),
  });

const pt: Position = {
  id: 1,
  time_id: "t",
  lon: 1,
  lat: 2,
  altitude: null,
  speed: null,
  satellites: null,
};
const places = [{ id: "p1" }] as Place[];
const noop = () => {};

beforeEach(() => {
  state.map.current = handle();
  state.ready = true;
  state.mode = "live";
  vi.clearAllMocks();
});

function bind(over: Partial<Parameters<typeof useMapBindings>[0]> = {}) {
  return renderHook((props) => useMapBindings(props), {
    initialProps: {
      places,
      track: [pt],
      onPick: null,
      onPlaceAction: noop,
      onOvernightAction: noop,
      ...over,
    },
  });
}

describe("useMapBindings", () => {
  it("pushes places and, in live mode, clears the track", () => {
    bind();
    const m = state.map.current!;
    expect(m.setPlaces).toHaveBeenCalledWith(places);
    expect(m.clearHistory).toHaveBeenCalled();
    expect(m.setHistory).not.toHaveBeenCalled();
    expect(m.setDevice).not.toHaveBeenCalled();
  });

  it("in history mode draws and fits the track and drops the device marker", () => {
    state.mode = "history";
    bind();
    const m = state.map.current!;
    expect(m.setHistory).toHaveBeenCalledWith([pt]);
    expect(m.fitTo).toHaveBeenCalledWith([[1, 2]]);
    expect(m.setDevice).toHaveBeenCalledWith(null);
  });

  it("redraws without refitting when points were only removed", () => {
    state.mode = "history";
    const other = { ...pt, id: 2 };
    const { rerender } = bind({ track: [pt, other] });
    const m = state.map.current!;
    vi.clearAllMocks();
    rerender({
      places,
      track: [pt],
      onPick: null,
      onPlaceAction: noop,
      onOvernightAction: noop,
    });
    expect(m.setHistory).toHaveBeenCalledWith([pt]);
    expect(m.fitTo).not.toHaveBeenCalled();
  });

  it("registers and unregisters marker action callbacks", () => {
    const onPlaceAction = vi.fn();
    const onOvernightAction = vi.fn();
    const { unmount } = bind({ onPlaceAction, onOvernightAction });
    const m = state.map.current!;
    expect(m.onPlaceAction).toHaveBeenLastCalledWith(onPlaceAction);
    expect(m.onOvernightAction).toHaveBeenLastCalledWith(onOvernightAction);
    unmount();
    expect(m.onPlaceAction).toHaveBeenLastCalledWith(null);
    expect(m.onOvernightAction).toHaveBeenLastCalledWith(null);
  });

  it("routes map clicks to onPick only while picking", () => {
    const onPick = vi.fn();
    const { rerender } = bind();
    const m = state.map.current!;
    expect(m.onMapClick).toHaveBeenLastCalledWith(null);
    rerender({
      places,
      track: [pt],
      onPick,
      onPlaceAction: noop,
      onOvernightAction: noop,
    });
    expect(m.onMapClick).toHaveBeenLastCalledWith(onPick);
  });

  it("binds once the map becomes ready after the first render", () => {
    state.map.current = null;
    state.ready = false;
    const onOvernightAction = vi.fn();
    const { rerender } = bind({ onOvernightAction });
    const m = handle();
    state.map.current = m;
    state.ready = true;
    rerender({
      places,
      track: [pt],
      onPick: null,
      onPlaceAction: noop,
      onOvernightAction,
    });
    expect(m.onOvernightAction).toHaveBeenLastCalledWith(onOvernightAction);
    expect(m.setPlaces).toHaveBeenCalledWith(places);
    expect(m.onMapClick).toHaveBeenLastCalledWith(null);
  });

  it("unregisters the map click callback on unmount", () => {
    const onPick = vi.fn();
    const { unmount } = bind({ onPick });
    const m = state.map.current!;
    expect(m.onMapClick).toHaveBeenLastCalledWith(onPick);
    unmount();
    expect(m.onMapClick).toHaveBeenLastCalledWith(null);
  });
});
