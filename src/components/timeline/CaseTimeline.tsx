import { useEffect, useLayoutEffect, useRef, useState, useMemo, type ReactNode, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { TimelineRange, TimelineConfig } from '../../types';
import { EmptyStateOverlay } from '../common/EmptyStateOverlay';
import { cn } from '../../lib/cn';
import { assignLanes, assignRangeRows, laneGeometry, placeRangeEdgeLabels } from '../../lib/timelineLanes';
import { eventTimesDiffer, rangeTimesDiffer } from '../../lib/timelineMerge';
import { countLabel } from '../../lib/plural';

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
  /** Kto zeznał to zdarzenie (id osób). Ten sam fakt od kilku osób = jedna kropka. */
  witnesses?: string[];
  /** Godzina podana przez każdego świadka — różnica godzin to materiał sprzeczności. */
  variants?: Array<{ witness: string; time: string }>;
  /** Skąd wpis: z zeznania (domyślnie) czy z akt (godzina dowodu). Wpis z akt nie jest twierdzeniem
   *  świadka, więc nie może zostać „obalony". */
  source?: 'testimony' | 'evidence';
}

interface CaseTimelineProps {
  events: TimelineEvent[];
  ranges?: TimelineRange[];
  config: TimelineConfig;
  /** Aktywne podświetlenie z zewnątrz (hover na grafie) — elementy spoza zbiorów są przyciemniane. */
  highlightActive?: boolean;
  highlightedEventIds?: Set<string>;
  highlightedRangeIds?: Set<string>;
  /** Id osoby → imię i nazwisko, do dymków z wersjami godzin różnych świadków. */
  suspectNames?: Record<string, string>;
  /** Id wpisu → twierdzenie obalone albo sporne (z powodem). */
  refutations?: Record<string, import('../../lib/timelineCredibility').Refutation>;
}

/** Dopisek w dymku: twierdzenie obalone (materiał mu przeczy) albo sporne (inny świadek mówi inaczej). */
function RefutationNote({ refutation }: { refutation: import('../../lib/timelineCredibility').Refutation }) {
  return (
    <div
      className={cn(
        'mt-2 pt-2 border-t border-slate-700 text-[10px]',
        refutation.kind === 'refuted' ? 'text-rose-300' : 'text-amber-300'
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

/** Etykieta zdarzenia to godzina + JEDNA linia opisu. 30 znaków fontu 10 px mieści się w
 *  200 px szerokości etykiety, więc etykieta ma stałą wysokość i pasy mogą ją zagwarantować.
 *  Pełna treść jest w dymku po najechaniu. Wcześniej opis zawijał się na 2-3 linie, etykieta
 *  rosła ponad odstęp między pasami i sąsiednie etykiety wchodziły na siebie. */
const EVENT_LABEL_CHARS = 30;
const EVENT_LABEL_HEIGHT_PX = 34;
const RANGE_LABEL_CHARS = 26;
const RANGE_SLOT_PX = 18;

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
  /** Prostokąt etykiety policzony przez rozkład pasów — rysujemy DOKŁADNIE ten. */
  labelLeftPx: number;
  labelWidthPx: number;
  /** Ustawione, gdy zdarzenie zostało zwinięte pod inne (klaster) — wtedy nie rysujemy etykiety. */
  clusterAnchorId?: string;
  /** Na kotwicy klastra: ile zdarzeń reprezentuje (łącznie z sobą). */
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
}: CaseTimelineProps) {
  const witnessName = (id: string) => suspectNames[id] ?? id;
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [hoveredRangeId, setHoveredRangeId] = useState<string | null>(null);
  // Rect hoverowanego elementu — zasila TooltipPortal, żeby dymek nigdy nie był ucięty.
  const [hoverRect, setHoverRect] = useState<DOMRect | null>(null);
  const [expandedCluster, setExpandedCluster] = useState<string | null>(null);
  const plotRef = useRef<HTMLDivElement | null>(null);
  // Domyślne wymiary dobrane tak, żeby pierwszy render (przed pomiarem) dawał sensowny układ
  // i nie było widocznego przeskoku po zmierzeniu kontenera.
  const [plotSize, setPlotSize] = useState({ w: 900, h: 200 });
  const { startHour, endHour, displayDate, crimeWindow } = config;

  useLayoutEffect(() => {
    const el = plotRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const apply = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        setPlotSize((prev) =>
          Math.abs(prev.w - r.width) < 1 && Math.abs(prev.h - r.height) < 1
            ? prev
            : { w: r.width, h: r.height }
        );
      }
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Rozwinięty klaster zamykamy, gdy zmieni się zestaw zdarzeń — inaczej wskazywałby na kotwicę,
  // która po przeliczeniu pasów może już nie istnieć.
  useEffect(() => setExpandedCluster(null), [events]);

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
    // Podpis przedziału jest przycinany do szerokości WŁASNEGO paska, a rzędy przydzielane po
    // nakładaniu się samych pasków. Dzięki temu dwa widoczne podpisy nigdy się nie nakładają —
    // wcześniej podpis wychodził poza pasek, a przy kilku równoczesnych przedziałach powstawały
    // zlepki typu „Nieobecność w budynkuecność w restauracji". Pasek bez wolnego rzędu (albo za
    // wąski na tekst) zostaje bez podpisu; pełna treść jest w dymku.
    const maxRows = Math.max(1, Math.min(4, Math.floor((plotSize.h * 0.3) / RANGE_SLOT_PX)));
    const toPx = (pct: number) => (pct / 100) * plotSize.w;
    const rows = assignRangeRows(
      mapped.map((r) => ({ id: r.id, startPx: toPx(r.startPct), endPx: toPx(Math.max(r.endPct, r.startPct + 0.5)) })),
      maxRows
    );
    return mapped.map((r) => ({
      ...r,
      labelRow: rows.get(r.id) ?? null,
      barPx: toPx(Math.max(r.endPct - r.startPct, 0.5)),
    }));
  }, [ranges, effStartHour, effEndHour, plotSize.w, plotSize.h]);

  // Górny pas zajęty przez podpisy przedziałów (albo sam napis „Okno zbrodni") — etykiety
  // zdarzeń nie mogą w niego wchodzić.
  const topReservedPx = useMemo(() => {
    const usedRows = visibleRanges.map((r) => r.labelRow).filter((row): row is number => row !== null);
    if (usedRows.length > 0) {
      // Pasmo stoi 8 px od góry, podpis w nim 4 px niżej, każdy rząd ma 18 px.
      return 30 + Math.max(...usedRows) * RANGE_SLOT_PX;
    }
    return crimeWindow ? 20 : 4;
  }, [visibleRanges, crimeWindow]);

  // Liczba i położenie pasów wynikają z REALNEJ wysokości panelu, liczone w pikselach.
  // Kolizje poziome (assignLanes) też są w pikselach — inaczej tolerancja zależałaby od
  // szerokości okna czasowego (14% z 3 h to ~25 min, a z 12 h już ~100 min).
  const geometry = useMemo(
    () => laneGeometry({ heightPx: plotSize.h, topReservedPx, labelHeightPx: EVENT_LABEL_HEIGHT_PX }),
    [plotSize.h, topReservedPx]
  );
  // Pasy bierzemy z geometrii: gdy nad osią nie ma miejsca (podpisy przedziałów), lista zawiera
  // wyłącznie pasy pod osią i etykiety zdarzeń nie wchodzą na te podpisy.
  const laneOffsets = geometry.laneOffsets;
  const laneKey = laneOffsets.join(',');

  const laidOut = useMemo<LaidEvent[]>(() => {
    const byId = new Map(inRangeEvents.map((ev) => [ev.id, ev]));
    // Szerokość liczona dla KAŻDEJ etykiety z jej tekstu (font 10 px ≈ 6,2 px/znak). Podłoga 19
    // znaków pokrywa najszerszy wariant PIERWSZEJ linii („20:30" + „+12 zdarzeń" ≈ 128 px), więc
    // kotwica klastra nie potrzebuje osobnej rezerwacji: licznik stoi w linii z godziną, a ta jest
    // krótsza od linii opisu. Dlatego niżej `clusterExtraPx: 0` — rezerwujemy dokładnie tyle, ile
    // render zajmuje. Wcześniej rezerwowaliśmy 86 px, których render nie używał: pudełko `w-max`
    // było centrowane w tej pustce i przesuwało się ~43 px w prawo, na sąsiednią etykietę.
    const widthOf = (ev: TimelineEvent) => Math.min(200, Math.max(19, Math.min(ev.label.length, EVENT_LABEL_CHARS)) * 6.2 + 16);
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
        // Szerokość z rozkładu pasów — ta sama, dla której policzono kolizje.
        labelWidthPx: a.labelWidthPx ?? widthOf(ev),
        labelLeftPx: a.labelLeftPx ?? (a.xPercent / 100) * plotSize.w - widthOf(ev) / 2,
        clusterAnchorId: a.clusterAnchorId,
        clusterSize: a.clusterSize,
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inRangeEvents, effStartHour, effEndHour, plotSize.w, laneKey]);

  /** Zdarzenia zwinięte pod daną kotwicę — do rozwinięcia po kliknięciu. */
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

  /** Rysujemy tylko kotwice — zwinięte zdarzenia pokazuje dopiero rozwinięty klaster. */
  const placedEvents = useMemo(() => laidOut.filter((ev) => !ev.clusterAnchorId), [laidOut]);

  // Godziny krańców rysujemy tylko dla podświetlonych przedziałów i tylko te, które nie wejdą na
  // sąsiednie — przy kilku przedziałach jednej osoby naraz zlewały się w nieczytelny ciąg.
  const edgeLabels = placeRangeEdgeLabels(
    visibleRanges
      .filter((r) => hoveredRangeId === r.id || (highlightActive && (highlightedRangeIds?.has(r.id) ?? false)))
      .map((r) => ({
        id: r.id,
        startPx: (r.startPct / 100) * plotSize.w,
        endPx: (Math.max(r.endPct, r.startPct + 0.5) / 100) * plotSize.w,
        startText: r.startTime,
        endText: r.endTime,
      }))
  );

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

      <div ref={plotRef} className="relative flex-1 min-h-0">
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
                  rangeDimmed && 'opacity-25',
                  // Twierdzenie obalone materiałem — przerywany kontur, żeby nie wyglądało jak fakt.
                  refutations[r.id]?.kind === 'refuted' && 'outline outline-1 outline-dashed outline-rose-400/80'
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
                {/* Jedna linia w rzędzie przy górnej krawędzi pasma, przycięta do szerokości paska —
                    pełna treść w dymku. */}
                {r.labelRow !== null && r.barPx >= 40 && (
                  <div
                    className={cn(
                      'absolute left-0.5 whitespace-nowrap overflow-hidden text-ellipsis text-[9px] font-mono px-1 py-0.5 rounded border bg-slate-950/85 leading-tight pointer-events-none',
                      rangeLabelText[r.color] ?? rangeLabelText.slate
                    )}
                    style={{ top: 4 + r.labelRow * RANGE_SLOT_PX, maxWidth: r.barPx - 4 }}
                  >
                    <span className="font-bold">
                      {r.startTime}–{r.endTime}
                    </span>
                    {(refutations[r.id] || r.selfTimesDiffer) && (
                      <span className={refutations[r.id]?.kind === 'refuted' ? 'text-rose-300' : 'text-amber-300'}> ⚠</span>
                    )}
                    <span className={cn('font-normal', refutations[r.id]?.kind === 'refuted' && 'line-through')}>
                      {' '}
                      · {shortLabel(r.label, RANGE_LABEL_CHARS)}
                    </span>
                    {(r.witnesses?.length ?? 0) > 1 && (
                      <span className={cn('font-bold', rangeTimesDiffer(r) ? 'text-amber-300' : '')}>
                        {' '}
                        · {r.witnesses!.length} os.{rangeTimesDiffer(r) ? ' ⚠' : ''}
                      </span>
                    )}
                  </div>
                )}
                {/* Przy podświetleniu wartości graniczne przedziału stają na krawędziach pasma — tylko te,
                    które według rozkładu nie nachodzą na sąsiednie; krótki pasek dostaje jedną etykietę. */}
                {emphasized && edgeLabels.get(r.id)?.combined && (
                  <div
                    className={cn(
                      'absolute left-1/2 top-1/2 -translate-y-1/2 -translate-x-1/2 z-20 px-1 py-0.5 rounded border bg-slate-950/95 text-[9px] font-mono font-bold pointer-events-none whitespace-nowrap',
                      rangeLabelText[r.color] ?? rangeLabelText.slate
                    )}
                  >
                    {r.startTime}–{r.endTime}
                  </div>
                )}
                {emphasized && edgeLabels.get(r.id)?.start && (
                  <div
                    className={cn(
                      'absolute left-0 top-1/2 -translate-y-1/2 -translate-x-1/2 z-20 px-1 py-0.5 rounded border bg-slate-950/95 text-[9px] font-mono font-bold pointer-events-none whitespace-nowrap',
                      rangeLabelText[r.color] ?? rangeLabelText.slate
                    )}
                  >
                    {r.startTime}
                  </div>
                )}
                {emphasized && edgeLabels.get(r.id)?.end && (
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
              {/* Custom tooltip z pełnym opisem — pokazuje się na najechaniu na cały pas. */}
              {isHov && hoverRect && (r.description || r.label) && (
                <TooltipPortal rect={hoverRect}>
                  <div className="bg-slate-900 border border-slate-700 rounded-lg p-3 text-[11px] text-slate-200 whitespace-normal leading-snug min-w-[300px] max-w-[440px] max-h-[220px] overflow-y-auto shadow-2xl">
                    <div className={cn('font-mono font-bold uppercase tracking-widest text-[9px] mb-1', rangeLabelText[r.color]?.split(' ').find((c) => c.startsWith('text-')) ?? 'text-slate-200')}>
                      {r.startTime}–{r.endTime} · {r.label}
                    </div>
                    <div className="text-slate-200">{r.description ?? r.label}</div>
                    {(r.aliases?.length ?? 0) > 0 && (
                      <div className="mt-1 text-[10px] text-slate-400">
                        Ta sama osoba opisała ten czas także jako: {r.aliases!.join(', ')}
                      </div>
                    )}
                    {r.selfTimesDiffer && (
                      <div className="mt-1 text-[10px] text-amber-300">⚠ Ta sama osoba podała różne godziny tego pobytu.</div>
                    )}
                    {refutations[r.id] && <RefutationNote refutation={refutations[r.id]} />}
                    {/* Ten sam fakt od kilku świadków — każda wersja godzin zostaje widoczna. */}
                    {(r.variants?.length ?? 0) > 1 && (
                      <div className="mt-2 pt-2 border-t border-slate-700 space-y-0.5">
                        <div className={cn('text-[9px] font-mono uppercase tracking-widest', rangeTimesDiffer(r) ? 'text-amber-400' : 'text-slate-500')}>
                          {rangeTimesDiffer(r) ? 'Rozbieżne godziny w zeznaniach' : 'Zgodne zeznania'}
                        </div>
                        {r.variants!.map((v, i) => (
                          <div key={i} className="text-[10px] text-slate-300">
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

        {placedEvents.map((ev) => {
          const members = clusterMembers.get(ev.id) ?? [];
          const isCluster = members.length > 0;
          const isExpanded = expandedCluster === ev.id;
          const isHovered = hoveredId === ev.id;
          // Klaster świeci, gdy podświetlone jest którekolwiek ze zwiniętych pod nim zdarzeń —
          // inaczej powiązanie z grafem gubiłoby się dla wszystkiego poza kotwicą.
          const isLit =
            highlightActive &&
            (highlightedEventIds?.has(ev.id) || members.some((m) => highlightedEventIds?.has(m.id)) || false);
          const isDimmed = highlightActive && !isLit;
          const labelTopPx = geometry.laneCenterPx(ev.laneOffset);
          const axisPx = plotSize.h / 2;
          // Etykieta stoi DOKŁADNIE w prostokącie policzonym przez rozkład pasów: przy krawędzi
          // przesunięta do wnętrza panelu, poza tym wyśrodkowana nad kropką. Liczenie kolizji
          // i rysowanie używają tego samego prostokąta, więc etykiety nie wchodzą na siebie.
          const labelAlign =
            ev.labelLeftPx <= 0.5 ? 'flex-start' : ev.labelLeftPx + ev.labelWidthPx >= plotSize.w - 0.5 ? 'flex-end' : 'center';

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
                  'max-w-[200px] w-max text-[10px] font-mono font-bold transition-opacity pointer-events-none',
                  'px-1.5 py-0.5 rounded border flex flex-col leading-tight',
                  labelBoxMap[ev.color] ?? labelBoxMap.slate,
                  isHovered || isLit ? 'opacity-100' : isDimmed ? 'opacity-25' : 'opacity-90'
                )}
                title={ev.label}
              >
                {/* Licznik klastra stoi w linii z godziną, nie w trzeciej linii — etykieta ma
                    stałą wysokość, którą gwarantuje rozmieszczenie pasów. */}
                <span className="whitespace-nowrap">
                  {ev.time}
                  {isCluster && (
                    <span
                      className="pointer-events-auto cursor-pointer normal-case tracking-normal font-normal opacity-80 underline decoration-dotted ml-1.5"
                      onClick={(e) => {
                        e.stopPropagation();
                        setExpandedCluster(isExpanded ? null : ev.id);
                      }}
                    >
                      {/* Polski wymaga trzech form, nie dwóch: „5 zdarzenia" to potworek. */}
                      {isExpanded
                        ? '▾ zwiń'
                        : `+${countLabel(members.length, 'zdarzenie', 'zdarzenia', 'zdarzeń')}`}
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
                  {shortLabel(ev.label, EVENT_LABEL_CHARS)}
                </span>
              </div>
              </div>

              {/* Rozwinięty klaster: zdarzenia, które nie zmieściły się na żadnym pasie.
                  Wcześniej po prostu nakładały się na siebie w nieczytelną plamę. */}
              {isCluster && isExpanded && (
                <div
                  className={cn(
                    'absolute z-30 w-max max-w-[260px] rounded border bg-slate-900/95 p-2 shadow-xl',
                    labelBoxMap[ev.color] ?? labelBoxMap.slate
                  )}
                  style={{
                    left: `${ev.labelLeftPx}px`,
                    // Lista rozwija się tuż POD etykietą kotwicy, a nie na niej.
                    top: `${labelTopPx + EVENT_LABEL_HEIGHT_PX / 2 + 2}px`,
                  }}
                >
                  <ul className="space-y-1">
                    {members.map((m) => (
                      <li key={m.id} className="text-[10px] font-mono leading-tight">
                        <span className="font-bold">{m.time}</span>{' '}
                        <span className="normal-case tracking-normal font-normal">{shortLabel(m.label, 40)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {isHovered && hoverRect && ev.description && (
                <TooltipPortal rect={hoverRect}>
                  <div className="bg-slate-900 border border-slate-700 rounded-lg p-3 text-[11px] text-slate-300 whitespace-normal leading-snug min-w-[280px] max-w-[400px] max-h-[220px] overflow-y-auto shadow-xl">
                    <div className={cn('font-mono font-bold uppercase tracking-widest text-[9px] mb-1', labelBoxMap[ev.color]?.split(' ').find((c) => c.startsWith('text-')) ?? 'text-slate-200')}>
                      {ev.time} · {ev.label}
                    </div>
                    <div className="text-slate-200">{ev.description}</div>
                    {ev.source === 'evidence' && (
                      <div className="mt-1 text-[10px] text-slate-400">Źródło: akta sprawy (godzina dowodu).</div>
                    )}
                    {refutations[ev.id] && <RefutationNote refutation={refutations[ev.id]} />}
                    {(ev.variants?.length ?? 0) > 1 && (
                      <div className="mt-2 pt-2 border-t border-slate-700 space-y-0.5">
                        <div className={cn('text-[9px] font-mono uppercase tracking-widest', eventTimesDiffer(ev) ? 'text-amber-400' : 'text-slate-500')}>
                          {eventTimesDiffer(ev) ? 'Rozbieżne godziny w zeznaniach' : 'Zgodne zeznania'}
                        </div>
                        {ev.variants!.map((v, i) => (
                          <div key={i} className="text-[10px] text-slate-300">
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
