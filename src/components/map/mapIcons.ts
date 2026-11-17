/** Ikony pinezek: numer z listy miejsc, romb dla miejsca znalezienia ciała, obrys dla samej wzmianki. */

import L from 'leaflet';
import type { MapMarker, Prominence } from '../../lib/mapMarkers';

export interface Shift {
  dx: number;
  dy: number;
}

const NO_SHIFT: Shift = { dx: 0, dy: 0 };

/** Bok ikony w pikselach. */
function iconSize(prominence: Prominence): number {
  return prominence === 'crime' ? 30 : prominence === 'cited' ? 32 : 28;
}

/** Promień ikony w pikselach (do wykrywania kolizji). */
export function iconRadius(prominence: Prominence): number {
  // Romb miejsca znalezienia ciała jest większy (~40 px).
  return prominence === 'crime' ? 24 : prominence === 'cited' ? 16 : 14;
}

/** O ile pikseli środek ikony leży nad punktem (romb jest kotwiczony środkiem, pinezka szpicem). */
export function iconCentreDy(prominence: Prominence): number {
  return prominence === 'crime' ? 0 : -iconRadius(prominence);
}

/** Ta sama ikona dla tych samych danych — Leaflet nie podmienia wtedy elementu pod kursorem. */
const cache = new Map<string, L.DivIcon>();

export function pinIcon(
  marker: Pick<MapMarker, 'color' | 'prominence' | 'index'>,
  shift: Shift = NO_SHIFT,
  active = false
): L.DivIcon {
  const key = [marker.color, marker.prominence, marker.index, shift.dx, shift.dy, active].join('|');
  const cached = cache.get(key);
  if (cached) return cached;
  const size = iconSize(marker.prominence);
  const crime = marker.prominence === 'crime';
  const classes = [
    'map-pin',
    crime ? 'map-pin--crime' : '',
    marker.prominence === 'mentioned' ? 'map-pin--mention' : '',
    active ? 'map-pin--active' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const inner = crime
    ? '<span class="map-pin__glyph">✖</span>'
    : `<span class="map-pin__number">${marker.index}</span>`;
  // Dymek i podpis nad przesuniętą ikoną, a nie nad punktem.
  const top: L.PointTuple = [shift.dx, (crime ? -size / 2 : -size) + shift.dy];
  const icon = L.divIcon({
    html: `<div class="${classes}" style="--pin-color: ${marker.color}; --pin-size: ${size}px">${inner}</div>`,
    className: '',
    iconSize: [size, size],
    iconAnchor: crime ? [size / 2 - shift.dx, size / 2 - shift.dy] : [size / 2 - shift.dx, size - shift.dy],
    popupAnchor: top,
    tooltipAnchor: top,
  });
  cache.set(key, icon);
  return icon;
}
