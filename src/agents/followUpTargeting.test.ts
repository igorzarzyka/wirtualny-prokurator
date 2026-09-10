import { describe, expect, it } from 'vitest';
import { CaseData, CharacterBrief, CrossWitnessContradiction, Message } from '../types';
import { pickFollowUpFocus, resolveFocus } from './followUpTargeting';

function suspect(id: 'S1' | 'S2', overrides: Partial<CharacterBrief> = {}): CharacterBrief {
  return { id, fullName: `Testowy ${id}`, role: 'świadek', color: 'cyan', gender: 'M', publicProfile: '', ...overrides };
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
    const messages = [
      msg({ sender: 'prosecutor', suspectId: 'S1', focusKind: 'cross_witness', focusRef: 'x1' }),
    ];
    const focus = pickFollowUpFocus({ target: suspect('S1'), messages, caseData, crossWitness: [conflict('x1')] });
    expect(focus?.kind).not.toBe('cross_witness');
  });

  it('sprzeczność dotycząca kogoś innego nie trafia do tego świadka', () => {
    const other: CrossWitnessContradiction = {
      ...conflict('x9'),
      statementA: { suspectId: 'S2', text: 'a' },
      statementB: { suspectId: 'S2', text: 'b' },
    };
    const focus = pickFollowUpFocus({ target: suspect('S1'), messages: [], caseData: caseWith(), crossWitness: [other] });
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
    // Osoba z dowodami to zwykle ta najważniejsza — i właśnie ona nigdy nie dostawała
    // pytania o motyw, bo dowód zawsze był wyżej w rankingu. Dowód przedstawi konfrontacja.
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
  const question = msg({ id: 'q1', sender: 'prosecutor', suspectId: 'S1', text: 'O czym dokładnie rozmawiała Pani z ofiarą?' });
  const answer = msg({ id: 'a1', sender: 'suspect', suspectId: 'S1', text: 'O różnych sprawach.', isEvasive: true });

  it('niedociśnięta odpowiedź wymijająca jest tematem przed motywem, z przytoczonym pytaniem', () => {
    const caseData = caseWith({ synopsis: 'Ofiara prowadziła spółkę razem ze wspólnikiem, trwał spór o udziały i sukcesję.' });
    const focus = pickFollowUpFocus({ target: suspect('S1', { role: 'wspólnik ofiary' }), messages: [question, answer], caseData });
    expect(focus).toMatchObject({ kind: 'evasive', ref: 'a1', question: question.text, answer: answer.text });
  });

  it('po dopytaniu nie wraca', () => {
    const pressed = msg({ sender: 'prosecutor', suspectId: 'S1', focusKind: 'evasive', focusRef: 'a1' });
    const focus = pickFollowUpFocus({ target: suspect('S1'), messages: [question, answer, pressed], caseData: caseWith() });
    expect(focus?.kind).not.toBe('evasive');
  });

  it('resolveFocus odtwarza ją z trackera maszyny stanów', () => {
    expect(resolveFocus('evasive', 'a1', caseWith(), [], [question, answer])).toMatchObject({ kind: 'evasive', ref: 'a1' });
  });
});
