/** Związki między przesłuchiwanymi osobami wynikające z DANYCH sprawy (czysta logika).
 *
 *  Używane w dwóch miejscach: weryfikacja dynamiczna (pipeline) pyta tylko osobę, którą coś
 *  łączy z przesłuchiwanym, a werdykt dostaje listę powiązań, żeby motyw mógł objąć wątki
 *  ujawnione przez innych świadków (np. romans ofiary z inną przesłuchiwaną osobą). Związek musi
 *  wynikać z danych: wspólny dowód, rozbieżność między zeznaniami albo nazwisko jednej osoby
 *  padające w zeznaniach drugiej. Zbieżność godzin sama w sobie NIE jest związkiem. */

import type { CaseData, CharacterBrief, CrossWitnessContradiction, Message } from '../types';

import { inQuotes } from './quoteParts';
/** Litery z polskimi znakami — JS-owe `\b` zna tylko ASCII, więc „Łukasz" nie ma dla niego
 *  granicy słowa. */
const PL_WORD_CHAR = 'a-zA-ZąćęłńóśźżĄĆĘŁŃÓŚŹŻ0-9';

function lastName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/);
  return parts[parts.length - 1] ?? fullName;
}

/** Czy wypowiedzi `speakerId` wymieniają nazwisko osoby `other`. Porównujemy rdzeń: nazwisko
 *  zakończone samogłoską traci ostatnią literę, bo w tym miejscu odmienia się przez przypadki
 *  („Nowicka" → „Nowickiej", „Duda" → „Dudy"). Wielkość liter ma znaczenie — nazwisko
 *  „Nowak" nie może trafić w słowo „nowa". */
function mentionsSurname(messages: Message[], speakerId: string, other: CharacterBrief): boolean {
  const surname = lastName(other.fullName);
  if (surname.length < 3) return false;
  const stem = /[aeiouyąę]$/i.test(surname) && surname.length >= 4 ? surname.slice(0, -1) : surname;
  const escaped = stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?<![${PL_WORD_CHAR}])${escaped}`);
  return messages.some((m) => m.sender === 'suspect' && m.suspectId === speakerId && re.test(m.text));
}

/** Co w materiale sprawy łączy dwie osoby — albo `null`, gdy nic. Opis jest w konstrukcji bez
 *  przypadków zależnych (podmiot w mianowniku), więc jest poprawny dla każdego nazwiska. */
export function suspectLink(
  aId: string,
  bId: string,
  messages: Message[],
  caseData: CaseData,
  crossWitness: CrossWitnessContradiction[] = []
): string | null {
  if (aId === bId) return null;
  const a = caseData.suspects.find((s) => s.id === aId);
  const b = caseData.suspects.find((s) => s.id === bId);
  if (!a || !b) return null;

  const shared = (caseData.keyEvidence ?? []).find(
    (e) => e.suspectIds.includes(aId) && e.suspectIds.includes(bId)
  );
  if (shared) return `obie osoby dotyczy dowód ${inQuotes(shared.label)}`;

  const conflict = crossWitness.find((c) => {
    const pair: string[] = [c.statementA.suspectId, c.statementB.suspectId];
    return pair.includes(aId) && pair.includes(bId);
  });
  if (conflict) return `ich zeznania rozchodzą się w kwestii: ${conflict.subject || conflict.topic}`;

  if (mentionsSurname(messages, aId, b)) return `${a.fullName} wymienia w zeznaniach nazwisko ${lastName(b.fullName)}`;
  if (mentionsSurname(messages, bId, a)) return `${b.fullName} wymienia w zeznaniach nazwisko ${lastName(a.fullName)}`;
  return null;
}

/** Wszystkie pary osób, które coś łączy — wejście dla werdyktu. */
export function allSuspectLinks(
  messages: Message[],
  caseData: CaseData,
  crossWitness: CrossWitnessContradiction[] = []
): Array<{ aId: string; bId: string; reason: string }> {
  const out: Array<{ aId: string; bId: string; reason: string }> = [];
  const suspects = caseData.suspects ?? [];
  for (let i = 0; i < suspects.length; i++) {
    for (let j = i + 1; j < suspects.length; j++) {
      const reason = suspectLink(suspects[i].id, suspects[j].id, messages, caseData, crossWitness);
      if (reason) out.push({ aId: suspects[i].id, bId: suspects[j].id, reason });
    }
  }
  return out;
}
