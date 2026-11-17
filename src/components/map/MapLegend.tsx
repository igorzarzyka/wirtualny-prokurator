/** Legenda mapy: rodzaje znaczników i kolory osób z pinezką. Zwijana, stan zapamiętany. */

import { CRIME_SCENE_LABEL, SHARED_HEX } from '../../lib/mapMarkers';
import { cn } from '../../lib/cn';
import { CrimeGlyph, PinBadge } from './MapGlyphs';

interface MapLegendProps {
  people: Array<{ id: string; name: string; hex: string }>;
  open: boolean;
  onToggle: () => void;
}

export function MapLegend({ people, open, onToggle }: MapLegendProps) {
  return (
    <>
      <button
        type="button"
        onClick={onToggle}
        className={cn(
          'absolute bottom-3 left-3 z-[1001] border rounded-md px-2.5 py-1 text-[11.5px] shadow',
          open
            ? 'bg-slate-950/95 border-brass-500/60 text-brass-200'
            : 'bg-slate-950/90 border-slate-700 text-slate-300 hover:text-slate-50'
        )}
        title="Pokaż / zwiń legendę mapy"
        aria-expanded={open}
      >
        Legenda
      </button>
      {open && (
        <div className="absolute bottom-11 left-3 z-[1000] pointer-events-none flex flex-col gap-1.5 bg-slate-950/90 border border-slate-800 px-3 py-2.5 rounded-lg text-[11.5px] text-slate-300 w-[260px] shadow-xl">
          <span className="flex items-center gap-2">
            <CrimeGlyph size={13} /> {CRIME_SCENE_LABEL}
          </span>
          <span className="flex items-center gap-2">
            <PinBadge marker={{ index: 1, color: SHARED_HEX, prominence: 'cited' }} /> Dowód z akt — numer jak na liście
          </span>
          <span className="flex items-center gap-2">
            <PinBadge marker={{ index: 2, color: SHARED_HEX, prominence: 'mentioned' }} /> Miejsce tylko ze wzmianki w
            zeznaniu
          </span>
          {people.length > 0 && (
            <>
              <span className="text-slate-400 leading-snug pt-1 border-t border-slate-800">
                Kolor = osoba, której przedstawiono dowód albo która wspomniała miejsce:
              </span>
              <span className="flex flex-wrap gap-x-2.5 gap-y-1">
                {people.map((p) => (
                  <span key={p.id} className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full" style={{ background: p.hex }} />
                    {p.name}
                  </span>
                ))}
              </span>
            </>
          )}
          <span className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: SHARED_HEX }} /> Kilka osób w
            jednym miejscu
          </span>
        </div>
      )}
    </>
  );
}
