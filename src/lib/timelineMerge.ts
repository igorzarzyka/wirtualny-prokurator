import type { TimelineEvent } from '../components/timeline/CaseTimeline';
import type { CaseData, TimelineRange } from '../types';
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

/** Scala zdarzenie z osią czasu: dodaje, ignoruje duplikat lub podmienia słabszą etykietę
 *  na bardziej konkretną. Kolor pełni rolę identyfikatora świadka — zdarzeń RÓŻNYCH świadków
 *  o różnych godzinach NIE scalamy (to materiał dowodowy sprzeczności). */
export function mergeTimelineEvent(prev: TimelineEvent[], candidate: TimelineEvent): TimelineEvent[] {
  if (prev.some((ev) => ev.id === candidate.id)) return prev;
  const candWords = significantWords(candidate.label);
  for (let i = 0; i < prev.length; i++) {
    const ev = prev[i];
    if (ev.color === candidate.color) {
      const similar =
        isSimilarLabel(ev.label, candidate.label) || sharedWordCount(ev.label, candWords) >= 2;
      // Podobny label scala się tylko w bliskim sąsiedztwie czasowym (duplikaty regex vs LLM
      // różnią się o minuty); to samo zajęcie po >90 min to osobny fakt (np. druga rozmowa).
      const closeInTime = (() => {
        const a = timeToMinutes(ev.time);
        const b = timeToMinutes(candidate.time);
        if (a === null || b === null) return false;
        const d = Math.abs(a - b);
        return Math.min(d, 1440 - d) <= 90;
      })();
      if ((similar && closeInTime) || ev.time === candidate.time) {
        // Duplikat od tego samego świadka — zostaje etykieta lepszej jakości.
        if (labelCandidateWins(ev.label, candidate.label)) {
          const next = [...prev];
          next[i] = { ...ev, label: candidate.label, description: candidate.description ?? ev.description };
          return next;
        }
        return prev;
      }
    } else if (ev.time === candidate.time && sharedWordCount(ev.label, candWords) >= 2) {
      // Inny świadek potwierdza ten sam fakt o tej samej godzinie — nie dublujemy kropki.
      return prev;
    }
  }
  return [...prev, candidate];
}

/** Scala pasmo z osią czasu: pasma TEGO SAMEGO świadka o podobnej etykiecie, nakładające się
 *  lub stykające (odstęp ≤30 min), łączą się w unię przedziałów — usuwa duplikaty typu
 *  "18:00–20:00" + "20:00–23:30 Kolacja — Belvedere". Pasma różnych świadków nigdy nie są
 *  scalane (materiał dowodowy sprzeczności). Obsługuje przejście przez północ. */
export function mergeTimelineRange(prev: TimelineRange[], candidate: TimelineRange): TimelineRange[] {
  const cs = timeToMinutes(candidate.startTime);
  const ce = timeToMinutes(candidate.endTime);
  if (cs === null || ce === null) return prev;
  const candWords = significantWords(candidate.label);
  for (let i = 0; i < prev.length; i++) {
    const r = prev[i];
    if (r.suspectId !== candidate.suspectId) continue;
    if (r.startTime === candidate.startTime && r.endTime === candidate.endTime) {
      // Identyczny przedział tego samego świadka — zostaje etykieta lepszej jakości.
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
    // Dwa warianty kandydata: normalny i przesunięty o dobę (kontynuacja po północy).
    for (const shift of [0, 1440]) {
      const s2 = cs + shift;
      const e2 = (ce < cs ? ce + 1440 : ce) + shift;
      if (s2 <= reN + GAP && rs <= e2 + GAP) {
        const next = [...prev];
        next[i] = {
          ...r,
          startTime: minutesToTime(Math.min(rs, s2)),
          endTime: minutesToTime(Math.max(reN, e2)),
          label: labelCandidateWins(r.label, candidate.label) ? candidate.label : r.label,
          description: r.description ?? candidate.description,
        };
        return next;
      }
    }
  }
  return [...prev, candidate];
}

/** Czy punkt na osi jest już opowiedziany przez pasmo tego samego świadka o powiązanej
 *  etykiecie (np. "23:30 Kolacja" pod pasmem "20:00–23:30 Kolacja — Belvedere"). */
export function isCoveredByRange(ev: TimelineEvent, ranges: TimelineRange[]): boolean {
  const t = timeToMinutes(ev.time);
  if (t === null) return false;
  const evWords = significantWords(ev.label);
  for (const r of ranges) {
    if (r.color !== ev.color) continue; // pasma innych świadków niczego nie tłumią
    const start = timeToMinutes(r.startTime);
    const end = timeToMinutes(r.endTime);
    if (start === null || end === null) continue;
    // end < start = przedział przechodzi przez północ
    const inside = start <= end ? t >= start && t <= end : t >= start || t <= end;
    if (!inside) continue;
    if (isSimilarLabel(r.label, ev.label) || sharedWordCount(r.label, evWords) >= 1) return true;
  }
  return false;
}
