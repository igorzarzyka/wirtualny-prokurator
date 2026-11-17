/** Treść dymka pinezki: adres, dowody w kolejności godzin i wzmianki z cytatami. */

import type { MapMarker } from '../../lib/mapMarkers';
import { PinBadge } from './MapGlyphs';

interface MapPopupContentProps {
  marker: MapMarker;
  nameOf: (suspectId: string) => string;
}

function SectionTitle({ children }: { children: string }) {
  return <div className="text-[10.5px] uppercase tracking-[0.12em] text-slate-500">{children}</div>;
}

export function MapPopupContent({ marker, nameOf }: MapPopupContentProps) {
  const evidence = marker.contributions;
  return (
    <div className="map-popup__body">
      <div className="flex items-start gap-2">
        <PinBadge marker={marker} />
        <div className="min-w-0">
          <div className="font-semibold text-slate-50 leading-snug">{marker.label}</div>
          {marker.displayAddress && (
            <div className="text-[11px] text-slate-400 leading-snug">{marker.displayAddress}</div>
          )}
        </div>
      </div>
      {evidence.length > 0 && (
        <section className="border-t border-slate-700/70 pt-1.5 mt-2 space-y-1.5">
          <SectionTitle>{evidence.length > 1 ? `Dowody (${evidence.length})` : 'Dowód'}</SectionTitle>
          {evidence.map((c) => (
            <div key={c.evidenceId} className="text-[11.5px] leading-snug">
              <div className="flex items-baseline gap-1.5">
                {c.time && <span className="font-mono text-brass-300 tabular-nums">{c.time}</span>}
                <span className="font-semibold text-slate-100">{c.label}</span>
              </div>
              {c.personId && <div className="text-slate-500">przedstawiony: {nameOf(c.personId)}</div>}
              {c.description && <div className="text-slate-300">{c.description}</div>}
            </div>
          ))}
        </section>
      )}
      {marker.mentions.length > 0 && (
        <section className="border-t border-slate-700/70 pt-1.5 mt-2 space-y-1">
          <SectionTitle>Wspomnieli w zeznaniach</SectionTitle>
          {marker.mentions.map((mn, i) => (
            <div key={`${mn.suspectId}-${i}`} className="text-[11.5px] leading-snug">
              <span className="font-semibold mr-1" style={{ color: mn.suspectColorHex }}>
                {nameOf(mn.suspectId)}:
              </span>
              <span className="text-slate-300 italic">„{mn.quote}”</span>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
