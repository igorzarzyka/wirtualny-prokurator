/**
 * Związki między przesłuchiwanymi wynikające z danych sprawy: wspólny dowód, rozbieżność albo nazwisko jednej
 * osoby w zeznaniach drugiej. Używane przy pytaniach weryfikacyjnych i w werdykcie.
 */

import type { CaseData, CharacterBrief, CrossWitnessContradiction, Message } from '../types';

import { inQuotes } from './quoteParts';
/** Litery z polskimi znakami (`\b` w JS zna tylko ASCII). */
const PL_WORD_CHAR = 'a-zA-ZąćęłńóśźżĄĆĘŁŃÓŚŹŻ0-9';

function lastName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/);
  return parts[parts.length - 1] ?? fullName;
}

/**
 * Czy wypowiedzi `speakerId` wymieniają nazwisko `other`. Nazwisko na samogłoskę porównujemy bez ostatniej
 * litery (odmiana). Wielkość liter ma znaczenie.
 */
function mentionsSurname(messages: Message[], speakerId: string, other: CharacterBrief): boolean {
  const surname = lastName(other.fullName);
  if (surname.length < 3) return false;
  const stem = /[aeiouyąę]$/i.test(surname) && surname.length >= 4 ? surname.slice(0, -1) : surname;
  const escaped = stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?<![${PL_WORD_CHAR}])${escaped}`);
  return messages.some((m) => m.sender === 'suspect' && m.suspectId === speakerId && re.test(m.text));
}

/** Co łączy dwie osoby albo `null`. Opis w mianowniku, więc pasuje do każdego nazwiska. */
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

/** Wszystkie powiązane pary — do werdyktu. */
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
