import type { TimelineEvent } from '../components/timeline/CaseTimeline';
import type { CaseData, TimelineRange } from '../types';
import type { Refutation } from './timelineFromFacts';
import { rangeWitnesses, timeToMinutes } from './timelineMerge';

export interface ChronologyRow {
  id: string;
  time: string;
  sort: number;
  label: string;
  who: string[];
  source: 'testimony' | 'evidence';
  refutation: Refutation | null;
  selfTimesDiffer: boolean;
}

interface ChronologyInput {
  ranges: TimelineRange[];
  events: TimelineEvent[];
  caseData: CaseData;
  refutations: Record<string, Refutation>;
}

/** Chronologia sprawy z osi czasu, posortowana z uwzględnieniem północy. */
export function buildChronology({ ranges, events, caseData, refutations }: ChronologyInput): ChronologyRow[] {
  const start = (caseData.timelineConfig?.startHour ?? 0) * 60;
  const order = (t: string) => {
    const m = timeToMinutes(t);
    return m === null ? Number.POSITIVE_INFINITY : (m - start + 1440) % 1440;
  };
  const known = (ids: string[]) => ids.filter((id) => caseData.suspects.some((s) => s.id === id));
  const rows = [
    ...ranges.map((r) => ({
      id: r.id,
      time: `${r.openStart ? '…' : r.startTime}–${r.openEnd ? '…' : r.endTime}`,
      sort: order(r.startTime),
      label: (r.aliases ?? []).length > 0 ? `${r.label} (także: ${r.aliases!.join(', ')})` : r.label,
      who: known(rangeWitnesses(r)),
      source: 'testimony' as 'testimony' | 'evidence',
      refutation: refutations[r.id] ?? null,
      selfTimesDiffer: !!r.selfTimesDiffer,
    })),
    ...events.map((e) => ({
      id: e.id,
      time: e.time,
      sort: order(e.time),
      label: e.label,
      who: known(e.witnesses ?? []),
      source: (e.source === 'evidence' ? 'evidence' : 'testimony') as 'testimony' | 'evidence',
      refutation: refutations[e.id] ?? null,
      selfTimesDiffer: false,
    })),
  ];
  return rows.sort((a, b) => a.sort - b.sort);
}
