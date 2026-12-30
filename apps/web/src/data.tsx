// Server data every screen needs, plus the Map tab's state (kept here so a
// Place page can open the map on itself and the tab keeps its mode).
import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { api, Device, Me } from "./api";
import { useTrips } from "./hooks/useTrips";
import { usePlaces } from "./hooks/usePlaces";
import { useShareLinks } from "./hooks/useShareLinks";
import { ColorMode } from "./lib/look";
import { match, useLocation } from "./lib/router";
import { presets, Range } from "./lib/time";
import { useUi } from "./ui";

/** "all": the overview of every Place, Overnight spot and device. */
export type MapMode = "all" | "live" | "history" | "trip";
/** What the overview shows; tracks only with a Trip. */
export type MapFilter = {
  trip: string | null;
  places: boolean;
  spots: boolean;
  tracks: boolean;
};
export type RangeKey = "today" | "yesterday" | "lastWeekend" | "custom";
export type MapState = {
  mode: MapMode;
  tripId: string | null;
  rangeKey: RangeKey;
  range: Range;
  color: ColorMode;
  filter: MapFilter;
  /** Place or Overnight spot shown in the sheet and centred on the map. */
  sel: { kind: "place" | "spot"; id: string } | null;
  /** Set while the user picks a spot for a new Place; cleared on leaving the map. */
  pick: ((lon: number, lat: number) => void) | null;
};

type Data = {
  me: Me;
  logout: () => Promise<void>;
  trips: ReturnType<typeof useTrips>;
  places: ReturnType<typeof usePlaces>;
  shareLinks: ReturnType<typeof useShareLinks>;
  devices: Device[];
  device: Device | null;
  setDeviceId: (id: string) => void;
  /** Share link tokens seen this session (the API shows them only once). */
  tokens: Record<string, string>;
  rememberToken: (linkId: string, token: string) => void;
  map: MapState;
  setMap: (patch: Partial<MapState>) => void;
};

const DataCtx = createContext<Data | null>(null);

export function DataProvider({
  me,
  logout,
  children,
}: {
  me: Me;
  logout: () => Promise<void>;
  children: ReactNode;
}) {
  const { fail } = useUi();
  const trips = useTrips(fail);
  const places = usePlaces(fail);
  const [tokens, setTokens] = useState<Record<string, string>>({});
  const rememberToken = useCallback(
    (id: string, token: string) => setTokens((t) => ({ ...t, [id]: token })),
    [],
  );
  const shareLinks = useShareLinks(rememberToken, fail);
  const [devices, setDevices] = useState<Device[]>([]);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [map, setMapState] = useState<MapState>({
    mode: "all",
    tripId: null,
    rangeKey: "today",
    range: presets.today(),
    color: "none",
    filter: { trip: null, places: true, spots: true, tracks: false },
    sel: null,
    pick: null,
  });

  useEffect(() => {
    api
      .entities()
      .then((es) => setDevices(es.flatMap((e) => e.devices)))
      .catch(fail);
  }, [fail]);

  const setMap = useCallback(
    (patch: Partial<MapState>) => setMapState((m) => ({ ...m, ...patch })),
    [],
  );
  // Here, not as MapTab's unmount cleanup: StrictMode's dev remount would drop a fresh pick.
  const onMap = !!match("/map", useLocation());
  useEffect(() => {
    if (!onMap) setMap({ pick: null });
  }, [onMap, setMap]);
  const device = devices.find((d) => d.id === deviceId) ?? devices[0] ?? null;

  const value = useMemo(
    () => ({
      me,
      logout,
      trips,
      places,
      shareLinks,
      devices,
      device,
      setDeviceId,
      tokens,
      rememberToken,
      map,
      setMap,
    }),
    [
      me,
      logout,
      trips,
      places,
      shareLinks,
      devices,
      device,
      tokens,
      rememberToken,
      map,
      setMap,
    ],
  );
  return <DataCtx.Provider value={value}>{children}</DataCtx.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useData(): Data {
  const c = useContext(DataCtx);
  if (!c) throw new Error("DataProvider missing");
  return c;
}

/** The ongoing trip to feature: the shown device's, else any. */
// eslint-disable-next-line react-refresh/only-export-components
export function useCurrentTrip() {
  const { trips, device } = useData();
  const ongoing = trips.data.filter((t) => !t.ended_at);
  return ongoing.find((t) => t.device_id === device?.id) ?? ongoing[0] ?? null;
}
