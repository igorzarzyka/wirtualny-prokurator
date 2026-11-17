import { describe, expect, it } from 'vitest';
import { CaseData, CharacterBrief, CrossWitnessContradiction, Message } from '../../../src/types';
import {
  contradictionInAnswer,
  focusInstruction,
  pickFollowUpFocus,
  resolveFocus,
} from '../../../src/agents/followUpTargeting';
import type { EngineLie } from '../../../src/lib/findings';

function suspect(id: 'S1' | 'S2', overrides: Partial<CharacterBrief> = {}): CharacterBrief {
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

function caseWith(overrides: Partial<CaseData> = {}): CaseData {
  return {
    id: 'test',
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
  } as CaseData;
}

function msg(partial: Partial<Message> & Pick<Message, 'sender' | 'suspectId'>): Message {
  return { id: Math.random().toString(), text: '', timestamp: new Date(), ...partial };
}

const conflict = (id: string, severity: 'high' | 'low' = 'high'): CrossWitnessContradiction => ({
  id,
  topic: 'Gdzie był S1 o 22:00',
  subject: 'S1',
  statementA: { suspectId: 'S1', text: 'Byłem w domu' },
  statementB: { suspectId: 'S2', text: 'Widziałem go pod biurem' },
  severity,
  reasoning: 'wykluczają się',
});

describe('pickFollowUpFocus — ranking po niewyjaśnieniu, nie po ogólnikowości', () => {
  it('sprzeczność krzyżowa wysokiej wagi bije nieprzedstawiony dowód', () => {
    const caseData = caseWith({
      keyEvidence: [{ id: 'ev-1', label: 'Odcisk', type: 'evidence', description: '', suspectIds: ['S1'] }],
    });
    const focus = pickFollowUpFocus({ target: suspect('S1'), messages: [], caseData, crossWitness: [conflict('x1')] });
    expect(focus?.kind).toBe('cross_witness');
  });

  it('nieprzedstawiony dowód bije ogólnikowość', () => {
    const caseData = caseWith({
      keyEvidence: [{ id: 'ev-1', label: 'Odcisk', type: 'evidence', description: '', suspectIds: ['S1'] }],
    });
    const focus = pickFollowUpFocus({ target: suspect('S1'), messages: [], caseData });
    expect(focus).toMatchObject({ kind: 'evidence', ref: 'ev-1' });
  });

  it('dowód już przedstawiony nie wraca jako temat', () => {
    const caseData = caseWith({
      keyEvidence: [{ id: 'ev-1', label: 'Odcisk', type: 'evidence', description: '', suspectIds: ['S1'] }],
    });
    const messages = [msg({ sender: 'prosecutor', suspectId: 'S1', citedEvidenceId: 'ev-1' })];
    const focus = pickFollowUpFocus({ target: suspect('S1'), messages, caseData });
    expect(focus?.kind).not.toBe('evidence');
  });

  it('raz podniesiona sprzeczność nie jest podnoszona ponownie', () => {
    const caseData = caseWith();
    const messages = [msg({ sender: 'prosecutor', suspectId: 'S1', focusKind: 'cross_witness', focusRef: 'x1' })];
    const focus = pickFollowUpFocus({ target: suspect('S1'), messages, caseData, crossWitness: [conflict('x1')] });
    expect(focus?.kind).not.toBe('cross_witness');
  });

  it('sprzeczność dotycząca kogoś innego nie trafia do tego świadka', () => {
    const other: CrossWitnessContradiction = {
      ...conflict('x9'),
      statementA: { suspectId: 'S2', text: 'a' },
      statementB: { suspectId: 'S2', text: 'b' },
    };
    const focus = pickFollowUpFocus({
      target: suspect('S1'),
      messages: [],
      caseData: caseWith(),
      crossWitness: [other],
    });
    expect(focus?.kind).not.toBe('cross_witness');
  });

  it('pyta o motyw, gdy z danych sprawy wynika jakakolwiek relacja z ofiarą', () => {
    const caseData = caseWith({
      synopsis: 'Ofiara prowadziła spółkę razem ze wspólnikiem, trwał spór o udziały i sukcesję.',
    });
    const focus = pickFollowUpFocus({ target: suspect('S1', { role: 'wspólnik ofiary' }), messages: [], caseData });
    expect(focus?.kind).toBe('motive');
  });

  it('NIE pyta o motyw, gdy autor nie opisał żadnej relacji — zmyślanie jest gorsze niż cisza', () => {
    const focus = pickFollowUpFocus({ target: suspect('S1', { role: '' }), messages: [], caseData: caseWith() });
    expect(focus?.kind).toBe('vague_detail');
  });

  it('pytanie o motyw pada najwyżej raz na osobę', () => {
    const caseData = caseWith({
      synopsis: 'Ofiara prowadziła spółkę razem ze wspólnikiem, trwał spór o udziały i sukcesję.',
    });
    const messages = [msg({ sender: 'prosecutor', suspectId: 'S1', focusKind: 'motive', focusRef: 'S1' })];
    const focus = pickFollowUpFocus({ target: suspect('S1', { role: 'wspólnik ofiary' }), messages, caseData });
    expect(focus?.kind).not.toBe('motive');
  });

  it('bez żadnych danych skryptowych schodzi do fallbacku, zamiast zwrócić nic', () => {
    const focus = pickFollowUpFocus({ target: suspect('S1'), messages: [], caseData: caseWith() });
    expect(focus?.kind).toBe('vague_detail');
  });

  it('w pytaniach szczegółowych dowód nie wypiera pytania o relację z ofiarą', () => {
    // Dowód nie odbiera osobie pytania o motyw — przedstawi go konfrontacja.
    const caseData = caseWith({
      synopsis: 'Ofiara prowadziła spółkę razem ze wspólnikiem, trwał spór o udziały i sukcesję.',
      keyEvidence: [{ id: 'ev-1', label: 'Odcisk', type: 'evidence', description: '', suspectIds: ['S1'] }],
    });
    const focus = pickFollowUpFocus({
      target: suspect('S1', { role: 'wspólnik ofiary' }),
      messages: [],
      caseData,
      includeEvidence: false,
    });
    expect(focus?.kind).toBe('motive');
  });
});

describe('resolveFocus — wątek wskazany przez maszynę stanów', () => {
  const caseData = caseWith({
    keyEvidence: [{ id: 'ev-1', label: 'Odcisk', type: 'evidence', description: '', suspectIds: ['S1'] }],
  });

  it('odtwarza dowód, rozbieżność i motyw z trackera', () => {
    expect(resolveFocus('evidence', 'ev-1', caseData)).toMatchObject({ kind: 'evidence', ref: 'ev-1' });
    expect(resolveFocus('cross_witness', 'x1', caseData, [conflict('x1')])).toMatchObject({ kind: 'cross_witness' });
    expect(resolveFocus('motive', 'S1', caseData)).toEqual({ kind: 'motive', ref: 'S1' });
  });

  it('zwraca null, gdy wątku nie da się odtworzyć — wtedy prokurator wybiera temat sam', () => {
    expect(resolveFocus('evidence', 'ev-nie-ma', caseData)).toBeNull();
    expect(resolveFocus('cross_witness', 'x-znikla', caseData, [])).toBeNull();
    expect(resolveFocus('evasive', 'odp-nie-ma', caseData, [], [])).toBeNull();
  });
});

describe('odpowiedź wymijająca jako temat pytania', () => {
  const question = msg({
    id: 'q1',
    sender: 'prosecutor',
    suspectId: 'S1',
    text: 'O czym dokładnie rozmawiała Pani z ofiarą?',
  });
  const answer = msg({ id: 'a1', sender: 'suspect', suspectId: 'S1', text: 'O różnych sprawach.', isEvasive: true });

  it('niedociśnięta odpowiedź wymijająca jest tematem przed motywem, z przytoczonym pytaniem', () => {
    const caseData = caseWith({
      synopsis: 'Ofiara prowadziła spółkę razem ze wspólnikiem, trwał spór o udziały i sukcesję.',
    });
    const focus = pickFollowUpFocus({
      target: suspect('S1', { role: 'wspólnik ofiary' }),
      messages: [question, answer],
      caseData,
    });
    expect(focus).toMatchObject({ kind: 'evasive', ref: 'a1', question: question.text, answer: answer.text });
  });

  it('po dopytaniu nie wraca', () => {
    const pressed = msg({ sender: 'prosecutor', suspectId: 'S1', focusKind: 'evasive', focusRef: 'a1' });
    const focus = pickFollowUpFocus({
      target: suspect('S1'),
      messages: [question, answer, pressed],
      caseData: caseWith(),
    });
    expect(focus?.kind).not.toBe('evasive');
  });

  it('resolveFocus odtwarza ją z trackera maszyny stanów', () => {
    expect(resolveFocus('evasive', 'a1', caseWith(), [], [question, answer])).toMatchObject({
      kind: 'evasive',
      ref: 'a1',
    });
  });
});

describe('contradictionInAnswer — sprzeczność ustalona przez silnik faktów dla konkretnej odpowiedzi', () => {
  const kamera = {
    id: 'ev-kamera',
    label: 'Nagranie z kamery przy wejściu',
    type: 'evidence' as const,
    description: 'Wejście do biura o 21:35.',
    suspectIds: ['S1'],
  };
  const caseData = caseWith({ keyEvidence: [kamera] });
  const denial = 'Nie wchodziłem do biura po 21:00, żadnego wejścia nie było.';
  // Ustalenie silnika: fakt z odpowiedzi a1 przeczy nagraniu.
  const lie: EngineLie = {
    suspectId: 'S1',
    claimId: 't:a1#0',
    messageId: 'a1',
    statement: 'Nie wchodziłem do biura po 21:00',
    evidenceId: 'ev-kamera',
    basis: 'Wejście do biura o 21:35.',
    basisFactId: 'ev:ev-kamera#0',
    relevance: 'charge',
    kind: 'evidence',
  };

  const transcript = (answerId: string): Message[] => [
    msg({ sender: 'prosecutor', suspectId: 'S1', citedEvidenceId: 'ev-kamera', text: 'proszę się odnieść' }),
    msg({ sender: 'suspect', suspectId: 'S1', id: answerId, text: denial }),
  ];

  it('zaprzeczenie okazanemu dowodowi jest sprzecznością tej odpowiedzi', () => {
    const messages = transcript('a1');
    const found = contradictionInAnswer(messages, caseData, messages[1], [lie]);
    expect(found?.claim).toBe('Nie wchodziłem do biura po 21:00');
    expect(found?.evidence?.id).toBe('ev-kamera');
  });

  it('bez ustalenia silnika dla tej odpowiedzi nie ma sprzeczności — tekst nie jest czytany słowami', () => {
    const messages = transcript('a1');
    expect(contradictionInAnswer(messages, caseData, messages[1], [])).toBeNull();
    const other = transcript('a2');
    expect(contradictionInAnswer(other, caseData, other[1], [lie])).toBeNull();
  });

  it('zmiana własnej wersji to sprzeczność bez dowodu — z drugą wersją jako podstawą', () => {
    const messages = transcript('a1');
    const internal: EngineLie = {
      ...lie,
      kind: 'internal',
      evidenceId: '',
      messageId: 'a0',
      basisMessageId: 'a1',
      statement: 'nie znałem go',
      basis: 'znaliśmy się od lat',
    };
    const found = contradictionInAnswer(messages, caseData, messages[1], [internal]);
    expect(found).toEqual({ claim: 'nie znałem go', basis: 'znaliśmy się od lat' });
    const focus = resolveFocus('contradiction', 'a1', caseData, [], messages, [internal]);
    expect(focus).toMatchObject({ kind: 'contradiction', ref: 'a1', basis: 'znaliśmy się od lat' });
    const instruction = focusInstruction(focus!, caseData, caseData.suspects[0]);
    expect(instruction).toContain('nie znałem go');
    expect(instruction).toContain('znaliśmy się od lat');
  });

  it('wątek da się odtworzyć z samego trackera wiadomości', () => {
    const messages = transcript('a1');
    const focus = resolveFocus('contradiction', 'a1', caseData, [], messages, [lie]);
    expect(focus).toMatchObject({ kind: 'contradiction', ref: 'a1' });
  });
});
