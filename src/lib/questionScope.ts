/** O co wolno pytać świadka — reguły strukturalne pytania prokuratora.
 *
 *  Pytanie nie może przekręcać zeznań ani pytać o domysły:
 *  - godzina przypisana przesłuchiwanemu musi pochodzić z jego własnych słów — „co robił Pan w domu od 19:25",
 *    gdy 19:25 podał inny świadek, a on „za dziesięć ósma", przekręca zeznanie; nie wystarczy, że godzina
 *    w ogóle padła w materiale;
 *  - pytanie o domysł („kim mógł być ten mężczyzna", „co mogło spowodować") odpada — świadek zeznaje o tym,
 *    co widział, słyszał i wie, a szczere „nie wiem" na takie pytanie wyglądałoby na odpowiedź wymijającą. */

import type { CaseData, Message } from '../types';
import { mentionedClockMinutes } from './polishClock';
import { mentionsPerson, mentionsRole, type MentionablePerson } from './personMentions';
import { sentencesOf } from './sentences';

const LETTER = 'a-ząćęłńóśźżA-ZĄĆĘŁŃÓŚŹŻ';
/** Zaimek pytający (klasa zamknięta), a po nim — w tym samym członie, najwyżej trzy wyrazy dalej — forma
 *  „móc" w 3. osobie czasu przeszłego albo trybu przypuszczającego, po której NIE stoi zwrot do świadka
 *  („mógł Pan zobaczyć" pyta o jego spostrzeżenie, „kto mógł to zrobić" — o domysł). */
const SPECULATIVE = new RegExp(
  `(?<![${LETTER}])(?:kto|kim|kogo|komu|co|czego|czym|czemu|dlaczego|jaki|jaka|jakie|jakiego|jakiej|jakim|który|która|które|gdzie|kiedy|po\\s+co)` +
    `(?:\\s+[${LETTER}]+){0,3}?\\s+(?:mógł|mógłby|mogła|mogłaby|mogło|mogłoby|mogli|mogliby|mogły|mogłyby)(?![${LETTER}])` +
    `(?!\\s+(?:Pan|Pani|Państwo|pan|pani)(?![${LETTER}]))`,
  'i'
);

/** Fragment pytania, który pyta o domysł — albo `null`. */
export function speculativeAsk(question: string): string | null {
  const m = SPECULATIVE.exec(question ?? '');
  return m ? m[0].trim() : null;
}

function hhmm(minutes: number): string {
  const m = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** Godziny pytania, które podała WYŁĄCZNIE inna osoba (w swoich odpowiedziach), a pytanie nie wymienia jej
 *  w tym samym zdaniu — nazwiskiem albo rolą z akt. Godziny przesłuchiwanego i godziny z akt (opis sprawy,
 *  dowody, okno zgonu) są wolne. Godzina, której nie podał nikt, to osobna kontrola (godzina spoza materiału).
 *  Porównanie co do pory na tarczy zegara („dziewiąta" to 9:00 albo 21:00). */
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
