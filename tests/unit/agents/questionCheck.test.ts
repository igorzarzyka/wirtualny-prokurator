/** Drugie sprawdzenie pytania: forma na „ty” i powtórzone pytanie. Bez kandydata model nie jest pytany. */

import { describe, expect, it } from 'vitest';
import type { Message } from '../../../src/types';
import { certainImperatives, checkFormalRegister, imperativeCandidates } from '../../../src/lib/politeness';
import { repeatCandidates, secondLook, type QuestionCheckResult } from '../../../src/agents/QuestionCheck';

const msg = (id: string, sender: 'prosecutor' | 'suspect', text: string, suspectId: string) =>
  ({ id, sender, text, suspectId, timestamp: new Date(0) }) as unknown as Message;

const messages = [
  msg('q1', 'prosecutor', 'Panie Kowalski, czy widział Pan kogoś w okolicy galerii po godzinie 19:12?', 'S1'),
  msg('a1', 'suspect', 'Nie, po 19:12 już mnie tam nie było.', 'S1'),
  msg('q2', 'prosecutor', 'Panie Kowalski, o czym rozmawiał Pan w restauracji z kontrahentem?', 'S1'),
  msg('a2', 'suspect', 'O dostawach stali.', 'S1'),
  msg('q3', 'prosecutor', 'Panie Kowalski, czy widział Pan Annę Nowak w okolicy galerii?', 'S1'),
];
const sameAgain = 'Panie Kowalski, czy ktokolwiek był w okolicy galerii po Pana wyjeździe o 19:12?';

describe('imperativeCandidates — kandydaci na tryb rozkazujący', () => {
  it('rozkaźnik przed „się / sobie / mi" na początku zdania albo członu', () => {
    expect(imperativeCandidates('Panie Kowalski, odnieś się do dowodu z kamery.')).toEqual(['odnieś się']);
    expect(imperativeCandidates('Zastanów się dobrze. Przypomnij sobie, o której to było.')).toEqual([
      'Zastanów się',
      'Przypomnij sobie',
    ]);
    expect(imperativeCandidates('Panie Kowalski, opisz mi ten wieczór.')).toEqual(['opisz mi']);
  });

  it('forma grzecznościowa, bezokolicznik, 3. osoba i słowa funkcyjne nie są kandydatami', () => {
    expect(imperativeCandidates('Panie Kowalski, proszę się odnieść do dowodu.')).toEqual([]);
    expect(imperativeCandidates('Panie Kowalski, w aktach znajduje się dowód: nagranie.')).toEqual([]);
    expect(imperativeCandidates('Czy już się Pan z nim widział? Jak się to stało?')).toEqual([]);
    expect(imperativeCandidates('Pani Nowak, dzisiaj się okazało, że rachunek się zgadza.')).toEqual([]);
  });
});

describe('repeatCandidates — podobne pytania, na które osoba już odpowiedziała', () => {
  it('wspólna godzina albo dwa wspólne rdzenie — kandydat; pytania bez odpowiedzi i o czym innym — nie', () => {
    expect(repeatCandidates(sameAgain, messages, 'S1', ['Jan Kowalski'])).toEqual([
      { question: messages[0].text, answer: messages[1].text },
    ]);
  });

  it('imię i nazwisko osoby ani zwrot grzecznościowy nie czynią pytań podobnymi', () => {
    expect(
      repeatCandidates('Panie Kowalski, jak długo zna Pan Jana Kowalskiego?', messages, 'S1', ['Jan Kowalski'])
    ).toEqual([]);
  });
});

describe('secondLook — rozstrzyga drugie odczytanie', () => {
  const reader = (result: QuestionCheckResult, calls: { n: number }) => async () => {
    calls.n++;
    return result;
  };

  it('bez kandydatów nie ma wywołania modelu', async () => {
    const calls = { n: 0 };
    const r = await secondLook(
      'Panie Kowalski, o której wyszedł Pan z domu?',
      { messages: [], targetId: 'S1', names: [], checkRepeat: true },
      reader({ informal: null, repeatOf: null }, calls)
    );
    expect(r).toBeNull();
    expect(calls.n).toBe(0);
  });

  it('to samo pytanie innymi słowami — zwraca treść pytania, które powtarza', async () => {
    const calls = { n: 0 };
    const r = await secondLook(
      sameAgain,
      { messages, targetId: 'S1', names: ['Jan Kowalski'], checkRepeat: true },
      reader({ informal: null, repeatOf: 0 }, calls)
    );
    expect(r).toEqual({ repeat: messages[0].text });
  });

  it('wątek narzucony przez maszynę stanów nie jest sprawdzany pod kątem powtórzenia', async () => {
    const calls = { n: 0 };
    const r = await secondLook(
      sameAgain,
      { messages, targetId: 'S1', names: ['Jan Kowalski'], checkRepeat: false },
      reader({ informal: null, repeatOf: 0 }, calls)
    );
    expect(r).toBeNull();
    expect(calls.n).toBe(0);
  });

  it('forma na „ty" potwierdzona odczytem — z fragmentem do ostrzeżenia', async () => {
    const calls = { n: 0 };
    const r = await secondLook(
      'Panie Kowalski, odnieś się do nagrania z kamery.',
      { messages: [], targetId: 'S1', names: [], checkRepeat: false },
      reader({ informal: true, repeatOf: null }, calls)
    );
    expect(r).toEqual({ informal: ['odnieś się'] });
  });
});

describe('rozkaźnik pewny — bez drugiego odczytania', () => {
  it('rozkaźnik tuż po zwrocie albo dwa rozkaźniki w pytaniu to forma na „ty" — odrzucana od razu', () => {
    const q = 'Panie Kowalski, odnieś się do dowodu z billingu i powiedz, co było przedmiotem rozmowy.';
    expect(certainImperatives(q)).toEqual(['odnieś się', 'i powiedz, co']);
    expect(checkFormalRegister(q)).toMatchObject({ ok: false, reason: 'informal' });
    expect(certainImperatives('Panie Kowalski, wyjaśnij, dlaczego Pan wyszedł.')).toEqual(['wyjaśnij, dlaczego']);
  });

  it('forma grzecznościowa i pojedynczy kandydat w środku pytania nie są rozstrzygane kodem', () => {
    expect(
      checkFormalRegister('Panie Kowalski, proszę się odnieść do dowodu i powiedzieć, co było przedmiotem rozmowy.').ok
    ).toBe(true);
    expect(
      certainImperatives('Panie Kowalski, dowód wskazuje, że klucz się znalazł w Pana biurze — jak to wyjaśnić?')
    ).toEqual([]);
  });
});
