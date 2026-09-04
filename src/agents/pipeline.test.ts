import { describe, expect, it } from 'vitest';
import type { CaseData, CharacterBrief, Message, SuspectId } from '../types';
import {
  alreadyConfrontedEvidence,
  countProsecutorQuestionsTo,
  effectiveConfrontationSequence,
  lastProsecutorTargetId,
  pickProsecutorAction,
} from './pipeline';

function suspect(id: SuspectId, overrides: Partial<CharacterBrief> = {}): CharacterBrief {
  return {
    id,
    fullName: `Testowy ${id}`,
    role: 'świadek',
    color: 'cyan',
    gender: 'M',
    publicProfile: '',
    ...overrides,
  };
}

function baseCaseData(overrides: Partial<CaseData> = {}): CaseData {
  return {
    caseTitle: 'Sprawa testowa',
    caseCode: 'T-1',
    synopsis: '',
    crimeDate: '2026-01-01',
    victim: { fullName: 'Ofiara Testowa', role: 'ofiara', deathTime: '22:00' },
    suspects: [suspect('S1'), suspect('S2')],
    keyEvidence: [],
    initialLinks: [],
    szczegolowePerSuspect: {},
    confrontationSequence: [],
    verificationQuestions: [],
    verdictTemplate: '',
    timelineConfig: { startHour: 19, endHour: 24, displayDate: '2026-01-01' },
    ...overrides,
  };
}

let msgCounter = 0;
function prosecutorMsg(suspectId: SuspectId, overrides: Partial<Message> = {}): Message {
  msgCounter++;
  return {
    id: `m${msgCounter}`,
    sender: 'prosecutor',
    text: '',
    timestamp: new Date(),
    suspectId,
    ...overrides,
  };
}

/** Generuje sekwencję pytań prokuratora przechodzącą przez fazy 1-3 (pouczenie, swobodna
 *  wypowiedź, pytania szczegółowe) dla podanych podejrzanych, w tej samej kolejności "runda
 *  po rundzie", w jakiej faktycznie generuje je pickProsecutorAction. */
function phase123Messages(suspectIds: SuspectId[]): Message[] {
  const msgs: Message[] = [];
  for (let round = 0; round < 3; round++) {
    for (const id of suspectIds) msgs.push(prosecutorMsg(id));
  }
  return msgs;
}

describe('pickProsecutorAction — sekwencja faz', () => {
  it('pierwsze wywołanie zawsze zaczyna od pouczenia pierwszego podejrzanego', () => {
    const caseData = baseCaseData();
    const action = pickProsecutorAction([], caseData);
    expect(action.phase).toBe('pouczenie');
    expect(action.targetSuspectId).toBe('S1');
  });

  it('po pouczeniu S1 przechodzi do pouczenia S2, nie do swobodnej wypowiedzi S1', () => {
    const caseData = baseCaseData();
    const messages = [prosecutorMsg('S1')];
    const action = pickProsecutorAction(messages, caseData);
    expect(action.phase).toBe('pouczenie');
    expect(action.targetSuspectId).toBe('S2');
  });

  it('po pouczeniu obu przechodzi do swobodnej wypowiedzi, zaczynając od S1', () => {
    const caseData = baseCaseData();
    const messages = [prosecutorMsg('S1'), prosecutorMsg('S2')];
    const action = pickProsecutorAction(messages, caseData);
    expect(action.phase).toBe('swobodna_wypowiedz');
    expect(action.targetSuspectId).toBe('S1');
  });

  it('po fazach 1-3 dla wszystkich przechodzi do konfrontacji lub werdyktu (brak dowodów → werdykt)', () => {
    const caseData = baseCaseData();
    const messages = phase123Messages(['S1', 'S2']);
    const action = pickProsecutorAction(messages, caseData);
    // Brak keyEvidence w tej sprawie testowej → nic do konfrontacji → od razu werdykt.
    expect(action.phase).toBe('werdykt');
  });

  it('werdykt kieruje do ostatnio przepytywanej osoby, bez znajomości "kto jest sprawcą" z góry', () => {
    const caseData = baseCaseData();
    const messages = phase123Messages(['S1', 'S2']);
    const action = pickProsecutorAction(messages, caseData);
    expect(action.targetSuspectId).toBe(lastProsecutorTargetId(messages));
  });
});

describe('pickProsecutorAction — konfrontacja i przeplatanie weryfikacją', () => {
  it('konfrontuje po kolei kolejne dowody nieskonfrontowanego świadka', () => {
    const caseData = baseCaseData({
      suspects: [suspect('S1'), suspect('S2')],
      keyEvidence: [
        { id: 'ev-1', label: 'Dowód pierwszy', type: 'evidence', description: '', suspectIds: ['S1'] },
        { id: 'ev-2', label: 'Dowód drugi', type: 'evidence', description: '', suspectIds: ['S2'] },
      ],
    });
    const messages = phase123Messages(['S1', 'S2']);
    const first = pickProsecutorAction(messages, caseData);
    expect(first.phase).toBe('konfrontacja');
    expect(first.citedEvidenceId).toBe('ev-1');
    expect(first.targetSuspectId).toBe('S1');

    messages.push(prosecutorMsg('S1', { citedEvidenceId: 'ev-1' }));
    const second = pickProsecutorAction(messages, caseData);
    expect(second.citedEvidenceId).toBe('ev-2');
    expect(second.targetSuspectId).toBe('S2');
  });

  it('po 2 kolejnych konfrontacjach z tą samą osobą wstawia dynamiczne pytanie weryfikacyjne do kogoś innego, gdy zostały jeszcze dowody', () => {
    const caseData = baseCaseData({
      suspects: [suspect('S1'), suspect('S2'), suspect('S3')],
      keyEvidence: [
        { id: 'ev-1', label: 'Dowód 1', type: 'evidence', description: '', suspectIds: ['S1'] },
        { id: 'ev-2', label: 'Dowód 2', type: 'evidence', description: '', suspectIds: ['S1'] },
        { id: 'ev-3', label: 'Dowód 3', type: 'evidence', description: '', suspectIds: ['S1'] },
      ],
      verificationQuestions: [], // brak skryptu → dynamiczna weryfikacja
    });
    const messages = phase123Messages(['S1', 'S2', 'S3']);
    messages.push(prosecutorMsg('S1', { citedEvidenceId: 'ev-1' }));
    messages.push(prosecutorMsg('S1', { citedEvidenceId: 'ev-2' }));

    const action = pickProsecutorAction(messages, caseData);
    expect(action.dynamicVerification).toBe(true);
    expect(action.targetSuspectId).not.toBe('S1');
    expect(action.verificationIdx).toBe(1000);
  });

  it('nie wstawia weryfikacji, gdy nie ma już dowodów do skonfrontowania (od razu werdykt)', () => {
    const caseData = baseCaseData({
      suspects: [suspect('S1'), suspect('S2')],
      keyEvidence: [
        { id: 'ev-1', label: 'Dowód 1', type: 'evidence', description: '', suspectIds: ['S1'] },
        { id: 'ev-2', label: 'Dowód 2', type: 'evidence', description: '', suspectIds: ['S1'] },
      ],
    });
    const messages = phase123Messages(['S1', 'S2']);
    messages.push(prosecutorMsg('S1', { citedEvidenceId: 'ev-1' }));
    messages.push(prosecutorMsg('S1', { citedEvidenceId: 'ev-2' }));

    const action = pickProsecutorAction(messages, caseData);
    expect(action.phase).toBe('werdykt');
  });
});

describe('effectiveConfrontationSequence', () => {
  it('skryptowa sekwencja ma pierwszeństwo, gdy jest zdefiniowana', () => {
    const caseData = baseCaseData({ confrontationSequence: ['ev-x', 'ev-y'] });
    expect(effectiveConfrontationSequence(caseData)).toEqual(['ev-x', 'ev-y']);
  });

  it('bez skryptu: dowody "szerokie" (wielu podejrzanych) idą przed "wąskimi" (jeden podejrzany)', () => {
    const caseData = baseCaseData({
      keyEvidence: [
        { id: 'ev-narrow-1', label: 'Odcisk palca', type: 'evidence', description: '', suspectIds: ['S1'] },
        { id: 'ev-broad-1', label: 'Wspólne alibi', type: 'evidence', description: '', suspectIds: ['S1', 'S2'] },
        { id: 'ev-narrow-2', label: 'Bilet', type: 'evidence', description: '', suspectIds: ['S2'] },
      ],
    });
    expect(effectiveConfrontationSequence(caseData)).toEqual(['ev-broad-1', 'ev-narrow-1', 'ev-narrow-2']);
  });

  it('wyklucza dowody dotyczące ofiary', () => {
    const caseData = baseCaseData({
      keyEvidence: [
        { id: 'ev-ofiara', label: 'Rana ofiary', type: 'evidence', description: '', suspectIds: ['S1'] },
        { id: 'ev-1', label: 'Rana ofiary widoczna na zdjęciu', type: 'evidence', description: '', suspectIds: ['S1'] },
        { id: 'ev-2', label: 'Odcisk palca', type: 'evidence', description: '', suspectIds: ['S1'] },
      ],
    });
    expect(effectiveConfrontationSequence(caseData)).toEqual(['ev-2']);
  });

  it('pomija dowody bez przypisanego podejrzanego', () => {
    const caseData = baseCaseData({
      keyEvidence: [{ id: 'ev-1', label: 'Dowód ogólny', type: 'evidence', description: '', suspectIds: [] }],
    });
    expect(effectiveConfrontationSequence(caseData)).toEqual([]);
  });
});

describe('lastProsecutorTargetId', () => {
  it('zwraca ostatniego adresata pytania prokuratora', () => {
    const messages = [prosecutorMsg('S1'), prosecutorMsg('S2')];
    expect(lastProsecutorTargetId(messages)).toBe('S2');
  });

  it('pomija napomnienia (isAdmonition)', () => {
    const messages = [prosecutorMsg('S1'), prosecutorMsg('S2', { isAdmonition: true })];
    expect(lastProsecutorTargetId(messages)).toBe('S1');
  });

  it('zwraca undefined, gdy nie było jeszcze żadnego pytania', () => {
    expect(lastProsecutorTargetId([])).toBeUndefined();
  });
});

describe('countProsecutorQuestionsTo', () => {
  it('liczy tylko pytania do danego podejrzanego, pomijając napomnienia', () => {
    const messages = [
      prosecutorMsg('S1'),
      prosecutorMsg('S1', { isAdmonition: true }),
      prosecutorMsg('S1'),
      prosecutorMsg('S2'),
    ];
    expect(countProsecutorQuestionsTo(messages, 'S1')).toBe(2);
    expect(countProsecutorQuestionsTo(messages, 'S2')).toBe(1);
  });
});

describe('alreadyConfrontedEvidence', () => {
  it('śledzi dowody po polu citedEvidenceId, pomijając napomnienia', () => {
    const messages = [
      prosecutorMsg('S1', { citedEvidenceId: 'ev-1' }),
      prosecutorMsg('S1', { citedEvidenceId: 'ev-2', isAdmonition: true }),
      prosecutorMsg('S2', { citedEvidenceId: 'ev-3' }),
    ];
    const used = alreadyConfrontedEvidence(messages);
    expect(used.has('ev-1')).toBe(true);
    expect(used.has('ev-2')).toBe(false);
    expect(used.has('ev-3')).toBe(true);
  });
});
