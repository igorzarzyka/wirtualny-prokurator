import { describe, expect, it } from 'vitest';
import type { CaseData } from '../../../src/types';
import { confrontableEvidence, crimeSceneEvidence } from '../../../src/lib/caseAccess';

type Evidence = CaseData['keyEvidence'][number];

function evidence(id: string, overrides: Partial<Evidence> = {}): Evidence {
  return {
    id,
    label: id,
    type: 'evidence',
    description: '',
    suspectIds: [],
    ...overrides,
  };
}

function caseWith(keyEvidence: Evidence[]): CaseData {
  return {
    id: 'c1',
    caseTitle: 'Sprawa testowa',
    caseCode: 'T-1',
    synopsis: '',
    crimeDate: '2026-01-01',
    victim: { fullName: 'Ofiara', role: 'ofiara', deathTime: '22:00' },
    suspects: [],
    keyEvidence,
    szczegolowePerSuspect: {},
    confrontationSequence: [],
    verificationQuestions: [],
    verdictTemplate: '',
    timelineConfig: { startHour: 19, endHour: 24, displayDate: '01.01.2026' },
  };
}

describe('crimeSceneEvidence', () => {
  it('zwraca wyłącznie dowód z zadeklarowanym kind: scene', () => {
    const data = caseWith([evidence('ev-a'), evidence('ev-b', { kind: 'scene' })]);
    expect(crimeSceneEvidence(data)?.id).toBe('ev-b');
  });

  it('BRAK deklaracji = brak miejsca zbrodni — żadnego zgadywania po pierwszym dowodzie', () => {
    // Sprawa z formularza nie ma `kind`, dopóki autor go nie ustawi.
    const data = caseWith([
      evidence('ev-a', { location: { lat: 50, lng: 20, address: 'gdziekolwiek' } }),
      evidence('ev-b'),
    ]);
    expect(crimeSceneEvidence(data)).toBeUndefined();
  });

  it('etykieta ze słowem "ofiary" NIE czyni dowodu miejscem zbrodni', () => {
    const data = caseWith([evidence('ev-1', { label: 'Telefon ofiary' })]);
    expect(crimeSceneEvidence(data)).toBeUndefined();
  });
});

describe('confrontableEvidence', () => {
  it('wyklucza wyłącznie dowody scene', () => {
    const data = caseWith([
      evidence('ev-a'),
      evidence('ev-scene', { kind: 'scene' }),
      evidence('ev-c', { kind: 'exhibit' }),
    ]);
    expect(confrontableEvidence(data).map((e) => e.id)).toEqual(['ev-a', 'ev-c']);
  });

  it('zachowuje dowód, którego etykieta zawiera "ofiar" — to zwykły materiał', () => {
    // Nazwa z „ofiar” nie decyduje o roli dowodu.
    const data = caseWith([
      evidence('ev-1', { label: 'Telefon ofiary' }),
      evidence('ev-2', { label: 'Rana ofiary' }),
      evidence('ev-3', { label: 'Akt ofiarowania' }),
    ]);
    expect(confrontableEvidence(data)).toHaveLength(3);
  });

  it('zachowuje dowód bez przypisanej osoby — brak przypisania to nie powód do skasowania', () => {
    const data = caseWith([evidence('ev-1', { suspectIds: [] })]);
    expect(confrontableEvidence(data).map((e) => e.id)).toEqual(['ev-1']);
  });

  it('nie wywraca się na sprawie bez tablicy dowodów', () => {
    const data = caseWith([]);
    delete (data as Partial<CaseData>).keyEvidence;
    expect(confrontableEvidence(data)).toEqual([]);
  });
});
