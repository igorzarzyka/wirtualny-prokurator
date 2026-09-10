import type { TimelineEvent } from '../components/timeline/CaseTimeline';
import type { CaseData, SuspectId, TimelineRange } from '../types';
import { isSimilarLabel, labelCandidateWins, sharedWordCount, significantWords } from './textLabels';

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

function unique<T>(items: T[]): T[] {
  return Array.from(new Set(items));
}

/** Próg, powyżej którego wersje godzin różnych świadków oznaczamy jako rozbieżne. */
export const TIME_DISCREPANCY_MIN = 15;

/** Świadkowie pasma. Starsze wpisy nie mają listy — tożsamość niesie wtedy `suspectId`. */
export function rangeWitnesses(r: TimelineRange): string[] {
  if (r.witnesses && r.witnesses.length > 0) return r.witnesses;
  return r.suspectId ? [r.suspectId] : [];
}

/** Świadkowie zdarzenia. Starsze wpisy — kolor (dawny jedyny identyfikator świadka na osi). */
export function eventWitnesses(ev: TimelineEvent): string[] {
  return ev.witnesses && ev.witnesses.length > 0 ? ev.witnesses : [`kolor:${ev.color}`];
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
  return spread(v.map((x) => x.startTime)) > TIME_DISCREPANCY_MIN || spread(v.map((x) => x.endTime)) > TIME_DISCREPANCY_MIN;
}

/** Czy świadkowie tego samego zdarzenia podali godziny różniące się o więcej niż próg. */
export function eventTimesDiffer(ev: TimelineEvent): boolean {
  const v = ev.variants ?? [];
  return v.length >= 2 && spread(v.map((x) => x.time)) > TIME_DISCREPANCY_MIN;
}

/** Scala zdarzenie z osią czasu.
 *  - Ten sam świadek: duplikat (podobna treść w ±90 min albo ta sama godzina) → lepsza etykieta.
 *  - Inny świadek o tym samym fakcie w ±30 min → JEDNA kropka z listą świadków i ich godzinami.
 *    Wcześniej każde zeznanie dawało osobną kropkę i to samo zdarzenie opowiedziane przez czterech
 *    świadków zasłaniało oś. Godziny każdego świadka zostają w `variants` — ich różnica to nadal
 *    materiał sprzeczności, tylko pokazany w dymku zamiast jako cztery nakładające się etykiety. */
export function mergeTimelineEvent(prev: TimelineEvent[], candidate: TimelineEvent): TimelineEvent[] {
  if (prev.some((ev) => ev.id === candidate.id)) return prev;
  const candWords = significantWords(candidate.label);
  const candW = eventWitnesses(candidate);
  for (let i = 0; i < prev.length; i++) {
    const ev = prev[i];
    const evW = eventWitnesses(ev);
    const sameWitness = candW.some((w) => evW.includes(w));
    const similar = isSimilarLabel(ev.label, candidate.label) || sharedWordCount(ev.label, candWords) >= 2;
    const apart = minutesApart(ev.time, candidate.time);

    if (sameWitness) {
      if ((similar && apart !== null && apart <= 90) || ev.time === candidate.time) {
        if (labelCandidateWins(ev.label, candidate.label)) {
          const next = [...prev];
          next[i] = { ...ev, label: candidate.label, description: candidate.description ?? ev.description };
          return next;
        }
        return prev;
      }
      continue;
    }

    if (similar && apart !== null && apart <= 30) {
      const next = [...prev];
      next[i] = {
        ...ev,
        label: labelCandidateWins(ev.label, candidate.label) ? candidate.label : ev.label,
        description: ev.description ?? candidate.description,
        witnesses: unique([...evW, ...candW]),
        variants: [...(ev.variants ?? [{ witness: evW[0], time: ev.time }]), { witness: candW[0], time: candidate.time }],
        color: 'slate',
      };
      return next;
    }
  }
  return [...prev, candidate];
}

/** Scala pasmo z osią czasu.
 *  - Ten sam świadek: podobna treść nakładająca się lub stykająca (odstęp ≤30 min) → unia.
 *  - Inny świadek, podobna treść i RZECZYWIŚCIE nakładający się czas → jeden pasek z listą
 *    świadków i wersją godzin każdego z nich (`variants`). Przyjęcie w biurze opowiedziane przez
 *    czterech świadków to jedno zdarzenie, a nie cztery nakładające się paski — ale to, że jeden
 *    mówi o 20:00, a drugi o 21:00, zostaje widoczne jako rozbieżność. Obsługuje północ. */
export function mergeTimelineRange(prev: TimelineRange[], candidate: TimelineRange): TimelineRange[] {
  const cs = timeToMinutes(candidate.startTime);
  const ce = timeToMinutes(candidate.endTime);
  if (cs === null || ce === null) return prev;
  const candWords = significantWords(candidate.label);
  const candW = rangeWitnesses(candidate);
  for (let i = 0; i < prev.length; i++) {
    const r = prev[i];
    const rW = rangeWitnesses(r);
    const sameWitness = candW.length > 0 && candW.some((w) => rW.includes(w));
    if (sameWitness && r.startTime === candidate.startTime && r.endTime === candidate.endTime) {
      if (labelCandidateWins(r.label, candidate.label)) {
        const next = [...prev];
        next[i] = { ...r, label: candidate.label, description: candidate.description ?? r.description };
        return next;
      }
      return prev;
    }
    const similar = isSimilarLabel(r.label, candidate.label) || sharedWordCount(r.label, candWords) >= 2;
    if (!similar) continue;
    const rs = timeToMinutes(r.startTime);
    const re = timeToMinutes(r.endTime);
    if (rs === null || re === null) continue;
    const reN = re < rs ? re + 1440 : re;
    const GAP = 30;
    for (const shift of [0, 1440]) {
      const s2 = cs + shift;
      const e2 = (ce < cs ? ce + 1440 : ce) + shift;
      const joins = sameWitness ? s2 <= reN + GAP && rs <= e2 + GAP : s2 < reN && rs < e2;
      if (!joins) continue;
      const merged: TimelineRange = {
        ...r,
        startTime: minutesToTime(Math.min(rs, s2)),
        endTime: minutesToTime(Math.max(reN, e2)),
        label: labelCandidateWins(r.label, candidate.label) ? candidate.label : r.label,
        description: r.description ?? candidate.description,
      };
      if (!sameWitness) {
        merged.witnesses = unique([...rW, ...candW]) as SuspectId[];
        merged.variants = [
          ...(r.variants ?? rW.map((w) => ({ suspectId: w as SuspectId, startTime: r.startTime, endTime: r.endTime }))),
          ...candW.map((w) => ({ suspectId: w as SuspectId, startTime: candidate.startTime, endTime: candidate.endTime })),
        ];
        merged.color = 'slate';
      } else if (r.variants) {
        // Ten sam świadek doprecyzował swój przedział — aktualizujemy JEGO wersję.
        merged.variants = r.variants.map((v) =>
          candW.includes(v.suspectId)
            ? {
                ...v,
                startTime: minutesToTime(Math.min(timeToMinutes(v.startTime) ?? s2, s2)),
                endTime: minutesToTime(Math.max(timeToMinutes(v.endTime) ?? e2, e2)),
              }
            : v
        );
      }
      const next = [...prev];
      next[i] = merged;
      return next;
    }
  }
  return [...prev, candidate];
}

/** Czy punkt na osi jest już opowiedziany przez pasmo tego samego świadka o powiązanej
 *  etykiecie (np. "23:30 Kolacja" pod pasmem "20:00–23:30 Kolacja — Belvedere"). Świadka
 *  rozpoznajemy po liście świadków, a gdy jej brak — po kolorze. */
export function isCoveredByRange(ev: TimelineEvent, ranges: TimelineRange[]): boolean {
  const t = timeToMinutes(ev.time);
  if (t === null) return false;
  const evWords = significantWords(ev.label);
  const evW = ev.witnesses ?? [];
  for (const r of ranges) {
    const rW = rangeWitnesses(r);
    const sameSource = r.color === ev.color || evW.some((w) => rW.includes(w));
    if (!sameSource) continue; // pasma innych świadków niczego nie tłumią
    const start = timeToMinutes(r.startTime);
    const end = timeToMinutes(r.endTime);
    if (start === null || end === null) continue;
    const inside = start <= end ? t >= start && t <= end : t >= start || t <= end;
    if (!inside) continue;
    if (isSimilarLabel(r.label, ev.label) || sharedWordCount(r.label, evWords) >= 1) return true;
  }
  return false;
}
