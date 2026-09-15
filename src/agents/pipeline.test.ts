import { describe, expect, it } from 'vitest';
import type { CaseData, CharacterBrief, CrossWitnessContradiction, Message, SuspectId } from '../types';
import {
  MAX_FOLLOW_UPS_PER_SUSPECT,
  alreadyConfrontedEvidence,
  countAnswersFrom,
  countProsecutorQuestionsTo,
  isLawfulRefusal,
  effectiveConfrontationSequence,
  lastProsecutorTargetId,
  openThreads,
  pickProsecutorAction,
  suspectLink,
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

  it('po 2 kolejnych konfrontacjach z tą samą osobą wstawia weryfikację u osoby, którą coś z nią łączy', () => {
    const caseData = baseCaseData({
      suspects: [suspect('S1'), suspect('S2'), suspect('S3')],
      keyEvidence: [
        { id: 'ev-1', label: 'Dowód 1', type: 'evidence', description: '', suspectIds: ['S1'] },
        { id: 'ev-2', label: 'Dowód 2', type: 'evidence', description: '', suspectIds: ['S1'] },
        // Wspólny dowód S1 i S2 — to jest związek, na którym wolno oprzeć weryfikację.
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
    // Wcześniej faza 4 po cichu spadała niżej i taki dowód nie był okazany NIKOMU.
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
    // Bez tego dowód, którego autor nie wpisał do sekwencji, nie miał JAK zostać okazany: wypadał
    // z konfrontacji i zostawał najwyżej wątkiem, z twardym limitem doprecyzowań na osobę.
    const caseData = baseCaseData({
      keyEvidence: [ev('ev-w-skrypcie'), ev('ev-pominiety')],
      confrontationSequence: ['ev-w-skrypcie'],
    });
    expect(effectiveConfrontationSequence(caseData)).toEqual(['ev-w-skrypcie', 'ev-pominiety']);
  });

  it('id ze skryptu bez dowodu wypada — wcześniej BLOKOWAŁO całą dalszą konfrontację', () => {
    // Faza 4 wybierała takie id w kółko, nie znajdowała dowodu, spadała niżej i nigdy nie
    // oznaczała go jako zużyte — więc żaden następny dowód z sekwencji nie dochodził do głosu.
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
        { id: 'ev-scene', label: 'Biuro przy Mokotowskiej', kind: 'scene', type: 'event', description: '', suspectIds: ['S1'] },
        { id: 'ev-1', label: 'Odcisk palca', type: 'evidence', description: '', suspectIds: ['S1'] },
      ],
    });
    expect(effectiveConfrontationSequence(caseData)).toEqual(['ev-1']);
  });

  it('NIE gubi dowodów, których nazwa zawiera słowo "ofiara" — to był błąd kasujący materiał', () => {
    // Dawny filtr `label.includes('ofiar')` wycinał te dowody w każdej sprawie, a ponieważ
    // konfrontacja jest jedyną drogą dowodu do grafu i raportu — znikały bez śladu.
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
    const threads = openThreads(phase123Messages(['S1', 'S2']), baseCaseData(), [], [{ suspectId: 'S1', scope: 'act' }]);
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
    expect(openThreads([], caseData)).toEqual([
      { suspectId: 'S1', kind: 'unconfronted_evidence', ref: 'ev-1' },
    ]);
  });

  it('nie zgłasza dowodu, który już przedstawiono', () => {
    const caseData = baseCaseData({
      keyEvidence: [{ id: 'ev-1', label: 'Odcisk', type: 'evidence', description: '', suspectIds: ['S1'] }],
    });
    const messages = [prosecutorMsg('S1', { citedEvidenceId: 'ev-1' })];
    expect(openThreads(messages, caseData)).toEqual([]);
  });

  it('zgłasza niepodniesioną sprzeczność krzyżową, choćby żaden dowód nie dotyczył tej osoby', () => {
    // To znosi dawny sztywny limit: osoba bez własnego dowodu miała na zawsze 3 pytania.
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

  it('limit doprecyzowań liczy się NA OSOBĘ — gdy obie strony rozbieżności go wyczerpały, idzie werdykt', () => {
    const caseData = baseCaseData();
    const messages = phase123Messages(['S1', 'S2']);
    for (const id of ['S1', 'S2'] as SuspectId[]) {
      for (let i = 0; i < MAX_FOLLOW_UPS_PER_SUSPECT; i++) {
        messages.push(
          prosecutorMsg(id, { phase: 'doprecyzowanie', focusKind: 'cross_witness', focusRef: `used-${id}-${i}` })
        );
      }
    }
    expect(pickProsecutorAction(messages, caseData, [conflict('x-new')]).phase).toBe('werdykt');
  });

  it('gdy jedna strona rozbieżności wyczerpała limit, pytanie trafia do drugiej', () => {
    const caseData = baseCaseData();
    const messages = phase123Messages(['S1', 'S2']);
    for (let i = 0; i < MAX_FOLLOW_UPS_PER_SUSPECT; i++) {
      messages.push(prosecutorMsg('S1', { phase: 'doprecyzowanie', focusKind: 'cross_witness', focusRef: `used-${i}` }));
    }
    const action = pickProsecutorAction(messages, caseData, [conflict('x-new')]);
    expect(action.phase).toBe('doprecyzowanie');
    expect(action.targetSuspectId).toBe('S2');
  });

  it('pytania szczegółowe i konfrontacje z oznaczonym wątkiem NIE zużywają limitu doprecyzowań', () => {
    // Dokładnie ten błąd blokował fazę: licznik brał każde pytanie z focusKind, a takie
    // oznaczenie mają już pytania szczegółowe — limit był wyczerpany, zanim faza ruszyła.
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
    // Także S1, choć dotyczy go dowód — wcześniej właśnie taka osoba nigdy nie dostawała pytania o motyw.
    expect(openThreads(messages, caseData).filter((t) => t.kind === 'motive').map((t) => t.suspectId)).toEqual([
      'S1',
      'S2',
    ]);
  });

  it('motyw raz podjęty nie wraca jako wątek', () => {
    const caseData = baseCaseData({
      synopsis: 'Ofiara była wspólnikiem obu przesłuchiwanych; od miesięcy trwał spór o udziały w spółce.',
    });
    const messages = phase123Messages(['S1', 'S2']);
    messages.push(prosecutorMsg('S1', { focusKind: 'motive', focusRef: 'S1' }));
    expect(openThreads(messages, caseData).filter((t) => t.kind === 'motive').map((t) => t.suspectId)).toEqual(['S2']);
  });

  it('bez opisu relacji w sprawie nie ma wątku motywu — zmyślanie jest gorsze niż cisza', () => {
    expect(openThreads(phase123Messages(['S1', 'S2']), baseCaseData()).some((t) => t.kind === 'motive')).toBe(false);
  });

  /** Sprawa, w której autor wpisał do skryptu tylko ev-1, a ev-2 leży w aktach pominięty. */
  const skippedInScript = () =>
    baseCaseData({
      confrontationSequence: ['ev-1'],
      keyEvidence: [
        { id: 'ev-1', label: 'Odcisk', type: 'evidence', description: '', suspectIds: ['S1'] },
        { id: 'ev-2', label: 'Laptop w bagażniku', type: 'evidence', description: '', suspectIds: ['S2'] },
      ],
    });

  it('dowód pominięty w skrypcie trafia do KONFRONTACJI, a nie dopiero do doprecyzowania', () => {
    // Reguła zmieniona świadomie: skryptowa sekwencja ustala kolejność, nie zakres. Wcześniej ev-2
    // wypadał z konfrontacji i bywał nieokazany do końca sprawy — w doprecyzowaniu mógł go uciąć
    // limit dwóch pytań na osobę, a wtedy obciążający dowód nie padał ani razu.
    const messages = phase123Messages(['S1', 'S2']);
    messages.push(prosecutorMsg('S1', { citedEvidenceId: 'ev-1' }));
    const action = pickProsecutorAction(messages, skippedInScript());
    expect(action.phase).toBe('konfrontacja');
    expect(action.citedEvidenceId).toBe('ev-2');
    expect(action.targetSuspectId).toBe('S2');
  });

  it('nieokazany dowód pozostaje otwartym wątkiem swojego adresata', () => {
    // Siatka bezpieczeństwa `openThreads`: gdyby dowód mimo wszystko nie został okazany w fazie
    // konfrontacji, nadal musi zostać domknięty przed werdyktem — i to u osoby, której dotyczy.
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
      keyEvidence: [{ id: 'ev-1', label: 'SMS-y', type: 'evidence' as const, description: '', suspectIds: ['S1', 'S2'] }],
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
    const messages = [said('S1', 'O 22:00 byłem w Krakowie na konferencji.'), said('S2', 'O 22:00 byłam w Gdańsku u siostry.')];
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
    // Był zapisywany jak zwykła wiadomość prokuratora do ostatnio przesłuchiwanej osoby, więc jej
    // karta w każdej sprawie pokazywała o jedno pytanie więcej niż odpowiedzi („6 pytań, 5 odpowiedzi").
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
    // Karta Ewy pokazywała „6 pytań, 7 odpowiedzi" — obelga i odpowiedź powtórzona liczyły się obie.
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

describe('isLawfulRefusal — odmowa wyjaśnień nie jest napominana', () => {
  it('rozpoznaje odmowę składania wyjaśnień', () => {
    expect(isLawfulRefusal('Odmawiam składania wyjaśnień.')).toBe(true);
    expect(isLawfulRefusal('Korzystam z prawa do odmowy odpowiedzi.')).toBe(true);
  });

  it('zwykła odpowiedź wymijająca nie jest odmową', () => {
    expect(isLawfulRefusal('Nie pamiętam, co wtedy robiłem.')).toBe(false);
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
