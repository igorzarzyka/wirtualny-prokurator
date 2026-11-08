import type { TimelineEvent } from '../components/timeline/CaseTimeline';
import type { CaseData, TimelineRange } from '../types';

/** Przypisuje kolor osi czasu na podstawie definicji z aktywnej sprawy. */
export function suspectColor(suspectIds: string[], caseData: CaseData): TimelineEvent['color'] {
  const allowed: Array<TimelineEvent['color']> = ['cyan', 'amber', 'rose', 'slate', 'violet', 'emerald'];
  for (const id of suspectIds) {
    const s = caseData.suspects.find((sus) => sus.id === id);
    if (s && allowed.includes(s.color as TimelineEvent['color'])) {
      return s.color as TimelineEvent['color'];
    }
  }
  return 'slate';
}

/** Minuty od północy z "HH:MM"; null gdy zły format. */
export function timeToMinutes(t: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t);
  if (!m) return null;
  return parseInt(m[1]) * 60 + parseInt(m[2]);
}

/** "HH:MM" z minut od północy (mod doba). */
export function minutesToTime(total: number): string {
  const t = ((total % 1440) + 1440) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

/** Odległość dwóch godzin na tarczy zegara (23:50 i 00:10 dzieli 20 minut). */
function minutesApart(a: string, b: string): number | null {
  const x = timeToMinutes(a);
  const y = timeToMinutes(b);
  if (x === null || y === null) return null;
  const d = Math.abs(x - y);
  return Math.min(d, 1440 - d);
}

/** Próg, powyżej którego wersje godzin różnych świadków oznaczamy jako rozbieżne. */
export const TIME_DISCREPANCY_MIN = 15;

/** Świadkowie pasma. Starsze wpisy nie mają listy — tożsamość niesie wtedy `suspectId`. */
export function rangeWitnesses(r: TimelineRange): string[] {
  if (r.witnesses && r.witnesses.length > 0) return r.witnesses;
  return r.suspectId ? [r.suspectId] : [];
}

/** Największa rozpiętość w zestawie godzin, liczona na tarczy zegara. */
function spread(times: string[]): number {
  let max = 0;
  for (let i = 0; i < times.length; i++) {
    for (let j = i + 1; j < times.length; j++) max = Math.max(max, minutesApart(times[i], times[j]) ?? 0);
  }
  return max;
}

/** Czy świadkowie tego samego przedziału podali godziny różniące się o więcej niż próg. */
export function rangeTimesDiffer(r: TimelineRange): boolean {
  const v = r.variants ?? [];
  if (v.length < 2) return false;
  return (
    spread(v.map((x) => x.startTime)) > TIME_DISCREPANCY_MIN || spread(v.map((x) => x.endTime)) > TIME_DISCREPANCY_MIN
  );
}

/** Czy świadkowie tego samego zdarzenia podali godziny różniące się o więcej niż próg. */
export function eventTimesDiffer(ev: TimelineEvent): boolean {
  const v = ev.variants ?? [];
  return v.length >= 2 && spread(v.map((x) => x.time)) > TIME_DISCREPANCY_MIN;
}
