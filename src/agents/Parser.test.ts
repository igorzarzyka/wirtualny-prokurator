/** Reguły Parsera, które nie mogą zależeć od dobrej woli modelu. Wywołanie modelu nie jest tu
 *  potrzebne — testujemy normalizację jego odpowiedzi. */

import { describe, expect, it } from 'vitest';
import type { CaseData } from '../types';
import { normalizeParseResult } from './Parser';

const caseData = { keyEvidence: [], suspects: [], knownLocations: {} } as unknown as CaseData;
const answer = 'Nie planowałem tego. Uderzyłem go statuetką, to wymknęło się spod kontroli.';

function entity(overrides: Record<string, unknown>) {
  return { label: 'Zabójstwo ojca', type: 'event', suspectIds: ['S1'], isContradiction: false, ...overrides };
}

describe('normalizeParseResult — przyznanie się', () => {
  it('przyjmuje przyznanie z cytatem, który naprawdę padł w odpowiedzi', () => {
    const r = normalizeParseResult(
      { extractedEntities: [entity({ admission: true, admissionQuote: 'Uderzyłem go statuetką' })] },
      { answerText: answer, suspectId: 'S1', caseData }
    );
    expect(r.extractedEntities[0].admission).toBe(true);
    expect(r.extractedEntities[0].polarity).toBe('incriminating');
  });

  it('odrzuca przyznanie z cytatem, którego w odpowiedzi nie ma', () => {
    const r = normalizeParseResult(
      { extractedEntities: [entity({ admission: true, admissionQuote: 'Przyznaję się do zabójstwa z premedytacją' })] },
      { answerText: answer, suspectId: 'S1', caseData }
    );
    expect(r.extractedEntities[0].admission).toBeUndefined();
  });

  it('odrzuca przyznanie bez cytatu', () => {
    const r = normalizeParseResult({ extractedEntities: [entity({ admission: true })] }, { answerText: answer, suspectId: 'S1', caseData });
    expect(r.extractedEntities[0].admission).toBeUndefined();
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
