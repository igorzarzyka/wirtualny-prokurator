import { describe, expect, it } from 'vitest';
import type { CaseData, Message, SuspectId } from '../../../src/types';
import { computeEvidenceCoverage } from '../../../src/lib/evidenceCoverage';

type Evidence = CaseData['keyEvidence'][number];

function ev(partial: Partial<Evidence> & Pick<Evidence, 'id' | 'label'>): Evidence {
  return { type: 'evidence', description: '', suspectIds: [], ...partial };
}

function caseWith(evidence: Evidence[], overrides: Partial<CaseData> = {}): CaseData {
  return {
    id: 'test-case',
    caseTitle: 'Sprawa testowa',
    caseCode: 'T-1',
    synopsis: '',
    crimeDate: '2026-01-01',
    victim: { fullName: 'Ofiara Testowa', role: 'ofiara', deathTime: '22:00' },
    suspects: [],
    keyEvidence: evidence,
    szczegolowePerSuspect: {},
    confrontationSequence: [],
    verificationQuestions: [],
    verdictTemplate: '',
    timelineConfig: { startHour: 19, endHour: 24, displayDate: '2026-01-01' },
    ...overrides,
  } as CaseData;
}

let msgCounter = 0;
function cite(suspectId: SuspectId, citedEvidenceId: string, overrides: Partial<Message> = {}): Message {
  msgCounter++;
  return {
    id: `m${msgCounter}`,
    sender: 'prosecutor',
    text: '',
    timestamp: new Date(),
    suspectId,
    citedEvidenceId,
    ...overrides,
  };
}

describe('computeEvidenceCoverage — mianownik i strata materiału', () => {
  it('częściowo skonfrontowana sprawa rozpada się na confronted i skipped', () => {
    const c = caseWith([
      ev({ id: 'ev-1', label: 'Nóż' }),
      ev({ id: 'ev-2', label: 'Nagranie z monitoringu' }),
      ev({ id: 'ev-3', label: 'Bilingi' }),
    ]);
    const coverage = computeEvidenceCoverage(c, [cite('S1', 'ev-2')]);
    expect(coverage.planned).toHaveLength(3);
    expect(coverage.confronted).toEqual(['ev-2']);
    expect(coverage.skipped).toEqual(['ev-1', 'ev-3']);
    expect(coverage.extraCited).toEqual([]);
  });

  it('bez ani jednego cytowania cały materiał jest zgłoszony jako pominięty', () => {
    const c = caseWith([ev({ id: 'ev-1', label: 'Nóż' }), ev({ id: 'ev-2', label: 'Bilingi' })]);
    const coverage = computeEvidenceCoverage(c, []);
    expect(coverage.confronted).toEqual([]);
    expect(coverage.skipped).toEqual(['ev-1', 'ev-2']);
  });

  it('dowód sceny NIGDY nie wchodzi do planu — nawet gdy autor wpisał go do sekwencji', () => {
    const c = caseWith(
      [ev({ id: 'ev-scene', label: 'Biuro na 4. piętrze', kind: 'scene' }), ev({ id: 'ev-1', label: 'Nóż' })],
      { confrontationSequence: ['ev-scene', 'ev-1'] }
    );
    const coverage = computeEvidenceCoverage(c, []);
    expect(coverage.planned).toEqual(['ev-1']);
    expect(coverage.skipped).not.toContain('ev-scene');
    expect(coverage.sceneEvidence).toEqual(['ev-scene']);
  });

  it('dowód sceny nie wchodzi do planu również w sprawie z formularza (pusta sekwencja)', () => {
    const c = caseWith([
      ev({ id: 'ev-scene', label: 'Parking', kind: 'scene' }),
      ev({ id: 'ev-1', label: 'Nóż', suspectIds: ['S1'] }),
    ]);
    const coverage = computeEvidenceCoverage(c, []);
    expect(coverage.planned).toEqual(['ev-1']);
  });

  it('dowód z "ofiara" w etykiecie ZOSTAJE w planie — to była przyczyna gubienia materiału', () => {
    const c = caseWith([
      ev({ id: 'ev-1', label: 'Telefon ofiary' }),
      ev({ id: 'ev-2', label: 'Rana ofiary na zdjęciu' }),
      ev({ id: 'ev-3', label: 'Nóż' }),
    ]);
    const coverage = computeEvidenceCoverage(c, []);
    expect(coverage.planned).toEqual(expect.arrayContaining(['ev-1', 'ev-2']));
    expect(coverage.planned).toHaveLength(3);
  });

  it('dowód zacytowany spoza planu ląduje w extraCited, nie w confronted', () => {
    const c = caseWith([ev({ id: 'ev-scene', label: 'Parking', kind: 'scene' }), ev({ id: 'ev-1', label: 'Nóż' })]);
    const coverage = computeEvidenceCoverage(c, [cite('S1', 'ev-scene'), cite('S1', 'ev-1')]);
    expect(coverage.confronted).toEqual(['ev-1']);
    expect(coverage.extraCited).toEqual(['ev-scene']);
  });

  it('zdublowany wpis w sekwencji autora nie podbija mianownika', () => {
    const c = caseWith([ev({ id: 'ev-1', label: 'Nóż' }), ev({ id: 'ev-2', label: 'Bilingi' })], {
      confrontationSequence: ['ev-1', 'ev-1', 'ev-2'],
    });
    const coverage = computeEvidenceCoverage(c, [cite('S1', 'ev-1')]);
    expect(coverage.planned).toEqual(['ev-1', 'ev-2']);
    expect(coverage.confronted).toEqual(['ev-1']);
    expect(coverage.skipped).toEqual(['ev-2']);
  });

  it('id z sekwencji bez odpowiadającego dowodu nie generuje fałszywej straty', () => {
    const c = caseWith([ev({ id: 'ev-1', label: 'Nóż' })], { confrontationSequence: ['ev-usuniety', 'ev-1'] });
    const coverage = computeEvidenceCoverage(c, []);
    expect(coverage.planned).toEqual(['ev-1']);
    expect(coverage.skipped).toEqual(['ev-1']);
  });

  it('cytowanie liczy się tylko z pytania prokuratora, nie z wypowiedzi świadka', () => {
    const c = caseWith([ev({ id: 'ev-1', label: 'Nóż' })]);
    const coverage = computeEvidenceCoverage(c, [cite('S1', 'ev-1', { sender: 'suspect' })]);
    expect(coverage.confronted).toEqual([]);
    expect(coverage.skipped).toEqual(['ev-1']);
  });

  it('sprawa bez żadnego dowodu daje puste listy, a nie wyjątek', () => {
    const coverage = computeEvidenceCoverage(caseWith([]), []);
    expect(coverage).toEqual({ planned: [], confronted: [], skipped: [], extraCited: [], sceneEvidence: [] });
  });
});
