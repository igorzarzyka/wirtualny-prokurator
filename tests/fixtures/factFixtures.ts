/** Dane pomocnicze do testów silnika faktów (nieużywane w aplikacji). */

import type { CaseData } from '../../src/types';
import type { CaseRegistry, Fact } from '../../src/lib/facts';

export const REGISTRY: CaseRegistry = {
  places: [
    { key: 'galeria', name: 'galeria' },
    { key: 'sala', name: 'sala główna', within: 'galeria' },
    { key: 'magazyn', name: 'magazyn', within: 'galeria' },
    { key: 'restauracja', name: 'restauracja' },
    { key: 'kawiarnia', name: 'kawiarnia' },
  ],
  objects: [
    { key: 'klucz', name: 'klucz do magazynu' },
    { key: 'laptop', name: 'laptop ofiary', role: 'victim_property' },
    { key: 'statuetka', name: 'statuetka', role: 'weapon' },
  ],
  scenePlaces: ['galeria'],
};

export function testCase(deathTime = '21:00–23:00'): CaseData {
  return {
    id: 'c',
    caseTitle: 't',
    caseCode: 'T',
    synopsis: '',
    crimeDate: '2026-01-01',
    victim: { fullName: 'Jan Ofiara', role: 'prezes', deathTime },
    suspects: [
      { id: 'S1', fullName: 'Adam Pierwszy' },
      { id: 'S2', fullName: 'Bogdan Drugi' },
      { id: 'S3', fullName: 'Cezary Trzeci' },
      { id: 'S4', fullName: 'Dorota Czwarta' },
    ],
    keyEvidence: [],
    szczegolowePerSuspect: {},
    confrontationSequence: [],
    verificationQuestions: [],
    verdictTemplate: '',
    timelineConfig: { startHour: 18, endHour: 2, displayDate: '' },
  } as unknown as CaseData;
}

/** „21:35" → minuty od północy. */
export const t = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
export const at = (hhmm: string) => ({ from: t(hhmm), to: t(hhmm) });
export const between = (a?: string, b?: string) => ({
  ...(a ? { from: t(a) } : {}),
  ...(b ? { to: t(b) } : {}),
});

let counter = 0;
export function claim(speaker: 'S1' | 'S2' | 'S3' | 'S4', f: Partial<Fact>, seq = 1, messageId = `m${seq}`): Fact {
  counter++;
  return {
    id: `c${String(counter).padStart(3, '0')}`,
    origin: { kind: 'testimony', messageId, speakerId: speaker, seq },
    subject: speaker,
    predicate: 'presence',
    polarity: 'affirmed',
    quote: `cytat ${counter}`,
    ...f,
  } as Fact;
}

export function evid(evidenceId: string, f: Partial<Fact>): Fact {
  counter++;
  return {
    id: `e${String(counter).padStart(3, '0')}`,
    origin: { kind: 'evidence', evidenceId },
    subject: 'S1',
    predicate: 'presence',
    polarity: 'affirmed',
    quote: `opis ${counter}`,
    ...f,
  } as Fact;
}
