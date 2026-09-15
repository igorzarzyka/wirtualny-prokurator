/** Reguły Parsera, które nie mogą zależeć od dobrej woli modelu. Wywołanie modelu nie jest tu
 *  potrzebne — testujemy normalizację jego odpowiedzi. */

import { describe, expect, it } from 'vitest';
import type { CaseData } from '../types';
import { normalizeParseResult } from './Parser';

const caseData = {
  keyEvidence: [],
  suspects: [],
  knownLocations: {},
  victim: { fullName: 'Cezary Grabowski', role: 'ojciec', deathTime: '22:00' },
} as unknown as CaseData;
const answer = 'Nie planowałem tego. Uderzyłem go statuetką, to wymknęło się spod kontroli.';
/** Odpowiedź bez przyznania do samego ataku — tylko element poboczny. */
const coverUp = 'Zabrałem laptopa i gotówkę z szuflady, żeby wyglądało na włamanie.';

function entity(overrides: Record<string, unknown>) {
  return { label: 'Zabójstwo ojca', type: 'event', suspectIds: ['S1'], isContradiction: false, ...overrides };
}

const ctx = (answerText: string) => ({ answerText, suspectId: 'S1', caseData });

describe('normalizeParseResult — przyznanie się', () => {
  it('przyjmuje przyznanie z cytatem, który naprawdę padł — z zakresem „czyn"', () => {
    const r = normalizeParseResult(
      { admission: { quote: 'Uderzyłem go statuetką', scope: 'czyn', label: 'Uderzenie ofiary statuetką' } },
      ctx(answer)
    );
    expect(r.admissions).toEqual([{ quote: 'Uderzyłem go statuetką', scope: 'act', label: 'Uderzenie ofiary statuetką' }]);
  });

  it('odrzuca cytat, którego w odpowiedzi nie ma, i przyznanie bez cytatu', () => {
    expect(normalizeParseResult({ admission: { quote: 'Przyznaję się do zabójstwa z premedytacją' } }, ctx(coverUp)).admissions).toBeUndefined();
    expect(normalizeParseResult({ extractedEntities: [entity({ admission: true })] }, ctx(coverUp)).admissions).toBeUndefined();
  });

  it('przyznanie do czynu jest wykrywane także wtedy, gdy model go nie oznaczył', () => {
    const r = normalizeParseResult({}, ctx(answer));
    expect(r.admissions?.[0].scope).toBe('act');
    expect(r.admissions?.[0].quote).toContain('Uderzyłem go statuetką');
  });

  it('czyn ma pierwszeństwo przed elementem, oba zostają — a encje przejęte przez węzły przyznania znikają', () => {
    const text = 'Zabrałem laptopa i gotówkę z szuflady. Wcześniej chwyciłem tę statuetkę i... to było jedno uderzenie.';
    const r = normalizeParseResult(
      {
        extractedEntities: [
          entity({ label: 'Zabranie laptopa i gotówki', admission: true, admissionQuote: 'Zabrałem laptopa i gotówkę z szuflady' }),
          entity({ label: 'Uderzenie ofiary' }),
        ],
      },
      ctx(text)
    );
    expect(r.admissions?.map((a) => [a.scope, a.label])).toEqual([
      ['act', 'Uderzenie ofiary'],
      ['element', 'Zabranie laptopa i gotówki'],
    ]);
    expect(r.extractedEntities).toHaveLength(0);
  });

  it('samo zacieranie śladów to element, nie czyn', () => {
    const r = normalizeParseResult({ admission: { quote: 'Zabrałem laptopa i gotówkę z szuflady' } }, ctx(coverUp));
    expect(r.admissions?.[0].scope).toBe('element');
  });

  it('przyznanie do czegoś niezwiązanego z czynem (romans) NIE jest przyznaniem', () => {
    const text = 'Tak, to prawda. Byliśmy razem, w sensie... mieliśmy romans.';
    const r = normalizeParseResult(
      { admission: { quote: 'Byliśmy razem, w sensie... mieliśmy romans', scope: 'element', label: 'Romans z ofiarą' } },
      ctx(text)
    );
    expect(r.admissions).toBeUndefined();
  });

  it('deklaracja „czyn" bez słów o przemocy schodzi do elementu', () => {
    const text = 'Zrobiłem to, żeby wyglądało to na włamanie.';
    const r = normalizeParseResult({ admission: { quote: 'Zrobiłem to, żeby wyglądało to na włamanie', scope: 'czyn' } }, ctx(text));
    expect(r.admissions?.[0].scope).toBe('element');
  });
});

describe('normalizeParseResult — motyw i odwołanie wersji', () => {
  const rich = 'Wyśmiał mnie przy wszystkich, kiedy mówiłem o udziałach w firmie. Tak, wysłałem ten e-mail.';

  it('motyw tylko z cytatem, który padł', () => {
    expect(normalizeParseResult({ motive: { quote: 'Wyśmiał mnie przy wszystkich, kiedy mówiłem o udziałach' } }, ctx(rich)).motive).toEqual({
      quote: 'Wyśmiał mnie przy wszystkich, kiedy mówiłem o udziałach',
    });
    expect(normalizeParseResult({ motive: { quote: 'Chodziło o spadek po matce' } }, ctx(rich)).motive).toBeUndefined();
  });

  it('cytat o UKRYWANIU czynu nie jest motywem — wyjaśnia zacieranie śladów, nie powód zbrodni', () => {
    // W raporcie przy motywie „spór o sukcesję" stało „Żeby nikt nie pomyślał, że to ja".
    const text = 'Zabrałem laptopa i gotówkę, żeby nikt nie pomyślał, że to ja.';
    expect(normalizeParseResult({ motive: { quote: 'żeby nikt nie pomyślał, że to ja' } }, ctx(text)).motive).toBeUndefined();
  });

  it('odwołanie wersji od modelu — z wcześniejszym twierdzeniem', () => {
    const r = normalizeParseResult(
      { retraction: { quote: 'Tak, wysłałem ten e-mail', earlierClaim: 'nie kontaktował się z ofiarą' } },
      ctx(rich)
    );
    expect(r.retraction).toEqual({ quote: 'Tak, wysłałem ten e-mail', earlierClaim: 'nie kontaktował się z ofiarą' });
  });

  it('jawne „skłamałam" jest odwołaniem wersji także bez modelu', () => {
    expect(normalizeParseResult({}, ctx('Dobrze, skłamałam. Łączył nas romans.')).retraction?.quote).toBe('Dobrze, skłamałam.');
  });
});

describe('normalizeParseResult — odpowiedź wymijająca', () => {
  const question = 'Pani Sońska, o czym dokładnie rozmawiała Pani z pokrzywdzonym?';

  it('przyjmuje flagę modelu, gdy pytanie żądało konkretu, a odpowiedź go nie ma', () => {
    const r = normalizeParseResult({ evasive: true }, { answerText: 'O różnych sprawach firmowych.', suspectId: 'S1', caseData, lastQuestion: question });
    expect(r.evasive).toBe(true);
  });

  it('odrzuca flagę, gdy odpowiedź zawiera konkret', () => {
    const r = normalizeParseResult({ evasive: true }, { answerText: 'O przelewie na 40 tysięcy dla firmy Delta.', suspectId: 'S1', caseData, lastQuestion: question });
    expect(r.evasive).toBe(false);
  });
});

describe('normalizeParseResult — odporność na śmieci od modelu', () => {
  it('nieznany wydźwięk spada do neutral, a pusta odpowiedź daje puste listy', () => {
    const r = normalizeParseResult({ extractedEntities: [entity({ polarity: 'bardzo zły' })] }, { answerText: 'x', suspectId: 'S1', caseData });
    expect(r.extractedEntities[0].polarity).toBe('neutral');
    const empty = normalizeParseResult(null, { answerText: 'x', suspectId: 'S1', caseData });
    expect(empty.extractedEntities).toEqual([]);
    expect(empty.detectedContradiction).toBeNull();
  });
});
