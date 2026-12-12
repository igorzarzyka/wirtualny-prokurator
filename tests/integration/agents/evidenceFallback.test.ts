/** Porcja akt bez poprawnego JSON-a: odczyt po jednym dowodzie. */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CaseData } from '../../../src/types';

const callLLMJson = vi.fn();
vi.mock('../../../src/agents/llmClient', () => ({
  MODEL_REASONING: 'test-70b',
  MODEL_FAST: 'test-8b',
  callLLMJson: (...args: unknown[]) => callLLMJson(...args),
}));

import { ensureEvidenceFacts } from '../../../src/agents/EvidenceFacts';

const evidence = [
  {
    id: 'ev1',
    label: 'Rachunek z kawiarni',
    description: 'Adam Pierwszy płaci rachunek w kawiarni o 20:10.',
    time: '20:10',
  },
  { id: 'ev2', label: 'Bilet z kina', description: 'Bogdan Drugi wchodzi do kina o 20:30.', time: '20:30' },
  {
    id: 'ev3',
    label: 'Nagranie z bramy',
    description: 'Kamera bramy galerii rejestruje ofiarę o 21:05.',
    time: '21:05',
  },
];

const caseData = {
  id: 'porcje',
  caseTitle: 'porcje',
  caseCode: 'P',
  synopsis: '',
  crimeDate: '',
  victim: { fullName: 'Jan Ofiara', role: '', deathTime: '21:00–23:00' },
  suspects: [
    { id: 'S1', fullName: 'Adam Pierwszy', gender: 'M' },
    { id: 'S2', fullName: 'Bogdan Drugi', gender: 'M' },
  ],
  keyEvidence: evidence.map((e) => ({ type: 'evidence', suspectIds: [], ...e })),
  timelineConfig: { startHour: 18, endHour: 2, displayDate: '' },
} as unknown as CaseData;

const registry = {
  places: [
    { key: 'kawiarnia', name: 'kawiarnia' },
    { key: 'kino', name: 'kino' },
    { key: 'galeria', name: 'galeria' },
  ],
  objects: [],
  scenePlace: 'galeria',
};

/** Fakt z opisu jednego dowodu. */
function factOf(id: string) {
  const e = evidence.find((x) => x.id === id)!;
  const subject = id === 'ev1' ? 'S1' : id === 'ev2' ? 'S2' : 'victim';
  const place = id === 'ev1' ? 'kawiarnia' : id === 'ev2' ? 'kino' : 'galeria';
  return {
    evidenceId: id,
    subject,
    predicate: 'presence',
    place,
    at: e.time,
    polarity: 'affirmed',
    quote: e.description,
  };
}

describe('ensureEvidenceFacts — porcja akt, której nie da się odczytać', () => {
  beforeEach(() => callLLMJson.mockReset());

  it('nieudana porcja jest czytana po jednym dowodzie, a odczyt akt jest pełny', async () => {
    callLLMJson.mockImplementation(async (system: string, user: string) => {
      if (String(system).includes('rejestr miejsc i przedmiotów')) return registry;
      const ids = evidence.map((e) => e.id).filter((id) => String(user).includes(`  ${id}:`));
      if (ids.length > 1) throw new Error('urwany JSON');
      return { facts: ids.map(factOf) };
    });
    const result = await ensureEvidenceFacts(caseData);
    expect(result.status).toBe('ok');
    const read = new Set(result.facts.map((f) => (f.origin.kind === 'evidence' ? f.origin.evidenceId : '')));
    expect([...read].sort()).toEqual(['ev1', 'ev2', 'ev3']);
  });
});
