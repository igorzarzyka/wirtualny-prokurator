/** Lista miejsc obok mapy: numery jak na pinezkach, dowody z godzinami i osoby, które wspomniały miejsce. */

import { ChevronLeft, ChevronRight, Maximize2 } from 'lucide-react';
import type { MapMarker } from '../../lib/mapMarkers';
import { cn } from '../../lib/cn';
import { PinBadge } from './MapGlyphs';

/** Ile dowodów pokazać przy miejscu; resztę pokazuje dymek pinezki. */
const SHOWN_EVIDENCE = 3;

export interface UnlocatedEvidence {
  id: string;
  label: string;
  address?: string;
  geoStatus: 'pending' | 'not_found';
}

interface MapPlacesPanelProps {
  markers: MapMarker[];
  selectedId: string | null;
  /** Pinezka, nad którą jest kursor. */
  highlightedId: string | null;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
  onFitAll: () => void;
  unlocatedEvidence: UnlocatedEvidence[];
  unlocatedMentions: string[];
  person: (id: string) => { surname: string; hex: string };
  collapsed: boolean;
  onToggle: () => void;
}

function PersonTag({ name, hex }: { name: string; hex: string }) {
  return (
    <span className="inline-flex items-center gap-1 text-slate-400">
      <span className="w-1.5 h-1.5 rounded-full" style={{ background: hex }} />
      {name}
    </span>
  );
}

function PlaceItem({
  marker,
  active,
  onSelect,
  onHover,
  person,
}: {
  marker: MapMarker;
  active: boolean;
  onSelect: () => void;
  onHover: (on: boolean) => void;
  person: MapPlacesPanelProps['person'];
}) {
  const shown = marker.contributions.slice(0, SHOWN_EVIDENCE);
  const hidden = marker.contributions.length - shown.length;
  const speakers = Array.from(new Set(marker.mentions.map((mn) => mn.suspectId)));
  return (
    <button
      type="button"
      onClick={onSelect}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      onFocus={() => onHover(true)}
      onBlur={() => onHover(false)}
      className={cn(
        'w-full text-left rounded-lg border px-2.5 py-2 transition-colors',
        active ? 'border-brass-500/60 bg-brass-500/10' : 'border-slate-800 bg-slate-900/60 hover:bg-slate-800/60'
      )}
    >
      <div className="flex items-start gap-2">
        <PinBadge marker={marker} />
        <div className="min-w-0 flex-1">
          <div className="text-[12.5px] font-medium text-slate-100 leading-snug break-words">{marker.label}</div>
          {marker.displayAddress && (
            <div className="text-[11px] text-slate-500 leading-snug line-clamp-1" title={marker.displayAddress}>
              {marker.displayAddress}
            </div>
          )}
          {shown.length > 0 && (
            <ul className="mt-1 space-y-0.5">
              {shown.map((c) => (
                <li key={c.evidenceId} className="flex items-baseline gap-1.5 text-[11.5px] leading-snug">
                  <span className="font-mono text-brass-300/90 tabular-nums w-10 shrink-0">{c.time ?? '—'}</span>
                  <span className="text-slate-300 break-words min-w-0">
                    {c.label}
                    {c.personId && (
                      <span className="ml-1.5">
                        <PersonTag name={person(c.personId).surname} hex={person(c.personId).hex} />
                      </span>
                    )}
                  </span>
                </li>
              ))}
              {hidden > 0 && <li className="text-[11px] text-slate-500 pl-[2.875rem]">+{hidden} w dymku pinezki</li>}
            </ul>
          )}
          {speakers.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1 text-[11.5px]">
              <span className="text-slate-500">Wspomnieli:</span>
              {speakers.map((id) => (
                <PersonTag key={id} name={person(id).surname} hex={person(id).hex} />
              ))}
            </div>
          )}
        </div>
      </div>
    </button>
  );
}

export function MapPlacesPanel(props: MapPlacesPanelProps) {
  const { markers, collapsed, onToggle, unlocatedEvidence, unlocatedMentions } = props;
  if (collapsed) {
    return (
      <button
        type="button"
        onClick={onToggle}
        className="absolute top-3 right-3 z-[1000] flex items-center gap-1.5 bg-slate-950/90 border border-slate-700 rounded-lg px-2.5 py-1.5 text-[11.5px] text-slate-300 hover:text-slate-50 shadow-xl"
        title="Pokaż listę miejsc"
        aria-expanded={false}
      >
        <ChevronLeft className="w-3.5 h-3.5" /> Miejsca ({markers.length})
      </button>
    );
  }
  return (
    // Dół zostaje wolny dla atrybucji mapy.
    <aside className="absolute top-3 right-3 bottom-8 z-[1000] w-[300px] flex flex-col pointer-events-none">
      <div className="flex flex-col min-h-0 max-h-full bg-slate-950/92 border border-slate-700/80 rounded-xl shadow-xl pointer-events-auto">
        <header className="flex items-center gap-2 px-3 py-2 border-b border-slate-800">
          <h3 className="text-[12px] font-semibold text-slate-300 flex-1">Miejsca na mapie ({markers.length})</h3>
          {markers.length > 1 && (
            <button
              type="button"
              onClick={props.onFitAll}
              className="flex items-center gap-1 text-[11px] text-slate-400 hover:text-slate-100 px-1.5 py-0.5 rounded border border-slate-700 hover:border-slate-500"
              title="Pokaż wszystkie pinezki"
            >
              <Maximize2 className="w-3 h-3" /> Dopasuj widok
            </button>
          )}
          <button
            type="button"
            onClick={onToggle}
            className="text-slate-400 hover:text-slate-100 p-0.5 rounded"
            title="Zwiń listę miejsc"
            aria-label="Zwiń listę miejsc"
            aria-expanded={true}
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </header>
        <div className="overflow-y-auto p-2 space-y-1.5">
          {markers.length === 0 && (
            <p className="text-[11.5px] text-slate-500 px-1">Żadne miejsce nie ma jeszcze współrzędnych.</p>
          )}
          {markers.map((m) => (
            <PlaceItem
              key={m.id}
              marker={m}
              active={props.selectedId === m.id || props.highlightedId === m.id}
              onSelect={() => props.onSelect(m.id)}
              onHover={(on) => props.onHover(on ? m.id : null)}
              person={props.person}
            />
          ))}

          {unlocatedEvidence.length > 0 && (
            <section className="pt-2 mt-1 border-t border-slate-800">
              <h4 className="text-[11.5px] font-semibold text-amber-400 px-1 mb-1">
                Adres bez współrzędnych ({unlocatedEvidence.length})
              </h4>
              {unlocatedEvidence.map((e) => (
                <div key={e.id} className="rounded-md border border-amber-500/20 bg-amber-500/5 px-2 py-1.5 mb-1">
                  <div className="text-[12px] font-medium text-slate-200 break-words">{e.label}</div>
                  <div className="text-[11px] text-amber-300/80 break-words">{e.address}</div>
                  <div className="text-[11px] text-slate-500">
                    {e.geoStatus === 'pending'
                      ? 'Ustalanie współrzędnych…'
                      : 'Adresu nie znaleziono w OpenStreetMap — popraw go w edytorze sprawy.'}
                  </div>
                </div>
              ))}
            </section>
          )}

          {unlocatedMentions.length > 0 && (
            <section className="pt-2 mt-1 border-t border-slate-800">
              <h4 className="text-[11.5px] font-semibold text-slate-400 px-1 mb-1">
                Miejsca z zeznań bez pinezki ({unlocatedMentions.length})
              </h4>
              <p className="text-[11px] text-slate-500 px-1 mb-1 leading-snug">
                Żaden dowód nie podaje ich adresu, a w obszarze sprawy nie znaleziono ich na mapie.
              </p>
              <ul className="px-1 space-y-0.5">
                {unlocatedMentions.map((name) => (
                  <li key={name} className="text-[11.5px] text-slate-300 break-words">
                    • {name}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </aside>
  );
}
