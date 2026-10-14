/** „Tylko najważniejsze" — jedna reguła dla grafu i osi czasu.
 *
 *  Po kilkunastu odpowiedziach graf karty osoby ma ponad 50 węzłów, a oś czasu — każde przejście
 *  i każdy pobyt z całego wieczoru, więc najważniejsze (kłamstwa, przyznania, alibi, sytuacja
 *  w chwili zdarzenia) ginie wśród szczegółów. Domyślny widok pokazuje wpis, gdy:
 *  - stoi za nim USTALENIE silnika (kłamstwo, zmiana wersji, rozbieżność, potwierdzenie, przyznanie,
 *    odwołana wersja), albo
 *  - przypada na OKNO ZGONU (gdzie kto był w chwili zdarzenia — sedno osi), albo
 *  - pochodzi z akt (okazany dowód z godziną).
 *  Reszty graf i oś nie pokazują (jest w protokole). Reguła na ustaleniach i czasie, bez słów. */

import type { CaseData, TestimonyNode, TimelineRange } from '../types';
import type { TimelineEvent } from '../components/timeline/CaseTimeline';
import { deathWindowSpan, onAxis, timeAxis } from './facts';
import { crossWitnessFactIds, type Findings } from './findings';

/** Fakty, za którymi stoi jakiekolwiek ustalenie silnika. */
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

/** Czy chwila albo odcinek „od–do" ma część wspólną z oknem zgonu sprawy. */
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

/** Dowód na karcie osoby — kolor względem TEJ osoby: obala albo potwierdza coś, co ona powiedziała, albo
 *  jest dla niej neutralny. Dowód obalający kłamstwo kogoś innego nie świeci na jej karcie na czerwono. */
export function evidenceForPerson(n: TestimonyNode, suspectId: string): TestimonyNode {
  if (n.type !== 'evidence') return n;
  if ((n.refutesClaimOf ?? []).includes(suspectId) || (n.outcomeBy ?? []).includes(suspectId)) return n;
  return { ...n, status: 'unverified', polarity: 'neutral', refutesClaimOf: undefined, outcomeBy: undefined };
}

/** Węzeł grafu w widoku „tylko najważniejsze": osoba, węzeł z ustaleniem (waga wyższa niż „tło")
 *  albo — na karcie osoby — fakt z okna zgonu. Dowód z akt bez żadnego ustalenia jest tłem. */
export function isKeyNode(n: TestimonyNode, caseData: CaseData, withDeathWindow: boolean): boolean {
  if (n.type === 'person') return true;
  if (n.weight && n.weight !== 'low') return true;
  return withDeathWindow && n.type !== 'evidence' && inDeathWindow(caseData, n.time);
}
