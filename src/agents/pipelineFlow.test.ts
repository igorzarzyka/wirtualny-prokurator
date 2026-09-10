/** Test przelotu danych przez `runInterrogationPipeline`.
 *
 *  Powód istnienia: wynik Parsera przepisywany był do odpowiedzi pipeline'u POLE PO POLU, więc
 *  każde nowe pole trzeba było pamiętać dopisać w drugim miejscu. Trzy z nich nie zostały
 *  dopisane i ginęły po cichu w KAŻDEJ sprawie i przy KAŻDEJ odpowiedzi świadka:
 *  przedziały czasowe (najpilniej pilnowane pole promptu Parsera — nie miały jak trafić na oś
 *  czasu), nazwy miejsc (nie miały jak trafić do geokodowania) i wydźwięk sprzeczności
 *  (nie miał jak pokolorować grafu). Ten test blokuje ten sposób gubienia danych na stałe.
 *
 *  Wszystkie wywołania modeli są zamockowane — test jest czysty i nie kosztuje ani grosza.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CaseData, CharacterBrief, Message, ParseResult, SuspectId } from '../types';

const parseResult: ParseResult = {
  extractedEntities: [
    { label: 'Bar Neon', type: 'location', suspectIds: ['S1'], isContradiction: false, polarity: 'exculpatory' },
  ],
  extractedTimeRanges: [
    { id: 'r1', startTime: '19:30', endTime: '23:30', label: 'Pobyt w barze', color: 'cyan' },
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
vi.mock('./CrossWitnessAnalyzer', () => ({ analyzeCrossWitness: vi.fn(async () => []) }));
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

  it('przekazuje przedziały czasowe, miejsca i wydźwięk sprzeczności do wyniku', async () => {
    const messages = [prosecutorMsg('S1', 1)];
    const res = await runInterrogationPipeline(messages, { suspectId: 'S1', text: 'Byłem w barze od 19:30 do 23:30.' }, caseData());

    expect(res.extractedTimeRanges).toEqual(parseResult.extractedTimeRanges);
    expect(res.extractedLocations).toEqual(parseResult.extractedLocations);
    expect(res.contradictionPolarity).toBe('incriminating');
    expect(res.detectedContradiction).toBe(parseResult.detectedContradiction);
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
    expect(res.extractedTimeRanges ?? []).toEqual([]);
    expect(res.extractedLocations ?? []).toEqual([]);
  });
});
