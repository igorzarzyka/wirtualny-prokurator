import { useEffect, useLayoutEffect, useRef, useState, useMemo, type ReactNode, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { TimelineRange, TimelineConfig } from '../../types';
import { EmptyStateOverlay } from '../common/EmptyStateOverlay';
import { cn } from '../../lib/cn';
import {
  assignLanes,
  assignRangeRows,
  clampToRange,
  isInRange,
  laneGeometry,
  placeRangeEdgeLabels,
  timeToPercent,
} from '../../lib/timelineLanes';
import { eventTimesDiffer, rangeTimesDiffer } from '../../lib/timelineMerge';
import { countLabel } from '../../lib/plural';

/** Dymek renderowany do document.body, żeby nie ucinał go overflow-hidden. */
function TooltipPortal({ rect, children }: { rect: DOMRect; children: ReactNode }) {
  const GAP = 8;
  const HALF_WIDTH = 200; // połowa szerokości dymka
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
  /** Kto zeznał to zdarzenie. Ten sam fakt od kilku osób to jedna kropka. */
  witnesses?: string[];
  /** Godzina podana przez każdego świadka. */
  variants?: Array<{ witness: string; time: string }>;
  /** Źródło wpisu: zeznanie (domyślnie) albo akta. Wpis z akt nie może zostać „obalony”. */
  source?: 'testimony' | 'evidence';
  /** Fakty, z których powstał wpis. */
  factIds?: string[];
  /** Kogo wpis dotyczy poza świadkami. */
  people?: string[];
}

/** Czy wpis dotyczy osoby — świadek, podmiot pasma albo osoba z dowodu. */
function involves(
  entry: { witnesses?: string[]; suspectId?: string; people?: string[] },
  id: string | undefined
): boolean {
  if (!id) return true;
  return (entry.witnesses ?? []).includes(id) || entry.suspectId === id || (entry.people ?? []).includes(id);
}

/** Godziny pasma z otwartym końcem, np. „…–22:05”. */
function rangeSpanText(r: { startTime: string; endTime: string; openStart?: boolean; openEnd?: boolean }): string {
  return `${r.openStart ? '…' : r.startTime}–${r.openEnd ? '…' : r.endTime}`;
}

interface CaseTimelineProps {
  events: TimelineEvent[];
  ranges?: TimelineRange[];
  config: TimelineConfig;
  /** Podświetlenie z zewnątrz (hover na grafie) — reszta jest przyciemniana. */
  highlightActive?: boolean;
  highlightedEventIds?: Set<string>;
  highlightedRangeIds?: Set<string>;
  /** Id osoby → imię i nazwisko. */
  suspectNames?: Record<string, string>;
  /** Id wpisu → twierdzenie obalone albo sporne (z powodem). */
  refutations?: Record<string, import('../../lib/timelineFromFacts').Refutation>;
  /** Osoba z aktywnej zakładki — jej zdarzenie stoi na wierzchu klastra. */
  focusWitnessId?: string;
  /** Wpisy istotne dla zarzutu — większe i na wierzchu. */
  important?: Set<string>;
}

/** Dopisek w dymku: twierdzenie obalone albo sporne. */
function RefutationNote({ refutation }: { refutation: import('../../lib/timelineFromFacts').Refutation }) {
  return (
    <div
      className={cn(
        'mt-2 pt-2 border-t border-slate-700 text-[11.5px]',
        refutation.kind === 'refuted' ? 'text-blood-300' : 'text-amber-300'
      )}
    >
      ⚠ {refutation.kind === 'refuted' ? 'Twierdzenie obalone' : 'Twierdzenie sporne'} — {refutation.reason}
    </div>
  );
}

function shortLabel(label: string, max = 48): string {
  if (label.length <= max) return label;
  return label.slice(0, max - 1) + '…';
}

/** Etykieta to godzina i jedna linia opisu (do 30 znaków), więc ma stałą wysokość. Pełna treść jest w dymku. */
const EVENT_LABEL_CHARS = 30;
const EVENT_LABEL_HEIGHT_PX = 34;
const RANGE_LABEL_CHARS = 26;
const RANGE_SLOT_PX = 18;

// Czas osi liczy `lib/timelineLanes`.

const dotColorMap: Record<string, string> = {
  cyan: 'bg-cyan-500 ring-2 ring-cyan-500/30',
  amber: 'bg-amber-500 ring-2 ring-amber-500/30',
  rose: 'bg-rose-500 ring-2 ring-rose-500/30',
  slate: 'bg-slate-300 ring-2 ring-slate-500/30',
  violet: 'bg-violet-500 ring-2 ring-violet-500/30',
  emerald: 'bg-emerald-500 ring-2 ring-emerald-500/30',
};

// Pełne tło etykiety, żeby nachodzące elementy się nie przenikały.
const labelBoxMap: Record<string, string> = {
  cyan: 'border-cyan-500/60 bg-slate-950 text-cyan-200',
  amber: 'border-amber-500/60 bg-slate-950 text-amber-200',
  rose: 'border-rose-500/60 bg-slate-950 text-rose-200',
  slate: 'border-slate-500/60 bg-slate-950 text-slate-200',
  violet: 'border-violet-500/60 bg-slate-950 text-violet-200',
  emerald: 'border-emerald-500/60 bg-slate-950 text-emerald-200',
};

const tickColorMap: Record<string, string> = {
  cyan: 'bg-cyan-500/60',
  amber: 'bg-amber-500/60',
  rose: 'bg-rose-500/60',
  slate: 'bg-slate-600',
  violet: 'bg-violet-500/60',
  emerald: 'bg-emerald-500/60',
};

// Pasma są tłem — na pierwszym planie zdarzenia i okno zbrodni.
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
  /** Prostokąt etykiety z rozkładu pasów. */
  labelLeftPx: number;
  labelWidthPx: number;
  /** Zdarzenie zwinięte pod inne — bez etykiety. */
  clusterAnchorId?: string;
  /** Na kotwicy klastra: ile zdarzeń reprezentuje (z nią samą). */
  clusterSize?: number;
}

export function CaseTimeline({
  events,
  ranges = [],
  config,
  highlightActive = false,
  highlightedEventIds,
  highlightedRangeIds,
  suspectNames = {},
  refutations = {},
  focusWitnessId,
  important,
}: CaseTimelineProps) {
  const isImportant = (id: string) => important?.has(id) ?? false;
  // Położenie rozwiniętej grupy „+N zdarzeń”.
  const [expandedRect, setExpandedRect] = useState<DOMRect | null>(null);
  const witnessName = (id: string) => suspectNames[id] ?? id;
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [hoveredRangeId, setHoveredRangeId] = useState<string | null>(null);
  // Rect elementu pod kursorem dla TooltipPortal.
  const [hoverRect, setHoverRect] = useState<DOMRect | null>(null);
  const [expandedCluster, setExpandedCluster] = useState<string | null>(null);
  const plotRef = useRef<HTMLDivElement | null>(null);
  // Domyślne wymiary na pierwszy render, przed pomiarem kontenera.
  const [plotSize, setPlotSize] = useState({ w: 900, h: 200 });
  const { startHour, endHour, displayDate, crimeWindow } = config;

  useLayoutEffect(() => {
    const el = plotRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const apply = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        setPlotSize((prev) =>
          Math.abs(prev.w - r.width) < 1 && Math.abs(prev.h - r.height) < 1 ? prev : { w: r.width, h: r.height }
        );
      }
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Przy zmianie zdarzeń zamykamy rozwinięty klaster.
  useEffect(() => setExpandedCluster(null), [events]);

  // Zawęża okno osi do godzin, w których coś się dzieje (z marginesem), zawsze z oknem zbrodni.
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
    // Podpis przedziału jest przycinany do szerokości paska, a rzędy przydzielane po nakładaniu się pasków.
    const maxRows = Math.max(1, Math.min(4, Math.floor((plotSize.h * 0.3) / RANGE_SLOT_PX)));
    const toPx = (pct: number) => (pct / 100) * plotSize.w;
    const rows = assignRangeRows(
      mapped.map((r) => ({
        id: r.id,
        startPx: toPx(r.startPct),
        endPx: toPx(Math.max(r.endPct, r.startPct + 0.5)),
        priority: involves(r, focusWitnessId) ? 0 : 1,
      })),
      maxRows
    );
    return mapped.map((r) => ({
      ...r,
      labelRow: rows.get(r.id) ?? null,
      barPx: toPx(Math.max(r.endPct - r.startPct, 0.5)),
    }));
  }, [ranges, effStartHour, effEndHour, plotSize.w, plotSize.h, focusWitnessId]);

  // Górny pas zajmują podpisy przedziałów — etykiety zdarzeń tam nie wchodzą.
  const topReservedPx = useMemo(() => {
    const usedRows = visibleRanges.map((r) => r.labelRow).filter((row): row is number => row !== null);
    if (usedRows.length > 0) {
      // Pasmo 8 px od góry, podpis 4 px niżej, rząd 18 px.
      return 30 + Math.max(...usedRows) * RANGE_SLOT_PX;
    }
    return crimeWindow ? 20 : 4;
  }, [visibleRanges, crimeWindow]);

  // Pasy liczone w pikselach z wysokości panelu; kolizje też w pikselach.
  const geometry = useMemo(
    () => laneGeometry({ heightPx: plotSize.h, topReservedPx, labelHeightPx: EVENT_LABEL_HEIGHT_PX }),
    [plotSize.h, topReservedPx]
  );
  // Gdy nad osią nie ma miejsca, używamy tylko pasów pod osią.
  const laneOffsets = geometry.laneOffsets;
  const laneKey = laneOffsets.join(',');

  const laidOut = useMemo<LaidEvent[]>(() => {
    const byId = new Map(inRangeEvents.map((ev) => [ev.id, ev]));
    // Szerokość etykiety z jej tekstu (10 px ≈ 6,2 px/znak).
    const widthOf = (ev: TimelineEvent) =>
      Math.min(200, Math.max(19, Math.min(ev.label.length, EVENT_LABEL_CHARS)) * 6.2 + 16);
    return assignLanes(
      inRangeEvents.map((ev) => ({
        id: ev.id,
        time: ev.time,
        label: ev.label,
        widthPx: widthOf(ev),
      })),
      {
        startHour: effStartHour,
        endHour: effEndHour,
        widthPx: plotSize.w,
        lanes: laneOffsets,
        clusterExtraPx: 0,
      }
    ).map((a) => {
      const ev = byId.get(a.id)!;
      return {
        ...ev,
        xPercent: a.xPercent,
        laneOffset: a.lane,
        // Szerokość z rozkładu pasów.
        labelWidthPx: a.labelWidthPx ?? widthOf(ev),
        labelLeftPx: a.labelLeftPx ?? (a.xPercent / 100) * plotSize.w - widthOf(ev) / 2,
        clusterAnchorId: a.clusterAnchorId,
        clusterSize: a.clusterSize,
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inRangeEvents, effStartHour, effEndHour, plotSize.w, laneKey]);

  /** Zdarzenia zwinięte pod kotwicę. */
  const clusterMembers = useMemo(() => {
    const map = new Map<string, LaidEvent[]>();
    for (const ev of laidOut) {
      if (!ev.clusterAnchorId) continue;
      const list = map.get(ev.clusterAnchorId) ?? [];
      list.push(ev);
      map.set(ev.clusterAnchorId, list);
    }
    return map;
  }, [laidOut]);

  /** Rysujemy tylko kotwice. */
  const placedEvents = useMemo(() => laidOut.filter((ev) => !ev.clusterAnchorId), [laidOut]);

  // Godziny krańców tylko dla podświetlonych przedziałów i tylko te, które nie nachodzą na sąsiednie.
  const edgeLabels = placeRangeEdgeLabels(
    visibleRanges
      .filter((r) => hoveredRangeId === r.id || (highlightActive && (highlightedRangeIds?.has(r.id) ?? false)))
      .map((r) => ({
        id: r.id,
        startPx: (r.startPct / 100) * plotSize.w,
        endPx: (Math.max(r.endPct, r.startPct + 0.5) / 100) * plotSize.w,
        // Na krańcu osi etykieta krawędzi nachodziła na godzinę osi.
        startText: r.openStart || r.startPct <= 0.5 ? '' : r.startTime,
        endText: r.openEnd || r.endPct >= 99.5 ? '' : r.endTime,
      }))
  );

  return (
    <div className="relative w-full h-full flex flex-col select-none px-12">
      <div className="flex items-center justify-between mb-1 px-0 shrink-0">
        <span className="text-[11.5px] text-slate-500 flex items-center gap-3">
          <span>
            <span className="text-slate-300 font-medium">Oś czasu</span> · {displayDate}
          </span>
          {/* Legenda: kreskowanie i czerwona strefa. */}
          <span className="flex items-center gap-2.5 normal-case tracking-normal text-slate-500">
            <span className="flex items-center gap-1">
              <span className="w-3 h-2 rounded-sm bg-blood-500/30 border border-blood-500/80" /> okno zbrodni
            </span>
            <span className="flex items-center gap-1">
              <span className="timeline-hatch timeline-hatch--small w-3 h-2 rounded-sm outline outline-1 outline-dashed outline-blood-400/80" />{' '}
              wersja obalona
            </span>
            <span>⚠ sporne / różne godziny</span>
            <span>→ wejście · ← wyjście</span>
          </span>
        </span>
        <span className="text-[10.5px] font-mono text-slate-500 flex items-center gap-2">
          {String(effStartHour).padStart(2, '0')}:00 — {String(effEndHour).padStart(2, '0')}:00
          {(effStartHour !== startHour || effEndHour !== endHour) && (
            <span className="text-slate-600"> (zawężone)</span>
          )}
        </span>
      </div>

      <div ref={plotRef} className="relative flex-1 min-h-0">
        {events.length === 0 && ranges.length === 0 && <EmptyStateOverlay>Oczekiwanie na zeznania…</EmptyStateOverlay>}
        {/* Pobyty z faktów zeznań. */}
        {visibleRanges.map((r) => {
          const isHov = hoveredRangeId === r.id;
          const rangeLit = highlightActive && (highlightedRangeIds?.has(r.id) ?? false);
          // Na karcie osoby jej wpisy są pełne, cudze przygaszone.
          const rangeDimmed = highlightActive ? !rangeLit : !involves(r, focusWitnessId);
          const emphasized = isHov || rangeLit;
          // Otwarty koniec pasma wygasa.
          const fade =
            r.openStart && r.openEnd
              ? 'linear-gradient(to right, transparent, black 25%, black 75%, transparent)'
              : r.openStart
                ? 'linear-gradient(to right, transparent, black 45%)'
                : r.openEnd
                  ? 'linear-gradient(to right, black 55%, transparent)'
                  : undefined;
          return (
            <div key={r.id}>
              <div
                className={cn(
                  'absolute top-2 bottom-8 rounded-sm cursor-help transition-opacity',
                  rangeBgMap[r.color] ?? rangeBgMap.slate,
                  emphasized && 'border-l-2 border-r-2',
                  rangeDimmed && 'opacity-25',
                  // Twierdzenie obalone: kreskowane, wygaszone, z przerywanym konturem.
                  refutations[r.id]?.kind === 'refuted' &&
                    !rangeDimmed &&
                    'timeline-hatch outline outline-1 outline-dashed outline-blood-400/80 opacity-45',
                  rangeDimmed && 'opacity-10'
                )}
                style={{
                  left: `${r.startPct}%`,
                  width: `${Math.max(r.endPct - r.startPct, 0.5)}%`,
                  ...(fade ? { maskImage: fade, WebkitMaskImage: fade } : {}),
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
                {/* Jedna linia przy górnej krawędzi pasma, przycięta do szerokości. */}
                {r.labelRow !== null && r.barPx >= 40 && (
                  <div
                    className={cn(
                      'absolute left-0.5 whitespace-nowrap overflow-hidden text-ellipsis text-[9px] font-mono px-1 py-0.5 rounded border bg-slate-950/85 leading-tight pointer-events-none',
                      rangeLabelText[r.color] ?? rangeLabelText.slate
                    )}
                    style={{ top: 4 + r.labelRow * RANGE_SLOT_PX, maxWidth: r.barPx - 4 }}
                  >
                    <span className="font-bold">{rangeSpanText(r)}</span>
                    {(refutations[r.id] || r.selfTimesDiffer) && (
                      <span className={refutations[r.id]?.kind === 'refuted' ? 'text-blood-300' : 'text-amber-300'}>
                        {' '}
                        ⚠
                      </span>
                    )}
                    <span className={cn('font-normal', refutations[r.id]?.kind === 'refuted' && 'line-through')}>
                      {' '}
                      · {shortLabel(r.label, RANGE_LABEL_CHARS)}
                    </span>
                    {refutations[r.id]?.kind === 'refuted' && (
                      <span className="text-blood-300 font-bold"> · obalone</span>
                    )}
                    {(r.witnesses?.length ?? 0) > 1 && (
                      <span className={cn('font-bold', rangeTimesDiffer(r) ? 'text-amber-300' : '')}>
                        {' '}
                        · {r.witnesses!.length} os.{rangeTimesDiffer(r) ? ' ⚠' : ''}
                      </span>
                    )}
                  </div>
                )}
                {/* Przy podświetleniu godziny graniczne na krawędziach pasma (krótki pasek ma jedną). */}
                {emphasized && edgeLabels.get(r.id)?.combined && (
                  <div
                    className={cn(
                      'absolute left-1/2 top-1/2 -translate-y-1/2 -translate-x-1/2 z-20 px-1 py-0.5 rounded border bg-slate-950/95 text-[9px] font-mono font-bold pointer-events-none whitespace-nowrap',
                      rangeLabelText[r.color] ?? rangeLabelText.slate
                    )}
                  >
                    {rangeSpanText(r)}
                  </div>
                )}
                {emphasized && !r.openStart && edgeLabels.get(r.id)?.start && (
                  <div
                    className={cn(
                      'absolute left-0 top-1/2 -translate-y-1/2 -translate-x-1/2 z-20 px-1 py-0.5 rounded border bg-slate-950/95 text-[9px] font-mono font-bold pointer-events-none whitespace-nowrap',
                      rangeLabelText[r.color] ?? rangeLabelText.slate
                    )}
                  >
                    {r.startTime}
                  </div>
                )}
                {emphasized && !r.openEnd && edgeLabels.get(r.id)?.end && (
                  <div
                    className={cn(
                      'absolute right-0 top-1/2 -translate-y-1/2 translate-x-1/2 z-20 px-1 py-0.5 rounded border bg-slate-950/95 text-[9px] font-mono font-bold pointer-events-none whitespace-nowrap',
                      rangeLabelText[r.color] ?? rangeLabelText.slate
                    )}
                  >
                    {r.endTime}
                  </div>
                )}
              </div>
              {/* Dymek z pełnym opisem. */}
              {isHov && hoverRect && (r.description || r.label) && (
                <TooltipPortal rect={hoverRect}>
                  <div className="bg-slate-900 border border-slate-700 rounded-lg p-3.5 text-[12.5px] text-slate-200 whitespace-normal leading-relaxed min-w-[300px] max-w-[440px] max-h-[220px] overflow-y-auto shadow-2xl">
                    <div
                      className={cn(
                        'font-semibold text-[13px] mb-1',
                        rangeLabelText[r.color]?.split(' ').find((c) => c.startsWith('text-')) ?? 'text-slate-200'
                      )}
                    >
                      {rangeSpanText(r)} · {r.label}
                    </div>
                    <div className="text-slate-200">{r.description ?? r.label}</div>
                    {(r.openStart || r.openEnd) && (
                      <div className="mt-1 text-[11.5px] text-slate-400">
                        {r.openStart && r.openEnd
                          ? 'Nie padła ani godzina początku, ani końca tego pobytu.'
                          : r.openStart
                            ? `W zeznaniu padł tylko koniec (${r.endTime}) — początek nie jest znany.`
                            : `W zeznaniu padł tylko początek (${r.startTime}) — koniec nie jest znany.`}
                      </div>
                    )}
                    {(r.aliases?.length ?? 0) > 0 && (
                      <div className="mt-1 text-[11.5px] text-slate-400">
                        Ta sama osoba opisała ten czas także jako: {r.aliases!.join(', ')}
                      </div>
                    )}
                    {/* Kilku świadków — wiersz łączy dwie relacje o tym samym pobycie. */}
                    {r.selfTimesDiffer && (
                      <div className="mt-1 text-[11.5px] text-amber-300">
                        {(r.witnesses?.length ?? 0) > 1
                          ? '⚠ Świadkowie podają różne godziny tego pobytu.'
                          : '⚠ Ta sama osoba podała różne godziny tego pobytu.'}
                      </div>
                    )}
                    {refutations[r.id] && <RefutationNote refutation={refutations[r.id]} />}
                    {/* Wersje godzin każdego świadka. */}
                    {(r.variants?.length ?? 0) > 1 && (
                      <div className="mt-2 pt-2 border-t border-slate-700 space-y-0.5">
                        <div
                          className={cn(
                            'text-[11.5px] font-medium',
                            rangeTimesDiffer(r) ? 'text-amber-400' : 'text-slate-500'
                          )}
                        >
                          {rangeTimesDiffer(r) ? 'Rozbieżne godziny w zeznaniach' : 'Zgodne zeznania'}
                        </div>
                        {r.variants!.map((v, i) => (
                          <div key={i} className="text-[11.5px] text-slate-300">
                            {witnessName(v.suspectId)}: {v.startTime}–{v.endTime}
                          </div>
                        ))}
                      </div>
                    )}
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
                className="absolute top-0 bottom-4 z-[5] bg-blood-500/[0.09] border-l border-r border-blood-500/60 pointer-events-none"
                style={{ left: `${crimeStart}%`, width: `${crimeEnd - crimeStart}%` }}
              >
                <div className="absolute -top-0.5 left-0 right-0 h-0.5 bg-blood-500/70" />
                <div className="absolute top-1 left-2 text-[11px] text-blood-300 font-medium whitespace-nowrap">
                  Okno zbrodni
                </div>
              </div>
            );
          })()}

        <div className="absolute left-0 right-0 top-1/2 h-0.5 bg-slate-500/60" />

        {hourMarkers.map((hour, i) => {
          const timeStr = `${String(hour).padStart(2, '0')}:00`;
          const pct = timeToPercent(timeStr, effStartHour, effEndHour);
          return (
            <div
              key={`hm-${i}`}
              className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 flex flex-col items-center"
              style={{ left: `${pct}%` }}
            >
              <div className="w-px h-3 bg-slate-500" />
              {/* Nad kropkami, z tłem. */}
              <span className="relative z-30 text-[10px] font-mono text-slate-400 mt-2 whitespace-nowrap font-medium bg-slate-950/90 px-1 rounded">
                {timeStr}
              </span>
            </div>
          );
        })}

        {placedEvents.map((anchor) => {
          const anchorMembers = clusterMembers.get(anchor.id) ?? [];
          const isCluster = anchorMembers.length > 0;
          // Na wierzchu klastra: ważne dla zarzutu i osoby z karty, potem ważne, potem osoby z karty.
          const score = (m: LaidEvent) =>
            (isImportant(m.id) ? 2 : 0) + (focusWitnessId && involves(m, focusWitnessId) ? 1 : 0);
          const best = isCluster ? [...anchorMembers].sort((a, b) => score(b) - score(a))[0] : undefined;
          const focused = best && score(best) > score(anchor) ? best : undefined;
          const ev: LaidEvent = focused
            ? {
                ...focused,
                xPercent: anchor.xPercent,
                laneOffset: anchor.laneOffset,
                labelLeftPx: anchor.labelLeftPx,
                labelWidthPx: anchor.labelWidthPx,
              }
            : anchor;
          const members = focused ? [anchor, ...anchorMembers.filter((m) => m.id !== focused.id)] : anchorMembers;
          const isExpanded = expandedCluster === ev.id;
          const isHovered = hoveredId === ev.id;
          // Klaster świeci, gdy podświetlone jest którekolwiek ze zwiniętych zdarzeń.
          const isLit =
            highlightActive &&
            (highlightedEventIds?.has(ev.id) || members.some((m) => highlightedEventIds?.has(m.id)) || false);
          const isDimmed = highlightActive
            ? !isLit
            : !(involves(ev, focusWitnessId) || members.some((m) => involves(m, focusWitnessId)));
          const labelTopPx = geometry.laneCenterPx(ev.laneOffset);
          const axisPx = plotSize.h / 2;
          // Etykieta stoi w prostokącie z rozkładu pasów: przy krawędzi przesunięta do środka, poza tym nad kropką.
          const labelAlign =
            ev.labelLeftPx <= 0.5
              ? 'flex-start'
              : ev.labelLeftPx + ev.labelWidthPx >= plotSize.w - 0.5
                ? 'flex-end'
                : 'center';

          return (
            <div key={ev.id}>
              <div
                className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2"
                style={{ left: `${ev.xPercent}%` }}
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
                    'rounded-full transition-all cursor-pointer relative z-10',
                    isImportant(ev.id) ? 'w-4 h-4 ring-2 ring-white/70' : 'w-2.5 h-2.5',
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
                  top: `${Math.min(labelTopPx, axisPx)}px`,
                  height: `${Math.abs(labelTopPx - axisPx)}px`,
                  transform: 'translateX(-50%)',
                  opacity: isDimmed ? 0.15 : 0.6,
                }}
              />

              <div
                className="absolute flex pointer-events-none"
                style={{
                  left: `${ev.labelLeftPx}px`,
                  top: `${labelTopPx}px`,
                  width: `${ev.labelWidthPx}px`,
                  transform: 'translateY(-50%)',
                  justifyContent: labelAlign,
                }}
              >
                <div
                  className={cn(
                    'w-max text-[10px] font-mono font-bold transition-opacity pointer-events-none overflow-hidden',
                    'px-1.5 py-0.5 rounded flex flex-col leading-tight',
                    isImportant(ev.id) ? 'border-2 shadow-lg z-20' : 'border',
                    labelBoxMap[ev.color] ?? labelBoxMap.slate,
                    isHovered || isLit || isImportant(ev.id) ? 'opacity-100' : isDimmed ? 'opacity-25' : 'opacity-80'
                  )}
                  title={ev.label}
                  style={{ maxWidth: `${ev.labelWidthPx}px` }}
                >
                  {/* Licznik klastra w linii z godziną. */}
                  <span className="whitespace-nowrap">
                    {ev.time}
                    {isCluster && (
                      <span
                        className="pointer-events-auto cursor-pointer normal-case tracking-normal font-normal opacity-80 underline decoration-dotted ml-1.5"
                        onClick={(e) => {
                          e.stopPropagation();
                          setExpandedRect(isExpanded ? null : e.currentTarget.getBoundingClientRect());
                          setExpandedCluster(isExpanded ? null : ev.id);
                        }}
                      >
                        {/* Trzy formy liczby mnogiej. */}
                        {isExpanded ? '▾ zwiń' : `+${countLabel(members.length, 'zdarzenie', 'zdarzenia', 'zdarzeń')}`}
                      </span>
                    )}
                  </span>
                  <span
                    className={cn(
                      'normal-case tracking-normal font-normal whitespace-nowrap overflow-hidden text-ellipsis',
                      refutations[ev.id]?.kind === 'refuted' && 'line-through'
                    )}
                  >
                    {refutations[ev.id] ? '⚠ ' : ''}
                    {/* Etykieta mieści się w prostokącie także przy innym zdarzeniu na wierzchu. */}
                    {shortLabel(
                      ev.label,
                      Math.max(8, Math.min(EVENT_LABEL_CHARS, Math.floor((ev.labelWidthPx - 16) / 6.2)))
                    )}
                  </span>
                </div>
              </div>

              {/* Rozwinięty klaster: zdarzenia bez miejsca na pasie. */}
              {/* Rozwinięta grupa nad całą stroną, otwierana tam, gdzie jest miejsce (zwykle w górę). */}
              {isCluster && isExpanded && expandedRect && (
                <TooltipPortal rect={expandedRect}>
                  <div
                    className={cn(
                      'w-max max-w-[300px] rounded border p-2 shadow-2xl bg-slate-950',
                      labelBoxMap[ev.color] ?? labelBoxMap.slate
                    )}
                  >
                    <ul className="space-y-1">
                      {[ev, ...members].map((m) => (
                        <li
                          key={m.id}
                          className={cn('text-[10px] font-mono leading-tight', isImportant(m.id) && 'font-bold')}
                        >
                          <span className="font-bold">{m.time}</span>{' '}
                          <span
                            className={cn(
                              'normal-case tracking-normal font-normal',
                              refutations[m.id]?.kind === 'refuted' && 'line-through'
                            )}
                          >
                            {refutations[m.id] ? '⚠ ' : ''}
                            {shortLabel(m.label, 48)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </TooltipPortal>
              )}

              {isHovered && hoverRect && ev.description && (
                <TooltipPortal rect={hoverRect}>
                  <div className="bg-slate-900 border border-slate-700 rounded-lg p-3.5 text-[12.5px] text-slate-300 whitespace-normal leading-relaxed min-w-[280px] max-w-[400px] max-h-[220px] overflow-y-auto shadow-xl">
                    <div
                      className={cn(
                        'font-semibold text-[13px] mb-1',
                        labelBoxMap[ev.color]?.split(' ').find((c) => c.startsWith('text-')) ?? 'text-slate-200'
                      )}
                    >
                      {ev.time} · {ev.label}
                    </div>
                    <div className="text-slate-200">{ev.description}</div>
                    {ev.source === 'evidence' && (
                      <div className="mt-1 text-[11.5px] text-slate-400">Źródło: akta sprawy (godzina dowodu).</div>
                    )}
                    {refutations[ev.id] && <RefutationNote refutation={refutations[ev.id]} />}
                    {(ev.variants?.length ?? 0) > 1 && (
                      <div className="mt-2 pt-2 border-t border-slate-700 space-y-0.5">
                        <div
                          className={cn(
                            'text-[11.5px] font-medium',
                            eventTimesDiffer(ev) ? 'text-amber-400' : 'text-slate-500'
                          )}
                        >
                          {eventTimesDiffer(ev) ? 'Rozbieżne godziny w zeznaniach' : 'Zgodne zeznania'}
                        </div>
                        {ev.variants!.map((v, i) => (
                          <div key={i} className="text-[11.5px] text-slate-300">
                            {witnessName(v.witness)}: {v.time}
                          </div>
                        ))}
                      </div>
                    )}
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
