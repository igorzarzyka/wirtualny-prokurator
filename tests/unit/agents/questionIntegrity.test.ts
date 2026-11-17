/** Pytanie musi być czytelne i nie może przypisywać nikomu cudzych słów. */

import { describe, expect, it } from 'vitest';
import type { CaseData, CharacterBrief, Message } from '../../../src/types';
import {
  looksGlued,
  looksMisformed,
  misattributedQuote,
  repeatedEvidenceQuestion,
  unquotedCitation,
  unsourcedQuote,
} from '../../../src/agents/Prosecutor';
import { alignNameForms } from '../../../src/lib/nameCases';
import { evasiveFallback } from '../../../src/agents/pipeline';

type QuestionContext = Parameters<typeof misattributedQuote>[1];

function suspect(id: string, fullName: string): CharacterBrief {
  return { id, fullName, role: 'świadek', color: 'cyan', gender: 'M', publicProfile: '' } as CharacterBrief;
}

const suspects = [suspect('S1', 'Leon Kowal'), suspect('S2', 'Jerzy Malec')];

function caseData(): CaseData {
  return {
    id: 'c',
    caseTitle: 'Sprawa',
    caseCode: 'T',
    synopsis: '',
    crimeDate: '2026-03-14',
    victim: { fullName: 'Roman Kret', role: 'właściciel', deathTime: '21:00' },
    suspects,
    keyEvidence: [],
    szczegolowePerSuspect: {},
    confrontationSequence: [],
    verificationQuestions: [],
    verdictTemplate: '',
    timelineConfig: { startHour: 19, endHour: 24, displayDate: '14.03.2026' },
  } as unknown as CaseData;
}

const said = (suspectId: string, text: string): Message => ({
  id: `m-${suspectId}-${text.length}`,
  sender: 'suspect',
  text,
  timestamp: new Date(),
  suspectId,
});

const ctx = (messages: Message[]) =>
  ({
    target: suspects[0],
    messages,
    caseData: caseData(),
    expectedFacts: [],
    phase: 'doprecyzowanie',
  }) as unknown as QuestionContext;

describe('looksGlued — pytanie nie może być sklejonym ciągiem', () => {
  it('rozpoznaje cytat wklejony wprost w nazwę źródła', () => {
    expect(
      looksGlued('Panie Kowal, powiedział Pan „nigdzie nie wychodziłem"Nagranie z kamery pokazuje co innego.')
    ).toBe(true);
    expect(looksGlued('Panie Kowal, twierdzi Pan, że nigdzie nie wychodziłemNagranie przeczy temu.')).toBe(true);
  });

  it('poprawne zdanie z cytatem przechodzi', () => {
    expect(
      looksGlued('Panie Kowal, powiedział Pan: „nigdzie nie wychodziłem", a nagranie z kamery pokazuje co innego.')
    ).toBe(false);
  });

  it('zdanie z nazwą własną w środku nie jest sklejeniem', () => {
    expect(looksGlued('Panie Kowal, czy był Pan wtedy w Pracowni Szkło i Drewno?')).toBe(false);
  });
});

describe('misattributedQuote — cytat podpisany właściwym nazwiskiem', () => {
  const messages = [
    said('S1', 'Byłem wtedy sam w piwnicy i nikogo tam nie widziałem.'),
    said('S2', 'Zamykałem warsztat razem z pomocnikiem do 23:15.'),
  ];

  it('wykrywa słowa przesłuchiwanego podpisane nazwiskiem innego świadka', () => {
    const text =
      'Panie Kowal, świadek Malec zeznał: „Byłem wtedy sam w piwnicy i nikogo tam nie widziałem". Jak to Pan wyjaśni?';
    expect(misattributedQuote(text, ctx(messages))).toBe('Jerzy Malec');
  });

  it('cytat zgodny z zeznaniem tej osoby przechodzi', () => {
    const text =
      'Panie Kowal, świadek Malec zeznał: „Zamykałem warsztat razem z pomocnikiem do 23:15". Czy to się zgadza?';
    expect(misattributedQuote(text, ctx(messages))).toBeNull();
  });

  it('pytanie bez cytatu nikogo nie obciąża', () => {
    expect(misattributedQuote('Panie Kowal, proszę opisać, co Pan robił po 21:00.', ctx(messages))).toBeNull();
  });
});

describe('unsourcedQuote — cytat w pytaniu musi paść w protokole albo w aktach', () => {
  const caseData = {
    suspects: [{ id: 'S1', fullName: 'Leon Kowal' }],
    victim: { fullName: 'Roman Kret' },
    keyEvidence: [{ id: 'ev', label: 'Wybita szyba w oknie piwnicy', description: 'Szybę wybito od wewnątrz.' }],
    synopsis: '',
  } as unknown as CaseData;
  const messages = [
    {
      id: 'a',
      sender: 'suspect',
      suspectId: 'S1',
      text: 'To nie była kradzież, tylko jej pozór.',
      timestamp: new Date(0),
    },
  ] as unknown as Message[];
  const ctx = { caseData, messages, target: caseData.suspects[0] } as unknown as QuestionContext;

  it('słowa, które padły (albo stoją w aktach), przechodzą; dopisane „kradzież, którą Pan opisał" — nie', () => {
    expect(unsourcedQuote('Panie Kowal, powiedział Pan: „tylko jej pozór". Dlaczego?', ctx)).toBeNull();
    expect(unsourcedQuote('Panie Kowal, dowód „Wybita szyba w oknie piwnicy" — proszę się odnieść.', ctx)).toBeNull();
    expect(unsourcedQuote('Panie Kowal, opisał Pan „kradzież z piwnicy przez okno". Kiedy?', ctx)).toBe(
      'kradzież z piwnicy przez okno'
    );
  });
});

describe('unquotedCitation — słowa z zeznań poza cudzysłowem', () => {
  const caseData = {
    suspects: [{ id: 'S1', fullName: 'Marek Lis' }],
    victim: { fullName: 'Roman Sobczak' },
    keyEvidence: [],
    synopsis: '',
  } as unknown as CaseData;
  const messages = [
    {
      id: 'a',
      sender: 'suspect',
      suspectId: 'S1',
      text: 'Wyniosłem pudło do auta, schowałem je pod siedzeniem i tam zostało.',
      timestamp: new Date(0),
    },
  ] as unknown as Message[];
  const ctx = { caseData, messages, target: caseData.suspects[0] } as unknown as QuestionContext;

  it('przepisane bez cudzysłowu zdanie świadka jest odrzucane; w cudzysłowie albo streszczone — przechodzi', () => {
    expect(
      unquotedCitation(
        'Panie Lis, powiedział Pan, że wyniosłem pudło do auta, schowałem je pod siedzeniem — co dalej?',
        ctx
      )
    ).not.toBeNull();
    expect(
      unquotedCitation(
        'Panie Lis, powiedział Pan: „Wyniosłem pudło do auta, schowałem je pod siedzeniem". Co dalej?',
        ctx
      )
    ).toBeNull();
    expect(unquotedCitation('Panie Lis, zeznał Pan, że pudło zostało w aucie. Co działo się potem?', ctx)).toBeNull();
  });
});

describe('unquotedCitation — słowa przytoczone w aktach', () => {
  it('treść wiadomości z opisu dowodu wpleciona bez cudzysłowu jest odrzucana; nazwa dowodu nie', () => {
    const caseData = {
      suspects: [{ id: 'S2', fullName: 'Ewa Szymańska' }],
      victim: { fullName: 'Roman Sobczak' },
      keyEvidence: [
        {
          id: 'ev',
          label: 'Korespondencja z telefonu',
          description: 'O 20:10 napisała: „Czekam przy wejściu. Wyjdź, musimy porozmawiać”.',
        },
      ],
      synopsis: '',
    } as unknown as CaseData;
    const ctx = { caseData, messages: [], target: caseData.suspects[0] } as unknown as QuestionContext;
    expect(
      unquotedCitation(
        'Pani Szymańska, napisała Pani Czekam przy wejściu. Wyjdź, musimy porozmawiać — co było dalej?',
        ctx
      )
    ).not.toBeNull();
    expect(
      unquotedCitation('Pani Szymańska, w związku z dowodem Korespondencja z telefonu, co było dalej?', ctx)
    ).toBeNull();
  });
});

describe('pytanie — zniekształcone słowa, słowo z zeznania, odmiana nazwiska', () => {
  it('zdublowana sylaba („wychodziłałam") to zniekształcenie; zwykłe słowa — nie', () => {
    expect(looksMisformed('Pani mówiła, że z domu nie wychodziłałam.')).toBe(true);
    expect(looksMisformed('Czy wychodził Pan z domu po 19:50?')).toBe(false);
  });

  it('słowo zeznania w pierwszej osobie wplecione bez cudzysłowu jest odrzucane', () => {
    const caseData = {
      suspects: [{ id: 'S2', fullName: 'Ewa Szymańska' }],
      victim: { fullName: 'Jan Ofiara' },
      keyEvidence: [],
      synopsis: '',
    } as unknown as CaseData;
    const messages = [
      { id: 'a', sender: 'suspect', suspectId: 'S2', text: 'Z domu nie wychodziłam.', timestamp: new Date(0) },
    ] as unknown as Message[];
    const ctx = { caseData, messages, target: caseData.suspects[0] } as unknown as QuestionContext;
    expect(
      unquotedCitation('Pani Szymańska, powiedziała Pani, że nie wychodziłam, a dane wskazują co innego?', ctx)
    ).toBe('wychodziłam');
    expect(
      unquotedCitation('Pani Szymańska, powiedziała Pani: „Z domu nie wychodziłam". Jak to wyjaśnić?', ctx)
    ).toBeNull();
  });

  it('imię i nazwisko w różnych przypadkach obok siebie są wyrównywane', () => {
    const people = [
      { fullName: 'Marek Lis', gender: 'M' },
      { fullName: 'Ewa Szymańska', gender: 'F' },
    ];
    expect(alignNameForms('Czy widział Pan samochód Marka Lis na parkingu?', people)).toBe(
      'Czy widział Pan samochód Marka Lisa na parkingu?'
    );
    expect(alignNameForms('Zeznanie Ewy Szymańska jest inne.', people)).toBe('Zeznanie Ewy Szymańskiej jest inne.');
    expect(alignNameForms('Marek Lis wyjechał o 20:10.', people)).toBe('Marek Lis wyjechał o 20:10.');
  });
});

describe('wątek odpowiedzi wymijającej', () => {
  const m = (
    id: string,
    sender: 'prosecutor' | 'suspect',
    suspectId: string,
    text: string,
    extra: Record<string, unknown> = {}
  ) => ({ id, sender, suspectId, text, timestamp: new Date(0), ...extra }) as unknown as Message;

  it('tekst awaryjny przytacza pytanie, do którego wraca (bez zwrotu z jego początku)', () => {
    const messages = [
      m('q1', 'prosecutor', 'S1', 'Panie Pierwszy, o czym rozmawiał Pan z prezesem przez telefon o 18:05?'),
      m('a1', 'suspect', 'S1', 'O różnych sprawach firmy.', { isEvasive: true }),
      m('q2', 'prosecutor', 'S1', 'Panie Pierwszy, gdzie był Pan o 22:40?'),
    ];
    expect(evasiveFallback(messages, 'a1')).toBe(
      'wracam do pytania: „o czym rozmawiał Pan z prezesem przez telefon o 18:05?". Proszę odpowiedzieć na nie wprost.'
    );
  });
});

describe('to samo pytanie o ten sam dowód', () => {
  const withEvidence = (): CaseData =>
    ({
      ...caseData(),
      keyEvidence: [
        {
          id: 'ev-monitoring',
          label: 'Monitoring tylnego wejścia sklepu',
          description: '',
          suspectIds: [],
          type: 'evidence',
        },
      ],
    }) as unknown as CaseData;
  const asked = (text: string, citedEvidenceId?: string): Message =>
    ({
      id: `p-${text.length}`,
      sender: 'prosecutor',
      text,
      timestamp: new Date(),
      suspectId: 'S1',
      ...(citedEvidenceId ? { citedEvidenceId } : {}),
    }) as Message;
  const first = asked(
    'Panie Kowal, monitoring tylnego wejścia sklepu pokazuje, że o 22:16 ktoś wszedł do środka. Co Pan wtedy robił?',
    'ev-monitoring'
  );
  const answer = said('S1', 'Byłem wtedy w piwnicy, nikogo nie widziałem.');

  it('drugie pytanie o ten sam dowód i tę samą godzinę po odpowiedzi to powtórzenie', () => {
    const again =
      'Panie Kowal, w związku z nagraniem z monitoringu tylnego wejścia sklepu z 22:16, proszę opisać, co Pan wtedy robił.';
    expect(
      repeatedEvidenceQuestion(again, { messages: [first, answer], caseData: withEvidence(), target: suspects[0] })
    ).toBe(first.text);
  });

  it('pytanie o ten sam dowód, ale o inną godzinę, nie jest powtórzeniem', () => {
    const other = 'Panie Kowal, monitoring tylnego wejścia sklepu nagrał też wyjście o 22:40. Gdzie Pan wtedy był?';
    expect(
      repeatedEvidenceQuestion(other, { messages: [first, answer], caseData: withEvidence(), target: suspects[0] })
    ).toBeNull();
  });

  it('dociśnięcie nowej sprzeczności z tym dowodem jest dozwolone', () => {
    const press =
      'Panie Kowal, monitoring tylnego wejścia sklepu pokazuje wejście o 22:16, a Pan mówi, że był w piwnicy. Proszę wyjaśnić.';
    expect(
      repeatedEvidenceQuestion(press, {
        messages: [first, answer],
        caseData: withEvidence(),
        target: suspects[0],
        forcedFocus: { kind: 'contradiction', ref: 'x' },
      })
    ).toBeNull();
  });
});
