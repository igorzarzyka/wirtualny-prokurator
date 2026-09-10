import { describe, expect, it } from 'vitest';
import type {
  CaseData,
  CharacterBrief,
  CrossWitnessContradiction,
  Message,
  SuspectId,
  TestimonyNode,
  VerdictReasoning,
} from '../types';
import {
  assessSuspects,
  closingStatement,
  contradictionsFor,
  incriminatingContradictions,
  SuspectAssessment,
} from './suspectAssessment';

type Evidence = CaseData['keyEvidence'][number];

function suspect(id: SuspectId, overrides: Partial<CharacterBrief> = {}): CharacterBrief {
  return {
    id,
    fullName: `Jan Testowy${id}`,
    role: 'świadek',
    color: 'cyan',
    gender: 'M',
    publicProfile: '',
    ...overrides,
  };
}

function ev(partial: Partial<Evidence> & Pick<Evidence, 'id' | 'label'>): Evidence {
  return { type: 'evidence', description: '', suspectIds: [], ...partial };
}

function caseWith(suspects: CharacterBrief[], evidence: Evidence[] = []): CaseData {
  return {
    id: 'test-case',
    caseTitle: 'Sprawa testowa',
    caseCode: 'T-1',
    synopsis: '',
    crimeDate: '2026-01-01',
    victim: { fullName: 'Ofiara Testowa', role: 'ofiara', deathTime: '22:00' },
    suspects,
    keyEvidence: evidence,
    szczegolowePerSuspect: {},
    confrontationSequence: [],
    verificationQuestions: [],
    verdictTemplate: '',
    timelineConfig: { startHour: 19, endHour: 24, displayDate: '2026-01-01' },
  } as CaseData;
}

let msgCounter = 0;
function msg(sender: Message['sender'], suspectId: SuspectId, overrides: Partial<Message> = {}): Message {
  msgCounter++;
  return { id: `m${msgCounter}`, sender, text: '', timestamp: new Date(), suspectId, ...overrides };
}

function ask(suspectId: SuspectId, overrides: Partial<Message> = {}): Message {
  return msg('prosecutor', suspectId, overrides);
}

function answer(suspectId: SuspectId, overrides: Partial<Message> = {}): Message {
  return msg('suspect', suspectId, overrides);
}

function reasoningWith(overrides: Partial<VerdictReasoning> = {}): VerdictReasoning {
  return {
    charge: 'zabójstwo (art. 148 § 1 k.k.)',
    accusedId: null,
    accusedName: '',
    justification: '',
    motive: null,
    establishedFacts: [],
    detectedLies: [],
    crossWitnessSupport: [],
    perSuspect: [],
    logicalChain: [],
    legalBasis: [],
    ...overrides,
  };
}

function node(overrides: Partial<TestimonyNode> & Pick<TestimonyNode, 'id'>): TestimonyNode {
  return { label: 'Węzeł', type: 'event', suspects: [], status: 'unverified', ...overrides };
}

function conflict(a: SuspectId, b: SuspectId): CrossWitnessContradiction {
  return {
    id: `cw-${a}-${b}`,
    topic: 'godzina wyjścia',
    statementA: { suspectId: a, text: 'wyszedł o 21:00' },
    statementB: { suspectId: b, text: 'wyszedł o 23:00' },
    severity: 'high',
    reasoning: '',
  };
}

function assess(input: {
  caseData: CaseData;
  messages?: Message[];
  nodes?: TestimonyNode[];
  crossWitness?: CrossWitnessContradiction[];
  reasoning?: VerdictReasoning | null;
}): SuspectAssessment[] {
  return assessSuspects({
    caseData: input.caseData,
    messages: input.messages ?? [],
    nodes: input.nodes ?? [],
    crossWitness: input.crossWitness ?? [],
    reasoning: input.reasoning ?? null,
  });
}

function byId(list: SuspectAssessment[], id: SuspectId): SuspectAssessment {
  const found = list.find((a) => a.suspectId === id);
  if (!found) throw new Error(`brak oceny dla ${id}`);
  return found;
}

describe('assessSuspects — stanowisko przy nierozstrzygniętym werdykcie', () => {
  it('przy accusedId === null KAŻDA osoba dostaje stanowisko z własnego materiału, nie wspólny tekst', () => {
    const caseData = caseWith([suspect('S1'), suspect('S2'), suspect('S3')]);
    const messages = [
      ask('S1'),
      answer('S1'),
      ask('S2'),
      answer('S2'),
      ask('S3'),
      // S3 nie odpowiedział ani razu.
    ];
    const nodes = [node({ id: 'n1', status: 'contradiction', suspects: ['S1'] })];
    const reasoning = reasoningWith({
      accusedId: null,
      crossWitnessSupport: [{ fact: 'Był w barze do 23:00', confirmedBy: ['S2'] }],
    });

    const result = assess({ caseData, messages, nodes, reasoning });
    expect(byId(result, 'S1').standing).toBe('unresolved');
    expect(byId(result, 'S2').standing).toBe('cleared');
    expect(byId(result, 'S3').standing).toBe('not_interrogated');
    expect(new Set(result.map((a) => a.summary)).size).toBe(3);
  });

  it('bez werdyktu w ogóle stanowisko nadal wynika z danych', () => {
    const caseData = caseWith([suspect('S1')]);
    const result = assess({ caseData, messages: [ask('S1'), answer('S1')], reasoning: null });
    expect(byId(result, 'S1').standing).toBe('unresolved');
    expect(byId(result, 'S1').summary).toContain('brak niezależnego potwierdzenia');
  });

  it('osoba, która nigdy nie odpowiedziała, to not_interrogated — nie "brak dowodów"', () => {
    const caseData = caseWith([suspect('S1')]);
    const result = assess({ caseData, messages: [ask('S1'), ask('S1')] });
    const a = byId(result, 'S1');
    expect(a.standing).toBe('not_interrogated');
    expect(a.answersGiven).toBe(0);
    expect(a.questionsAsked).toBe(2);
    expect(a.summary).toContain('2 pytania');
  });

  it('samo napomnienie nie jest pytaniem — licznik pytań zostaje zerowy', () => {
    const caseData = caseWith([suspect('S1')]);
    const result = assess({ caseData, messages: [ask('S1', { isAdmonition: true })] });
    expect(byId(result, 'S1').questionsAsked).toBe(0);
    expect(byId(result, 'S1').summary).toContain('Nie zadano żadnego pytania');
  });

  it('liczniki materiału są odmienione przez liczebnik (3 sprzeczności, nie "3 sprzeczność")', () => {
    const caseData = caseWith([suspect('S1')]);
    const nodes = ['n1', 'n2', 'n3'].map((id) => node({ id, status: 'contradiction', suspects: ['S1'] }));
    const a = byId(assess({ caseData, messages: [answer('S1')], nodes }), 'S1');
    expect(a.contradictionCount).toBe(3);
    expect(a.summary).toContain('3 sprzeczności');
  });

  it('sprzeczność krzyżowa ze świadkiem wystarcza do stanowiska unresolved', () => {
    const caseData = caseWith([suspect('S1'), suspect('S2')]);
    const messages = [answer('S1'), answer('S2')];
    const crossWitness = [conflict('S1', 'S2')];
    const result = assess({ caseData, messages, crossWitness });
    expect(byId(result, 'S1').crossWitnessConflicts).toHaveLength(1);
    expect(byId(result, 'S2').crossWitnessConflicts).toHaveLength(1);
    expect(byId(result, 'S1').standing).toBe('unresolved');
    expect(byId(result, 'S1').summary).toContain('1 rozbieżność');
  });
});

describe('assessSuspects — dowiązanie dowodu do osoby', () => {
  it('działa w sprawie z formularza, gdzie pole confrontation NIE istnieje', () => {
    const caseData = caseWith(
      [suspect('S1'), suspect('S2')],
      [ev({ id: 'ev-1', label: 'Nóż', suspectIds: ['S1'] }), ev({ id: 'ev-2', label: 'Bilingi', suspectIds: ['S2'] })]
    );
    const messages = [ask('S1', { citedEvidenceId: 'ev-1' }), answer('S1')];
    const result = assess({ caseData, messages });
    expect(byId(result, 'S1').confrontedEvidence).toEqual([{ id: 'ev-1', label: 'Nóż' }]);
    expect(byId(result, 'S1').unconfrontedEvidence).toEqual([]);
    expect(byId(result, 'S2').unconfrontedEvidence).toEqual([{ id: 'ev-2', label: 'Bilingi' }]);
    expect(byId(result, 'S2').confrontedEvidence).toEqual([]);
  });

  it('faktyczny adresat z transkryptu bije deklarację sprawy — dowód nie wisi na dwóch kartach', () => {
    const caseData = caseWith(
      [suspect('S1'), suspect('S2')],
      [ev({ id: 'ev-1', label: 'Nagranie', suspectIds: ['S1', 'S2'] })]
    );
    const messages = [ask('S2', { citedEvidenceId: 'ev-1' }), answer('S2')];
    const result = assess({ caseData, messages });
    expect(byId(result, 'S2').confrontedEvidence.map((e) => e.id)).toEqual(['ev-1']);
    expect(byId(result, 'S1').confrontedEvidence).toEqual([]);
    expect(byId(result, 'S1').unconfrontedEvidence).toEqual([]);
  });

  it('skryptowe confrontation.targetSuspectId nadal działa, gdy dowód nie ma suspectIds', () => {
    const caseData = caseWith(
      [suspect('S1'), suspect('S2')],
      [ev({ id: 'ev-1', label: 'List', suspectIds: [], confrontation: { targetSuspectId: 'S2', text: '' } })]
    );
    const result = assess({ caseData });
    expect(byId(result, 'S2').unconfrontedEvidence.map((e) => e.id)).toEqual(['ev-1']);
    expect(byId(result, 'S1').unconfrontedEvidence).toEqual([]);
  });

  it('dowód sceny nie trafia na kartę jako nieskonfrontowany zaległy materiał', () => {
    const caseData = caseWith(
      [suspect('S1')],
      [ev({ id: 'ev-scene', label: 'Parking', kind: 'scene', suspectIds: ['S1'] })]
    );
    const result = assess({ caseData });
    expect(byId(result, 'S1').unconfrontedEvidence).toEqual([]);
  });
});

describe('assessSuspects — licznik sprzeczności', () => {
  it('węzeł o polaryzacji exculpatory NIE podbija licznika sprzeczności', () => {
    const caseData = caseWith([suspect('S1')]);
    const nodes = [
      node({ id: 'n1', status: 'contradiction', polarity: 'exculpatory', suspects: ['S1'], label: 'Alibi w barze' }),
    ];
    const a = byId(assess({ caseData, messages: [answer('S1')], nodes }), 'S1');
    expect(a.contradictionCount).toBe(0);
  });

  it('potwierdzone alibi (exculpatory) plus potwierdzenie świadków daje cleared, nie unresolved', () => {
    const caseData = caseWith([suspect('S1'), suspect('S2')]);
    const nodes = [node({ id: 'n1', status: 'contradiction', polarity: 'exculpatory', suspects: ['S1'] })];
    const reasoning = reasoningWith({ crossWitnessSupport: [{ fact: 'Był w barze', confirmedBy: ['S1', 'S2'] }] });
    const a = byId(assess({ caseData, messages: [answer('S1')], nodes, reasoning }), 'S1');
    expect(a.standing).toBe('cleared');
    expect(a.confirmedFacts).toHaveLength(1);
  });

  it('węzeł sprzeczności bez polaryzacji obciąża osobę, której dotyczy', () => {
    const caseData = caseWith([suspect('S1'), suspect('S2')]);
    const nodes = [node({ id: 'n1', status: 'contradiction', suspects: ['S1'] })];
    const result = assess({ caseData, messages: [answer('S1'), answer('S2')], nodes });
    expect(byId(result, 'S1').contradictionCount).toBe(1);
    expect(byId(result, 'S2').contradictionCount).toBe(0);
  });
});

describe('assessSuspects — priorytet werdyktu', () => {
  it('perSuspect wygrywa z wyprowadzeniem z danych', () => {
    const caseData = caseWith([suspect('S1')]);
    const messages = [answer('S1'), ask('S1')];
    const nodes = [node({ id: 'n1', status: 'contradiction', suspects: ['S1'] })];
    const reasoning = reasoningWith({
      accusedId: null,
      perSuspect: [{ suspectId: 'S1', standing: 'cleared', summary: 'Wersja potwierdzona przez recepcjonistkę.' }],
    });
    const a = byId(assess({ caseData, messages, nodes, reasoning }), 'S1');
    expect(a.standing).toBe('cleared');
    expect(a.summary).toBe('Wersja potwierdzona przez recepcjonistkę.');
    // Surowy materiał zostaje na karcie nietknięty — ocena modelu go nie kasuje.
    expect(a.contradictionCount).toBe(1);
  });

  it('perSuspect z nieznanym stanowiskiem od modelu jest ignorowane, nie drukowane', () => {
    const caseData = caseWith([suspect('S1')]);
    const reasoning = reasoningWith({
      perSuspect: [{ suspectId: 'S1', standing: 'guilty' as 'accused', summary: 'cokolwiek' }],
    });
    const a = byId(assess({ caseData, messages: [answer('S1')], reasoning }), 'S1');
    expect(a.standing).toBe('unresolved');
    expect(a.summary).not.toBe('cokolwiek');
  });

  it('wskazanie sprawcy oskarża jego, a resztę oczyszcza — bez wpisu perSuspect', () => {
    const caseData = caseWith([suspect('S1'), suspect('S2', { fullName: 'Anna Kowalska', gender: 'F' })]);
    const reasoning = reasoningWith({ accusedId: 'S2', accusedName: 'Anna Kowalska' });
    const result = assess({ caseData, messages: [answer('S1'), answer('S2')], reasoning });
    expect(byId(result, 'S2').standing).toBe('accused');
    expect(byId(result, 'S2').summary).toContain('zabójstwo');
    expect(byId(result, 'S1').standing).toBe('cleared');
    expect(byId(result, 'S1').summary).toContain('Anna Kowalska');
  });
});

describe('assessSuspects — atrybucja kłamstw', () => {
  it('kłamstwo podpisane przez model trafia tylko do wskazanej osoby', () => {
    const caseData = caseWith([suspect('S1'), suspect('S2')], [ev({ id: 'ev-1', label: 'Nóż' })]);
    const reasoning = reasoningWith({
      detectedLies: [{ suspectId: 'S1', statement: 'Nie byłem tam', evidenceContradicting: 'Nóż', evidenceId: 'ev-1' }],
    });
    const result = assess({ caseData, messages: [answer('S1'), answer('S2')], reasoning });
    expect(byId(result, 'S1').liesAgainst).toHaveLength(1);
    expect(byId(result, 'S2').liesAgainst).toHaveLength(0);
    expect(byId(result, 'S1').standing).toBe('unresolved');
    expect(byId(result, 'S1').summary).toContain('1 kłamstwo');
  });

  it('kłamstwo bez podpisu jest przypisywane po faktycznym adresacie dowodu', () => {
    const caseData = caseWith([suspect('S1'), suspect('S2')], [ev({ id: 'ev-1', label: 'Nóż', suspectIds: ['S1'] })]);
    const messages = [ask('S2', { citedEvidenceId: 'ev-1' }), answer('S1'), answer('S2')];
    const reasoning = reasoningWith({
      detectedLies: [{ statement: 'Nie byłem tam', evidenceContradicting: 'Nóż', evidenceId: 'ev-1' }],
    });
    const result = assess({ caseData, messages, reasoning });
    expect(byId(result, 'S2').liesAgainst).toHaveLength(1);
    expect(byId(result, 'S1').liesAgainst).toHaveLength(0);
  });

  it('kłamstwa przy dowodzie wskazującym kilka osób NIE zgadujemy — nie trafia na żadną kartę', () => {
    const caseData = caseWith(
      [suspect('S1'), suspect('S2')],
      [ev({ id: 'ev-1', label: 'Nagranie', suspectIds: ['S1', 'S2'] })]
    );
    const reasoning = reasoningWith({
      detectedLies: [{ statement: 'Nie byłem tam', evidenceContradicting: 'Nagranie', evidenceId: 'ev-1' }],
    });
    const result = assess({ caseData, messages: [answer('S1'), answer('S2')], reasoning });
    expect(byId(result, 'S1').liesAgainst).toHaveLength(0);
    expect(byId(result, 'S2').liesAgainst).toHaveLength(0);
  });
});

describe('closingStatement', () => {
  const caseData = caseWith([
    suspect('S1', { fullName: 'Marek Nowak', gender: 'M' }),
    suspect('S2', { fullName: 'Anna Kowalska', gender: 'F' }),
  ]);

  function assessmentFor(id: SuspectId, overrides: Partial<SuspectAssessment>): SuspectAssessment {
    return {
      suspectId: id,
      standing: 'unresolved',
      summary: '',
      questionsAsked: 0,
      answersGiven: 0,
      confrontedEvidence: [],
      unconfrontedEvidence: [],
      contradictionCount: 0,
      liesAgainst: [],
      confirmedFacts: [],
      crossWitnessConflicts: [],
      chargeLies: 0,
      evasiveAnswers: 0,
      ...overrides,
    };
  }

  it('zdanie dla oskarżonego różni się od zdania dla oczyszczonego', () => {
    const reasoning = reasoningWith({ accusedId: 'S1', charge: 'zabójstwo (art. 148 § 1 k.k.)' });
    const accused = closingStatement(
      assessmentFor('S1', { standing: 'accused', answersGiven: 2, confrontedEvidence: [{ id: 'ev-1', label: 'Nóż' }] }),
      caseData,
      reasoning
    );
    const cleared = closingStatement(assessmentFor('S2', { standing: 'cleared', answersGiven: 2 }), caseData, reasoning);
    expect(accused).not.toBe(cleared);
    // „Wobec" wymaga dopełniacza — mianownik po przyimku („Wobec Marek Nowak") to błąd.
    expect(accused.startsWith('Wobec Marka Nowaka')).toBe(true);
    expect(cleared.startsWith('Wobec Anny Kowalskiej')).toBe(true);
    expect(accused).toContain('wnosi o postawienie zarzutu');
    expect(accused).toContain('zabójstwo (art. 148 § 1 k.k.)');
    expect(cleared).toContain('nie stwierdzono podstaw do postawienia zarzutu');
    expect(cleared).not.toContain('wnosi o postawienie zarzutu');
  });

  it('odmienia zdanie przez rodzaj podejrzanego', () => {
    const male = closingStatement(assessmentFor('S1', { standing: 'not_interrogated' }), caseData, null);
    const female = closingStatement(assessmentFor('S2', { standing: 'not_interrogated' }), caseData, null);
    expect(male).toBe('Marek Nowak nie złożył wyjaśnień w tym przesłuchaniu.');
    expect(female).toBe('Anna Kowalska nie złożyła wyjaśnień w tym przesłuchaniu.');
  });

  it('dopisuje liczbę pytań bez odpowiedzi, odmienioną przez liczebnik', () => {
    const text = closingStatement(assessmentFor('S1', { standing: 'not_interrogated', questionsAsked: 5 }), caseData, null);
    expect(text).toContain('5 pytań');
  });

  it('zdanie dla niejednoznacznego materiału wymienia policzony materiał', () => {
    const text = closingStatement(
      assessmentFor('S2', { standing: 'unresolved', answersGiven: 3, contradictionCount: 2 }),
      caseData,
      null
    );
    expect(text).toContain('materiał pozostaje niejednoznaczny');
    expect(text).toContain('2 sprzeczności');
    expect(text).toContain('podejrzanej');
  });

  it('oskarżenie bez skonfrontowanego dowodu mówi o tym wprost, zamiast udawać materiał', () => {
    const text = closingStatement(assessmentFor('S1', { standing: 'accused', answersGiven: 1 }), caseData, reasoningWith({ accusedId: 'S1' }));
    expect(text).toContain('nie przedstawiono');
  });

  it('osoba spoza listy podejrzanych nie wysadza raportu — zostaje samo id', () => {
    const text = closingStatement(assessmentFor('S3', { standing: 'cleared' }), caseData, null);
    expect(text).toContain('S3');
  });

  it('gdy odmiana nazwiska jest niepewna, używa konstrukcji bez przypadka zamiast mianownika po „wobec"', () => {
    const data = caseWith([suspect('S1', { fullName: 'Daniel Wróbel', gender: 'M' })]);
    const text = closingStatement(assessmentFor('S1', { standing: 'cleared', answersGiven: 1 }), data, null);
    expect(text.startsWith('Daniel Wróbel: nie stwierdzono podstaw')).toBe(true);
    expect(text).not.toContain('Wobec Daniel');
  });
});

describe('liczniki sprzeczności — jedno źródło dla nagłówka i kart', () => {
  it('flaga sprzeczności na wiadomości NIE dolicza się drugi raz do węzła tej samej sprzeczności', () => {
    const caseData = caseWith([suspect('S1')]);
    const messages = [ask('S1', { isContradiction: true }), answer('S1')];
    const nodes = [node({ id: 'n1', status: 'contradiction', suspects: ['S1'], outcomeBy: ['S1'] })];
    expect(byId(assess({ caseData, messages, nodes }), 'S1').contradictionCount).toBe(1);
  });

  it('dowód dotyczący dwóch osób obciąża tylko tę, która mu przeczyła', () => {
    const nodes = [node({ id: 'ev-1', status: 'contradiction', suspects: ['S1', 'S2'], outcomeBy: ['S2'] })];
    expect(contradictionsFor(nodes, 'S2')).toHaveLength(1);
    expect(contradictionsFor(nodes, 'S1')).toHaveLength(0);
  });

  it('licznik sprawy jest zawsze ≥ licznik każdej osoby', () => {
    const nodes = [
      node({ id: 'a', status: 'contradiction', suspects: ['S1'], outcomeBy: ['S1'] }),
      node({ id: 'b', status: 'contradiction', suspects: ['S1', 'S2'], outcomeBy: ['S1', 'S2'] }),
      node({ id: 'c', status: 'contradiction', polarity: 'exculpatory', suspects: ['S2'] }),
      node({ id: 'd', status: 'unverified', suspects: ['S2'] }),
    ];
    const total = incriminatingContradictions(nodes).length;
    for (const id of ['S1', 'S2']) expect(total).toBeGreaterThanOrEqual(contradictionsFor(nodes, id).length);
    expect(total).toBe(2);
  });
});

describe('kłamstwa i odpowiedzi wymijające na karcie osoby', () => {
  it('liczy kłamstwa także osoby oczyszczonej i rozróżnia istotne dla zarzutu', () => {
    const caseData = caseWith([suspect('S1'), suspect('S2')]);
    const reasoning = reasoningWith({
      accusedId: 'S1',
      detectedLies: [
        { suspectId: 'S1', statement: 'Nie wracałem do biura', evidenceContradicting: 'Log kart', evidenceId: 'ev-1', relevance: 'charge' },
        { suspectId: 'S2', statement: 'Nie znałam go', evidenceContradicting: 'Sama odwołała', evidenceId: '', relevance: 'side' },
      ],
    });
    const result = assess({ caseData, messages: [answer('S1'), answer('S2')], reasoning });
    expect(byId(result, 'S1').chargeLies).toBe(1);
    expect(byId(result, 'S2').liesAgainst).toHaveLength(1);
    expect(byId(result, 'S2').chargeLies).toBe(0);
  });

  it('liczy odpowiedzi wymijające osoby', () => {
    const caseData = caseWith([suspect('S1')]);
    const messages = [answer('S1', { isEvasive: true }), answer('S1'), answer('S1', { isEvasive: true })];
    expect(byId(assess({ caseData, messages }), 'S1').evasiveAnswers).toBe(2);
  });
});
