import { EMPTY_FINDINGS, type EngineAdmission, type EngineLie, type Findings } from '../../../src/lib/findings';
import { describe, expect, it } from 'vitest';
import type { CaseData, CharacterBrief, CrossWitnessContradiction, Message, SuspectId } from '../../../src/types';
import {
  MAX_FOLLOW_UPS_PER_SUSPECT,
  alreadyConfrontedEvidence,
  countAnswersFrom,
  countProsecutorQuestionsTo,
  ensureEvidencePresented,
  evasiveFallback,
  evidenceAboutTarget,
  freshCrack,
  needsAdmonition,
  effectiveConfrontationSequence,
  lastProsecutorTargetId,
  openThreads,
  pickProsecutorAction,
  suspectLink,
} from '../../../src/agents/pipeline';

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
    id: 'test-case',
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

/** Pytania faz 1–3 w kolejności, w jakiej generuje je pickProsecutorAction. */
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
    // Brak dowodów → od razu werdykt.
    expect(action.phase).toBe('werdykt');
  });

  it('werdykt kieruje do ostatnio przepytywanej osoby, bez znajomości "kto jest sprawcą" z góry', () => {
    const caseData = baseCaseData();
    const messages = phase123Messages(['S1', 'S2']);
    const action = pickProsecutorAction(messages, caseData);
    expect(action.targetSuspectId).toBe(lastProsecutorTargetId(messages));
  });
});

function suspectMsg(suspectId: SuspectId, text: string, id?: string): Message {
  msgCounter++;
  return { id: id ?? `s${msgCounter}`, sender: 'suspect', text, timestamp: new Date(), suspectId };
}

/** Sprawa z dowodem i związkiem S1–S2. */
function rotationCase(): CaseData {
  return baseCaseData({
    suspects: [suspect('S1'), suspect('S2'), suspect('S3')],
    keyEvidence: [
      { id: 'ev-1', label: 'Dowód 1', type: 'evidence', description: '', suspectIds: ['S1'] },
      {
        id: 'ev-2',
        label: 'Nagranie z kamery przy wejściu',
        type: 'evidence',
        description: 'Wejście do biura o 21:35.',
        suspectIds: ['S1'],
      },
      { id: 'ev-3', label: 'Wspólne spotkanie', type: 'evidence', description: '', suspectIds: ['S1', 'S2'] },
    ],
    verificationQuestions: [],
  });
}

/** Ustalenie silnika: odpowiedź S1 przeczy nagraniu `ev-2`. */
function freshLie(messageId: string): EngineLie {
  return {
    suspectId: 'S1',
    claimId: `t:${messageId}#0`,
    messageId,
    statement: 'Nie wchodziłem do biura po 21:00',
    evidenceId: 'ev-2',
    basis: 'Wejście do biura o 21:35.',
    basisFactId: 'ev:ev-2#0',
    relevance: 'charge',
    kind: 'evidence',
  };
}

function withLies(...lies: EngineLie[]): Findings {
  return { ...EMPTY_FINDINGS, lies };
}

function withAdmission(messageId: string, quote: string): Findings {
  const admission: EngineAdmission = {
    suspectId: 'S1',
    quote,
    scope: 'element',
    label: 'zabranie portfela',
    factId: `t:${messageId}#0`,
    messageId,
  };
  return { ...EMPTY_FINDINGS, admissions: [admission] };
}

/** Dwie konfrontacje z rzędu u S1; ostatnia odpowiedź to `lastAnswer`. */
function confrontedTwice(lastAnswer: string): Message[] {
  const messages = phase123Messages(['S1', 'S2', 'S3']);
  messages.push(prosecutorMsg('S1', { citedEvidenceId: 'ev-1' }));
  messages.push(suspectMsg('S1', 'Nie mam nic do dodania.'));
  messages.push(prosecutorMsg('S1', { citedEvidenceId: 'ev-2' }));
  messages.push(suspectMsg('S1', lastAnswer, 'ans-2'));
  return messages;
}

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

  it('po 2 kolejnych konfrontacjach z tą samą osobą wstawia weryfikację u osoby, którą coś z nią łączy', () => {
    const caseData = baseCaseData({
      suspects: [suspect('S1'), suspect('S2'), suspect('S3')],
      keyEvidence: [
        { id: 'ev-1', label: 'Dowód 1', type: 'evidence', description: '', suspectIds: ['S1'] },
        { id: 'ev-2', label: 'Dowód 2', type: 'evidence', description: '', suspectIds: ['S1'] },
        // Wspólny dowód S1 i S2 — podstawa weryfikacji.
        { id: 'ev-3', label: 'Wspólne spotkanie', type: 'evidence', description: '', suspectIds: ['S1', 'S2'] },
      ],
      verificationQuestions: [], // brak skryptu → dynamiczna weryfikacja
    });
    const messages = phase123Messages(['S1', 'S2', 'S3']);
    messages.push(prosecutorMsg('S1', { citedEvidenceId: 'ev-1' }));
    messages.push(prosecutorMsg('S1', { citedEvidenceId: 'ev-2' }));

    const action = pickProsecutorAction(messages, caseData);
    expect(action.dynamicVerification).toBe(true);
    expect(action.targetSuspectId).toBe('S2');
    expect(action.linkReason).toContain('Wspólne spotkanie');
    expect(action.verificationIdx).toBe(1000);
  });

  it('rotacja ustępuje treści: świeża sprzeczność daje tej samej osobie jedno dodatkowe pytanie', () => {
    // Sprzeczność w ostatniej odpowiedzi zatrzymuje rotację.
    const caseData = rotationCase();
    const messages = confrontedTwice('Nie wchodziłem do biura po 21:00, żadnego wejścia nie było.');
    const action = pickProsecutorAction(messages, caseData, [], [], withLies(freshLie('ans-2')));
    expect(action.targetSuspectId).toBe('S1');
    expect(action.focusKind).toBe('contradiction');
    expect(action.citedEvidenceId).toBe('ev-2');
  });

  it('zmiana własnej wersji (bez dowodu) też jest pęknięciem — pytanie o rozbieżność do tej samej osoby', () => {
    const caseData = rotationCase();
    const messages = confrontedTwice('Właściwie wyszedłem dopiero o 22:00.');
    const internal: EngineLie = {
      ...freshLie('ans-2'),
      kind: 'internal',
      evidenceId: '',
      statement: 'wyszedłem o 21:00',
      basis: 'wyszedłem dopiero o 22:00',
      basisMessageId: 'ans-2',
      messageId: 'earlier',
    };
    const action = pickProsecutorAction(messages, caseData, [], [], withLies(internal));
    expect(action.targetSuspectId).toBe('S1');
    expect(action.focusKind).toBe('contradiction');
    expect(action.citedEvidenceId).toBeUndefined();
    expect(action.questionText).toContain('wyszedłem dopiero o 22:00');
  });

  it('przyznanie w ostatniej odpowiedzi → pytanie o przebieg do tej samej osoby, zamiast rotacji', () => {
    // Przyznanie wymaga dopytania o przebieg.
    const caseData = rotationCase();
    const messages = confrontedTwice('Tak, zabrałem ten portfel.');
    const action = pickProsecutorAction(messages, caseData, [], [], withAdmission('ans-2', 'zabrałem ten portfel'));
    expect(action.targetSuspectId).toBe('S1');
    expect(action.focusKind).toBe('admission_gap');
    expect(action.focusRef).toBe('ans-2');
    expect(action.questionText).toContain('zabrałem ten portfel');
  });

  it('pęknięcie nie dociska dwa razy tej samej odpowiedzi', () => {
    const messages = confrontedTwice('Nie wchodziłem do biura po 21:00.');
    messages.push(prosecutorMsg('S1', { focusKind: 'contradiction', focusRef: 'ans-2' }));
    messages.push(suspectMsg('S1', 'Nie pamiętam.', 'ans-3'));
    expect(freshCrack(messages, rotationCase(), withLies(freshLie('ans-2')))).toBeNull();
  });

  it('pęknięcie wymaga odpowiedzi osoby jako ostatniej wiadomości', () => {
    const messages = confrontedTwice('Nie wchodziłem do biura po 21:00.');
    messages.push(prosecutorMsg('S2'));
    expect(freshCrack(messages, rotationCase(), withLies(freshLie('ans-2')))).toBeNull();
  });

  it('bez sprzeczności w ostatniej odpowiedzi rotacja działa jak dotąd', () => {
    const caseData = rotationCase();
    const messages = confrontedTwice('Byłem wtedy w domu i nikogo nie widziałem.');
    const action = pickProsecutorAction(messages, caseData);
    expect(action.targetSuspectId).toBe('S2');
    expect(action.dynamicVerification).toBe(true);
  });

  it('dociśnięcie jest DOKŁADNIE jedno — druga sprzeczna odpowiedź z rzędu już rotuje', () => {
    const caseData = rotationCase();
    const denial = 'Nie wchodziłem do biura po 21:00, żadnego wejścia nie było.';
    const messages = confrontedTwice(denial);
    messages.push(prosecutorMsg('S1', { citedEvidenceId: 'ev-2', focusKind: 'contradiction', focusRef: 'ans-2' }));
    messages.push(suspectMsg('S1', denial, 'ans-3'));
    const action = pickProsecutorAction(messages, caseData, [], [], withLies(freshLie('ans-2'), freshLie('ans-3')));
    expect(action.targetSuspectId).not.toBe('S1');
  });

  it('NIE wstawia weryfikacji u osoby, której nic nie łączy z przesłuchiwanym — zbieżność godzin to nie związek', () => {
    const caseData = baseCaseData({
      suspects: [suspect('S1'), suspect('S2'), suspect('S3')],
      keyEvidence: [
        { id: 'ev-1', label: 'Dowód 1', type: 'evidence', description: '', suspectIds: ['S1'] },
        { id: 'ev-2', label: 'Dowód 2', type: 'evidence', description: '', suspectIds: ['S1'] },
        { id: 'ev-3', label: 'Dowód 3', type: 'evidence', description: '', suspectIds: ['S1'] },
      ],
      verificationQuestions: [],
    });
    const messages = phase123Messages(['S1', 'S2', 'S3']);
    messages.push(prosecutorMsg('S1', { citedEvidenceId: 'ev-1' }));
    messages.push(prosecutorMsg('S1', { citedEvidenceId: 'ev-2' }));

    const action = pickProsecutorAction(messages, caseData);
    expect(action.dynamicVerification).toBeUndefined();
    expect(action.citedEvidenceId).toBe('ev-3');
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

  it('dowód z adresatem spoza sprawy nie przepada — dostaje adresata zastępczego', () => {
    const caseData = baseCaseData({
      keyEvidence: [
        {
          id: 'ev-1',
          label: 'Dowód',
          type: 'evidence',
          description: '',
          suspectIds: [],
          confrontation: { targetSuspectId: 'S9' as SuspectId, text: 'proszę się do tego odnieść' },
        },
      ],
    });
    const action = pickProsecutorAction(phase123Messages(['S1', 'S2']), caseData);
    expect(action.phase).toBe('konfrontacja');
    expect(action.citedEvidenceId).toBe('ev-1');
  });
});

describe('effectiveConfrontationSequence', () => {
  const ev = (id: string, suspectIds: SuspectId[] = ['S1']) => ({
    id,
    label: id,
    type: 'evidence' as const,
    description: '',
    suspectIds,
  });

  it('skryptowa sekwencja ustala KOLEJNOŚĆ dowodów, które w aktach istnieją', () => {
    const caseData = baseCaseData({ keyEvidence: [ev('ev-x'), ev('ev-y')], confrontationSequence: ['ev-y', 'ev-x'] });
    expect(effectiveConfrontationSequence(caseData)).toEqual(['ev-y', 'ev-x']);
  });

  it('dowód pominięty w skrypcie trafia na koniec kolejki — skrypt ustala kolejność, nie zakres', () => {
    // Dowód spoza sekwencji też trafia do konfrontacji.
    const caseData = baseCaseData({
      keyEvidence: [ev('ev-w-skrypcie'), ev('ev-pominiety')],
      confrontationSequence: ['ev-w-skrypcie'],
    });
    expect(effectiveConfrontationSequence(caseData)).toEqual(['ev-w-skrypcie', 'ev-pominiety']);
  });

  it('id ze skryptu bez dowodu wypada — wcześniej BLOKOWAŁO całą dalszą konfrontację', () => {
    // Nieistniejące id w sekwencji jest pomijane.
    const caseData = baseCaseData({
      keyEvidence: [ev('ev-realny')],
      confrontationSequence: ['ev-literowka', 'ev-realny'],
    });
    expect(effectiveConfrontationSequence(caseData)).toEqual(['ev-realny']);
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

  it('wyklucza wyłącznie dowód zadeklarowany jako miejsce znalezienia ciała', () => {
    const caseData = baseCaseData({
      keyEvidence: [
        {
          id: 'ev-scene',
          label: 'Biuro przy Mokotowskiej',
          kind: 'scene',
          type: 'event',
          description: '',
          suspectIds: ['S1'],
        },
        { id: 'ev-1', label: 'Odcisk palca', type: 'evidence', description: '', suspectIds: ['S1'] },
      ],
    });
    expect(effectiveConfrontationSequence(caseData)).toEqual(['ev-1']);
  });

  it('NIE gubi dowodów, których nazwa zawiera słowo "ofiara" — to był błąd kasujący materiał', () => {
    // Dowody z „ofiar” w nazwie zostają w konfrontacji.
    const caseData = baseCaseData({
      keyEvidence: [
        { id: 'ev-1', label: 'Telefon ofiary', type: 'evidence', description: '', suspectIds: ['S1'] },
        { id: 'ev-2', label: 'Rana ofiary widoczna na zdjęciu', type: 'evidence', description: '', suspectIds: ['S1'] },
        { id: 'ev-3', label: 'Akt ofiarowania darowizny', type: 'evidence', description: '', suspectIds: ['S1'] },
      ],
    });
    expect(effectiveConfrontationSequence(caseData)).toEqual(['ev-1', 'ev-2', 'ev-3']);
  });

  it('NIE gubi dowodu o identyfikatorze ev-ofiara, gdy nie zadeklarowano go jako miejsce', () => {
    const caseData = baseCaseData({
      keyEvidence: [{ id: 'ev-ofiara', label: 'Cokolwiek', type: 'evidence', description: '', suspectIds: ['S1'] }],
    });
    expect(effectiveConfrontationSequence(caseData)).toEqual(['ev-ofiara']);
  });

  it('dowody bez przypisanego podejrzanego trafiają na KONIEC kolejki, a nie do kosza', () => {
    const caseData = baseCaseData({
      keyEvidence: [
        { id: 'ev-niczyj', label: 'Dowód ogólny', type: 'evidence', description: '', suspectIds: [] },
        { id: 'ev-waski', label: 'Odcisk', type: 'evidence', description: '', suspectIds: ['S1'] },
        { id: 'ev-szeroki', label: 'Wspólne alibi', type: 'evidence', description: '', suspectIds: ['S1', 'S2'] },
      ],
    });
    expect(effectiveConfrontationSequence(caseData)).toEqual(['ev-szeroki', 'ev-waski', 'ev-niczyj']);
  });
});

describe('openThreads — dopytanie po niepełnym przyznaniu', () => {
  it('przyznanie tylko do elementu otwiera wątek o przebieg zdarzenia, z najwyższym priorytetem', () => {
    const messages = phase123Messages(['S1', 'S2']);
    const admissions = [{ suspectId: 'S1', scope: 'element' as const }];
    expect(openThreads(messages, baseCaseData(), [], admissions)[0]).toEqual({
      suspectId: 'S1',
      kind: 'admission_gap',
      ref: 'S1',
    });
    const action = pickProsecutorAction(messages, baseCaseData(), [], admissions);
    expect(action.focusKind).toBe('admission_gap');
    expect(action.targetSuspectId).toBe('S1');
  });

  it('przyznanie do czynu nie otwiera tego wątku — przebieg jest już opisany', () => {
    const threads = openThreads(
      phase123Messages(['S1', 'S2']),
      baseCaseData(),
      [],
      [{ suspectId: 'S1', scope: 'act' }]
    );
    expect(threads.some((t) => t.kind === 'admission_gap')).toBe(false);
  });

  it('wątek zamyka się, gdy prokurator już o przebieg zapytał', () => {
    const messages = [
      ...phase123Messages(['S1', 'S2']),
      prosecutorMsg('S1', { focusKind: 'admission_gap', focusRef: 'S1' }),
    ];
    const threads = openThreads(messages, baseCaseData(), [], [{ suspectId: 'S1', scope: 'element' }]);
    expect(threads.some((t) => t.kind === 'admission_gap')).toBe(false);
  });
});

describe('openThreads i faza doprecyzowania', () => {
  const conflict = (id: string): CrossWitnessContradiction => ({
    id,
    topic: 'Gdzie był S2',
    subject: 'S2',
    statementA: { suspectId: 'S1', text: 'Widziałem go pod biurem' },
    statementB: { suspectId: 'S2', text: 'Byłem w domu' },
    severity: 'high',
    reasoning: 'wykluczają się',
  });

  it('zgłasza nieskonfrontowany dowód jako otwarty wątek', () => {
    const caseData = baseCaseData({
      keyEvidence: [{ id: 'ev-1', label: 'Odcisk', type: 'evidence', description: '', suspectIds: ['S1'] }],
    });
    expect(openThreads([], caseData)).toEqual([{ suspectId: 'S1', kind: 'unconfronted_evidence', ref: 'ev-1' }]);
  });

  it('nie zgłasza dowodu, który już przedstawiono', () => {
    const caseData = baseCaseData({
      keyEvidence: [{ id: 'ev-1', label: 'Odcisk', type: 'evidence', description: '', suspectIds: ['S1'] }],
    });
    const messages = [prosecutorMsg('S1', { citedEvidenceId: 'ev-1' })];
    expect(openThreads(messages, caseData)).toEqual([]);
  });

  it('zgłasza niepodniesioną sprzeczność krzyżową, choćby żaden dowód nie dotyczył tej osoby', () => {
    // Rozbieżność z innym świadkiem otwiera wątek.
    const threads = openThreads([], baseCaseData(), [conflict('x1')]);
    expect(threads).toEqual([{ suspectId: 'S1', kind: 'cross_witness', ref: 'x1' }]);
  });

  it('nie zgłasza sprzeczności już podniesionej z tym świadkiem', () => {
    const messages = [prosecutorMsg('S1', { focusKind: 'cross_witness', focusRef: 'x1' })];
    expect(openThreads(messages, baseCaseData(), [conflict('x1')])).toEqual([]);
  });

  it('po wyczerpaniu dowodów wchodzi w doprecyzowanie zamiast od razu w werdykt', () => {
    const caseData = baseCaseData();
    const messages = phase123Messages(['S1', 'S2']);
    const action = pickProsecutorAction(messages, caseData, [conflict('x1')]);
    expect(action.phase).toBe('doprecyzowanie');
    expect(action.focusRef).toBe('x1');
  });

  it('bez otwartych wątków przechodzi prosto do werdyktu — zero dodatkowych wywołań LLM', () => {
    const messages = phase123Messages(['S1', 'S2']);
    expect(pickProsecutorAction(messages, baseCaseData(), []).phase).toBe('werdykt');
  });

  it('rozbieżność między świadkami jest podjęta przed werdyktem NAWET gdy obie strony wyczerpały limit doprecyzowań', () => {
    // Każda rozbieżność między świadkami pada raz, niezależnie od limitu.
    const caseData = baseCaseData();
    const messages = phase123Messages(['S1', 'S2']);
    for (const id of ['S1', 'S2'] as SuspectId[]) {
      for (let i = 0; i < MAX_FOLLOW_UPS_PER_SUSPECT; i++) {
        messages.push(
          prosecutorMsg(id, { phase: 'doprecyzowanie', focusKind: 'evasive', focusRef: `used-${id}-${i}` })
        );
      }
    }
    const action = pickProsecutorAction(messages, caseData, [conflict('x-new')]);
    expect(action.phase).toBe('doprecyzowanie');
    expect(action.focusKind).toBe('cross_witness');
    messages.push(
      prosecutorMsg(action.targetSuspectId, { phase: 'doprecyzowanie', focusKind: 'cross_witness', focusRef: 'x-new' })
    );
    expect(pickProsecutorAction(messages, caseData, [conflict('x-new')]).phase).toBe('werdykt');
  });

  it('gdy jedna strona rozbieżności wyczerpała limit, pytanie trafia do drugiej', () => {
    const caseData = baseCaseData();
    const messages = phase123Messages(['S1', 'S2']);
    for (let i = 0; i < MAX_FOLLOW_UPS_PER_SUSPECT; i++) {
      messages.push(
        prosecutorMsg('S1', { phase: 'doprecyzowanie', focusKind: 'cross_witness', focusRef: `used-${i}` })
      );
    }
    const action = pickProsecutorAction(messages, caseData, [conflict('x-new')]);
    expect(action.phase).toBe('doprecyzowanie');
    expect(action.targetSuspectId).toBe('S2');
  });

  it('pytania szczegółowe i konfrontacje z oznaczonym wątkiem NIE zużywają limitu doprecyzowań', () => {
    // Limit liczy tylko pytania fazy doprecyzowania.
    const caseData = baseCaseData();
    const messages = phase123Messages(['S1', 'S2']).map((m) => ({
      ...m,
      focusKind: 'vague_detail' as const,
      focusRef: `${m.suspectId}-vague`,
    }));
    const action = pickProsecutorAction(messages, caseData, [conflict('x1')]);
    expect(action.phase).toBe('doprecyzowanie');
  });

  it('zgłasza relację z ofiarą (motyw) jako wątek każdej osoby, gdy sprawa ją opisuje', () => {
    const caseData = baseCaseData({
      synopsis: 'Ofiara była wspólnikiem obu przesłuchiwanych; od miesięcy trwał spór o udziały w spółce.',
      keyEvidence: [{ id: 'ev-1', label: 'Odcisk', type: 'evidence', description: '', suspectIds: ['S1'] }],
    });
    const messages = phase123Messages(['S1', 'S2']);
    messages.push(prosecutorMsg('S1', { citedEvidenceId: 'ev-1' }));
    // Osoba z dowodem też dostaje pytanie o motyw.
    expect(
      openThreads(messages, caseData)
        .filter((t) => t.kind === 'motive')
        .map((t) => t.suspectId)
    ).toEqual(['S1', 'S2']);
  });

  it('motyw raz podjęty nie wraca jako wątek', () => {
    const caseData = baseCaseData({
      synopsis: 'Ofiara była wspólnikiem obu przesłuchiwanych; od miesięcy trwał spór o udziały w spółce.',
    });
    const messages = phase123Messages(['S1', 'S2']);
    messages.push(prosecutorMsg('S1', { focusKind: 'motive', focusRef: 'S1' }));
    expect(
      openThreads(messages, caseData)
        .filter((t) => t.kind === 'motive')
        .map((t) => t.suspectId)
    ).toEqual(['S2']);
  });

  it('bez opisu relacji w sprawie nie ma wątku motywu — zmyślanie jest gorsze niż cisza', () => {
    expect(openThreads(phase123Messages(['S1', 'S2']), baseCaseData()).some((t) => t.kind === 'motive')).toBe(false);
  });

  /** Skrypt zawiera tylko ev-1, a ev-2 jest pominięty. */
  const skippedInScript = () =>
    baseCaseData({
      confrontationSequence: ['ev-1'],
      keyEvidence: [
        { id: 'ev-1', label: 'Odcisk', type: 'evidence', description: '', suspectIds: ['S1'] },
        { id: 'ev-2', label: 'Laptop w bagażniku', type: 'evidence', description: '', suspectIds: ['S2'] },
      ],
    });

  it('dowód pominięty w skrypcie trafia do KONFRONTACJI, a nie dopiero do doprecyzowania', () => {
    // Sekwencja ustala kolejność, nie zakres.
    const messages = phase123Messages(['S1', 'S2']);
    messages.push(prosecutorMsg('S1', { citedEvidenceId: 'ev-1' }));
    const action = pickProsecutorAction(messages, skippedInScript());
    expect(action.phase).toBe('konfrontacja');
    expect(action.citedEvidenceId).toBe('ev-2');
    expect(action.targetSuspectId).toBe('S2');
  });

  it('nieokazany dowód pozostaje otwartym wątkiem swojego adresata', () => {
    // Nieokazany dowód domyka faza doprecyzowania u osoby, której dotyczy.
    const messages = phase123Messages(['S1', 'S2']);
    messages.push(prosecutorMsg('S1', { citedEvidenceId: 'ev-1' }));
    expect(openThreads(messages, skippedInScript())).toEqual([
      { suspectId: 'S2', kind: 'unconfronted_evidence', ref: 'ev-2' },
    ]);
  });
});

describe('odpowiedzi wymijające', () => {
  const evasive = (suspectId: SuspectId, id: string): Message => ({
    id,
    sender: 'suspect',
    text: 'O różnych sprawach, nic szczególnego.',
    timestamp: new Date(),
    suspectId,
    isEvasive: true,
  });

  it('niedociśnięta odpowiedź wymijająca jest otwartym wątkiem jej autora', () => {
    const messages = [...phase123Messages(['S1', 'S2']), evasive('S2', 'ans-1')];
    expect(openThreads(messages, baseCaseData())).toEqual([{ suspectId: 'S2', kind: 'evasive', ref: 'ans-1' }]);
  });

  it('po dopytaniu wątek się zamyka', () => {
    const messages = [
      ...phase123Messages(['S1', 'S2']),
      evasive('S2', 'ans-1'),
      prosecutorMsg('S2', { focusKind: 'evasive', focusRef: 'ans-1' }),
    ];
    expect(openThreads(messages, baseCaseData())).toEqual([]);
  });

  it('doprecyzowanie podejmuje odpowiedź wymijającą — także u osoby bez żadnego dowodu', () => {
    const messages = [...phase123Messages(['S1', 'S2']), evasive('S2', 'ans-1')];
    const action = pickProsecutorAction(messages, baseCaseData());
    expect(action.phase).toBe('doprecyzowanie');
    expect(action.focusKind).toBe('evasive');
    expect(action.focusRef).toBe('ans-1');
    expect(action.targetSuspectId).toBe('S2');
  });
});

describe('komunikat zamykający przesłuchanie', () => {
  it('jest neutralny — nie ogłasza aktu oskarżenia ani skryptowego sprawcy', () => {
    const caseData = baseCaseData({ verdictTemplate: 'Wnoszę o postawienie zarzutu wobec: Testowy S2.' });
    const action = pickProsecutorAction(phase123Messages(['S1', 'S2']), caseData);
    expect(action.phase).toBe('werdykt');
    expect(action.questionText).not.toContain('Testowy S2');
    expect(action.questionText.toLowerCase()).not.toContain('akt oskarżenia');
  });
});

describe('suspectLink — związek dwóch osób musi wynikać z danych', () => {
  const people = () =>
    baseCaseData({
      suspects: [
        suspect('S1', { fullName: 'Kamil Grabowski' }),
        suspect('S2', { fullName: 'Ewa Nowicka', gender: 'F' }),
        suspect('S3', { fullName: 'Marek Nowak' }),
      ],
    });
  const said = (suspectId: SuspectId, text: string): Message => ({
    id: `said-${++msgCounter}`,
    sender: 'suspect',
    text,
    timestamp: new Date(),
    suspectId,
  });

  it('wspólny dowód jest związkiem', () => {
    const caseData = {
      ...people(),
      keyEvidence: [
        { id: 'ev-1', label: 'SMS-y', type: 'evidence' as const, description: '', suspectIds: ['S1', 'S2'] },
      ],
    };
    expect(suspectLink('S1', 'S2', [], caseData)).toContain('SMS-y');
  });

  it('rozbieżność między ich zeznaniami jest związkiem', () => {
    const c: CrossWitnessContradiction = {
      id: 'x1',
      topic: 'Godzina wyjścia z biura',
      subject: 'biuro',
      statementA: { suspectId: 'S1', text: 'a' },
      statementB: { suspectId: 'S2', text: 'b' },
      severity: 'high',
      reasoning: '',
    };
    expect(suspectLink('S1', 'S2', [], people(), [c])).toContain('biuro');
  });

  it('nazwisko w odmianie („Nowickiej") jest związkiem', () => {
    const messages = [said('S1', 'Tego wieczoru byłem u pani Nowickiej w sprawie umowy.')];
    expect(suspectLink('S1', 'S2', messages, people())).toContain('Nowicka');
  });

  it('zwykłe słowo „nowa" nie jest nazwiskiem Nowak', () => {
    const messages = [said('S1', 'To była nowa praca, zaczynałem od poniedziałku.')];
    expect(suspectLink('S1', 'S3', messages, people())).toBeNull();
  });

  it('dwie osoby w dwóch miastach o tej samej godzinie — brak związku', () => {
    const messages = [
      said('S1', 'O 22:00 byłem w Krakowie na konferencji.'),
      said('S2', 'O 22:00 byłam w Gdańsku u siostry.'),
    ];
    expect(suspectLink('S1', 'S2', messages, people())).toBeNull();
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

  it('komunikat zamykający przesłuchanie NIE jest pytaniem', () => {
    // Napomnienie nie jest pytaniem do osoby.
    const messages = [prosecutorMsg('S1'), prosecutorMsg('S1', { phase: 'werdykt' })];
    expect(countProsecutorQuestionsTo(messages, 'S1')).toBe(1);
  });
});

describe('countAnswersFrom — wypowiedź, za którą padło napomnienie, nie jest odpowiedzią', () => {
  const answer = (suspectId: SuspectId, text: string): Message => ({
    id: `a-${suspectId}-${text}`,
    sender: 'suspect',
    text,
    timestamp: new Date(),
    suspectId,
  });

  it('pytanie → obelga → napomnienie → odpowiedź daje jedno pytanie i jedną odpowiedź', () => {
    // Obelga i odpowiedź po napomnieniu to jedna odpowiedź.
    const messages = [
      prosecutorMsg('S1'),
      answer('S1', 'Odczep się.'),
      prosecutorMsg('S1', { isAdmonition: true }),
      answer('S1', 'Byłem w domu.'),
    ];
    expect(countProsecutorQuestionsTo(messages, 'S1')).toBe(1);
    expect(countAnswersFrom(messages, 'S1')).toBe(1);
  });

  it('napomnienie skierowane do innej osoby nie odbiera odpowiedzi', () => {
    const messages = [prosecutorMsg('S1'), answer('S1', 'Byłem w domu.'), prosecutorMsg('S2', { isAdmonition: true })];
    expect(countAnswersFrom(messages, 'S1')).toBe(1);
  });
});

describe('needsAdmonition — odmowa wyjaśnień nie jest napominana', () => {
  it('napomnienie tylko za obrazę, bełkot i odpowiedź nie na temat', () => {
    expect(needsAdmonition('insult')).toBe(true);
    expect(needsAdmonition('gibberish')).toBe(true);
    expect(needsAdmonition('irrelevant')).toBe(true);
  });

  it('odmowa składania wyjaśnień (w dowolnym sformułowaniu — rozpoznaje ją klasyfikator) i rzeczowa odpowiedź — bez napomnienia', () => {
    expect(needsAdmonition('refusal')).toBe(false);
    expect(needsAdmonition('serious')).toBe(false);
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

describe('ensureEvidencePresented — pytanie z przypisanym dowodem zawsze go okazuje', () => {
  const evidence = {
    id: 'ev-1',
    label: 'Nagranie z kamery',
    type: 'evidence',
    description: '',
    suspectIds: [],
    time: '21:35',
  } as CaseData['keyEvidence'][number];

  it('dopisuje nazwę i godzinę dowodu, gdy pytanie go nie wymienia', () => {
    // Okazanie dowodu musi być w treści pytania.
    const out = ensureEvidencePresented('Panie Testowy, gdzie Pan był wieczorem?', evidence);
    expect(out).toContain('„Nagranie z kamery”');
    expect(out).toContain('21:35');
  });

  it('nie dubluje dowodu już nazwanego w pytaniu (bez względu na wielkość liter i interpunkcję)', () => {
    const q = 'Panie Testowy, NAGRANIE Z KAMERY pokazuje Pana wejście. Proszę to wyjaśnić.';
    expect(ensureEvidencePresented(q, evidence)).toBe(q);
  });

  it('bez dowodu pytanie zostaje bez zmian', () => {
    expect(ensureEvidencePresented('Pytanie?', undefined)).toBe('Pytanie?');
  });

  it('pytanie o coś innego nie dostaje doklejonej nazwy dowodu — okazanie idzie szablonem z opisem dotyczącym osoby', () => {
    const data = baseCaseData({ suspects: [suspect('S1'), suspect('S2')] });
    const [s1] = data.suspects;
    const fibres = {
      id: 'ev-2',
      label: 'Ekspertyza włókien spod paznokci',
      type: 'evidence',
      description: `Włókna są zgodne z bluzą zabezpieczoną u ${s1.fullName}. Mankiet bluzy jest naderwany.`,
      suspectIds: [],
    } as unknown as CaseData['keyEvidence'][number];
    const out = ensureEvidencePresented(
      `Panie ${s1.fullName.split(' ')[1]}, czy ktoś jeszcze mógł Pana widzieć przy bramie?`,
      fibres,
      s1,
      data
    );
    expect(out).not.toContain('czy ktoś jeszcze mógł');
    expect(out).toContain('w aktach sprawy znajduje się dowód: Ekspertyza włókien spod paznokci.');
    expect(out).toContain('Mankiet bluzy jest naderwany.');
    expect(out).toMatch(/Proszę się do tego odnieść\.$/);
  });

  it('pytanie, które mówi o dowodzie innymi słowami jego nazwy, zostaje', () => {
    const data = baseCaseData({ suspects: [suspect('S1')] });
    const fibres = {
      id: 'ev-2',
      label: 'Ekspertyza włókien spod paznokci',
      type: 'evidence',
      description: '',
      suspectIds: [],
    } as unknown as CaseData['keyEvidence'][number];
    const q = 'Panie Testowy, ekspertyza wykazała zgodność włókien z Pana bluzą. Jak Pan to wyjaśni?';
    expect(ensureEvidencePresented(q, fibres, data.suspects[0], data)).toBe(q);
  });
});

describe('freshCrack — ta sama sprzeczność nie wraca', () => {
  it('po wyjaśnieniu prokurator nie zadaje drugi raz pytania o tę samą parę cytatów', () => {
    const internal: EngineLie = {
      ...freshLie('ans-2'),
      kind: 'inconsistency',
      evidenceId: '',
      statement: 'wyszłam około 20:10',
      basis: 'Wyszłam bramą',
      basisMessageId: 'ans-2',
      messageId: 'earlier',
    };
    const first = freshCrack(confrontedTwice('Wyszłam bramą około 22:10.'), rotationCase(), withLies(internal));
    expect(first?.questionText).toContain('zeznaniach');
    const messages = confrontedTwice('Wyszłam bramą około 22:10.');
    messages.push(prosecutorMsg('S1', { focusKind: 'contradiction', focusRef: 'ans-2', text: first!.questionText }));
    messages.push(suspectMsg('S1', 'To były dwa różne wyjścia: o 20:10 i o 22:10.', 'ans-3'));
    const again = freshCrack(
      messages,
      rotationCase(),
      withLies({ ...internal, messageIds: ['earlier', 'ans-2', 'ans-3'] })
    );
    expect(again).toBeNull();
  });
});

describe('evidenceAboutTarget — okazuje się tylko to, co dotyczy przesłuchiwanego', () => {
  it('zdania wyłącznie o innych przesłuchiwanych nie trafiają do pytania', () => {
    const data = baseCaseData({ suspects: [suspect('S1'), suspect('S2')] });
    const [s1, s2] = data.suspects;
    const description = `O 17:05 połączenie wychodzące do ${s1.fullName}. O 21:51 SMS wychodzący do ${s2.fullName}. Do 22:14 telefon loguje się na miejscu.`;
    const shown = evidenceAboutTarget(description, 'S1', data);
    expect(shown).toContain(s1.fullName);
    expect(shown).not.toContain(s2.fullName);
    expect(shown).toContain('Do 22:14 telefon loguje się');
  });
});

describe('powrót do odpowiedzi wymijającej — raz na pierwotne pytanie', () => {
  const evasive = (suspectId: SuspectId, text: string): Message => ({
    ...suspectMsg(suspectId, text),
    isEvasive: true,
  });

  it('odpowiedź na sam powrót nie otwiera kolejnego wątku, a powrót cytuje pierwotne pytanie', () => {
    const q1 = prosecutorMsg('S1', { text: 'Panie Testowy, z kim Pan rozmawiał o 19:10?' });
    const a1 = evasive('S1', 'Z różnymi osobami.');
    const q2 = prosecutorMsg('S1', {
      text: 'Panie Testowy, wracam do pytania: „z kim Pan rozmawiał o 19:10?". Proszę odpowiedzieć na nie wprost.',
      focusKind: 'evasive',
      focusRef: a1.id,
      phase: 'doprecyzowanie',
    });
    const a2 = evasive('S1', 'Mówiłem już, z różnymi.');
    const messages = [q1, a1, q2, a2];
    expect(openThreads(messages, baseCaseData()).filter((t) => t.kind === 'evasive')).toEqual([]);
    expect(evasiveFallback(messages, a2.id)).toBe(
      'wracam do pytania: „z kim Pan rozmawiał o 19:10?”. Proszę odpowiedzieć na nie wprost.'
    );
  });

  it('wymijająca odpowiedź na okazanie dowodu nie wraca jako osobny wątek', () => {
    const q = prosecutorMsg('S1', {
      text: 'Panie Testowy, w aktach jest dowód. Proszę się odnieść.',
      citedEvidenceId: 'ev-1',
    });
    const a = evasive('S1', 'Nie wiem, co powiedzieć.');
    expect(openThreads([q, a], baseCaseData()).filter((t) => t.kind === 'evasive')).toEqual([]);
  });

  it('zwykła odpowiedź wymijająca wraca raz', () => {
    const q = prosecutorMsg('S1', { text: 'Panie Testowy, o której Pan wyszedł?' });
    const a = evasive('S1', 'Jakoś wieczorem.');
    expect(openThreads([q, a], baseCaseData())).toContainEqual({ suspectId: 'S1', kind: 'evasive', ref: a.id });
  });
});

describe('freshCrack — tym samym dowodem dociska się raz', () => {
  const session = (pressedBefore: boolean): Message[] => {
    const messages = phase123Messages(['S1', 'S2', 'S3']);
    if (pressedBefore) {
      messages.push(prosecutorMsg('S1', { focusKind: 'contradiction', focusRef: 'ans-1', citedEvidenceId: 'ev-2' }));
      messages.push(suspectMsg('S1', 'Nie wchodziłem tam.', 'ans-1'));
    }
    messages.push(prosecutorMsg('S2'));
    messages.push(suspectMsg('S2', 'Nic nie wiem.'));
    messages.push(prosecutorMsg('S1', { citedEvidenceId: 'ev-1' }));
    messages.push(suspectMsg('S1', 'Byłem wtedy w domu.', 'ans-3'));
    return messages;
  };
  const other: EngineLie = { ...freshLie('ans-3'), statement: 'Byłem wtedy w domu' };

  it('nowa wypowiedź sprzeczna z tym samym dowodem nie powtarza dociśnięcia', () => {
    expect(freshCrack(session(true), rotationCase(), withLies(other))).toBeNull();
  });

  it('bez wcześniejszego dociśnięcia tym dowodem pytanie pada', () => {
    expect(freshCrack(session(false), rotationCase(), withLies(other))?.citedEvidenceId).toBe('ev-2');
  });
});
