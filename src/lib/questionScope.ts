/**
 * Reguły pytań prokuratora: godzina przypisana przesłuchiwanemu musi pochodzić z jego słów, a pytania o domysł
 * („kim mógł być…”) odpadają.
 */

import type { CaseData, Message } from '../types';
import { mentionedClockMinutes } from './polishClock';
import { mentionsPerson, mentionsRole, type MentionablePerson } from './personMentions';
import { sentencesOf } from './sentences';

const LETTER = 'a-ząćęłńóśźżA-ZĄĆĘŁŃÓŚŹŻ';
/** Zaimek pytający, a po nim (do trzech wyrazów dalej) „móc” w 3. osobie bez zwrotu do świadka. */
const SPECULATIVE = new RegExp(
  `(?<![${LETTER}])(?:kto|kim|kogo|komu|co|czego|czym|czemu|dlaczego|jaki|jaka|jakie|jakiego|jakiej|jakim|który|która|które|gdzie|kiedy|po\\s+co)` +
    `(?:\\s+[${LETTER}]+){0,3}?\\s+(?:mógł|mógłby|mogła|mogłaby|mogło|mogłoby|mogli|mogliby|mogły|mogłyby)(?![${LETTER}])` +
    `(?!\\s+(?:Pan|Pani|Państwo|pan|pani)(?![${LETTER}]))`,
  'i'
);

/** Fragment pytania o domysł albo `null`. */
export function speculativeAsk(question: string): string | null {
  const m = SPECULATIVE.exec(question ?? '');
  return m ? m[0].trim() : null;
}

function hhmm(minutes: number): string {
  const m = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/**
 * Godziny podane tylko przez inną osobę, której pytanie nie wymienia w tym samym zdaniu. Godziny
 * przesłuchiwanego i z akt są dozwolone. Porównanie z dokładnością do pory doby.
 */
export function timesFromOthers(question: string, caseData: CaseData, messages: Message[], targetId: string): string[] {
  const answersOf = (id: string) =>
    (messages ?? [])
      .filter((m) => m.sender === 'suspect' && m.suspectId === id)
      .map((m) => m.text)
      .join('\n');
  const dial = (list: number[]) => new Set(list.map((m) => m % 720));
  const free = dial(
    mentionedClockMinutes(
      [
        caseData?.victim?.deathTime ?? '',
        caseData?.synopsis ?? '',
        ...(caseData?.keyEvidence ?? []).flatMap((e) => [e.label ?? '', e.description ?? '', e.time ?? '']),
        answersOf(targetId),
      ].join('\n')
    )
  );
  const people = caseData?.suspects ?? [];
  const everyone: MentionablePerson[] = [...people, ...(caseData?.victim ? [caseData.victim] : [])];
  const others = people.filter((p) => p.id !== targetId).map((p) => ({ person: p, said: dial(mentionedClockMinutes(answersOf(p.id))) }));
  const out: string[] = [];
  for (const sentence of sentencesOf(question ?? '')) {
    for (const minutes of mentionedClockMinutes(sentence)) {
      if (free.has(minutes % 720)) continue;
      const authors = others.filter((o) => o.said.has(minutes % 720)).map((o) => o.person);
      if (authors.length === 0) continue;
      if (authors.some((a) => mentionsPerson(sentence, a, everyone) || mentionsRole(sentence, a.role))) continue;
      const hit = `${hhmm(minutes)} (${authors.map((a) => a.fullName).join(', ')})`;
      if (!out.includes(hit)) out.push(hit);
    }
  }
  return out;
}
