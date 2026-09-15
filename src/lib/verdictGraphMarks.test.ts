/** Kolor dowodu w grafie po werdykcie wynika z reguły, a nie z oceny modelu w jednej turze.
 *  Czerwony — dowód obalił twierdzenie; zielony — dowód okazany osobie oczyszczonej, który jej
 *  wersji nie obalił. Reguła jest ta sama dla każdej sprawy. */

import { describe, expect, it } from 'vitest';
import type { CaseData, Message, TestimonyNode, VerdictReasoning } from '../types';
import { nodeRole } from './nodeRole';
import { exculpatoryFor } from './suspectAssessment';
import { applyVerdictNodeMarks, evidenceNamedIn, verdictNodeMarks, withVerdictLinks } from './verdictGraphMarks';

function caseData(): CaseData {
  return {
    id: 'c',
    caseTitle: 't',
    caseCode: 'T',
    synopsis: '',
    crimeDate: '2026-06-06',
    victim: { fullName: 'Jan Ofiara', role: 'właściciel', deathTime: '21:30–22:30' },
    suspects: [
      { id: 'S1', fullName: 'Wiktor Sowa', role: 'wspólnik', color: 'rose', gender: 'M', publicProfile: '' },
      { id: 'S2', fullName: 'Marek Duda', role: 'sąsiad', color: 'emerald', gender: 'M', publicProfile: '' },
    ],
    keyEvidence: [
      { id: 'ev-miejsce', label: 'Miejsce znalezienia ciała', kind: 'scene', type: 'location', description: '', suspectIds: [] },
      { id: 'ev-kamera', label: 'Nagranie z kamery przy wejściu', type: 'evidence', description: 'Wejście o 21:35.', suspectIds: ['S1'] },
      { id: 'ev-glosy', label: 'Głosy kłótni dobiegające z zaplecza', type: 'event', description: 'Ok. 21:45.', suspectIds: ['S1'] },
      { id: 'ev-kasa', label: 'Wydruk z kasy kawiarni', type: 'evidence', description: 'Ostatni klient o 21:58.', suspectIds: ['S2'] },
    ],
    szczegolowePerSuspect: {},
    confrontationSequence: [],
    verificationQuestions: [],
    verdictTemplate: '',
    timelineConfig: { startHour: 19, endHour: 1, displayDate: '06.06.2026' },
  } as unknown as CaseData;
}

const cite = (suspectId: string, citedEvidenceId: string): Message => ({
  id: `q-${citedEvidenceId}`,
  sender: 'prosecutor',
  text: 'pytanie',
  timestamp: new Date(),
  suspectId,
  citedEvidenceId,
});

const messages = [cite('S1', 'ev-kamera'), cite('S1', 'ev-glosy'), cite('S2', 'ev-kasa'), cite('S1', 'ev-miejsce')];

function reasoning(overrides: Partial<VerdictReasoning> = {}): VerdictReasoning {
  return {
    charge: 'Art. 148 §1 KK',
    accusedId: 'S1',
    accusedName: 'Wiktor Sowa',
    justification: '',
    motive: null,
    establishedFacts: [],
    detectedLies: [
      {
        suspectId: 'S1',
        statement: 'Nie byłem wtedy w galerii.',
        evidenceContradicting: 'Nagranie z kamery przy wejściu i głosy kłótni z zaplecza przeczą tej wersji.',
        evidenceId: 'ev-kamera',
        relevance: 'charge',
      },
    ],
    crossWitnessSupport: [],
    perSuspect: [
      { suspectId: 'S1', standing: 'accused', summary: '' },
      { suspectId: 'S2', standing: 'cleared', summary: 'Alibi potwierdzone.' },
    ],
    logicalChain: [],
    legalBasis: [],
    ...overrides,
  };
}

const node = (overrides: Partial<TestimonyNode> & { id: string }): TestimonyNode => ({
  label: overrides.id,
  type: 'evidence',
  suspects: [],
  status: 'confirmed',
  ...overrides,
});

describe('evidenceNamedIn', () => {
  it('rozpoznaje dowód wymieniony z nazwy, a nie dowód z jednym przypadkowym słowem wspólnym', () => {
    const text = 'Nagranie z kamery przy wejściu i głosy kłótni z zaplecza przeczą tej wersji.';
    expect(evidenceNamedIn(text, caseData()).sort()).toEqual(['ev-glosy', 'ev-kamera']);
  });
});

describe('verdictNodeMarks — czerwony', () => {
  it('dowód wymieniony z nazwy w opisie kłamstwa jest obalający, nawet gdy model dał mu zielony', () => {
    // „Głosy kłótni" zostawały zielone, bo oznaczany był tylko jeden dowód na kłamstwo (`evidenceId`).
    const nodes = [node({ id: 'ev-glosy', polarity: 'exculpatory' }), node({ id: 'ev-kamera' })];
    const marks = verdictNodeMarks({ caseData: caseData(), messages, nodes, crossWitness: [], reasoning: reasoning() });
    expect(marks.refutes.get('ev-glosy')).toEqual(['S1']);
    expect(marks.refutes.get('ev-kamera')).toEqual(['S1']);
    const next = applyVerdictNodeMarks(nodes, marks, caseData());
    expect(nodeRole(next.find((n) => n.id === 'ev-glosy')!, caseData())).toBe('contradiction');
    // Karta osoby nie wymieni dowodu obalającego jako oczyszczającego.
    expect(exculpatoryFor(next, 'S1').map((n) => n.id)).not.toContain('ev-glosy');
  });
});

describe('verdictNodeMarks — zielony', () => {
  it('dowód okazany osobie oczyszczonej, który jej wersji nie obalił, potwierdza jej wersję', () => {
    // „Wydruk z kasy" był szary, a analogiczny „Rachunek za dostawę" zielony — zależnie od tury modelu.
    const nodes = [node({ id: 'ev-kasa' })];
    const marks = verdictNodeMarks({ caseData: caseData(), messages, nodes, crossWitness: [], reasoning: reasoning() });
    expect(marks.supports.get('ev-kasa')).toBe('S2');
    const next = applyVerdictNodeMarks(nodes, marks, caseData());
    expect(nodeRole(next.find((n) => n.id === 'ev-kasa')!, caseData())).toBe('supporting');
    expect(withVerdictLinks([], marks)).toContainEqual({ source: 'S2', target: 'ev-kasa', type: 'supports' });
  });

  it('dowód, który obalił twierdzenie osoby, nigdy nie jest zielony — nawet u osoby oczyszczonej', () => {
    const lie = { suspectId: 'S2' as const, statement: 'Wyszedłem wcześniej.', evidenceContradicting: '', evidenceId: 'ev-kasa', relevance: 'side' as const };
    const marks = verdictNodeMarks({
      caseData: caseData(),
      messages,
      nodes: [node({ id: 'ev-kasa' })],
      crossWitness: [],
      reasoning: reasoning({ detectedLies: [lie] }),
    });
    expect(marks.supports.has('ev-kasa')).toBe(false);
  });

  it('dowody osoby wskazanej i miejsce znalezienia ciała nie są zielone', () => {
    const marks = verdictNodeMarks({ caseData: caseData(), messages, nodes: [], crossWitness: [], reasoning: reasoning() });
    expect(marks.supports.has('ev-kamera')).toBe(false);
    expect(marks.supports.has('ev-miejsce')).toBe(false);
  });

  it('bez zmian zwraca tę samą tablicę — efekt po werdykcie nie przerysowuje grafu w kółko', () => {
    const nodes = [node({ id: 'ev-kasa', polarity: 'exculpatory', outcomeBy: ['S2'] })];
    const marks = { refutes: new Map<string, string[]>(), supports: new Map([['ev-kasa', 'S2']]) };
    expect(applyVerdictNodeMarks(nodes, marks, caseData())).toBe(nodes);
  });
});
