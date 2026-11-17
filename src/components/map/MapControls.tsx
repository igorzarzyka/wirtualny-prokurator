/** Sterowanie widokiem mapy: dopasowanie do pinezek, przelot do wybranej i rozsuwanie ikon. */

import { useEffect, useRef, type MutableRefObject } from 'react';
import { useMap } from 'react-leaflet';
import L from 'leaflet';
import { spreadOverlapping, type MapMarker } from '../../lib/mapMarkers';
import { iconCentreDy, iconRadius, type Shift } from './mapIcons';

/** Widok obejmujący wszystkie pinezki; z prawej zostaje miejsce na listę miejsc. */
export function fitToMarkers(map: L.Map, markers: MapMarker[], panelOpen: boolean): void {
  if (markers.length === 0) return;
  map.closePopup();
  if (markers.length === 1) {
    map.setView([markers[0].location.lat, markers[0].location.lng], 15);
    return;
  }
  const bounds = L.latLngBounds(markers.map((m): L.LatLngTuple => [m.location.lat, m.location.lng]));
  map.fitBounds(bounds, { paddingTopLeft: [56, 72], paddingBottomRight: [panelOpen ? 330 : 56, 48], maxZoom: 16 });
}

/** Dopasowanie widoku, gdy zmienia się zbiór pinezek (a nie przy każdym renderze). */
export function FitBounds({ markers, panelOpen }: { markers: MapMarker[]; panelOpen: boolean }) {
  const map = useMap();
  const latest = useRef({ markers, panelOpen });
  latest.current = { markers, panelOpen };
  const key = markers
    .map((m) => `${m.location.lat.toFixed(5)},${m.location.lng.toFixed(5)}`)
    .sort()
    .join('|');
  useEffect(() => {
    fitToMarkers(map, latest.current.markers, latest.current.panelOpen);
  }, [key, map]);
  return null;
}

/** Przybliża do wybranego markera i otwiera jego dymek. */
export function FlyToSelected({
  selectedId,
  markers,
  markerRefs,
}: {
  selectedId: string | null;
  markers: MapMarker[];
  markerRefs: MutableRefObject<Map<string, L.Marker>>;
}) {
  const map = useMap();
  useEffect(() => {
    if (!selectedId) return;
    const marker = markers.find((m) => m.id === selectedId);
    if (!marker) return;
    map.flyTo([marker.location.lat, marker.location.lng], 16, { duration: 0.6 });
    const t = setTimeout(() => markerRefs.current.get(selectedId)?.openPopup(), 400);
    return () => clearTimeout(t);
  }, [selectedId, markers, map, markerRefs]);
  return null;
}

function sameShifts(a: Map<string, Shift>, b: Map<string, Shift>): boolean {
  if (a.size !== b.size) return false;
  for (const [id, s] of b) {
    const t = a.get(id);
    if (!t || t.dx !== s.dx || t.dy !== s.dy) return false;
  }
  return true;
}

/** Przesunięcia ikon, które zachodzą na siebie na ekranie (różne adresy w tym samym punkcie przy oddaleniu). */
export function SpreadShifts({
  markers,
  onShifts,
}: {
  markers: MapMarker[];
  onShifts: (update: (prev: Map<string, Shift>) => Map<string, Shift>) => void;
}) {
  const map = useMap();
  useEffect(() => {
    const recompute = () => {
      const next = spreadOverlapping(
        markers.map((m) => {
          const point = map.latLngToLayerPoint([m.location.lat, m.location.lng]);
          return {
            id: m.id,
            x: point.x,
            y: point.y + iconCentreDy(m.prominence),
            radius: iconRadius(m.prominence),
            prominence: m.prominence,
          };
        })
      );
      // Bez zmiany przesunięć nie ma nowego renderu.
      onShifts((prev) => (sameShifts(prev, next) ? prev : next));
    };
    recompute();
    map.on('zoomend', recompute);
    map.on('moveend', recompute);
    return () => {
      map.off('zoomend', recompute);
      map.off('moveend', recompute);
    };
  }, [map, markers, onShifts]);
  return null;
}
