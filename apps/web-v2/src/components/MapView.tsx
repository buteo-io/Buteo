// maplibre-gl map with the old UI's style and tile source. Declarative: the
// track, pins and device follow the props; taps call back.
import { useEffect, useRef } from "react";
import type { Feature, LineString, Point } from "geojson";
import maplibregl, {
  GeoJSONSource,
  Marker,
  StyleSpecification,
} from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { OvernightSpot, Place, Position } from "../api";
import { catLook, ColorMode, colorOf } from "../lib/look";
import { pluginRegistry } from "../plugins/registry";

// Licensing notes as in apps/web/src/components/Map.tsx: the OSM and GeoNames
// attributions must stay visible; switch tile providers before heavy traffic.
const OSM_ATTRIBUTION =
  '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';
const GEONAMES_ATTRIBUTION =
  'Town names © <a href="https://www.geonames.org/" target="_blank" rel="noopener noreferrer">GeoNames</a> (<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a>)';

const STYLE = {
  version: 8,
  sources: {
    osm: {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      attribution: OSM_ATTRIBUTION,
    },
  },
  layers: [{ id: "osm", type: "raster", source: "osm" }],
} as StyleSpecification;

type Pin = { lon: number; lat: number };

type Props = {
  positions?: Position[];
  color?: ColorMode;
  places?: Pick<Place, "id" | "name" | "lon" | "lat" | "place_category">[];
  spots?: Pick<OvernightSpot, "id" | "lon" | "lat" | "nights_count">[];
  device?: Position | null;
  /** Points to frame; the map refits whenever `fitKey` changes. */
  fit?: Pin[];
  fitKey?: string;
  /** Pixels hidden by the bottom sheet, kept free when fitting. */
  bottomInset?: number;
  onPosition?: (p: Position) => void;
  onPlace?: (id: string) => void;
  onSpot?: (id: string) => void;
  onMapClick?: (lon: number, lat: number) => void;
  interactive?: boolean;
  className?: string;
};

function features(positions: Position[], mode: ColorMode) {
  // Consecutive same-colour segments share one LineString: one feature per
  // segment makes MapLibre drop the track at low zoom (see the old Map.tsx).
  const lines: Feature<LineString, { color: string }>[] = [];
  let coords: [number, number][] = [];
  let color = "";
  positions.forEach((p, i) => {
    const c = colorOf(mode, p);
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
  const dots: Feature<Point, { color: string; idx: number }>[] = positions.map(
    (p, idx) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [p.lon, p.lat] },
      properties: { color: colorOf(mode, p), idx },
    }),
  );
  return { lines, dots };
}

export function MapView(props: Props) {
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
  }>({
    places: [],
    spots: [],
    device: null,
  });

  useEffect(() => {
    if (!box.current) return;
    const map = new maplibregl.Map({
      container: box.current,
      style: STYLE,
      center: [10.5, 50],
      zoom: 4,
      attributionControl: false,
      interactive: props.interactive !== false,
    });
    map.addControl(
      new maplibregl.AttributionControl({
        compact: true,
        customAttribution: [OSM_ATTRIBUTION, GEONAMES_ATTRIBUTION],
      }),
      "top-left",
    );
    mapRef.current = map;
    ready.current = new Promise((resolve) =>
      map.on("load", () => {
        for (const id of ["track", "dots"])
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
          // As in the old UI: a white rim turns a zoomed-out track white.
          paint: {
            "circle-radius": 2,
            "circle-color": ["get", "color"],
            "circle-stroke-width": 1,
            "circle-stroke-color": ["get", "color"],
          },
        });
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

  const { positions, color = "none", places, spots, device, fitKey } = props;

  useEffect(() => {
    void ready.current?.then((map) => {
      const { lines, dots } = features(positions ?? [], color);
      (map.getSource("track") as GeoJSONSource).setData({
        type: "FeatureCollection",
        features: lines,
      });
      (map.getSource("dots") as GeoJSONSource).setData({
        type: "FeatureCollection",
        features: dots,
      });
    });
  }, [positions, color]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    markers.current.places.forEach((m) => m.remove());
    markers.current.places = (places ?? []).map((pl) => {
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
      return new maplibregl.Marker({ element: el, anchor: "bottom" })
        .setLngLat([pl.lon, pl.lat])
        .addTo(map);
    });
  }, [places]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    markers.current.spots.forEach((m) => m.remove());
    markers.current.spots = (spots ?? []).map((s) => {
      const el = document.createElement("button");
      el.className = "pin-spot";
      el.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg><em>${Number(s.nights_count)}</em>`;
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        live.current.onSpot?.(s.id);
      });
      return new maplibregl.Marker({ element: el })
        .setLngLat([s.lon, s.lat])
        .addTo(map);
    });
  }, [spots]);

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
    const pts = live.current.fit;
    if (!fitKey || !pts?.length) return;
    void ready.current?.then((map) => {
      // Padding passed to flyTo sticks to the map and fitBounds would add its
      // own on top, so the map keeps one padding and the moves pass none.
      map.setPadding({
        // Below the top bar and the (expanded) attribution.
        top: 140,
        left: 40,
        right: 40,
        // A full sheet leaves no room: keep at least 160 px of map to fit into.
        bottom: Math.max(
          40,
          Math.min(
            (live.current.bottomInset ?? 0) + 40,
            map.getContainer().clientHeight - 140 - 160,
          ),
        ),
      });
      if (pts.length === 1)
        return map.flyTo({
          center: [pts[0].lon, pts[0].lat],
          zoom: 14,
          duration: 600,
        });
      const b = new maplibregl.LngLatBounds(
        [pts[0].lon, pts[0].lat],
        [pts[0].lon, pts[0].lat],
      );
      pts.forEach((p) => b.extend([p.lon, p.lat]));
      map.fitBounds(b, { maxZoom: 14, duration: 600 });
    });
  }, [fitKey]);

  return <div ref={box} className={props.className ?? "map"} />;
}
