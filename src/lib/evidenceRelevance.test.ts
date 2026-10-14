/** Istotność dowodu dla zarzutu decyduje, czy kłamstwo trafia do raportu jako „istotne dla zarzutu",
 *  czy jako poboczne. Reguła musi działać dla dowolnej sprawy, a przy niepewności milczeć. */

import { describe, expect, it } from 'vitest';
import type { CaseData } from '../types';
import { deathWindowMinutes } from './evidenceRelevance';

type Evidence = CaseData['keyEvidence'][number];

function caseData(deathTime = '22:30–23:30', evidence: Evidence[] = []): CaseData {
  return {
    id: 'c',
    caseTitle: 't',
    caseCode: 'T',
    synopsis: '',
    crimeDate: '2026-01-01',
    victim: { fullName: 'Jan Ofiara', role: 'prezes', deathTime },
    suspects: [],
    keyEvidence: evidence,
    szczegolowePerSuspect: {},
    confrontationSequence: [],
    verificationQuestions: [],
    verdictTemplate: '',
    timelineConfig: { startHour: 18, endHour: 24, displayDate: '' },
  } as unknown as CaseData;
}

describe('deathWindowMinutes — okno zgonu jest polem tekstowym, nie godziną', () => {
  it('czyta zakres z półpauzą i ze zwykłym myślnikiem', () => {
    expect(deathWindowMinutes(caseData('22:30–23:30'))).toEqual({ from: 1350, to: 1410 });
    expect(deathWindowMinutes(caseData('21:00-23:00'))).toEqual({ from: 1260, to: 1380 });
  });

  it('pojedyncza godzina daje okno zerowej długości', () => {
    expect(deathWindowMinutes(caseData('21:00'))).toEqual({ from: 1260, to: 1260 });
  });

  it('godzina w tekście opisowym nadal jest odczytana', () => {
    expect(deathWindowMinutes(caseData('około 22:15, wg opinii biegłego'))).toEqual({ from: 1335, to: 1335 });
  });

  it('bez żadnej godziny zwraca null — nie zgadujemy', () => {
    expect(deathWindowMinutes(caseData('późnym wieczorem'))).toBeNull();
  });
});


