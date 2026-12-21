import { useEffect, useRef } from "react";
import type { Place, Position } from "../api";
import type { MapHandle } from "../components/Map";
import { useMapState } from "../contexts/MapStateContext";

type PlaceActionCb = NonNullable<Parameters<MapHandle["onPlaceAction"]>[0]>;
type OvernightActionCb = NonNullable<
  Parameters<MapHandle["onOvernightAction"]>[0]
>;

type Args = {
  places: Place[];
  track: Position[];
  /** Set while the user is picking a point for a new place. */
  onPick: ((lon: number, lat: number) => void) | null;
  onPlaceAction: PlaceActionCb;
  onOvernightAction: OvernightActionCb;
};

/** Pushes app state into the imperative map (places, track, color mode,
 *  device marker) and routes map events (clicks, marker actions, pinned
 *  track point) back to the given callbacks and the map state context. */
export function useMapBindings({
  places,
  track,
  onPick,
  onPlaceAction,
  onOvernightAction,
}: Args) {
  // `ready` flips once the map exists; the map is created in the provider's
  // effect, which runs after these, so every binding below depends on it.
  const { map, ready, mode, colorMode, pinned, setPinned, setPinnedXY } =
    useMapState();

  useEffect(() => {
    map.current?.setPlaces(places);
  }, [places, map, ready]);

  // Last drawn track: deleting a fix only filters it, and refitting then
  // would throw the user out of the zoomed-in spot they are cleaning up.
  const drawn = useRef<Position[]>([]);
  useEffect(() => {
    if (!map.current) return;
    if (mode === "history") {
      map.current.setHistory(track);
      const prev = new Set(drawn.current);
      const onlyRemoved =
        track.length < drawn.current.length && track.every((p) => prev.has(p));
      drawn.current = track;
      if (track.length && !onlyRemoved) {
        map.current.fitTo(track.map((p) => [p.lon, p.lat] as [number, number]));
      }
    } else {
      map.current.clearHistory();
    }
  }, [track, mode, map, ready]);

  // Live device marker is only meaningful in live mode. Drop it when the user
  // switches to history (which includes opening a trip) so the stale "current
  // position" doesn't bleed into past-route views.
  useEffect(() => {
    if (mode !== "live") map.current?.setDevice(null);
  }, [mode, map, ready]);

  useEffect(() => {
    map.current?.setColorMode(colorMode);
  }, [colorMode, map, ready]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    m.onHistoryClick((pos) => {
      setPinned(pos);
      setPinnedXY(pos ? m.project(pos.lon, pos.lat) : null);
    });
    return () => m.onHistoryClick(null);
  }, [map, ready, track, setPinned, setPinnedXY]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    m.onPlaceAction(onPlaceAction);
    return () => m.onPlaceAction(null);
  }, [map, ready, onPlaceAction]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    m.onOvernightAction(onOvernightAction);
    return () => m.onOvernightAction(null);
  }, [map, ready, onOvernightAction]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (!pinned) {
      m.onMapMove(null);
      return;
    }
    m.onMapMove(() => setPinnedXY(m.project(pinned.lon, pinned.lat)));
    return () => m.onMapMove(null);
  }, [pinned, map, ready, setPinnedXY]);

  useEffect(() => {
    if (mode !== "history") {
      setPinned(null);
      setPinnedXY(null);
    }
  }, [mode, setPinned, setPinnedXY]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    m.onMapClick(onPick);
    return () => m.onMapClick(null);
  }, [onPick, map, ready]);
}
