// maplibre-gl map with an OSM raster tile source. Declarative: the
// track, pins and device follow the props; taps call back.
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { Feature, LineString, Point } from "geojson";
import maplibregl, {
  GeoJSONSource,
  Marker,
  StyleSpecification,
} from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { OvernightSpot, Place, Position } from "../api";
import { catLook, ColorMode, colorOf } from "../lib/look";
import { isLive } from "../lib/time";
import { pluginRegistry } from "../plugins/registry";

// Licensing: the OSM and GeoNames attributions must stay visible; switch tile
// providers before heavy traffic.
const OSM_LINK =
  '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>';
const GEONAMES_LINK =
  '<a href="https://www.geonames.org/" target="_blank" rel="noopener noreferrer">GeoNames</a> (<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a>)';

const STYLE = {
  version: 8,
  sources: {
    osm: {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
    },
  },
  layers: [{ id: "osm", type: "raster", source: "osm" }],
} as StyleSpecification;

type Pin = { lon: number; lat: number };
export type Area = Pin & { meters: number };

/** An area as a point; `px0`: its radius in pixels at zoom 0 (512 px world). */
const areaPoint = ({ lon, lat, meters }: Area): Feature<Point> => ({
  type: "Feature",
  geometry: { type: "Point", coordinates: [lon, lat] },
  properties: {
    px0: meters / ((40075016.686 * Math.cos((lat * Math.PI) / 180)) / 512),
  },
});
// Its true size, but never under 24 px, so it still shows zoomed out.
const AREA_RADIUS = [
  "interpolate",
  ["exponential", 2],
  ["zoom"],
  ...Array.from({ length: 23 }, (_, z) => [
    z,
    // Small when zoomed out so the route stays visible; readable up close.
    ["max", z < 8 ? 8 : z < 11 ? 14 : 24, ["*", ["get", "px0"], 2 ** z]],
  ]).flat(),
] as unknown as maplibregl.ExpressionSpecification;

type Props = {
  positions?: Position[];
  color?: ColorMode;
  /** A section of `positions` drawn in the accent colour over a grey track. */
  highlight?: Position[];
  places?: Pick<Place, "id" | "name" | "lon" | "lat" | "place_category">[];
  spots?: Pick<OvernightSpot, "id" | "lon" | "lat" | "nights_count">[];
  device?: Position | null;
  /** Rough areas instead of pins, e.g. Overnight spots on a Share link. */
  areas?: Area[];
  /** Where several devices are right now, drawn like `device`. */
  devices?: Position[];
  /** Points to frame; the map refits whenever `fitKey` changes. */
  fit?: Pin[];
  fitKey?: string;
  /** Pixels hidden by the bottom sheet, kept free when fitting. */
  bottomInset?: number;
  /** Pixels hidden by a side panel on the left, kept free when fitting. */
  leftInset?: number;
  onPosition?: (p: Position) => void;
  onPlace?: (id: string) => void;
  onSpot?: (id: string) => void;
  onMapClick?: (lon: number, lat: number) => void;
  interactive?: boolean;
  /** Group nearby Places and Overnight spots into counted bubbles. */
  cluster?: boolean;
  /** A small map inside a page: + / − / fit buttons, two-finger pan on touch. */
  inline?: boolean;
  className?: string;
};

// The full track under a highlighted section.
const MUTED = "#9a968e";

function trackLines(positions: Position[], colorOf: (p: Position) => string) {
  // Consecutive same-colour segments share one LineString: one feature per
  // segment makes MapLibre drop the track at low zoom (see the old Map.tsx).
  const lines: Feature<LineString, { color: string }>[] = [];
  let coords: [number, number][] = [];
  let color = "";
  positions.forEach((p, i) => {
    const c = colorOf(p);
    const pt: [number, number] = [p.lon, p.lat];
    if (i > 0 && c !== color) {
      if (coords.length > 1)
        lines.push({
          type: "Feature",
          geometry: { type: "LineString", coordinates: coords },
          properties: { color },
        });
      coords = [coords[coords.length - 1]];
    }
    color = c;
    coords.push(pt);
  });
  if (coords.length > 1)
    lines.push({
      type: "Feature",
      geometry: { type: "LineString", coordinates: coords },
      properties: { color },
    });
  return lines;
}

/** Frame `pts`, keeping `pad` px free (top, right, bottom, left); a single
 *  point zooms to at least `zoom`, never out. */
function fitTo(map: maplibregl.Map, pts: Pin[], pad: number[], zoom = 14) {
  // Padding passed to flyTo sticks to the map and fitBounds would add its
  // own on top, so the map keeps one padding and the moves pass none.
  const [top, right, bottom, left] = pad;
  map.setPadding({ top, right, bottom, left });
  if (pts.length === 1)
    return map.flyTo({
      center: [pts[0].lon, pts[0].lat],
      zoom: Math.max(map.getZoom(), zoom),
      duration: 600,
    });
  const b = new maplibregl.LngLatBounds(
    [pts[0].lon, pts[0].lat],
    [pts[0].lon, pts[0].lat],
  );
  pts.forEach((p) => b.extend([p.lon, p.lat]));
  map.fitBounds(b, { maxZoom: 14, duration: 600 });
}

export function MapView(props: Props) {
  const { t } = useTranslation();
  const box = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const ready = useRef<Promise<maplibregl.Map> | null>(null);
  // Latest props for event handlers registered once.
  const live = useRef(props);
  live.current = props;
  const markers = useRef<{
    places: Marker[];
    spots: Marker[];
    device: Marker | null;
    devices: Marker[];
    /** The moon at the centre of each rough area. */
    areas: Marker[];
    /** Clustered pins and bubbles on screen, by key. */
    pins: Map<string, Marker>;
  }>({
    places: [],
    spots: [],
    device: null,
    devices: [],
    areas: [],
    pins: new Map(),
  });

  const placeMarker = (pl: NonNullable<Props["places"]>[number]) => {
    const look = catLook(pl.place_category);
    const el = document.createElement("button");
    el.className = "pin-place";
    el.style.background = look.color;
    el.textContent = look.icon;
    el.title = pl.name;
    el.setAttribute("aria-label", pl.name);
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      live.current.onPlace?.(pl.id);
    });
    return new maplibregl.Marker({ element: el, anchor: "bottom" });
  };
  const spotMarker = (s: NonNullable<Props["spots"]>[number]) => {
    const el = document.createElement("button");
    el.className = "pin-spot";
    el.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg><em>${Number(s.nights_count)}</em>`;
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      live.current.onSpot?.(s.id);
    });
    return new maplibregl.Marker({ element: el });
  };
  // Same moon as a pin, centred in a rough area instead of sitting on top.
  const areaMarker = () => {
    const el = document.createElement("div");
    el.className = "pin-area-moon";
    el.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>`;
    return new maplibregl.Marker({ element: el });
  };
  const clusterMarker = (id: number, count: number) => {
    const el = document.createElement("button");
    el.className = "pin-cluster";
    el.textContent = String(count);
    el.setAttribute("aria-label", `${count} · ${t("stepmap.zoomIn")}`);
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      const map = mapRef.current;
      const src = map?.getSource("pins") as GeoJSONSource | undefined;
      void src?.getClusterExpansionZoom(id).then((zoom) =>
        map?.easeTo({
          center: markers.current.pins.get(`c${id}`)?.getLngLat(),
          zoom,
        }),
      );
    });
    return new maplibregl.Marker({ element: el });
  };

  /** Clustering: one DOM marker per bubble or lone pin in view (as in
   *  MapLibre's HTML cluster example), so lone pins keep their look. */
  const syncPins = (map: maplibregl.Map) => {
    const shown = markers.current.pins;
    if (!live.current.cluster && !shown.size) return;
    // Until new data is clustered the source still serves the old set.
    if (!map.isSourceLoaded("pins")) return;
    const keep = new Set<string>();
    for (const f of map.querySourceFeatures("pins")) {
      const p = f.properties;
      const key = p.cluster ? `c${p.cluster_id}` : `${p.kind}:${p.id}`;
      if (keep.has(key)) continue;
      keep.add(key);
      if (shown.has(key)) continue;
      let m: Marker | undefined;
      if (p.cluster) m = clusterMarker(p.cluster_id, p.point_count);
      else if (p.kind === "place") {
        const pl = live.current.places?.find((x) => x.id === p.id);
        if (pl) m = placeMarker(pl);
      } else {
        const sp = live.current.spots?.find((x) => x.id === p.id);
        if (sp) m = spotMarker(sp);
      }
      if (!m) continue;
      const [lon, lat] = (f.geometry as Point).coordinates;
      shown.set(key, m.setLngLat([lon, lat]).addTo(map));
    }
    shown.forEach((m, key) => {
      if (keep.has(key)) return;
      m.remove();
      shown.delete(key);
    });
  };

  /** Space to keep free around fitted points. */
  const padding = () => {
    const map = mapRef.current!;
    // Inline: room for the controls on the right.
    if (live.current.inline) return [30, 66, 30, 30];
    // Below the top bar and the (expanded) attribution; a full sheet leaves
    // no room, so keep at least 160 px of map to fit into.
    const bottom = Math.max(
      40,
      Math.min(
        (live.current.bottomInset ?? 0) + 40,
        map.getContainer().clientHeight - 140 - 160,
      ),
    );
    return [140, 40, bottom, (live.current.leftInset ?? 0) + 40];
  };

  useEffect(() => {
    if (!box.current) return;
    const map = new maplibregl.Map({
      container: box.current,
      style: STYLE,
      center: [10.5, 50],
      zoom: 4,
      attributionControl: false,
      interactive: props.interactive !== false,
      // One finger keeps scrolling the page; two move the map.
      cooperativeGestures:
        !!props.inline && matchMedia("(pointer: coarse)").matches,
      locale: {
        "CooperativeGesturesHandler.MobileHelpText": t("stepmap.twoFingers"),
        "NavigationControl.ZoomIn": t("stepmap.zoomIn"),
        "NavigationControl.ZoomOut": t("stepmap.zoomOut"),
        "CooperativeGesturesHandler.WindowsHelpText": t("stepmap.ctrlScroll"),
        "CooperativeGesturesHandler.MacHelpText": t("stepmap.cmdScroll"),
        "AttributionControl.ToggleAttribution": t("stepmap.attribution"),
      },
    });
    if (props.inline) {
      map.addControl(new maplibregl.NavigationControl({ showCompass: false }));
      const fit = document.createElement("div");
      fit.className = "maplibregl-ctrl maplibregl-ctrl-group";
      fit.innerHTML = `<button type="button" class="map-fit"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg></button>`;
      const btn = fit.querySelector("button")!;
      btn.title = t("stepmap.fit");
      btn.setAttribute("aria-label", t("stepmap.fit"));
      btn.addEventListener("click", () => {
        const pts = live.current.fit;
        if (pts?.length) fitTo(map, pts, padding());
      });
      map.addControl({ onAdd: () => fit, onRemove: () => fit.remove() });
    }
    map.addControl(
      new maplibregl.AttributionControl({
        compact: true,
        customAttribution: [
          t("stepmap.osmCredit", { osm: OSM_LINK }),
          t("stepmap.townCredit", { geonames: GEONAMES_LINK }),
        ],
      }),
      "top-left",
    );
    mapRef.current = map;
    ready.current = new Promise((resolve) =>
      map.on("load", () => {
        // Small maps (inline, phones) start with the attribution folded
        // into its ⓘ button; wider ones keep it open.
        if (props.inline || matchMedia("(max-width: 767px)").matches)
          box.current
            ?.querySelector(".maplibregl-compact-show")
            ?.classList.remove("maplibregl-compact-show");
        for (const id of ["track", "dots", "day", "areas"])
          map.addSource(id, {
            type: "geojson",
            data: { type: "FeatureCollection", features: [] },
          });
        map.addLayer({
          id: "track",
          type: "line",
          source: "track",
          layout: { "line-join": "round", "line-cap": "round" },
          paint: {
            "line-color": ["get", "color"],
            "line-width": 4,
            "line-opacity": 0.9,
          },
        });
        map.addLayer({
          id: "dots",
          type: "circle",
          source: "dots",
          // A white rim turns a zoomed-out track white.
          paint: {
            "circle-radius": 2,
            "circle-color": ["get", "color"],
            "circle-stroke-width": 1,
            "circle-stroke-color": ["get", "color"],
          },
        });
        // The highlighted day: thick, on a casing so it reads on green tiles.
        map.addLayer({
          id: "day-casing",
          type: "line",
          source: "day",
          layout: { "line-join": "round", "line-cap": "round" },
          paint: { "line-width": 10 },
        });
        map.addLayer({
          id: "day",
          type: "line",
          source: "day",
          layout: { "line-join": "round", "line-cap": "round" },
          paint: { "line-width": 6 },
        });
        // Areas on top, so the track can't hide them; coloured when drawn.
        map.addLayer({
          id: "areas",
          type: "circle",
          source: "areas",
          paint: {
            "circle-radius": AREA_RADIUS,
            "circle-opacity": 0.3,
            "circle-stroke-width": 3,
          },
        });
        map.addSource("pins", {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
          cluster: true,
          // From zoom 12 (a list entry's fly-to) every pin stands alone.
          clusterMaxZoom: 11,
          clusterRadius: 48,
        });
        // Invisible: it only makes the source load; DOM markers draw it.
        map.addLayer({
          id: "pins",
          type: "circle",
          source: "pins",
          paint: { "circle-radius": 0, "circle-opacity": 0 },
        });
        map.on("render", () => syncPins(map));
        pluginRegistry.triggerMapLoad(map);
        resolve(map);
      }),
    );
    map.on("click", (e) => {
      const p = live.current;
      if (p.onMapClick) return p.onMapClick(e.lngLat.lng, e.lngLat.lat);
      if (!p.onPosition || !map.getLayer("dots")) return;
      // A fat-finger box: 20 px around the tap.
      const hits = map.queryRenderedFeatures(
        [
          [e.point.x - 20, e.point.y - 20],
          [e.point.x + 20, e.point.y + 20],
        ],
        { layers: ["dots"] },
      );
      const idx = hits[0]?.properties?.idx;
      const pos = idx != null ? p.positions?.[idx] : undefined;
      if (pos) p.onPosition(pos);
    });
    map.on(
      "mouseenter",
      "dots",
      () => (map.getCanvas().style.cursor = "pointer"),
    );
    map.on("mouseleave", "dots", () => (map.getCanvas().style.cursor = ""));
    return () => {
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const {
    positions,
    color = "none",
    highlight,
    places,
    spots,
    device,
    areas,
    devices,
    fitKey,
    cluster = false,
  } = props;

  useEffect(() => {
    void ready.current?.then((map) => {
      const pts = positions ?? [];
      const track = trackLines(
        pts,
        highlight ? () => MUTED : (p) => colorOf(color, p),
      );
      // Grey dots would cover the highlighted section.
      const dots: Feature<Point, { color: string; idx: number }>[] = highlight
        ? []
        : pts.map((p, idx) => ({
            type: "Feature",
            geometry: { type: "Point", coordinates: [p.lon, p.lat] },
            properties: { color: colorOf(color, p), idx },
          }));
      if (highlight) {
        // Read at draw time: the colours differ between light and dark.
        const css = getComputedStyle(box.current ?? document.body);
        map.setPaintProperty(
          "day",
          "line-color",
          css.getPropertyValue("--hi").trim(),
        );
        map.setPaintProperty(
          "day-casing",
          "line-color",
          css.getPropertyValue("--bg").trim(),
        );
      }
      map.setPaintProperty("track", "line-width", highlight ? 3 : 4);
      (map.getSource("day") as GeoJSONSource).setData({
        type: "FeatureCollection",
        features: highlight ? trackLines(highlight, () => "") : [],
      });
      (map.getSource("track") as GeoJSONSource).setData({
        type: "FeatureCollection",
        features: track,
      });
      (map.getSource("dots") as GeoJSONSource).setData({
        type: "FeatureCollection",
        features: dots,
      });
    });
  }, [positions, color, highlight]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    markers.current.places.forEach((m) => m.remove());
    markers.current.places = cluster
      ? []
      : (places ?? []).map((pl) =>
          placeMarker(pl).setLngLat([pl.lon, pl.lat]).addTo(map),
        );
  }, [places, cluster]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    markers.current.spots.forEach((m) => m.remove());
    markers.current.spots = cluster
      ? []
      : (spots ?? []).map((s) =>
          spotMarker(s).setLngLat([s.lon, s.lat]).addTo(map),
        );
  }, [spots, cluster]);

  useEffect(() => {
    void ready.current?.then((map) => {
      const pin = (kind: string, p: Pin & { id: string }) => ({
        type: "Feature" as const,
        geometry: { type: "Point" as const, coordinates: [p.lon, p.lat] },
        properties: { kind, id: p.id },
      });
      // Cluster ids are only stable for one data set.
      markers.current.pins.forEach((m) => m.remove());
      markers.current.pins.clear();
      (map.getSource("pins") as GeoJSONSource).setData({
        type: "FeatureCollection",
        features: cluster
          ? [
              ...(places ?? []).map((p) => pin("place", p)),
              ...(spots ?? []).map((s) => pin("spot", s)),
            ]
          : [],
      });
    });
  }, [places, spots, cluster]);

  useEffect(() => {
    void ready.current?.then((map) => {
      // Like the timeline's night dot: night fill, its ink as the rim.
      const css = getComputedStyle(box.current ?? document.body);
      const v = (name: string) => css.getPropertyValue(name).trim();
      map.setPaintProperty("areas", "circle-color", v("--night"));
      map.setPaintProperty("areas", "circle-stroke-color", v("--night-ink"));
      (map.getSource("areas") as GeoJSONSource).setData({
        type: "FeatureCollection",
        features: (areas ?? []).map(areaPoint),
      });
      markers.current.areas.forEach((m) => m.remove());
      markers.current.areas = (areas ?? []).map((a) =>
        areaMarker().setLngLat([a.lon, a.lat]).addTo(map),
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [areas]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!device) {
      markers.current.device?.remove();
      markers.current.device = null;
      return;
    }
    if (!markers.current.device) {
      const el = document.createElement("div");
      el.className = "pin-device";
      markers.current.device = new maplibregl.Marker({ element: el })
        .setLngLat([device.lon, device.lat])
        .addTo(map);
    } else markers.current.device.setLngLat([device.lon, device.lat]);
    markers.current.device
      .getElement()
      .classList.toggle(
        "stale",
        Date.now() - Date.parse(device.time_id) > 2 * 3600e3,
      );
  }, [device]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    markers.current.devices.forEach((m) => m.remove());
    markers.current.devices = (devices ?? []).map((d) => {
      const el = document.createElement("div");
      el.className = "pin-device";
      el.classList.toggle("stale", !isLive(d.time_id));
      return new maplibregl.Marker({ element: el })
        .setLngLat([d.lon, d.lat])
        .addTo(map);
    });
  }, [devices]);

  useEffect(() => {
    const pts = live.current.fit;
    if (!fitKey || !pts?.length) return;
    void ready.current?.then((map) =>
      fitTo(map, pts, padding(), live.current.inline ? 14 : 12),
    );
  }, [fitKey]);

  return <div ref={box} className={props.className ?? "map"} />;
}
