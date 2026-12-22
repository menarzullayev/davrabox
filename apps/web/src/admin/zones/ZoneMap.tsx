// The Leaflet map of the zone picker and the zones list. Loaded lazily (React.lazy in Zones.tsx), so Leaflet and its
// stylesheet reach only an admin who opens the Zones tab. Tiles come from tile.openstreetmap.org (allowed in img-src in
// apps/web/nginx.conf); the attribution control credits OpenStreetMap as its tile policy requires. No API key.
import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './zones.css';
import { DEFAULT_CENTER, type Point } from './geo';

const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>';

export interface MapZone extends Point {
  id: string;
  name: string;
  radiusM: number;
}

export type ZoneMapProps =
  | { mode: 'edit'; label: string; point: Point | null; radiusM: number; onPick: (p: Point) => void }
  | { mode: 'view'; label: string; zones: MapZone[]; onSelect?: (id: string) => void };

/** The map sits in a scrolling dialog or page: the wheel scrolls the page, Ctrl+wheel (or a pinch) zooms the map. */
function ctrlWheelZoom(map: L.Map) {
  map.getContainer().addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      map.setZoomAround(map.mouseEventToContainerPoint(e), map.getZoom() + (e.deltaY < 0 ? 1 : -1));
    },
    { passive: false },
  );
}

function baseMap(el: HTMLElement): L.Map {
  const map = L.map(el, { center: [DEFAULT_CENTER.lat, DEFAULT_CENTER.lng], zoom: 11, worldCopyJump: true, scrollWheelZoom: false });
  ctrlWheelZoom(map);
  map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener noreferrer">Leaflet</a>');
  // The page's Referrer-Policy is no-referrer; the tile policy asks browsers to send one, so tiles send the origin only.
  L.tileLayer(TILES, { maxZoom: 19, attribution: ATTRIBUTION, referrerPolicy: 'strict-origin-when-cross-origin' }).addTo(map);
  return map;
}

const pin = () => L.divIcon({ className: 'zm-pin', html: '<span class="zm-pin__dot"></span>', iconSize: null as unknown as L.PointExpression, iconAnchor: null as unknown as L.PointExpression });

export default function ZoneMap(props: ZoneMapProps) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const marker = useRef<L.Marker | null>(null);
  const circle = useRef<L.Circle | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const onPick = useRef<(p: Point) => void>(() => {});
  const onSelect = useRef<((id: string) => void) | undefined>(undefined);
  const first = useRef(true);
  if (props.mode === 'edit') onPick.current = props.onPick;
  else onSelect.current = props.onSelect;

  useEffect(() => {
    const m = baseMap(box.current!);
    map.current = m;
    first.current = true; // a new map (StrictMode makes it twice) fits its zone again
    if (props.mode === 'edit') m.on('click', (e: L.LeafletMouseEvent) => onPick.current({ lat: e.latlng.lat, lng: e.latlng.lng }));
    else layer.current = L.layerGroup().addTo(m);
    // Keeps Leaflet's idea of the container size right when the dialog or panel around it changes size.
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => m.invalidateSize());
    ro?.observe(box.current!);
    return () => {
      ro?.disconnect();
      // Leaflet finishes a zoom animation from a 250ms timer that it does not clear on remove(): a map closed mid-zoom (a tab or
      // the dialog switched quickly) then throws "_leaflet_pos" of a pane that is gone. Ending the animation first makes it a no-op.
      m.stop();
      (m as unknown as { _animatingZoom: boolean })._animatingZoom = false;
      m.remove();
      map.current = marker.current = circle.current = layer.current = null;
    };
    // The map is made once; the props below are applied by the effects that follow.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Edit: the pin and its circle follow the point and radius; the view zooms out when the circle leaves it.
  const point = props.mode === 'edit' ? props.point : null;
  const radiusM = props.mode === 'edit' ? props.radiusM : 0;
  useEffect(() => {
    const m = map.current;
    if (!m || props.mode !== 'edit') return;
    if (!point) {
      marker.current?.remove();
      circle.current?.remove();
      marker.current = circle.current = null;
      return;
    }
    const ll = L.latLng(point.lat, point.lng);
    if (!marker.current) {
      marker.current = L.marker(ll, { icon: pin(), draggable: true, keyboard: true, title: props.label, autoPan: true }).addTo(m);
      marker.current.on('dragend', () => {
        const p = marker.current!.getLatLng();
        onPick.current({ lat: p.lat, lng: p.lng });
      });
      circle.current = L.circle(ll, { radius: radiusM, className: 'zm-circle', interactive: false }).addTo(m);
    } else {
      marker.current.setLatLng(ll);
      circle.current!.setLatLng(ll).setRadius(radiusM);
    }
    const bounds = circle.current!.getBounds();
    if (first.current) m.fitBounds(bounds, { padding: [24, 24], maxZoom: 17 });
    else if (!m.getBounds().contains(bounds)) m.fitBounds(bounds, { padding: [24, 24] });
    else if (!m.getBounds().contains(ll)) m.panTo(ll);
    first.current = false;
  }, [point?.lat, point?.lng, radiusM, props.mode, props.label]); // eslint-disable-line react-hooks/exhaustive-deps

  // View: every zone as a circle with its name; a click opens that zone.
  const zones = props.mode === 'view' ? props.zones : null;
  useEffect(() => {
    const m = map.current;
    const g = layer.current;
    if (!m || !g || !zones) return;
    g.clearLayers();
    const circles = zones.map((z) => {
      const c = L.circle([z.lat, z.lng], { radius: z.radiusM, className: 'zm-circle' }).bindTooltip(z.name, { direction: 'top', className: 'zm-tip' });
      c.on('click', () => onSelect.current?.(z.id));
      g.addLayer(c);
      g.addLayer(L.circleMarker([z.lat, z.lng], { radius: 4, className: 'zm-dot', interactive: false }));
      return c;
    });
    if (circles.length > 0) m.fitBounds(circles.reduce((b, c) => b.extend(c.getBounds()), circles[0]!.getBounds()), { padding: [24, 24], maxZoom: 16 });
  }, [zones]);

  return <div ref={box} className={`zm-map zm-map--${props.mode}`} role="region" aria-label={props.label} data-testid={`zone-map-${props.mode}`} />;
}
