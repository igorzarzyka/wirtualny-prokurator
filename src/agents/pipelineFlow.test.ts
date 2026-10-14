/** Test przelotu danych przez `runInterrogationPipeline`.
 *
 *  Wynik Parsera trafia do odpowiedzi pipeline'u, a pole przepisywane POLE PO POLU łatwo pominąć —
 *  ginęłoby wtedy po cichu w KAŻDEJ sprawie i przy KAŻDEJ odpowiedzi świadka (przedziały czasowe nie
 *  trafiłyby na oś czasu, nazwy miejsc — do geokodowania). Ten test pilnuje, żeby dane Parsera nie
 *  ginęły po drodze.
 *
 *  Wszystkie wywołania modeli są zamockowane — test jest czysty i nie kosztuje ani grosza.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CaseData, CharacterBrief, Message, ParseResult, SuspectId } from '../types';

const parseResult: ParseResult = {
  extractedEntities: [
    { label: 'Bar Neon', type: 'location', suspectIds: ['S1'], isContradiction: false, polarity: 'exculpatory' },
  ],
  extractedLocations: ['Bar Neon, ul. Różana 11'],
  detectedContradiction: 'Świadek podaje dwie różne godziny wyjścia.',
  contradictionPolarity: 'incriminating',
  evasive: true,
};

vi.mock('./Parser', () => ({ runParser: vi.fn(async () => parseResult) }));
vi.mock('./InsultCheck', () => ({
  checkAnswerRelevance: vi.fn(async () => ({ category: 'serious', reason: '' })),
}));
// Fakty z akt: jedno nagranie — S1 wchodzi do galerii o 21:35.
const kameraFacts = {
  status: 'ok' as const,
  registry: { places: [{ key: 'galeria', name: 'galeria' }], objects: [], scenePlaces: [] },
  facts: [
    {
      id: 'ev:ev-kamera#0',
      origin: { kind: 'evidence' as const, evidenceId: 'ev-kamera' },
      subject: 'S1',
      predicate: 'arrival' as const,
      place: 'galeria',
      time: { from: 21 * 60 + 35, to: 21 * 60 + 35 },
      polarity: 'affirmed' as const,
      quote: 'wejście o 21:35',
    },
  ],
};
// Fakty z akt: domyślnie gotowe (jedno nagranie — S1 wchodzi do galerii o 21:35).
const evidenceFactsNow = vi.fn(() => kameraFacts as any);
vi.mock('./EvidenceFacts', () => ({ evidenceFactsNow: (...args: unknown[]) => evidenceFactsNow(...(args as [])) }));
vi.mock('./Prosecutor', () => ({
  generateProsecutorQuestion: vi.fn(async () => null),
  generateVerificationQuestion: vi.fn(async () => null),
}));

import { resetCrossWitnessCache, runInterrogationPipeline } from './pipeline';

function suspect(id: SuspectId): CharacterBrief {
  return { id, fullName: `Testowy ${id}`, role: 'świadek', color: 'cyan', gender: 'M', publicProfile: '' };
}

function caseData(): CaseData {
  return {
    id: 'c1',
    caseTitle: 'Sprawa testowa',
    caseCode: 'T-1',
    synopsis: '',
    crimeDate: '2026-01-01',
    victim: { fullName: 'Ofiara Testowa', role: 'ofiara', deathTime: '22:00' },
    suspects: [suspect('S1'), suspect('S2')],
    keyEvidence: [],
    szczegolowePerSuspect: {},
    confrontationSequence: [],
    verificationQuestions: [],
    verdictTemplate: '',
    timelineConfig: { startHour: 19, endHour: 24, displayDate: '01.01.2026' },
  };
}

function prosecutorMsg(suspectId: SuspectId, i: number): Message {
  return { id: `p${i}`, sender: 'prosecutor', text: 'pytanie', timestamp: new Date(), suspectId };
}

describe('runInterrogationPipeline — przelot wyniku Parsera', () => {
  beforeEach(() => resetCrossWitnessCache());

  it('przekazuje miejsca; sprzeczności NIE bierze od Parsera', async () => {
    const messages = [prosecutorMsg('S1', 1)];
    const res = await runInterrogationPipeline(messages, { suspectId: 'S1', text: 'Byłem w barze od 19:30 do 23:30.' }, caseData());

    expect(res.extractedLocations).toEqual(parseResult.extractedLocations);
    expect(res.detectedContradiction).toBeNull();
  });

  it('tura NIE czeka na ekstrakcję faktów z akt — gdy ich jeszcze nie ma, pytanie pada bez nich', async () => {
    // Fakty dowodów nie mogą blokować pierwszej odpowiedzi: jedno duże wywołanie (cały katalog
    // dowodów) przed Parserem zatrzymałoby przesłuchanie na minuty.
    evidenceFactsNow.mockReturnValueOnce({ registry: { places: [], objects: [], scenePlaces: [] }, facts: [], status: 'unavailable' });
    const res = await runInterrogationPipeline([prosecutorMsg('S1', 1)], { suspectId: 'S1', text: 'Rozumiem.' }, caseData());
    expect(res.nextQuestion.length).toBeGreaterThan(0);
  });

  it('sprzeczność tej odpowiedzi z dowodem ustala silnik z faktów — z notą i ustaleniem tury', async () => {
    const text = 'Od 20:30 byłem w domu.';
    const answer: Message = { id: 'a1', sender: 'suspect', text, timestamp: new Date(), suspectId: 'S1' };
    const claim = {
      id: 't:a1#0',
      origin: { kind: 'testimony', messageId: 'a1', speakerId: 'S1', seq: 1 },
      subject: 'S1',
      predicate: 'presence',
      place: 'dom:S1',
      time: { from: 20 * 60 + 30 },
      polarity: 'affirmed',
      quote: 'Od 20:30 byłem w domu',
    } as const;
    const { runParser } = await import('./Parser');
    vi.mocked(runParser).mockResolvedValueOnce({ ...parseResult, claims: [claim as any] });

    const res = await runInterrogationPipeline([prosecutorMsg('S1', 1), answer], { suspectId: 'S1', text }, caseData());

    expect(res.turnFindings?.lies).toEqual([expect.objectContaining({ statement: 'Od 20:30 byłem w domu', evidenceId: 'ev-kamera' })]);
    expect(res.detectedContradiction).toContain('Od 20:30 byłem w domu');
    expect(res.contradictionPolarity).toBe('incriminating');
  });

  it('przekazuje flagę odpowiedzi wymijającej — bez niej prokurator nie ma czego dopytać', async () => {
    const messages = [prosecutorMsg('S1', 1)];
    const res = await runInterrogationPipeline(messages, { suspectId: 'S1', text: 'O różnych sprawach.' }, caseData());
    expect(res.evasiveAnswer).toBe(true);
  });

  it('przekazuje polaryzację encji — od niej zależy kolor węzła na grafie', async () => {
    const messages = [prosecutorMsg('S1', 1)];
    const res = await runInterrogationPipeline(messages, { suspectId: 'S1', text: 'Byłem w barze.' }, caseData());
    expect(res.extractedEntities[0].polarity).toBe('exculpatory');
  });

  it('bez nowej odpowiedzi świadka nie zmyśla żadnych danych Parsera', async () => {
    const res = await runInterrogationPipeline([], null, caseData());
    expect(res.extractedEntities).toEqual([]);
    expect(res.detectedContradiction).toBeNull();
    expect(res.extractedLocations ?? []).toEqual([]);
  });
});
