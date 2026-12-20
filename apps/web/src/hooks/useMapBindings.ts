import { useEffect } from "react";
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
  const { map, mode, colorMode, pinned, setPinned, setPinnedXY } =
    useMapState();

  useEffect(() => {
    map.current?.setPlaces(places);
  }, [places, map]);

  useEffect(() => {
    if (!map.current) return;
    if (mode === "history") {
      map.current.setHistory(track);
      if (track.length) {
        map.current.fitTo(track.map((p) => [p.lon, p.lat] as [number, number]));
      }
    } else {
      map.current.clearHistory();
    }
  }, [track, mode, map]);

  // Live device marker is only meaningful in live mode. Drop it when the user
  // switches to history (which includes opening a trip) so the stale "current
  // position" doesn't bleed into past-route views.
  useEffect(() => {
    if (mode !== "live") map.current?.setDevice(null);
  }, [mode, map]);

  useEffect(() => {
    map.current?.setColorMode(colorMode);
  }, [colorMode, map]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    m.onHistoryClick((pos) => {
      setPinned(pos);
      setPinnedXY(pos ? m.project(pos.lon, pos.lat) : null);
    });
    return () => m.onHistoryClick(null);
  }, [map, track, setPinned, setPinnedXY]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    m.onPlaceAction(onPlaceAction);
    return () => m.onPlaceAction(null);
  }, [map, onPlaceAction]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    m.onOvernightAction(onOvernightAction);
    return () => m.onOvernightAction(null);
  }, [map, onOvernightAction]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (!pinned) {
      m.onMapMove(null);
      return;
    }
    m.onMapMove(() => setPinnedXY(m.project(pinned.lon, pinned.lat)));
    return () => m.onMapMove(null);
  }, [pinned, map, setPinnedXY]);

  useEffect(() => {
    if (mode !== "history") {
      setPinned(null);
      setPinnedXY(null);
    }
  }, [mode, setPinned, setPinnedXY]);

  useEffect(() => {
    map.current?.onMapClick(onPick);
  }, [onPick, map]);
}
