import { describe, expect, it } from 'vitest';
import type {
  CaseData,
  CharacterBrief,
  CrossWitnessContradiction,
  Message,
  SuspectId,
  TestimonyNode,
  VerdictReasoning,
} from '../../../src/types';
import {
  assessSuspects,
  caseContradictions,
  closingStatement,
  contradictionTally,
  contradictionsFor,
  incriminatingContradictions,
  SuspectAssessment,
} from '../../../src/lib/suspectAssessment';
import { EMPTY_FINDINGS, type EngineLie, type Findings } from '../../../src/lib/findings';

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

  it('wypowiedź, za którą padło napomnienie, nie jest odpowiedzią — karta nie ma więcej odpowiedzi niż pytań', () => {
    const caseData = caseWith([suspect('S1')]);
    const result = assess({
      caseData,
      messages: [ask('S1'), answer('S1'), ask('S1', { isAdmonition: true }), answer('S1')],
    });
    expect(byId(result, 'S1').questionsAsked).toBe(1);
    expect(byId(result, 'S1').answersGiven).toBe(1);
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
    // Ocena modelu nie usuwa materiału z karty.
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
      contradictions: [],
      liesAgainst: [],
      confirmedFacts: [],
      crossWitnessConflicts: [],
      chargeLies: 0,
      evasiveAnswers: 0,
      admissions: [],
      actAdmitted: false,
      exculpatory: [],
      ...overrides,
    };
  }

  it('oskarżony z przyznaniem DO CZYNU — zdanie przytacza przyznanie', () => {
    const reasoning = reasoningWith({ accusedId: 'S1', charge: 'Art. 148 §4 KK' });
    const text = closingStatement(
      assessmentFor('S1', {
        standing: 'accused',
        answersGiven: 2,
        admissions: ['Uderzyłem go statuetką'],
        actAdmitted: true,
      }),
      caseData,
      reasoning
    );
    expect(text).toContain('wnosi o postawienie zarzutu');
    expect(text).toContain('przyznał się do czynu: „Uderzyłem go statuetką"');
  });

  it('przyznanie tylko do ELEMENTU nie może być nazwane przyznaniem do czynu', () => {
    // Ten sam cytat nazwany tak samo w całym raporcie.
    const reasoning = reasoningWith({ accusedId: 'S1', charge: 'Art. 148 §1 KK' });
    const text = closingStatement(
      assessmentFor('S1', {
        standing: 'accused',
        answersGiven: 2,
        admissions: ['Zabrałem laptopa'],
        actAdmitted: false,
      }),
      caseData,
      reasoning
    );
    expect(text).toContain('przyznał się do elementu czynu: „Zabrałem laptopa"');
    expect(text).not.toContain('przyznał się do czynu');
  });

  it('przed werdyktem przyznanie nie udaje wniosku prokuratora', () => {
    const text = closingStatement(
      assessmentFor('S1', { standing: 'accused', answersGiven: 1, admissions: ['Uderzyłem go'] }),
      caseData,
      null
    );
    expect(text).toContain('werdykt nie został jeszcze wydany');
    expect(text).not.toContain('wnosi o postawienie zarzutu');
  });

  it('płeć sprzeczna z nazwiskiem nie daje hybrydy „Ewy Nowicki"', () => {
    const data = caseWith([suspect('S1', { fullName: 'Ewa Nowicka', gender: 'M' })]);
    const text = closingStatement(assessmentFor('S1', { standing: 'cleared', answersGiven: 1 }), data, null);
    expect(text).not.toContain('Nowicki');
    expect(text.startsWith('Ewa Nowicka:')).toBe(true);
  });

  it('zdanie dla oskarżonego różni się od zdania dla oczyszczonego', () => {
    const reasoning = reasoningWith({ accusedId: 'S1', charge: 'zabójstwo (art. 148 § 1 k.k.)' });
    const accused = closingStatement(
      assessmentFor('S1', { standing: 'accused', answersGiven: 2, confrontedEvidence: [{ id: 'ev-1', label: 'Nóż' }] }),
      caseData,
      reasoning
    );
    const cleared = closingStatement(
      assessmentFor('S2', { standing: 'cleared', answersGiven: 2 }),
      caseData,
      reasoning
    );
    expect(accused).not.toBe(cleared);
    // „Wobec” wymaga dopełniacza.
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
    expect(male).toBe('Marek Nowak nie złożył zeznań w tym przesłuchaniu.');
    expect(female).toBe('Anna Kowalska nie złożyła zeznań w tym przesłuchaniu.');
  });

  it('dopisuje liczbę pytań bez odpowiedzi, odmienioną przez liczebnik', () => {
    const text = closingStatement(
      assessmentFor('S1', { standing: 'not_interrogated', questionsAsked: 5 }),
      caseData,
      null
    );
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
    // Bez wniosku o zarzut osoba jest świadkiem.
    expect(text).toContain('świadka');
    expect(text).not.toContain('podejrzan');
  });

  it('oskarżenie bez skonfrontowanego dowodu mówi o tym wprost, zamiast udawać materiał', () => {
    const text = closingStatement(
      assessmentFor('S1', { standing: 'accused', answersGiven: 1 }),
      caseData,
      reasoningWith({ accusedId: 'S1' })
    );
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

describe('assessSuspects — przyznanie się i materiał oczyszczający', () => {
  const admissionNode = (saidBy: SuspectId, quote: string) =>
    node({
      id: `admission-${saidBy}`,
      admission: true,
      quote,
      saidBy: [saidBy],
      polarity: 'incriminating',
      status: 'confirmed',
    });

  it('przyznanie się nigdy nie daje „materiał niejednoznaczny" — nawet bez werdyktu', () => {
    const caseData = caseWith([suspect('S1')]);
    const nodes = [
      admissionNode('S1', 'Uderzyłem go statuetką'),
      node({ id: 'n1', status: 'contradiction', suspects: ['S1'] }),
    ];
    const a = byId(assess({ caseData, messages: [answer('S1')], nodes }), 'S1');
    expect(a.standing).toBe('accused');
    expect(a.summary).toContain('Uderzyłem go statuetką');
    expect(a.summary).not.toContain('niejednoznaczny');
  });

  it('przyznanie z werdyktu trafia na kartę osoby', () => {
    const caseData = caseWith([suspect('S1'), suspect('S2')]);
    const reasoning = reasoningWith({
      accusedId: 'S1',
      admissions: [{ suspectId: 'S1', statement: 'To ja go uderzyłem' }],
    });
    const result = assess({ caseData, messages: [answer('S1'), answer('S2')], reasoning });
    expect(byId(result, 'S1').admissions).toEqual(['To ja go uderzyłem']);
    expect(byId(result, 'S2').admissions).toEqual([]);
  });

  it('osoba z przyznaniem nie jest „oczyszczona", nawet gdy werdykt wskazał kogoś innego', () => {
    const caseData = caseWith([suspect('S1'), suspect('S2')]);
    const reasoning = reasoningWith({
      accusedId: 'S2',
      perSuspect: [{ suspectId: 'S1', standing: 'cleared', summary: 'Nic mu nie zarzucono.' }],
    });
    const a = byId(
      assess({ caseData, messages: [answer('S1')], nodes: [admissionNode('S1', 'Uderzyłem go')], reasoning }),
      'S1'
    );
    expect(a.standing).toBe('unresolved');
    expect(a.summary).toContain('wymaga weryfikacji');
  });

  it('alibi potwierdzone dowodem (węzeł oczyszczający) daje cleared bez świadka', () => {
    const caseData = caseWith([suspect('S1')]);
    const nodes = [
      node({ id: 'ev-bilet', label: 'Bilet z kina', polarity: 'exculpatory', status: 'confirmed', outcomeBy: ['S1'] }),
    ];
    const a = byId(assess({ caseData, messages: [answer('S1')], nodes }), 'S1');
    expect(a.standing).toBe('cleared');
    expect(a.summary).toContain('Bilet z kina');
  });

  it('„unresolved" od modelu przy materiale wyłącznie oczyszczającym i innym sprawcy → cleared', () => {
    const caseData = caseWith([suspect('S1'), suspect('S2')]);
    const nodes = [
      node({
        id: 'ev-portier',
        label: 'Zapis portiera',
        polarity: 'exculpatory',
        status: 'confirmed',
        outcomeBy: ['S2'],
      }),
    ];
    const reasoning = reasoningWith({
      accusedId: 'S1',
      perSuspect: [{ suspectId: 'S2', standing: 'unresolved', summary: 'Materiał niejednoznaczny.' }],
    });
    // Rozbieżność ze wskazanym sprawcą nie obciąża świadka.
    const crossWitness = [conflict('S1', 'S2')];
    const a = byId(assess({ caseData, messages: [answer('S1'), answer('S2')], nodes, reasoning, crossWitness }), 'S2');
    expect(a.standing).toBe('cleared');
  });

  it('zdanie o osobie oczyszczonej wymienia OBA nazwiska, bez „tej osoby"', () => {
    const caseData = caseWith([
      suspect('S1', { fullName: 'Kamil Grabowski', gender: 'M' }),
      suspect('S2', { fullName: 'Ewa Nowicka', gender: 'F' }),
    ]);
    const nodes = [node({ id: 'ev-sms', polarity: 'exculpatory', status: 'confirmed', outcomeBy: ['S2'] })];
    const reasoning = reasoningWith({
      accusedId: 'S1',
      accusedName: 'Kamil Grabowski',
      perSuspect: [{ suspectId: 'S2', standing: 'unresolved', summary: 'Materiał niejednoznaczny.' }],
    });
    const a = byId(assess({ caseData, messages: [answer('S1'), answer('S2')], nodes, reasoning }), 'S2');
    expect(a.summary).toContain('Kamil Grabowski');
    expect(a.summary).toContain('Ewy Nowickiej');
    expect(a.summary).not.toContain('tej osoby');
  });

  it('„unresolved" od modelu zostaje, gdy osoba ma obciążającą sprzeczność', () => {
    const caseData = caseWith([suspect('S1'), suspect('S2')]);
    const nodes = [
      node({ id: 'ev-portier', polarity: 'exculpatory', status: 'confirmed', outcomeBy: ['S2'] }),
      node({ id: 'n1', status: 'contradiction', outcomeBy: ['S2'] }),
    ];
    const reasoning = reasoningWith({
      accusedId: 'S1',
      perSuspect: [{ suspectId: 'S2', standing: 'unresolved', summary: 'Materiał niejednoznaczny.' }],
    });
    expect(byId(assess({ caseData, messages: [answer('S2')], nodes, reasoning }), 'S2').standing).toBe('unresolved');
  });
});

describe('kłamstwa i odpowiedzi wymijające na karcie osoby', () => {
  it('liczy kłamstwa także osoby oczyszczonej i rozróżnia istotne dla zarzutu', () => {
    const caseData = caseWith([suspect('S1'), suspect('S2')]);
    const reasoning = reasoningWith({
      accusedId: 'S1',
      detectedLies: [
        {
          suspectId: 'S1',
          statement: 'Nie wracałem do biura',
          evidenceContradicting: 'Log kart',
          evidenceId: 'ev-1',
          relevance: 'charge',
        },
        {
          suspectId: 'S2',
          statement: 'Nie znałam go',
          evidenceContradicting: 'Sama odwołała',
          evidenceId: '',
          relevance: 'side',
        },
      ],
    });
    const result = assess({ caseData, messages: [answer('S1'), answer('S2')], reasoning });
    expect(byId(result, 'S1').chargeLies).toBe(1);
    expect(byId(result, 'S2').liesAgainst).toHaveLength(1);
    expect(byId(result, 'S2').chargeLies).toBe(0);
  });

  it('awaria analizy NIE jest tym samym co niejednoznaczny materiał', () => {
    // Awaria i wynik niejednoznaczny mają różne oznaczenia.
    const caseData = caseWith([suspect('S1'), suspect('S2')]);
    const messages = [ask('S1'), answer('S1'), ask('S2'), answer('S2')];
    const reasoning = reasoningWith({ analysisFailed: true, decisionSource: 'technical' });
    const result = assess({ caseData, messages, reasoning });
    expect(byId(result, 'S1').standing).toBe('not_assessed');
    expect(byId(result, 'S1').summary).toContain('nie powstała');
  });

  it('po awarii analizy nikt nie zostaje „oczyszczony" pustą listą kłamstw', () => {
    // Pusta lista kłamstw wynika z braku analizy.
    const caseData = caseWith([suspect('S1')]);
    const nodes = [node({ id: 'ev-1', label: 'Bilet', polarity: 'exculpatory', outcomeBy: ['S1'] })];
    const reasoning = reasoningWith({ analysisFailed: true });
    const result = assess({ caseData, messages: [ask('S1'), answer('S1')], nodes, reasoning });
    expect(byId(result, 'S1').standing).toBe('not_assessed');
  });

  it('awaria nie kasuje faktów z protokołu: brak wyjaśnień i wskazanie z reguły przyznania zostają', () => {
    const caseData = caseWith([suspect('S1'), suspect('S2')]);
    const messages = [ask('S1'), answer('S1'), ask('S2')];
    const reasoning = reasoningWith({
      analysisFailed: true,
      accusedId: 'S1',
      decisionSource: 'admission_rule',
      admissions: [{ suspectId: 'S1', statement: 'To ja go uderzyłem.', scope: 'act' }],
    });
    const result = assess({ caseData, messages, reasoning });
    expect(byId(result, 'S1').standing).toBe('accused');
    expect(byId(result, 'S2').standing).toBe('not_interrogated');
  });

  it('zdanie zamykające po awarii mówi wprost, że analizy nie przeprowadzono', () => {
    const caseData = caseWith([suspect('S1')]);
    const reasoning = reasoningWith({ analysisFailed: true });
    const a = byId(assess({ caseData, messages: [ask('S1'), answer('S1')], reasoning }), 'S1');
    expect(closingStatement(a, caseData, reasoning)).toContain('przyczyn technicznych');
  });

  it('sprzeczność osoby jest rozpisana: co powiedziała i co temu przeczy', () => {
    // Wpis sprzeczności ma treść i podstawę.
    const caseData = caseWith([suspect('S1')], [ev({ id: 'ev-kamera', label: 'Nagranie z kamery' })]);
    const nodes = [
      node({ id: 'ev-kamera', label: 'Nagranie z kamery', status: 'contradiction', outcomeBy: ['S1'] }),
      node({ id: 'n-alibi', label: 'Pobyt w domu', status: 'contradiction', outcomeBy: ['S1'], quote: 'Byłem w domu' }),
    ];
    const messages = [ask('S1', { contradictionNote: 'Pobyt w domu nie zgadza się z godziną wejścia.' }), answer('S1')];
    const a = byId(assess({ caseData, messages, nodes }), 'S1');
    expect(a.contradictions).toHaveLength(2);
    expect(a.contradictions[0].basis).toContain('Nagranie z kamery');
    expect(a.contradictions[1].said).toBe('Byłem w domu');
    expect(a.contradictions[1].basis).toContain('nie zgadza się');
  });

  it('liczy odpowiedzi wymijające osoby', () => {
    const caseData = caseWith([suspect('S1')]);
    const messages = [answer('S1', { isEvasive: true }), answer('S1'), answer('S1', { isEvasive: true })];
    expect(byId(assess({ caseData, messages }), 'S1').evasiveAnswers).toBe(2);
  });
});

describe('assessSuspects — karta liczy z ustaleń silnika faktów', () => {
  // Karta, raport i graf liczą z tej samej listy ustaleń.
  const S1 = suspect('S1');
  const S2 = suspect('S2');
  const data = caseWith(
    [S1, S2],
    [ev({ id: 'ev-kamera', label: 'Nagranie z kamery' }), ev({ id: 'ev-rachunek', label: 'Rachunek z restauracji' })]
  );
  const talk = [
    ask('S1'),
    answer('S1', { text: 'Byłem w domu.' }),
    ask('S2'),
    answer('S2', { text: 'Byłem w restauracji.' }),
  ];
  const lie = (overrides: Partial<EngineLie>): EngineLie => ({
    suspectId: 'S1',
    claimId: 't:a#0',
    messageId: 'a',
    statement: 'Byłem w domu',
    evidenceId: 'ev-kamera',
    basis: 'wejście 21:35',
    basisFactId: 'ev:ev-kamera#0',
    relevance: 'charge',
    kind: 'evidence',
    ...overrides,
  });
  const findings: Findings = {
    ...EMPTY_FINDINGS,
    lies: [
      lie({}),
      // Zmiana wersji o czyn liczy się do sprzeczności, ale nie do kłamstw wobec dowodów.
      lie({
        claimId: 't:b#0',
        statement: 'Nie rozmawiałem z nim',
        evidenceId: '',
        basis: 'rozmawialiśmy chwilę',
        kind: 'internal',
        relevance: 'charge',
      }),
    ],
    confirmations: [
      { suspectId: 'S2', evidenceId: 'ev-rachunek', claimId: 't:c#0', evidenceFactId: 'ev:ev-rachunek#0', alibi: true },
    ],
    witnessSupport: [
      { suspectId: 'S2', confirmedBy: 'S1', claimId: 't:c#0', supportingId: 't:d#0', label: 'pobyt w restauracji' },
    ],
  };
  const [a1, a2] = assessSuspects({
    caseData: data,
    messages: talk,
    nodes: [],
    crossWitness: [],
    reasoning: null,
    findings,
  });

  it('sprzeczność w wyjaśnieniach = własna wersja obalona późniejszą; kłamstwo z dowodem liczone osobno', () => {
    expect(a1.contradictionCount).toBe(1);
    expect(a1.contradictions).toEqual([
      {
        label: 'Zmiana wersji',
        said: 'Nie rozmawiałem z nim',
        basis: 'W dalszej części przesłuchania: „rozmawialiśmy chwilę”',
      },
    ]);
    expect(a1.liesAgainst).toHaveLength(2);
    expect(a1.evidenceLies).toBe(1);
    expect(a1.chargeLies).toBe(1);
  });

  it('potwierdzenie dowodem i przez świadka liczy się osobie, której wersję potwierdzono', () => {
    expect(a2.exculpatory).toEqual([{ id: 'ev-rachunek', label: 'Rachunek z restauracji' }]);
    expect(a2.confirmedFacts).toEqual([
      { fact: 'Jan TestowyS2 — pobyt w restauracji', confirmedBy: ['S1'], about: 'S2' },
    ]);
    expect(a1.confirmedFacts).toEqual([]);
  });
});

describe('caseContradictions — licznik i sekcja sprzeczności to ta sama lista ustaleń', () => {
  const data = caseWith([suspect('S1'), suspect('S2')], [ev({ id: 'ev-kamera', label: 'Nagranie z kamery' })]);
  const base: EngineLie = {
    suspectId: 'S1',
    claimId: 't:a#0',
    messageId: 'a',
    statement: 'Byłem w domu',
    evidenceId: 'ev-kamera',
    basis: 'wejście 21:35',
    basisFactId: 'ev:ev-kamera#0',
    relevance: 'charge',
    kind: 'evidence',
  };

  it('każdy wpis ma treść i podstawę: kłamstwo wobec dowodu, zmiana wersji, niespójność, rozbieżność', () => {
    const findings: Findings = {
      ...EMPTY_FINDINGS,
      lies: [
        base,
        {
          ...base,
          claimId: 't:b#0',
          kind: 'internal',
          evidenceId: '',
          statement: 'Nie znałem go',
          basis: 'znaliśmy się',
        },
        {
          ...base,
          claimId: 't:c#0',
          kind: 'inconsistency',
          evidenceId: '',
          statement: 'wyszedłem o 21',
          basis: 'wyszedłem o 23',
        },
      ],
      crossWitness: [conflict('S1', 'S2')],
    };
    const list = caseContradictions(findings, data);
    expect(list.map((c) => c.kind)).toEqual(['evidence', 'internal', 'inconsistency', 'cross']);
    expect(list[0]).toMatchObject({
      label: 'Wersja obalona dowodem',
      said: '„Byłem w domu”',
      basis: 'Dowód „Nagranie z kamery”: wejście 21:35',
    });
    expect(list[2]).toMatchObject({
      label: 'Dwie wykluczające się wersje',
      basis: 'W innej odpowiedzi: „wyszedłem o 23”',
    });
    expect(list[3].suspectIds).toEqual(['S1', 'S2']);
  });

  it('niespójność własnej wersji trafia na kartę osoby jako sprzeczność (nie jako kłamstwo)', () => {
    const findings: Findings = {
      ...EMPTY_FINDINGS,
      lies: [{ ...base, kind: 'inconsistency', evidenceId: '', statement: 'wyszedłem o 21', basis: 'wyszedłem o 23' }],
    };
    const [a1] = assessSuspects({
      caseData: data,
      messages: [ask('S1'), answer('S1')],
      nodes: [],
      crossWitness: [],
      reasoning: null,
      findings,
    });
    expect(a1.contradictionCount).toBe(1);
    expect(a1.contradictions[0].label).toBe('Dwie wykluczające się wersje');
    expect(a1.liesAgainst).toEqual([]);
  });
});

describe('stanowisko i zdanie zamykające — materiał, nie przypisanie', () => {
  const data = caseWith(
    [suspect('S1'), suspect('S2')],
    [
      ev({ id: 'ev-kamera', label: 'Nagranie z kamery', suspectIds: ['S1'] }),
      ev({ id: 'ev-bilet', label: 'Bilet do kina', suspectIds: ['S1'] }),
    ]
  );
  const talk = [
    ask('S1', { citedEvidenceId: 'ev-kamera' }),
    answer('S1'),
    ask('S1', { citedEvidenceId: 'ev-bilet' }),
    answer('S1'),
    ask('S2'),
    answer('S2'),
  ];

  it('„materiał obciążający" to dowody, które obaliły wyjaśnienia — nie każdy okazany dowód', () => {
    const findings: Findings = {
      ...EMPTY_FINDINGS,
      lies: [
        {
          suspectId: 'S1',
          claimId: 't:a#0',
          messageId: 'a',
          statement: 'Byłem w domu',
          evidenceId: 'ev-kamera',
          basis: 'wejście 21:35',
          basisFactId: 'ev:ev-kamera#0',
          relevance: 'charge',
          kind: 'evidence',
        },
      ],
    };
    const reasoning = reasoningWith({
      accusedId: 'S1',
      detectedLies: [
        {
          suspectId: 'S1',
          statement: 'Byłem w domu',
          evidenceContradicting: 'x',
          evidenceId: 'ev-kamera',
          relevance: 'charge',
          source: 'engine',
        },
      ],
    });
    const [a1] = assessSuspects({ caseData: data, messages: talk, nodes: [], crossWitness: [], reasoning, findings });
    const sentence = closingStatement(a1, data, reasoning);
    expect(sentence).toContain('Dowody, które obaliły zeznania podejrzanego: Nagranie z kamery.');
    expect(sentence).not.toContain('Bilet do kina');
  });

  it('przyznanie do ELEMENTU nie nadpisuje stanowiska werdyktu, ale nie znika z opisu', () => {
    const reasoning = reasoningWith({
      accusedId: 'S1',
      perSuspect: [{ suspectId: 'S2', standing: 'cleared', summary: 'Alibi potwierdzone.' }],
      admissions: [{ suspectId: 'S2', statement: 'zabrałem portfel', scope: 'element' }],
    });
    const [, a2] = assessSuspects({
      caseData: data,
      messages: talk,
      nodes: [],
      crossWitness: [],
      reasoning,
      findings: EMPTY_FINDINGS,
    });
    expect(a2.standing).toBe('cleared');
    expect(a2.summary).toContain('Zarejestrowano przyznanie się do elementu czynu: „zabrałem portfel"');
  });

  it('przyznanie do CZYNU u osoby oczyszczonej przez werdykt — stanowisko „niejednoznaczne"', () => {
    const reasoning = reasoningWith({
      accusedId: 'S1',
      perSuspect: [{ suspectId: 'S2', standing: 'cleared', summary: 'Alibi potwierdzone.' }],
      admissions: [{ suspectId: 'S2', statement: 'uderzyłem go', scope: 'act' }],
    });
    const [, a2] = assessSuspects({
      caseData: data,
      messages: talk,
      nodes: [],
      crossWitness: [],
      reasoning,
      findings: EMPTY_FINDINGS,
    });
    expect(a2.standing).toBe('unresolved');
  });
});

describe('karta osoby nie przeczy ustaleniom — alibi i potwierdzenia nazwane wprost', () => {
  const data = caseWith([suspect('S1'), suspect('S2')], [ev({ id: 'ev-kasa', label: 'Wydruk z kasy' })]);
  const talk = [ask('S2', { citedEvidenceId: 'ev-kasa' }), answer('S2')];
  const withAlibi: Findings = {
    ...EMPTY_FINDINGS,
    confirmations: [
      { suspectId: 'S2', evidenceId: 'ev-kasa', claimId: 't:a#0', evidenceFactId: 'ev:ev-kasa#0', alibi: true },
    ],
  };

  it('bez oceny modelu: „Alibi potwierdzone dowodem", a nie „brak materiału obciążającego"', () => {
    const [, a2] = assessSuspects({
      caseData: data,
      messages: talk,
      nodes: [],
      crossWitness: [],
      reasoning: null,
      findings: withAlibi,
    });
    expect(a2.standing).toBe('cleared');
    expect(a2.summary).toBe('Alibi potwierdzone dowodem: Wydruk z kasy.');
  });

  it('model zostawił „niejednoznaczne" — stanowisko zostaje, ale zdanie mówi o potwierdzeniu, zamiast mu przeczyć', () => {
    const reasoning = reasoningWith({ perSuspect: [{ suspectId: 'S2', standing: 'unresolved', summary: 'x' }] });
    const [, a2] = assessSuspects({
      caseData: data,
      messages: talk,
      nodes: [],
      crossWitness: [],
      reasoning,
      findings: withAlibi,
    });
    expect(a2.standing).toBe('unresolved');
    const sentence = closingStatement(a2, data, reasoning);
    expect(sentence).toContain('alibi potwierdza dowód: Wydruk z kasy');
    expect(sentence).not.toContain('ani obciążyć, ani oczyścić');
  });
});

describe('zdanie zamykające wskazanej osoby — zgodne z protokołem', () => {
  it('dowody przedstawiono, żaden nie obalił wyjaśnień — zdanie mówi dokładnie to (nie „nie przedstawiono dowodu")', () => {
    const data = caseWith([suspect('S1')], [ev({ id: 'ev-kamera', label: 'Nagranie z kamery', suspectIds: ['S1'] })]);
    const talk = [ask('S1', { citedEvidenceId: 'ev-kamera' }), answer('S1')];
    const reasoning = reasoningWith({ accusedId: 'S1' });
    const [a1] = assessSuspects({
      caseData: data,
      messages: talk,
      nodes: [],
      crossWitness: [],
      reasoning,
      findings: EMPTY_FINDINGS,
    });
    const sentence = closingStatement(a1, data, reasoning);
    expect(sentence).toContain('Przedstawione dowody: Nagranie z kamery — żaden nie obalił zeznań podejrzanego');
    expect(sentence).not.toContain('nie przedstawiono');
  });
});

describe('contradictionTally — nagłówek jest sumą kart', () => {
  it('sprzeczności własne: nagłówek = suma kart; rozbieżność między świadkami liczona RAZ, osobno', () => {
    const list = [
      { id: '1', kind: 'evidence' as const, label: '', suspectIds: ['S1'], said: '', basis: '' },
      { id: '2', kind: 'inconsistency' as const, label: '', suspectIds: ['S1'], said: '', basis: '' },
      { id: '3', kind: 'cross' as const, label: '', suspectIds: ['S1', 'S2'], said: '', basis: '' },
    ];
    const t = contradictionTally(list, ['S1', 'S2', 'S3']);
    expect(t.perSuspect).toEqual({ S1: 2, S2: 0, S3: 0 });
    expect(t.total).toBe(2);
    expect(t.crossPerSuspect).toEqual({ S1: 1, S2: 1, S3: 0 });
    expect(t.crossTotal).toBe(1);
  });
});
