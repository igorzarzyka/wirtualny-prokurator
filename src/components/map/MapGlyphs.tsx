/** Miniatury znaczników mapy do listy miejsc i legendy. */

import type { MapMarker } from '../../lib/mapMarkers';
import { cn } from '../../lib/cn';

/** Romb miejsca znalezienia ciała. */
export function CrimeGlyph({ size = 12 }: { size?: number }) {
  return (
    <span
      className="inline-flex items-center justify-center shrink-0 rotate-45 bg-slate-900 border-2 border-blood-500"
      style={{ width: size, height: size }}
    >
      <span className="-rotate-45 text-slate-50 font-black leading-none" style={{ fontSize: Math.round(size * 0.65) }}>
        ✖
      </span>
    </span>
  );
}

/** Numer pinezki: wypełniony dla dowodu z akt, obrys dla samej wzmianki. */
export function PinBadge({ marker }: { marker: Pick<MapMarker, 'index' | 'color' | 'prominence'> }) {
  if (marker.prominence === 'crime') return <CrimeGlyph size={13} />;
  const mention = marker.prominence === 'mentioned';
  return (
    <span
      className={cn(
        'inline-flex items-center justify-center shrink-0 w-5 h-5 rounded-full text-[11px] font-bold tabular-nums border-2',
        mention ? 'bg-slate-950' : 'text-slate-950'
      )}
      style={{ borderColor: marker.color, ...(mention ? { color: marker.color } : { background: marker.color }) }}
    >
      {marker.index}
    </span>
  );
}
