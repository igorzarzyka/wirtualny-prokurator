import { describe, expect, it } from 'vitest';
import type { VerdictReasoning } from '../../../src/types';
import { verdictHeadline } from '../../../src/lib/verdictHeadline';

function reasoning(overrides: Partial<VerdictReasoning> = {}): VerdictReasoning {
  return {
    charge: 'Art. 148 §1 KK — Zabójstwo',
    accusedId: 'S2',
    accusedName: 'Kamil Grabowski',
    justification: 'Uzasadnienie.',
    motive: null,
    establishedFacts: [{ fact: 'FAKT-ZE-SRODKA', sourceEvidenceIds: [] }],
    detectedLies: [],
    crossWitnessSupport: [],
    perSuspect: [],
    logicalChain: [],
    legalBasis: [],
    ...overrides,
  };
}

describe('verdictHeadline', () => {
  it('przy wskazaniu sprawcy podaje osobę i kwalifikację', () => {
    const text = verdictHeadline(reasoning());
    expect(text).toContain('Kamil Grabowski');
    expect(text).toContain('Art. 148 §1 KK');
  });

  it('przy braku wskazania mówi to wprost i nie wymienia nikogo', () => {
    const text = verdictHeadline(reasoning({ accusedId: null, accusedName: '' }));
    expect(text).toContain('nie znalazł podstaw');
    expect(text).not.toContain('Kamil Grabowski');
  });

  it('awaria analizy nie udaje decyzji merytorycznej', () => {
    expect(verdictHeadline(null)).toContain('przyczyn technicznych');
    expect(verdictHeadline(reasoning({ accusedId: null, decisionSource: 'technical' }))).toContain(
      'przyczyn technicznych'
    );
  });

  it('wskazanie z reguły przyznania mówi o swojej podstawie', () => {
    const text = verdictHeadline(reasoning({ decisionSource: 'admission_rule' }));
    expect(text).toContain('Kamil Grabowski');
    expect(text).toContain('przyznanie się do czynu');
  });

  it('nie wkleja listy ustaleń — uzasadnienie ma w raporcie własną sekcję', () => {
    expect(verdictHeadline(reasoning())).not.toContain('FAKT-ZE-SRODKA');
  });
});

describe('kwalifikacja zastępcza nie łamie zdania', () => {
  it('komunikat stanu nie trafia do nawiasu po nazwisku', () => {
    // Komunikat stanu nie trafia do nawiasu.
    const text = verdictHeadline(
      reasoning({
        accusedId: 'S1',
        accusedName: 'Wiktor Sowa',
        charge: 'Brak rozstrzygnięcia — odpowiedź modelu była niekompletna.',
      })
    );
    expect(text).not.toContain('Brak rozstrzygnięcia');
    expect(text).toContain('Kwalifikacja czynu pozostaje do ustalenia.');
  });

  it('prawdziwa kwalifikacja zostaje w nawiasie', () => {
    const text = verdictHeadline(reasoning({ accusedId: 'S1', accusedName: 'Wiktor Sowa', charge: 'Art. 148 §1 KK' }));
    expect(text).toContain('(Art. 148 §1 KK)');
  });
});
