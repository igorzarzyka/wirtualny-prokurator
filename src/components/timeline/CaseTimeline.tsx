import React, { useState, useMemo } from 'react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export interface TimelineEvent {
  id: string;
  time: string;
  label: string;
  color: 'cyan' | 'amber' | 'rose' | 'slate';
  description?: string;
}

interface CaseTimelineProps {
  events: TimelineEvent[];
  startHour?: number;
  endHour?: number;
}

function shortLabel(label: string, max = 20): string {
  if (label.length <= max) return label;
  return label.slice(0, max - 1) + '…';
}

/** Sprawdza czy `time` (HH:MM) mieści się w widocznym oknie osi czasu.
 *  Eventy poza zakresem nie są renderowane (zamiast stackowania ich na krańcach). */
function isInRange(time: string, startHour: number, endHour: number): boolean {
  const [h, m] = time.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return false;
  const totalH = h < startHour ? h + 24 : h;
  const totalMinutes = (totalH - startHour) * 60 + m;
  const totalRange = (endHour <= startHour ? endHour + 24 - startHour : endHour - startHour) * 60;
  return totalMinutes >= 0 && totalMinutes < totalRange;
}

/** Nieliniowa skala czasu — okno zbrodni (22:00–00:30) zajmuje 60% szerokości dla czytelności. */
function timeToPercent(time: string, startHour: number, endHour: number): number {
  const [h, m] = time.split(':').map(Number);
  const totalH = h < startHour ? h + 24 : h;
  const totalMinutes = (totalH - startHour) * 60 + m;

  // Assuming startHour=19, endHour=1 (covers 19:00 → 01:00 = 360 min)
  // Region 1: 19:00 → 22:00 (0-180 min) maps to 0-20%
  // Region 2: 22:00 → 00:30 (180-330 min) maps to 20-80%  ← MURDER WINDOW (expanded)
  // Region 3: 00:30 → 01:00 (330-360 min) maps to 80-100%
  const r1End = 180; // 22:00
  const r2End = 330; // 00:30
  const totalRange = (endHour <= startHour ? endHour + 24 : endHour - startHour) * 60;

  if (totalMinutes < 0) return 0;
  if (totalMinutes >= totalRange) return 100;

  if (totalMinutes < r1End) {
    return (totalMinutes / r1End) * 20;
  }
  if (totalMinutes < r2End) {
    return 20 + ((totalMinutes - r1End) / (r2End - r1End)) * 60;
  }
  return 80 + ((totalMinutes - r2End) / (totalRange - r2End)) * 20;
}

const dotColorMap: Record<string, string> = {
  cyan: 'bg-cyan-500 shadow-[0_0_10px_rgba(6,182,212,0.9)] ring-2 ring-cyan-500/30',
  amber: 'bg-amber-500 shadow-[0_0_10px_rgba(245,158,11,0.9)] ring-2 ring-amber-500/30',
  rose: 'bg-rose-500 shadow-[0_0_10px_rgba(244,63,94,0.9)] ring-2 ring-rose-500/30',
  slate: 'bg-slate-300 shadow-[0_0_8px_rgba(148,163,184,0.6)] ring-2 ring-slate-500/30',
};

const labelBoxMap: Record<string, string> = {
  cyan: 'border-cyan-500/50 bg-cyan-500/10 text-cyan-200',
  amber: 'border-amber-500/50 bg-amber-500/10 text-amber-200',
  rose: 'border-rose-500/50 bg-rose-500/10 text-rose-200',
  slate: 'border-slate-500/50 bg-slate-700/30 text-slate-200',
};

const tickColorMap: Record<string, string> = {
  cyan: 'bg-cyan-500/60',
  amber: 'bg-amber-500/60',
  rose: 'bg-rose-500/60',
  slate: 'bg-slate-600',
};

interface LaidEvent extends TimelineEvent {
  xPercent: number;
  laneOffset: number; // -3, -2, -1 (above), 1, 2, 3 (below). 0 reserved for compact mode.
}

// Rozkłada zdarzenia po liniach (above/below osi) żeby etykiety się nie nakładały.
function assignLanes(events: TimelineEvent[], startHour: number, endHour: number, collisionPct = 13): LaidEvent[] {
  const sorted = [...events].sort((a, b) => {
    return timeToPercent(a.time, startHour, endHour) - timeToPercent(b.time, startHour, endHour);
  });

  // For each lane, track the rightmost xPercent placed in it
  const laneRightmost = new Map<number, number>();
  const laneOrder = [1, -1, 2, -2, 3, -3];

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
  startHour = 19,
  endHour = 1,
}: CaseTimelineProps) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const endH = endHour <= startHour ? endHour + 24 : endHour;
  const totalHours = endH - startHour;

  const hourMarkers: number[] = [];
  for (let i = 0; i <= totalHours; i++) {
    hourMarkers.push((startHour + i) % 24);
  }

  // Pomijamy zdarzenia z godziną spoza widocznego zakresu osi.
  const inRangeEvents = useMemo(
    () => events.filter((ev) => isInRange(ev.time, startHour, endHour)),
    [events, startHour, endHour]
  );
  const laidOut = useMemo(
    () => assignLanes(inRangeEvents, startHour, endHour),
    [inRangeEvents, startHour, endHour]
  );

  // Lane vertical positions as % of the timeline area (50% = the axis line)
  // Above lanes: 1 → 35%, 2 → 20%, 3 → 7%
  // Below lanes: -1 → 65%, -2 → 80%, -3 → 93%
  const laneYPercent = (lane: number): number => {
    const map: Record<number, number> = {
      1: 35,
      2: 20,
      3: 7,
      [-1]: 65,
      [-2]: 80,
      [-3]: 93,
    };
    return map[lane] ?? 50;
  };

  return (
    <div className="relative w-full h-full flex flex-col select-none px-12">
      {/* Header */}
      <div className="flex items-center justify-between mb-1 px-0 shrink-0">
        <span className="text-[9px] font-mono text-slate-600 uppercase tracking-widest">
          OŚ CZASU ZDARZENIA
        </span>
        <span className="text-[9px] font-mono text-slate-700">
          {startHour}:00 — {String(endHour).padStart(2, '0')}:00
        </span>
      </div>

      {/* Timeline area */}
      <div className="relative flex-1 min-h-0">
        {/* Tło okna zbrodni (22:30–00:30). */}
        {(() => {
          const murderStart = timeToPercent('22:30', startHour, endHour);
          const murderEnd = timeToPercent('00:30', startHour, endHour);
          return (
            <div
              className="absolute top-0 bottom-4 bg-rose-500/[0.06] border-l border-r border-rose-500/30 pointer-events-none"
              style={{ left: `${murderStart}%`, width: `${murderEnd - murderStart}%` }}
            >
              <div className="absolute top-1 left-2 text-[8px] font-mono uppercase tracking-widest text-rose-400/70 font-bold">
                Okno zbrodni
              </div>
            </div>
          );
        })()}

        {/* Base axis line — thicker, brighter for visual gravitas */}
        <div className="absolute left-0 right-0 h-0.5 bg-slate-500/60" style={{ top: '50%' }} />

        {/* Znaczniki godzin używają tej samej skali timeToPercent co zdarzenia. */}
        {hourMarkers.map((hour, i) => {
          const timeStr = `${String(hour).padStart(2, '0')}:00`;
          const pct = timeToPercent(timeStr, startHour, endHour);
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

        {/* Events */}
        {laidOut.map((ev) => {
          const isHovered = hoveredId === ev.id;
          const labelTop = laneYPercent(ev.laneOffset);

          // Przesunięcie etykiety przy krawędziach żeby nie wychodziła poza widoczny obszar.
          const labelTransform =
            ev.xPercent < 8
              ? 'translate(0%, -50%)'
              : ev.xPercent > 92
              ? 'translate(-100%, -50%)'
              : 'translate(-50%, -50%)';
          const tooltipTransformX =
            ev.xPercent < 12 ? '0%' : ev.xPercent > 88 ? '-100%' : '-50%';

          return (
            <div key={ev.id}>
              {/* Dot on the axis — larger with glow + ring for gravitas */}
              <div
                className="absolute"
                style={{ left: `${ev.xPercent}%`, top: '50%', transform: 'translate(-50%, -50%)' }}
                onMouseEnter={() => setHoveredId(ev.id)}
                onMouseLeave={() => setHoveredId(null)}
              >
                <div
                  className={cn(
                    'w-3 h-3 rounded-full transition-transform cursor-pointer relative z-10',
                    dotColorMap[ev.color],
                    isHovered && 'scale-150'
                  )}
                />
              </div>

              {/* Vertical leader line from dot to label */}
              <div
                className={cn('absolute w-px', tickColorMap[ev.color])}
                style={{
                  left: `${ev.xPercent}%`,
                  top: `${Math.min(labelTop, 50)}%`,
                  height: `${Math.abs(labelTop - 50)}%`,
                  transform: 'translateX(-50%)',
                  opacity: 0.6,
                }}
              />

              {/* Label at assigned lane — boxed with border + bg for clarity */}
              <div
                className={cn(
                  'absolute whitespace-nowrap text-[10px] font-mono font-bold transition-opacity pointer-events-none',
                  'px-1.5 py-0.5 rounded border',
                  labelBoxMap[ev.color],
                  isHovered ? 'opacity-100' : 'opacity-90'
                )}
                style={{
                  left: `${ev.xPercent}%`,
                  top: `${labelTop}%`,
                  transform: labelTransform,
                }}
              >
                {ev.time} {shortLabel(ev.label)}
              </div>

              {/* Tooltip on hover with description */}
              {isHovered && ev.description && (
                <div
                  className="absolute z-50 bg-slate-900 border border-slate-700 rounded-lg p-2 text-[10px] text-slate-300 whitespace-normal w-52 shadow-xl pointer-events-none"
                  style={{
                    left: `${ev.xPercent}%`,
                    top: labelTop < 50 ? `${labelTop - 8}%` : `${labelTop + 8}%`,
                    transform:
                      labelTop < 50
                        ? `translate(${tooltipTransformX}, -100%)`
                        : `translate(${tooltipTransformX}, 0%)`,
                  }}
                >
                  {ev.description}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
