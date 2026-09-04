import { useState, useMemo, type ReactNode, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { TimelineRange, TimelineConfig } from '../../types';
import { EmptyStateOverlay } from '../common/EmptyStateOverlay';
import { cn } from '../../lib/cn';

/** Dymek z opisem renderowany do document.body — ucieka spod overflow-hidden korzenia
 *  aplikacji, więc nigdy nie zostaje ucięty niezależnie od tego, gdzie na osi (który pas,
 *  jak blisko dolnej krawędzi stopki) znajduje się hoverowany element. Pozycja liczona
 *  z realnego rect elementu, klamrowana do widocznego obszaru w obu osiach. */
function TooltipPortal({ rect, children }: { rect: DOMRect; children: ReactNode }) {
  const GAP = 8;
  const HALF_WIDTH = 200; // połowa przybliżonej szerokości dymka, do klamrowania poziomego
  const left = Math.max(HALF_WIDTH + 8, Math.min(rect.left + rect.width / 2, window.innerWidth - HALF_WIDTH - 8));
  const spaceAbove = rect.top;
  const spaceBelow = window.innerHeight - rect.bottom;
  const openUp = spaceAbove > spaceBelow;
  const style: CSSProperties = {
    position: 'fixed',
    left,
    transform: 'translateX(-50%)',
    zIndex: 9999,
    ...(openUp ? { bottom: window.innerHeight - rect.top + GAP } : { top: rect.bottom + GAP }),
  };
  return createPortal(
    <div style={style} className="pointer-events-none">
      {children}
    </div>,
    document.body
  );
}

export interface TimelineEvent {
  id: string;
  time: string;
  label: string;
  color: 'cyan' | 'amber' | 'rose' | 'slate' | 'violet' | 'emerald';
  description?: string;
}

interface CaseTimelineProps {
  events: TimelineEvent[];
  ranges?: TimelineRange[];
  config: TimelineConfig;
  /** Aktywne podświetlenie z zewnątrz (hover na grafie) — elementy spoza zbiorów są przyciemniane. */
  highlightActive?: boolean;
  highlightedEventIds?: Set<string>;
  highlightedRangeIds?: Set<string>;
}

function shortLabel(label: string, max = 48): string {
  if (label.length <= max) return label;
  return label.slice(0, max - 1) + '…';
}

/** Czy godzina jest w widocznym oknie osi (obsługuje wrapping np. 18:00→05:00). */
function isInRange(time: string, startHour: number, endHour: number): boolean {
  const [h, m] = time.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return false;
  const wrapping = endHour <= startHour;
  if (wrapping) return h > startHour || (h === startHour && m >= 0) || h < endHour;
  return h >= startHour && (h < endHour || (h === endHour && m === 0));
}

/** Klampuje godzinę do widocznego okna. Dla wrapping: godziny w "luce dziennej"
 *  [endHour..startHour) traktujemy jako WCZEŚNIEJSZE niż start (clamp do startHour). */
function clampToRange(time: string, startHour: number, endHour: number): string {
  const [h, m] = time.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return time;
  if (isInRange(time, startHour, endHour)) return time;
  const wrapping = endHour <= startHour;
  if (wrapping) {
    // Luka dzienna: [endHour, startHour) → clamp na startHour.
    if (h >= endHour && h < startHour) return `${String(startHour).padStart(2, '0')}:00`;
    // Cokolwiek innego poza — clamp na endHour.
    return `${String(endHour).padStart(2, '0')}:00`;
  }
  if (h < startHour) return `${String(startHour).padStart(2, '0')}:00`;
  return `${String(endHour).padStart(2, '0')}:00`;
}

/** Skala liniowa dla dowolnego zakresu. Godziny poza oknem → 0 lub 100. */
function timeToPercent(time: string, startHour: number, endHour: number): number {
  const clamped = clampToRange(time, startHour, endHour);
  const [h, m] = clamped.split(':').map(Number);
  const wrapping = endHour <= startHour;
  const totalH = wrapping && h < startHour ? h + 24 : h;
  const totalMinutes = (totalH - startHour) * 60 + m;
  const totalRange = (wrapping ? endHour + 24 - startHour : endHour - startHour) * 60;
  return Math.max(0, Math.min(100, (totalMinutes / totalRange) * 100));
}

const dotColorMap: Record<string, string> = {
  cyan: 'bg-cyan-500 shadow-[0_0_10px_rgba(6,182,212,0.9)] ring-2 ring-cyan-500/30',
  amber: 'bg-amber-500 shadow-[0_0_10px_rgba(245,158,11,0.9)] ring-2 ring-amber-500/30',
  rose: 'bg-rose-500 shadow-[0_0_10px_rgba(244,63,94,0.9)] ring-2 ring-rose-500/30',
  slate: 'bg-slate-300 shadow-[0_0_8px_rgba(148,163,184,0.6)] ring-2 ring-slate-500/30',
  violet: 'bg-violet-500 shadow-[0_0_10px_rgba(139,92,246,0.9)] ring-2 ring-violet-500/30',
  emerald: 'bg-emerald-500 shadow-[0_0_10px_rgba(16,185,129,0.9)] ring-2 ring-emerald-500/30',
};

const labelBoxMap: Record<string, string> = {
  cyan: 'border-cyan-500/50 bg-cyan-500/10 text-cyan-200',
  amber: 'border-amber-500/50 bg-amber-500/10 text-amber-200',
  rose: 'border-rose-500/50 bg-rose-500/10 text-rose-200',
  slate: 'border-slate-500/50 bg-slate-700/30 text-slate-200',
  violet: 'border-violet-500/50 bg-violet-500/10 text-violet-200',
  emerald: 'border-emerald-500/50 bg-emerald-500/10 text-emerald-200',
};

const tickColorMap: Record<string, string> = {
  cyan: 'bg-cyan-500/60',
  amber: 'bg-amber-500/60',
  rose: 'bg-rose-500/60',
  slate: 'bg-slate-600',
  violet: 'bg-violet-500/60',
  emerald: 'bg-emerald-500/60',
};

// Pasma są delikatnym tłem — pierwszy plan należy do zdarzeń i okna zbrodni.
const rangeBgMap: Record<string, string> = {
  cyan: 'bg-gradient-to-b from-cyan-500/15 to-cyan-500/5 border-l border-r border-cyan-400/40',
  amber: 'bg-gradient-to-b from-amber-500/15 to-amber-500/5 border-l border-r border-amber-400/40',
  rose: 'bg-gradient-to-b from-rose-500/15 to-rose-500/5 border-l border-r border-rose-400/40',
  slate: 'bg-gradient-to-b from-slate-500/12 to-slate-500/4 border-l border-r border-slate-400/35',
  violet: 'bg-gradient-to-b from-violet-500/15 to-violet-500/5 border-l border-r border-violet-400/40',
  emerald: 'bg-gradient-to-b from-emerald-500/15 to-emerald-500/5 border-l border-r border-emerald-400/40',
};

const rangeLabelText: Record<string, string> = {
  cyan: 'text-cyan-200 border-cyan-400/60',
  amber: 'text-amber-200 border-amber-400/60',
  rose: 'text-rose-200 border-rose-400/60',
  slate: 'text-slate-200 border-slate-400/60',
  violet: 'text-violet-200 border-violet-400/60',
  emerald: 'text-emerald-200 border-emerald-400/60',
};

interface LaidEvent extends TimelineEvent {
  xPercent: number;
  laneOffset: number;
}

function assignLanes(events: TimelineEvent[], startHour: number, endHour: number, collisionPct = 14): LaidEvent[] {
  const sorted = [...events].sort((a, b) => {
    return timeToPercent(a.time, startHour, endHour) - timeToPercent(b.time, startHour, endHour);
  });
  const laneRightmost = new Map<number, number>();
  const laneOrder = [1, -1, 2, -2, -3];
  return sorted.map((ev) => {
    const x = timeToPercent(ev.time, startHour, endHour);
    let chosenLane = laneOrder[0];
    for (const lane of laneOrder) {
      const rightmost = laneRightmost.get(lane);
      if (rightmost === undefined || x - rightmost >= collisionPct) {
        chosenLane = lane;
        break;
      }
    }
    laneRightmost.set(chosenLane, x);
    return { ...ev, xPercent: x, laneOffset: chosenLane };
  });
}

export function CaseTimeline({
  events,
  ranges = [],
  config,
  highlightActive = false,
  highlightedEventIds,
  highlightedRangeIds,
}: CaseTimelineProps) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [hoveredRangeId, setHoveredRangeId] = useState<string | null>(null);
  // Rect hoverowanego elementu — zasila TooltipPortal, żeby dymek nigdy nie był ucięty.
  const [hoverRect, setHoverRect] = useState<DOMRect | null>(null);
  const { startHour, endHour, displayDate, crimeWindow } = config;

  // Zawęża (nigdy nie rozszerza) skonfigurowane okno do godzin, w których faktycznie coś
  // się dzieje — z marginesem i twardą gwarancją objęcia okna zbrodni. Puste dane → oryginalne
  // okno bez zmian. Liczone w przestrzeni "godziny od startHour" via istniejące, już
  // wrap-świadome timeToPercent/isInRange, żeby nie duplikować logiki zawijania przez północ.
  const { effStartHour, effEndHour } = useMemo(() => {
    const totalH = endHour <= startHour ? endHour + 24 - startHour : endHour - startHour;
    const offsets: number[] = [];
    const pushTime = (t: string) => {
      const pct = timeToPercent(t, startHour, endHour);
      if (Number.isNaN(pct)) return;
      offsets.push((pct / 100) * totalH);
    };
    events.forEach((e) => pushTime(e.time));
    ranges.forEach((r) => {
      pushTime(r.startTime);
      pushTime(r.endTime);
    });
    if (crimeWindow) {
      pushTime(crimeWindow.start);
      pushTime(crimeWindow.end);
    }
    if (offsets.length === 0) return { effStartHour: startHour, effEndHour: endHour };

    const MARGIN_H = 0.75;
    const MIN_SPAN_H = 3;
    let lo = Math.max(0, Math.min(...offsets) - MARGIN_H);
    let hi = Math.min(totalH, Math.max(...offsets) + MARGIN_H);
    if (hi - lo < MIN_SPAN_H) {
      const mid = (lo + hi) / 2;
      hi = Math.min(totalH, mid + MIN_SPAN_H / 2);
      lo = Math.max(0, hi - MIN_SPAN_H);
    }
    const effStart = (startHour + Math.floor(lo)) % 24;
    const effEnd = (startHour + Math.ceil(hi)) % 24;
    return { effStartHour: effStart, effEndHour: effEnd === effStart ? endHour : effEnd };
  }, [events, ranges, crimeWindow, startHour, endHour]);

  const endH = effEndHour <= effStartHour ? effEndHour + 24 : effEndHour;
  const totalHours = endH - effStartHour;

  const hourMarkers: number[] = [];
  const step = totalHours > 8 ? 2 : 1;
  for (let i = 0; i <= totalHours; i += step) {
    hourMarkers.push((effStartHour + i) % 24);
  }

  const inRangeEvents = useMemo(
    () => events.filter((ev) => isInRange(ev.time, effStartHour, effEndHour)),
    [events, effStartHour, effEndHour]
  );
  const laidOut = useMemo(
    () => assignLanes(inRangeEvents, effStartHour, effEndHour),
    [inRangeEvents, effStartHour, effEndHour]
  );

  const visibleRanges = useMemo(() => {
    const mapped = ranges.map((r) => {
      const clampedStart = clampToRange(r.startTime, effStartHour, effEndHour);
      const clampedEnd = clampToRange(r.endTime, effStartHour, effEndHour);
      return {
        ...r,
        startPct: timeToPercent(clampedStart, effStartHour, effEndHour),
        endPct: timeToPercent(clampedEnd, effStartHour, effEndHour),
      };
    });
    // Sloty pionowe etykiet pasm (3 rzędy przy górnej krawędzi): etykiety pasm zaczynających się
    // blisko siebie w poziomie trafiają do różnych rzędów, żeby na siebie nie nachodziły.
    const sorted = [...mapped].sort((a, b) => a.startPct - b.startPct);
    const slotLastStart = [-100, -100, -100];
    const slotById = new Map<string, number>();
    for (const r of sorted) {
      let chosen = slotLastStart.indexOf(Math.min(...slotLastStart));
      for (let s = 0; s < slotLastStart.length; s++) {
        if (r.startPct - slotLastStart[s] >= 20) {
          chosen = s;
          break;
        }
      }
      slotLastStart[chosen] = r.startPct;
      slotById.set(r.id, chosen);
    }
    return mapped.map((r) => ({ ...r, labelSlot: slotById.get(r.id) ?? 0 }));
  }, [ranges, effStartHour, effEndHour]);

  // Nad osią tylko 2 pasy (górny margines zajmują sloty etykiet pasm); pod osią 3.
  // Skrajne pasy z dala od krawędzi, żeby 2-liniowe etykiety nie były przycinane.
  const laneYPercent = (lane: number): number => {
    const map: Record<number, number> = {
      1: 40,
      2: 28,
      [-1]: 64,
      [-2]: 78,
      [-3]: 90,
    };
    return map[lane] ?? 50;
  };

  return (
    <div className="relative w-full h-full flex flex-col select-none px-12">
      <div className="flex items-center justify-between mb-1 px-0 shrink-0">
        <span className="text-[9px] font-mono text-slate-600 uppercase tracking-widest">
          OŚ CZASU • {displayDate}
        </span>
        <span className="text-[9px] font-mono text-slate-700">
          {String(effStartHour).padStart(2, '0')}:00 — {String(effEndHour).padStart(2, '0')}:00
          {(effStartHour !== startHour || effEndHour !== endHour) && (
            <span className="text-slate-800"> (zawężone)</span>
          )}
        </span>
      </div>

      <div className="relative flex-1 min-h-0">
        {events.length === 0 && ranges.length === 0 && (
          <EmptyStateOverlay>Oczekiwanie na zeznania…</EmptyStateOverlay>
        )}
        {/* Zaznaczone przedziały czasowe (extractedTimeRanges od świadków). */}
        {visibleRanges.map((r) => {
          const isHov = hoveredRangeId === r.id;
          const rangeLit = highlightActive && (highlightedRangeIds?.has(r.id) ?? false);
          const rangeDimmed = highlightActive && !rangeLit;
          const emphasized = isHov || rangeLit;
          return (
            <div key={r.id}>
              <div
                className={cn(
                  'absolute top-2 bottom-8 rounded-sm cursor-help transition-opacity',
                  rangeBgMap[r.color] ?? rangeBgMap.slate,
                  emphasized && 'border-l-2 border-r-2',
                  rangeDimmed && 'opacity-25'
                )}
                style={{
                  left: `${r.startPct}%`,
                  width: `${Math.max(r.endPct - r.startPct, 0.5)}%`,
                }}
                onMouseEnter={(e) => {
                  setHoveredRangeId(r.id);
                  setHoverRect(e.currentTarget.getBoundingClientRect());
                }}
                onMouseLeave={() => {
                  setHoveredRangeId(null);
                  setHoverRect(null);
                }}
              >
                {/* Jedna linia w slocie przy górnej krawędzi pasma — pełna treść w tooltipie. */}
                <div
                  className={cn(
                    'absolute left-1 whitespace-nowrap text-[9px] font-mono px-1.5 py-0.5 rounded border bg-slate-950/85 leading-tight pointer-events-none',
                    rangeLabelText[r.color] ?? rangeLabelText.slate
                  )}
                  style={{ top: 4 + r.labelSlot * 18 }}
                >
                  <span className="font-bold">
                    {r.startTime}–{r.endTime}
                  </span>
                  <span className="font-normal"> · {shortLabel(r.label, 36)}</span>
                </div>
                {/* Przy podświetleniu wartości graniczne przedziału stają na krawędziach pasma. */}
                {emphasized && (
                  <>
                    <div
                      className={cn(
                        'absolute left-0 top-1/2 -translate-y-1/2 -translate-x-1/2 z-20 px-1 py-0.5 rounded border bg-slate-950/95 text-[9px] font-mono font-bold pointer-events-none',
                        rangeLabelText[r.color] ?? rangeLabelText.slate
                      )}
                    >
                      {r.startTime}
                    </div>
                    <div
                      className={cn(
                        'absolute right-0 top-1/2 -translate-y-1/2 translate-x-1/2 z-20 px-1 py-0.5 rounded border bg-slate-950/95 text-[9px] font-mono font-bold pointer-events-none',
                        rangeLabelText[r.color] ?? rangeLabelText.slate
                      )}
                    >
                      {r.endTime}
                    </div>
                  </>
                )}
              </div>
              {/* Custom tooltip z pełnym opisem — pokazuje się na najechaniu na cały pas. */}
              {isHov && hoverRect && (r.description || r.label) && (
                <TooltipPortal rect={hoverRect}>
                  <div className="bg-slate-900 border border-slate-700 rounded-lg p-3 text-[11px] text-slate-200 whitespace-normal leading-snug min-w-[300px] max-w-[440px] max-h-[220px] overflow-y-auto shadow-2xl">
                    <div className={cn('font-mono font-bold uppercase tracking-widest text-[9px] mb-1', rangeLabelText[r.color]?.split(' ').find((c) => c.startsWith('text-')) ?? 'text-slate-200')}>
                      {r.startTime}–{r.endTime} · {r.label}
                    </div>
                    <div className="text-slate-200">{r.description ?? r.label}</div>
                  </div>
                </TooltipPortal>
              )}
            </div>
          );
        })}

        {/* Okno zbrodni. */}
        {crimeWindow &&
          (() => {
            const crimeStart = timeToPercent(crimeWindow.start, effStartHour, effEndHour);
            const crimeEnd = timeToPercent(crimeWindow.end, effStartHour, effEndHour);
            return (
              <div
                className="absolute top-0 bottom-4 z-[5] bg-rose-500/15 border-l-2 border-r-2 border-rose-500/80 pointer-events-none"
                style={{ left: `${crimeStart}%`, width: `${crimeEnd - crimeStart}%` }}
              >
                <div className="absolute -top-0.5 left-0 right-0 h-0.5 bg-rose-500/80" />
                <div className="absolute top-1 left-2 text-[9px] font-mono uppercase tracking-widest text-rose-300 font-bold whitespace-nowrap">
                  Okno zbrodni
                </div>
              </div>
            );
          })()}

        <div className="absolute left-0 right-0 h-0.5 bg-slate-500/60" style={{ top: '50%' }} />

        {hourMarkers.map((hour, i) => {
          const timeStr = `${String(hour).padStart(2, '0')}:00`;
          const pct = timeToPercent(timeStr, effStartHour, effEndHour);
          return (
            <div
              key={`hm-${i}`}
              className="absolute flex flex-col items-center"
              style={{ left: `${pct}%`, top: '50%', transform: 'translate(-50%, -50%)' }}
            >
              <div className="w-px h-3 bg-slate-500" />
              <span className="text-[9px] font-mono text-slate-400 mt-1 whitespace-nowrap font-bold">
                {timeStr}
              </span>
            </div>
          );
        })}

        {laidOut.map((ev) => {
          const isHovered = hoveredId === ev.id;
          const isLit = highlightActive && (highlightedEventIds?.has(ev.id) ?? false);
          const isDimmed = highlightActive && !isLit;
          const labelTop = laneYPercent(ev.laneOffset);
          const labelTransform =
            ev.xPercent < 8
              ? 'translate(0%, -50%)'
              : ev.xPercent > 92
              ? 'translate(-100%, -50%)'
              : 'translate(-50%, -50%)';

          return (
            <div key={ev.id}>
              <div
                className="absolute"
                style={{ left: `${ev.xPercent}%`, top: '50%', transform: 'translate(-50%, -50%)' }}
                onMouseEnter={(e) => {
                  setHoveredId(ev.id);
                  setHoverRect(e.currentTarget.getBoundingClientRect());
                }}
                onMouseLeave={() => {
                  setHoveredId(null);
                  setHoverRect(null);
                }}
              >
                <div
                  className={cn(
                    'w-3 h-3 rounded-full transition-all cursor-pointer relative z-10',
                    dotColorMap[ev.color] ?? dotColorMap.slate,
                    (isHovered || isLit) && 'scale-150',
                    isDimmed && 'opacity-25'
                  )}
                />
              </div>

              <div
                className={cn('absolute w-px', tickColorMap[ev.color] ?? tickColorMap.slate)}
                style={{
                  left: `${ev.xPercent}%`,
                  top: `${Math.min(labelTop, 50)}%`,
                  height: `${Math.abs(labelTop - 50)}%`,
                  transform: 'translateX(-50%)',
                  opacity: isDimmed ? 0.15 : 0.6,
                }}
              />

              <div
                className={cn(
                  'absolute whitespace-normal max-w-[200px] w-max text-[10px] font-mono font-bold transition-opacity pointer-events-none',
                  'px-1.5 py-0.5 rounded border flex flex-col leading-tight',
                  labelBoxMap[ev.color] ?? labelBoxMap.slate,
                  isHovered || isLit ? 'opacity-100' : isDimmed ? 'opacity-25' : 'opacity-90'
                )}
                style={{
                  left: `${ev.xPercent}%`,
                  top: `${labelTop}%`,
                  transform: labelTransform,
                }}
                title={ev.label}
              >
                <span>{ev.time}</span>
                <span className="normal-case tracking-normal font-normal">{shortLabel(ev.label)}</span>
              </div>

              {isHovered && hoverRect && ev.description && (
                <TooltipPortal rect={hoverRect}>
                  <div className="bg-slate-900 border border-slate-700 rounded-lg p-3 text-[11px] text-slate-300 whitespace-normal leading-snug min-w-[280px] max-w-[400px] max-h-[220px] overflow-y-auto shadow-xl">
                    <div className={cn('font-mono font-bold uppercase tracking-widest text-[9px] mb-1', labelBoxMap[ev.color]?.split(' ').find((c) => c.startsWith('text-')) ?? 'text-slate-200')}>
                      {ev.time} · {ev.label}
                    </div>
                    <div className="text-slate-200">{ev.description}</div>
                  </div>
                </TooltipPortal>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
