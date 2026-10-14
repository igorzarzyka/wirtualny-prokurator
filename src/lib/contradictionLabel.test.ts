/** Wiersz rozbieżności nazywa SPORNĄ KWESTIĘ. Nazwisko osoby, która nie składała wyjaśnień,
 *  sugerowało trzecie, nieistniejące źródło sprzeczności. */

import { describe, expect, it } from 'vitest';
import type { CaseData, CrossWitnessContradiction } from '../types';
import { contradictionLabel } from './contradictionLabel';

function caseData(): CaseData {
  return {
    id: 'c',
    caseTitle: 'Sprawa galerii',
    caseCode: 'T-1',
    synopsis: '',
    crimeDate: '2026-06-06',
    victim: { fullName: 'Henryk Zduniak', role: 'właściciel', deathTime: '21:00' },
    suspects: [
      { id: 'S1', fullName: 'Wiktor Sowa', role: 'wspólnik', color: 'rose', gender: 'M', publicProfile: '' },
      { id: 'S2', fullName: 'Marek Duda', role: 'sąsiad', color: 'cyan', gender: 'M', publicProfile: '' },
    ],
    keyEvidence: [],
    szczegolowePerSuspect: {},
    confrontationSequence: [],
    verificationQuestions: [],
    verdictTemplate: '',
    timelineConfig: { startHour: 19, endHour: 24, displayDate: '06.06.2026' },
  } as unknown as CaseData;
}

const conflict = (overrides: Partial<CrossWitnessContradiction> = {}): CrossWitnessContradiction => ({
  id: 'x1',
  topic: '',
  subject: '',
  statementA: { suspectId: 'S1', text: 'Wyszedł o 21:00.' },
  statementB: { suspectId: 'S2', text: 'Był z nami do 23:00.' },
  severity: 'high',
  reasoning: '',
  ...overrides,
});

describe('contradictionLabel', () => {
  it('opis tematu zostaje etykietą', () => {
    expect(contradictionLabel(conflict({ topic: 'Godzina wyjścia z biura', subject: 'Henryk Zduniak' }), caseData())).toBe(
      'Godzina wyjścia z biura'
    );
  });

  it('samo nazwisko osoby, która nie zeznawała, nie jest etykietą wiersza', () => {
    const label = contradictionLabel(conflict({ topic: 'Henryk Zduniak', subject: 'Henryk Zduniak' }), caseData());
    expect(label).toBe('Rozbieżność dotycząca: Henryk Zduniak');
  });

  it('nazwisko strony sporu zostaje — ta osoba rzeczywiście zeznawała', () => {
    const label = contradictionLabel(conflict({ topic: 'Wiktor Sowa', subject: 'Wiktor Sowa' }), caseData());
    expect(label).toBe('Wiktor Sowa');
  });

  it('gdy temat jest pusty, etykietą jest opisowy przedmiot sporu', () => {
    expect(contradictionLabel(conflict({ topic: '', subject: 'godzina wyjścia' }), caseData())).toBe('godzina wyjścia');
  });

  it('bez tematu i bez przedmiotu zostaje neutralny opis', () => {
    expect(contradictionLabel(conflict(), caseData())).toBe('Rozbieżność w zeznaniach');
  });
});
