/**
 * Etykieta wiersza rozbieżności nazywa sporną kwestię. Nazwisko osoby jest dozwolone tylko wtedy, gdy ta osoba
 * jest stroną rozbieżności; inaczej etykieta mówi, że rozbieżność jej dotyczy.
 */

import type { CaseData, CrossWitnessContradiction } from '../types';
import { caseSetting, type CaseSetting } from './contentMatch';
import { mentionsPerson, type MentionablePerson } from './personMentions';
import { contentTokens } from './textLabels';

/** Czy tekst to sama nazwa osoby. */
export function isBarePersonName(text: string, setting: CaseSetting): boolean {
  const tokens = contentTokens(text ?? '', 4);
  if (tokens.size === 0) return false;
  for (const t of tokens) {
    if (!setting.people.has(t)) return false;
  }
  return true;
}

export function contradictionLabel(c: CrossWitnessContradiction, caseData: CaseData): string {
  const setting = caseSetting(caseData);
  const people: MentionablePerson[] = [
    ...(caseData?.suspects ?? []),
    ...(caseData?.victim ? [caseData.victim] : []),
  ];
  const parties = [c.statementA?.suspectId, c.statementB?.suspectId]
    .map((id) => (caseData?.suspects ?? []).find((s) => s.id === id))
    .filter((s): s is NonNullable<typeof s> => !!s);

  const descriptive = (raw: string | undefined): string => {
    const text = (raw ?? '').trim();
    if (!text) return '';
    if (!isBarePersonName(text, setting)) return text;
    // Sama nazwa osoby tylko dla strony sporu.
    return parties.some((p) => mentionsPerson(text, p, people)) ? text : '';
  };

  const label = descriptive(c.topic) || descriptive(c.subject);
  if (label) return label;

  const named = (c.topic || c.subject || '').trim();
  return named ? `Rozbieżność dotycząca: ${named}` : 'Rozbieżność w zeznaniach';
}
