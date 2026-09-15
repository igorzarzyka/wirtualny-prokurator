import { describe, expect, it } from 'vitest';
import type { CrossWitnessContradiction, TestimonyNode } from '../types';
import { refutation, statementsMatch } from './timelineCredibility';

const alibi = { label: 'Pobyt w domu', description: 'Byłem w domu od 20:00 do 23:00, oglądałem telewizję.', witnesses: ['S1'] };

describe('refutation — obalone twierdzenia w chronologii', () => {
  it('twierdzenie obalone w werdykcie jest oznaczone jako obalone, z powodem', () => {
    const r = refutation(alibi, {
      lies: [{ suspectId: 'S1', statement: 'Byłem w domu od 20:00.', evidenceContradicting: 'Log karty: wejście do biura 21:14', evidenceId: 'ev-1' }],
    });
    expect(r).toEqual({ kind: 'refuted', reason: 'obalone: Log karty: wejście do biura 21:14' });
  });

  it('kłamstwo innej osoby nie obala wpisu tego świadka', () => {
    const r = refutation(alibi, {
      lies: [{ suspectId: 'S2', statement: 'Byłem w domu od 20:00.', evidenceContradicting: 'x', evidenceId: '' }],
    });
    expect(r).toBeNull();
  });

  it('obciążająca sprzeczność tej osoby obala pasujący wpis', () => {
    const node: TestimonyNode = { id: 'n', label: 'Wyjście z biura', type: 'event', suspects: ['S1'], status: 'contradiction', outcomeBy: ['S1'] };
    const r = refutation({ label: 'Wyjście z biura', witnesses: ['S1'] }, { nodes: [node] });
    expect(r?.kind).toBe('refuted');
  });

  it('rozbieżność ze świadkiem to „sporne", nie „obalone"', () => {
    const cw: CrossWitnessContradiction = {
      id: 'c',
      topic: 'godzina powrotu do domu',
      statementA: { suspectId: 'S1', text: 'Byłem w domu od 20:00' },
      statementB: { suspectId: 'S2', text: 'Widziałam go w biurze o 21:00' },
      severity: 'high',
      reasoning: '',
    };
    expect(refutation(alibi, { crossWitness: [cw] })?.kind).toBe('disputed');
  });

  it('wpis z akt (godzina dowodu) nigdy nie jest obalony', () => {
    const r = refutation({ ...alibi, source: 'evidence' }, {
      lies: [{ suspectId: 'S1', statement: 'Byłem w domu od 20:00.', evidenceContradicting: 'x', evidenceId: '' }],
    });
    expect(r).toBeNull();
  });
});

describe('statementsMatch', () => {
  it('pojedyncze wspólne słowo ogólne nie wystarcza', () => {
    expect(statementsMatch('Byłem wieczorem w pracy', 'Wieczorem byłem w kinie')).toBe(false);
  });
});
