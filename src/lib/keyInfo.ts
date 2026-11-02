/**
 * „Tylko najważniejsze” — wspólna reguła dla grafu i osi czasu. Pokazujemy wpis, gdy stoi za nim ustalenie
 * silnika, przypada na okno zgonu albo pochodzi z akt. Reszta jest w protokole.
 */

import type { CaseData, TestimonyNode, TimelineRange } from '../types';
import type { TimelineEvent } from '../components/timeline/CaseTimeline';
import { deathWindowSpan, onAxis, timeAxis } from './facts';
import { crossWitnessFactIds, type Findings } from './findings';

/** Fakty z jakimkolwiek ustaleniem. */
export function findingFactIds(f: Findings): Set<string> {
  return new Set([
    ...f.lies.flatMap((l) => [l.claimId, l.basisFactId, ...(l.factIds ?? [])]),
    ...f.crossWitness.flatMap((c) => crossWitnessFactIds(c)),
    ...f.confirmations.map((c) => c.claimId),
    ...f.witnessSupport.flatMap((w) => [w.claimId, w.supportingId]),
    ...f.admissions.flatMap((a) => [a.factId, ...(a.memberIds ?? [])]),
    ...(f.corroborations ?? []).map((c) => c.claimId),
    ...(f.retracted ?? []),
  ]);
}

function minutesOf(hhmm: string | undefined): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm ?? '');
  return m ? (Number(m[1]) % 24) * 60 + Number(m[2]) : null;
}

/** Czy chwila albo odcinek ma część wspólną z oknem zgonu. */
export function inDeathWindow(caseData: CaseData, from: string | undefined, to?: string): boolean {
  const axis = timeAxis(caseData);
  const window = deathWindowSpan(caseData, axis);
  const start = minutesOf(from);
  if (!window || start === null) return false;
  const lo = onAxis(start, axis);
  const end = minutesOf(to);
  let hi = end === null ? lo : onAxis(end, axis);
  if (hi < lo) hi += 1440;
  return lo <= window.hi && window.lo <= hi;
}

export interface KeyTimeline {
  ranges: TimelineRange[];
  events: TimelineEvent[];
}

export function keyTimeline(ranges: TimelineRange[], events: TimelineEvent[], findings: Findings, caseData: CaseData): KeyTimeline {
  const ids = findingFactIds(findings);
  const found = (factIds?: string[]) => (factIds ?? []).some((id) => ids.has(id));
  const keptRanges = ranges.filter((r) => found(r.factIds) || inDeathWindow(caseData, r.startTime, r.endTime));
  const keptEvents = events.filter((e) => e.source === 'evidence' || found(e.factIds) || inDeathWindow(caseData, e.time));
  return { ranges: keptRanges, events: keptEvents };
}

/** Kolor dowodu na karcie osoby — względem tej osoby: obala, potwierdza albo neutralny. */
export function evidenceForPerson(n: TestimonyNode, suspectId: string): TestimonyNode {
  if (n.type !== 'evidence') return n;
  if ((n.refutesClaimOf ?? []).includes(suspectId) || (n.outcomeBy ?? []).includes(suspectId)) return n;
  return { ...n, status: 'unverified', polarity: 'neutral', refutesClaimOf: undefined, outcomeBy: undefined };
}

/** Węzeł w widoku „tylko najważniejsze”: osoba, węzeł z ustaleniem albo — na karcie osoby — fakt z okna zgonu. */
export function isKeyNode(n: TestimonyNode, caseData: CaseData, withDeathWindow: boolean): boolean {
  if (n.type === 'person') return true;
  if (n.weight && n.weight !== 'low') return true;
  return withDeathWindow && n.type !== 'evidence' && inDeathWindow(caseData, n.time);
}
