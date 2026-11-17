/** Reguły Parsera niezależne od modelu — testujemy normalizację jego odpowiedzi. */

import { describe, expect, it } from 'vitest';
import type { CaseData } from '../../../src/types';
import type { CaseRegistry } from '../../../src/lib/facts';
import type { ElementKind } from '../../../src/agents/AdmissionCheck';
import {
  clockOfOtherClause,
  confirmAdmissions,
  normalizeParseResult,
  ownSentenceClock,
  restatesAct,
  retractedSpan,
  withoutAttackEchoes,
} from '../../../src/agents/Parser';
import type { Fact } from '../../../src/lib/facts';

const caseData = {
  keyEvidence: [],
  suspects: [],
  knownLocations: {},
  victim: { fullName: 'Cezary Grabowski', role: 'ojciec', deathTime: '22:00' },
} as unknown as CaseData;
const answer = 'Nie planowałem tego. Uderzyłem go statuetką, to wymknęło się spod kontroli.';

function entity(overrides: Record<string, unknown>) {
  return { label: 'Zabójstwo ojca', type: 'event', suspectIds: ['S1'], isContradiction: false, ...overrides };
}

const ctx = (answerText: string) => ({ answerText, suspectId: 'S1', caseData });

const registry: CaseRegistry = {
  places: [{ key: 'gabinet', name: 'gabinet' }],
  objects: [
    { key: 'statuetka', name: 'statuetka', role: 'weapon' },
    { key: 'laptop', name: 'laptop', role: 'victim_property' },
  ],
  scenePlaces: ['gabinet'],
};
const withFacts = (answerText: string) => ({ ...ctx(answerText), facts: { registry, messageId: 'm7', seq: 7 } });
const fact = (overrides: Record<string, unknown>) => ({ subject: 'self', polarity: 'affirmed', ...overrides });

describe('normalizeParseResult — fakty odpowiedzi', () => {
  it('fakt z cytatem, który padł, dostaje id odpowiedzi, mówiącego i klucz przedmiotu', () => {
    const r = normalizeParseResult(
      { claims: [fact({ predicate: 'violence', object: 'victim', quote: 'Uderzyłem go statuetką' })] },
      withFacts(answer)
    );
    expect(r.claims).toEqual([
      expect.objectContaining({
        id: 't:m7#0',
        origin: { kind: 'testimony', messageId: 'm7', speakerId: 'S1', seq: 7 },
        subject: 'S1',
        predicate: 'violence',
        object: 'victim',
        polarity: 'affirmed',
      }),
    ]);
  });

  it('odpada fakt z cytatem spoza odpowiedzi; twierdzenie z godziną, która nie padła, zostaje bez godziny', () => {
    // Twierdzenie z niepewną godziną zostaje bez godziny; takie zaprzeczenie odpada.
    const r = normalizeParseResult(
      {
        claims: [
          fact({ predicate: 'violence', object: 'victim', quote: 'Przyznaję się do zabójstwa z premedytacją' }),
          fact({ predicate: 'presence', place: 'gabinet', at: '22:00', quote: 'Uderzyłem go statuetką' }),
          fact({
            predicate: 'presence',
            place: 'gabinet',
            at: '22:00',
            polarity: 'denied',
            quote: 'to wymknęło się spod kontroli',
          }),
        ],
      },
      withFacts(answer)
    );
    expect(r.claims).toHaveLength(1);
    expect(r.claims?.[0].time).toBeUndefined();
  });

  it('lekko przeformułowany cytat kotwiczy się w zdaniu odpowiedzi, które zawiera większość jego treści', () => {
    const text = 'Podniosłem głos, on też. Złapałem klucz francuski i uderzyłem go — raz, w głowę, z boku. On upadł.';
    const r = normalizeParseResult(
      {
        claims: [
          fact({
            predicate: 'violence',
            object: 'victim',
            quote: 'złapałem klucz francuski, uderzyłem go raz w głowę z boku',
          }),
        ],
      },
      withFacts(text)
    );
    expect(r.claims?.[0].quote).toBe('Złapałem klucz francuski i uderzyłem go — raz, w głowę, z boku.');
  });

  it('osoba z listy jako podmiot musi paść w odpowiedzi albo pytaniu — „żona" mówiącego nie staje się żoną ofiary', () => {
    const data = {
      ...caseData,
      suspects: [
        { id: 'S1', fullName: 'Leon Kowal' },
        { id: 'S4', fullName: 'Irena Kret' },
      ],
    } as unknown as CaseData;
    const text = 'Żona kładzie się wcześnie, koło dwudziestej pierwszej już zwykle śpi.';
    const r = normalizeParseResult(
      {
        claims: [fact({ subject: 'S4', predicate: 'presence', place: 'dom:self', quote: 'Żona kładzie się wcześnie' })],
      },
      { ...withFacts(text), caseData: data }
    );
    expect(r.claims?.[0].subject).toBe('other:osoba nieustalona');
    const named = normalizeParseResult(
      { claims: [fact({ subject: 'S4', predicate: 'presence', place: 'dom:self', quote: 'Irena Kret była w domu' })] },
      { ...withFacts('Irena Kret była w domu.'), caseData: data }
    );
    expect(named.claims?.[0].subject).toBe('S4');
  });

  it('zwyczaj („zwykle", „mieszkam sama") jest oznaczony i niczemu nie przeczy', () => {
    const r = normalizeParseResult(
      { claims: [fact({ predicate: 'presence', place: 'dom:self', habitual: true, quote: 'Mieszkam sama' })] },
      withFacts('Mieszkam sama, w swoim mieszkaniu.')
    );
    expect(r.claims?.[0].habitual).toBe(true);
  });

  it('bez rejestru i tożsamości odpowiedzi fakty nie powstają', () => {
    const r = normalizeParseResult(
      { claims: [fact({ predicate: 'violence', object: 'victim', quote: 'Uderzyłem go' })] },
      ctx(answer)
    );
    expect(r.claims).toBeUndefined();
  });
});

describe('normalizeParseResult — przyznania wyłącznie z faktów', () => {
  it('fakt przemocy wobec ofiary → przyznanie do czynu z etykietą faktu; encje modelu nie tworzą węzłów', () => {
    const r = normalizeParseResult(
      {
        extractedEntities: [entity({ label: 'Uderzenie ofiary statuetką' })],
        claims: [
          fact({
            predicate: 'violence',
            object: 'victim',
            quote: 'Uderzyłem go statuetką',
            label: 'Uderzenie statuetką',
          }),
        ],
      },
      withFacts(answer)
    );
    expect(r.admissions).toEqual([{ quote: 'Uderzyłem go statuetką', scope: 'act', label: 'Uderzenie statuetką' }]);
    // Graf powstaje z faktów, nie z osobnej listy encji.
    expect(r.extractedEntities).toHaveLength(0);
  });

  it('„kradzież — tak, ale nie ja go zabiłem" → tylko przyznanie elementu', () => {
    const text = 'Kradzież — tak, zabrałem laptopa. Ale nie ja go zabiłem.';
    const r = normalizeParseResult(
      {
        claims: [
          fact({
            predicate: 'action',
            actionType: 'take',
            verb: 'zabrać',
            object: 'laptop',
            crimeLink: 'element',
            quote: 'zabrałem laptopa',
          }),
          fact({ predicate: 'violence', object: 'victim', polarity: 'denied', quote: 'nie ja go zabiłem' }),
        ],
      },
      withFacts(text)
    );
    expect(r.admissions).toEqual([expect.objectContaining({ scope: 'element', quote: 'zabrałem laptopa' })]);
  });

  it('przyznanie do czynu przechodzi przez drugie, niezależne odczytanie — zaprzeczenie odpada', async () => {
    // Zaprzeczenie w wypowiedzi złożonej nie może zostać przyznaniem — rozstrzyga drugie odczytanie zdania.
    const text = 'Kłóciliśmy się. Ale to nie znaczy, że ja go zabiłem.';
    const raw = { claims: [fact({ predicate: 'violence', object: 'victim', quote: 'ja go zabiłem' })] };
    const asked: string[] = [];
    const rejecting = async (input: { sentence: string }) => {
      asked.push(input.sentence);
      return false;
    };
    const r = await confirmAdmissions(raw, withFacts(text), rejecting);
    expect(asked).toEqual(['Ale to nie znaczy, że ja go zabiłem.']);
    expect(r.claims).toBeUndefined();
    expect(r.admissions).toBeUndefined();

    const confirming = async () => true;
    const kept = await confirmAdmissions(
      { claims: [fact({ predicate: 'violence', object: 'victim', quote: 'Uderzyłem go statuetką' })] },
      withFacts(answer),
      confirming
    );
    expect(kept.admissions?.[0].scope).toBe('act');
  });

  it('awaria drugiego odczytania nie kasuje przyznania z cytatem', async () => {
    const r = await confirmAdmissions(
      { claims: [fact({ predicate: 'violence', object: 'victim', quote: 'Uderzyłem go statuetką' })] },
      withFacts(answer),
      async () => null
    );
    expect(r.admissions?.[0].scope).toBe('act');
  });

  it('drugie odczytanie pyta tylko o przyznania do czynu — inne fakty nie kosztują wywołania', async () => {
    let calls = 0;
    await confirmAdmissions(
      { claims: [fact({ predicate: 'action', actionType: 'take', object: 'laptop', quote: 'Uderzyłem go' })] },
      withFacts(answer),
      async () => {
        calls++;
        return true;
      }
    );
    expect(calls).toBe(0);
  });

  it('upozorowanie włamania po zdarzeniu to element, nie czyn', () => {
    const text = 'Potem zrobiłem to, żeby wyglądało to na włamanie.';
    const r = normalizeParseResult(
      {
        claims: [
          fact({
            predicate: 'action',
            actionType: 'conceal',
            verb: 'upozorować',
            object: 'włamanie',
            crimeLink: 'element',
            relativeToAct: 'after',
            quote: 'żeby wyglądało to na włamanie',
          }),
        ],
      },
      withFacts(text)
    );
    expect(r.admissions?.map((a) => a.scope)).toEqual(['element']);
  });

  it('ukrycie zwykłej rzeczy bez osadzenia w czasie, u osoby bez przyznania do ataku, elementem nie jest', () => {
    const text = 'Zaniosłem teczkę do samochodu i schowałem ją w bagażniku.';
    const r = normalizeParseResult(
      {
        claims: [
          fact({
            predicate: 'action',
            actionType: 'conceal',
            object: 'teczka',
            crimeLink: 'element',
            quote: 'schowałem ją w bagażniku',
          }),
        ],
      },
      withFacts(text)
    );
    expect(r.admissions).toBeUndefined();
  });

  it('ukrywany romans nie jest przyznaniem — nie jest ani przemocą, ani elementem czynu', () => {
    const text = 'Tak, to prawda. Byliśmy razem, w sensie... mieliśmy romans.';
    const r = normalizeParseResult(
      { claims: [fact({ predicate: 'contact', object: 'victim', channel: 'meet', quote: 'mieliśmy romans' })] },
      withFacts(text)
    );
    expect(r.admissions).toBeUndefined();
  });

  it('przyznanie zgłoszone w starym formacie (pole admission) niczego już nie tworzy', () => {
    const r = normalizeParseResult(
      { admission: { quote: 'Uderzyłem go statuetką', scope: 'czyn' } },
      withFacts(answer)
    );
    expect(r.admissions).toBeUndefined();
  });
});

describe('normalizeParseResult — motyw i odwołanie wersji', () => {
  const rich = 'Wyśmiał mnie przy wszystkich, kiedy mówiłem o udziałach w firmie. Tak, wysłałem ten e-mail.';

  it('motyw: cytat, który padł, i kategoria powodu — cel ukrycia czynu motywem nie jest', () => {
    expect(
      normalizeParseResult(
        { motive: { quote: 'Wyśmiał mnie przy wszystkich, kiedy mówiłem o udziałach', kind: 'conflict' } },
        ctx(rich)
      ).motives?.[0]
    ).toEqual({ quote: 'Wyśmiał mnie przy wszystkich, kiedy mówiłem o udziałach', kind: 'conflict' });
    expect(
      normalizeParseResult({ motive: { quote: 'Chodziło o spadek po matce', kind: 'conflict' } }, ctx(rich))
        .motives?.[0]
    ).toBeUndefined();
    // Kategoria spoza słownika albo jej brak — brak motywu.
    expect(
      normalizeParseResult({ motive: { quote: 'Wyśmiał mnie przy wszystkich', kind: 'concealment' } }, ctx(rich))
        .motives?.[0]
    ).toBeUndefined();
    expect(
      normalizeParseResult({ motive: { quote: 'Wyśmiał mnie przy wszystkich' } }, ctx(rich)).motives?.[0]
    ).toBeUndefined();
  });

  it('okoliczności czynu biorą się wyłącznie ze sposobu własnego ataku — kategoria ze słownika, cytat musi paść', () => {
    const text = 'Uderzyłem go, nie planowałem tego, to się stało nagle.';
    const violence = (overrides: Record<string, unknown>) =>
      normalizeParseResult(
        { claims: [fact({ predicate: 'violence', object: 'victim', quote: 'Uderzyłem go', ...overrides })] },
        withFacts(text)
      ).circumstances?.[0];
    expect(violence({ manner: 'no_intent', mannerQuote: 'nie planowałem tego' })).toEqual({
      quote: 'nie planowałem tego',
      kind: 'no_intent',
    });
    expect(violence({ manner: 'afekt', mannerQuote: 'nie planowałem tego' })).toBeUndefined();
    expect(violence({ manner: 'no_intent', mannerQuote: 'działałem w szale' })).toBeUndefined();
    // Pole `circumstance` od modelu samo niczego nie tworzy.
    expect(
      normalizeParseResult({ circumstance: { quote: 'nie planowałem tego', kind: 'no_intent' } }, withFacts(text))
        .circumstances
    ).toBeUndefined();
  });

  it('odwołanie wersji zgłoszone przez model nie jest przyjmowane — ustala je silnik z faktów', () => {
    const r = normalizeParseResult({ retraction: { quote: 'Tak, wysłałem ten e-mail', earlierClaim: 'x' } }, ctx(rich));
    expect(r.retraction).toBeUndefined();
  });

  it('jawne przyznanie do wcześniejszej nieprawdy — kategoria od modelu, cytat musi paść', () => {
    const text = 'Dobrze, wcześniej nie powiedziałam wszystkiego. Łączył nas romans.';
    expect(
      normalizeParseResult({ admitsLying: { quote: 'wcześniej nie powiedziałam wszystkiego' } }, ctx(text)).retraction
    ).toEqual({
      quote: 'wcześniej nie powiedziałam wszystkiego',
    });
    expect(normalizeParseResult({ admitsLying: { quote: 'skłamałam' } }, ctx(text)).retraction).toBeUndefined();
  });
});

describe('normalizeParseResult — odpowiedź wymijająca', () => {
  const question = 'Pani Sońska, o czym dokładnie rozmawiała Pani z pokrzywdzonym?';

  it('pytanie o konkret i odpowiedź bez konkretu (kategorie od modelu) → wymijająca', () => {
    const r = normalizeParseResult(
      { questionAsks: 'specifics', answerSpecifics: 'none' },
      { answerText: 'O różnych sprawach firmowych.', suspectId: 'S1', caseData, lastQuestion: question }
    );
    expect(r.evasive).toBe(true);
  });

  it('odpowiedź z konkretem nie jest wymijająca', () => {
    const r = normalizeParseResult(
      { questionAsks: 'specifics', answerSpecifics: 'some' },
      { answerText: 'O przelewie na 40 tysięcy dla firmy Delta.', suspectId: 'S1', caseData, lastQuestion: question }
    );
    expect(r.evasive).toBe(false);
  });
});

describe('normalizeParseResult — odporność na śmieci od modelu', () => {
  it('pusta albo zepsuta odpowiedź modelu daje puste listy, bez wyjątku', () => {
    const empty = normalizeParseResult(null, { answerText: 'x', suspectId: 'S1', caseData });
    expect(empty.extractedEntities).toEqual([]);
    expect(empty.detectedContradiction).toBeNull();
    expect(normalizeParseResult({ claims: 'nie lista' }, withFacts('x')).claims).toBeUndefined();
  });

  it('sprzeczność i encje zgłoszone przez model są ignorowane — ustala je silnik z faktów', () => {
    const r = normalizeParseResult(
      { detectedContradiction: 'X twierdzi A, a dowód mówi B', extractedEntities: [entity({ isContradiction: true })] },
      { answerText: 'x', suspectId: 'S1', caseData }
    );
    expect(r.detectedContradiction).toBeNull();
    expect(r.extractedEntities).toEqual([]);
  });
});

describe('normalizeParseResult — wzmianki o miejscach do mapy', () => {
  it('do mapy idą nazwy i adresy, które padły; ogólnik i nazwa spoza odpowiedzi odpadają', () => {
    const text = 'Po pracy poszedłem do domu, po drodze wstąpiłem do sklepu na Klonowej 4.';
    const r = normalizeParseResult({ extractedLocations: ['dom', 'Klonowej 4', 'Galeria Mokotów'] }, ctx(text));
    expect(r.extractedLocations).toEqual(['Klonowej 4']);
  });
});

describe('przyznanie na końcu długiej odpowiedzi i okoliczności czynu', () => {
  const confession =
    'Przyjechałem o 19:20. Rozmawialiśmy w garażu. Podniosłem głos, on też. Odepchnął mnie. Chwyciłem klucz francuski i uderzyłem. Raz. ' +
    'Około 20:40 już nie żył. Wtedy wpadłem w panikę. Wybiłem szybę od środka i zabrałem sejf. ' +
    'Nie planowałem tego wcześniej, w tamtym momencie, w panice, napisałem do lombardu. Zabiłem go, panie prokuratorze.';
  const filler = (i: number) =>
    fact({ predicate: 'presence', place: 'gabinet', quote: 'Rozmawialiśmy w garażu', label: `f${i}` });

  it('fakt czynu podany jako ostatni nie wypada za limitem — o kolejności decyduje kategoria, nie pozycja', () => {
    const claims = [
      ...Array.from({ length: 15 }, (_, i) => filler(i)),
      fact({ predicate: 'violence', object: 'victim', crimeLink: 'act', quote: 'Zabiłem go, panie prokuratorze' }),
    ];
    const r = normalizeParseResult({ claims }, withFacts(confession));
    expect(r.claims).toHaveLength(14);
    expect(r.admissions?.[0]).toMatchObject({ scope: 'act', quote: 'Zabiłem go, panie prokuratorze' });
  });

  it('„w panice napisałem do lombardu" to okoliczność innej czynności — nie uruchamia uwagi o afekcie', () => {
    const r = normalizeParseResult(
      {
        claims: [
          fact({
            predicate: 'violence',
            object: 'victim',
            quote: 'Chwyciłem klucz francuski i uderzyłem',
            manner: 'sudden_emotion',
            mannerQuote: 'w panice, napisałem do lombardu',
          }),
          fact({ predicate: 'contact', object: 'lombard', channel: 'message', quote: 'napisałem do lombardu' }),
        ],
      },
      withFacts(confession)
    );
    expect(r.circumstances?.[0]).toBeUndefined();
  });

  it('opis chwili ataku tuż przy uderzeniu jest okolicznością czynu', () => {
    const r = normalizeParseResult(
      {
        claims: [
          fact({
            predicate: 'violence',
            object: 'victim',
            quote: 'Chwyciłem klucz francuski i uderzyłem',
            manner: 'sudden_emotion',
            mannerQuote: 'Podniosłem głos, on też',
          }),
        ],
      },
      withFacts(confession)
    );
    expect(r.circumstances?.[0]).toEqual({ quote: 'Podniosłem głos, on też', kind: 'sudden_emotion' });
  });

  it('drugie odczytanie dostaje poprzednie zdania (zaimek „go") i może odrzucić cytat o okolicznościach', async () => {
    const inputs: Array<{ context?: string; mannerQuote?: string }> = [];
    const reader = async (input: { context?: string; mannerQuote?: string }) => {
      inputs.push(input);
      return { admits: true, mannerAtAct: false };
    };
    const text = 'Podniosłem głos, on też. Odepchnął mnie. Zabiłem go, panie prokuratorze.';
    const r = await confirmAdmissions(
      {
        claims: [
          fact({
            predicate: 'violence',
            object: 'victim',
            quote: 'Zabiłem go',
            manner: 'sudden_emotion',
            mannerQuote: 'Podniosłem głos, on też',
          }),
        ],
      },
      withFacts(text),
      reader
    );
    expect(inputs[0].context).toBe('Podniosłem głos, on też. Odepchnął mnie.');
    expect(inputs[0].mannerQuote).toBe('Podniosłem głos, on też');
    expect(r.admissions?.[0].scope).toBe('act');
    expect(r.circumstances?.[0]).toBeUndefined();
  });
});

describe('normalizeParseResult — pobyt do końca wieczoru', () => {
  it('„to: end" to koniec badanego okresu; „from: start" NIE jest przyjmowane — początek domyka poprzednia chwila', () => {
    // Pobyt rozpoczęty w trakcie okresu nie zaczyna się od początku osi.
    const text = 'Resztę wieczoru spędziłem u siebie.';
    const r = normalizeParseResult(
      {
        claims: [
          fact({
            predicate: 'presence',
            place: 'dom:self',
            from: 'start',
            to: 'end',
            quote: 'Resztę wieczoru spędziłem u siebie',
          }),
        ],
      },
      withFacts(text)
    );
    expect(r.claims?.[0].time).toEqual({ to: 1439 });
    expect(r.claims?.[0].untilEnd).toBe(true);
  });
});

describe('restatesAct — cytat okoliczności to nie sam opis ataku', () => {
  it('powtórzony opis ciosu nie jest cytatem o zamiarze; zdanie o zamiarze — jest', () => {
    expect(restatesAct('Popchnąłem go z całej siły na regał', 'Popchnąłem go z całej siły na regał')).toBe(true);
    expect(restatesAct('Nie chciałem mu zrobić krzywdy', 'Popchnąłem go z całej siły')).toBe(false);
    expect(restatesAct('w złości', 'w złości uderzyłem go')).toBe(false);
  });
});

describe('okoliczności czynu — emocje i zamiar osobno', () => {
  const confession =
    'Wyrwałem się i popchnąłem go na regał. Upadł i się nie ruszał. Nie chciałem mu zrobić krzywdy, byłem roztrzęsiony i zły.';
  const violence = fact({
    predicate: 'violence',
    object: 'victim',
    crimeLink: 'act',
    quote: 'popchnąłem go na regał',
    manner: 'sudden_emotion',
    mannerQuote: 'byłem roztrzęsiony i zły',
  });

  it('jedna odpowiedź daje i emocje, i brak zamiaru — zamiar wskazany przez drugie odczytanie, dosłownie z odpowiedzi', async () => {
    const inputs: Array<{ scope: string; answer?: string }> = [];
    const reader = async (input: { scope: string; answer?: string }) => {
      inputs.push(input);
      return { admits: true, mannerAtAct: true, noIntent: 'Nie chciałem mu zrobić krzywdy' };
    };
    const r = await confirmAdmissions({ claims: [violence] }, withFacts(confession), reader);
    // Zamiar to osobne pytanie o całą odpowiedź.
    expect(inputs.map((x) => x.scope)).toEqual(['act', 'intent']);
    expect(inputs[1].answer).toBe(confession);
    expect(r.circumstances).toEqual([
      { quote: 'byłem roztrzęsiony i zły', kind: 'sudden_emotion' },
      { quote: 'Nie chciałem mu zrobić krzywdy', kind: 'no_intent' },
    ]);
  });

  it('fragment o zamiarze, który nie padł w odpowiedzi, nie tworzy okoliczności', async () => {
    const reader = async () => ({ admits: true, mannerAtAct: true, noIntent: 'chciałem go tylko nastraszyć' });
    const r = await confirmAdmissions({ claims: [violence] }, withFacts(confession), reader);
    expect(r.circumstances).toEqual([{ quote: 'byłem roztrzęsiony i zły', kind: 'sudden_emotion' }]);
  });

  it('zamiar w odpowiedzi BEZ przyznania liczy się tylko po wcześniejszym przyznaniu do ataku', async () => {
    const followUp = 'Nie, nie chciałem mu zrobić krzywdy. Chciałem tylko, żeby zszedł mi z drogi.';
    const scopes: string[] = [];
    const reader = async (input: { scope: string }) => {
      scopes.push(input.scope);
      return { admits: null, noIntent: 'Chciałem tylko, żeby zszedł mi z drogi' };
    };
    const parsed = { claims: [], intent: { quote: 'nie chciałem mu zrobić krzywdy' } };
    const without = await confirmAdmissions(parsed, withFacts(followUp), reader);
    expect(without.circumstances).toBeUndefined();
    expect(scopes).toEqual([]);
    const after = await confirmAdmissions(
      parsed,
      { ...withFacts(followUp), facts: { registry, messageId: 'm8', seq: 8, priorAct: true } },
      reader
    );
    expect(scopes).toEqual(['intent']);
    expect(after.circumstances).toEqual([{ quote: 'Chciałem tylko, żeby zszedł mi z drogi', kind: 'no_intent' }]);
  });
});

describe('motyw — powód samej osoby, nie przytoczone cudze słowa', () => {
  it('cudze słowa w cudzysłowie albo w mowie zależnej („powiedział, że…") odpadają; własny powód zostaje', async () => {
    const text =
      'Kłóciliśmy się o awans. Powiedział, że się do zarządu nie nadaję. Szef napisał mi: „nie nadajesz się do tej pracy". Bez awansu tracę dodatek.';
    const seen: string[] = [];
    const reader = async (input: { scope: string; sentence: string }) => {
      seen.push(input.sentence);
      return true;
    };
    const r = await confirmAdmissions(
      {
        claims: [],
        motive: [
          { quote: 'nie nadajesz się do tej pracy', kind: 'conflict' },
          { quote: 'Powiedział, że się do zarządu nie nadaję', kind: 'conflict' },
          { quote: 'Kłóciliśmy się o awans', kind: 'conflict' },
          { quote: 'Bez awansu tracę dodatek', kind: 'reason' },
        ],
      },
      withFacts(text),
      reader
    );
    expect(seen).toEqual([]);
    expect(r.motives).toEqual([
      { quote: 'Kłóciliśmy się o awans', kind: 'conflict' },
      { quote: 'Bez awansu tracę dodatek', kind: 'reason' },
    ]);
  });
});

describe('element czynu — kategoria czynności rozstrzyga kod, drugie odczytanie tylko weto', () => {
  it('zwykła czynność (nie zabranie, nie ukrycie) zostaje jako fakt, nie jako przyznanie — bez pytania modelu', async () => {
    const text = 'Pomogłem mu przenieść skrzynię do piwnicy.';
    const move = fact({
      predicate: 'action',
      actionType: 'other',
      object: 'skrzynia',
      crimeLink: 'element',
      quote: 'Pomogłem mu przenieść skrzynię do piwnicy',
    });
    let calls = 0;
    const r = await confirmAdmissions({ claims: [move] }, withFacts(text), async () => {
      calls++;
      return true;
    });
    expect(calls).toBe(0);
    expect(r.claims).toHaveLength(1);
    expect(r.admissions).toBeUndefined();
  });

  it('element, którego zdanie nie przypisuje mówiącemu (zaprzeczenie, cudzy czyn), odpada razem z faktem', async () => {
    const text = 'To nie ja przeniosłem ciało do piwnicy.';
    const body = fact({
      predicate: 'action',
      actionType: 'conceal',
      object: 'victim',
      crimeLink: 'element',
      quote: 'przeniosłem ciało do piwnicy',
    });
    const r = await confirmAdmissions({ claims: [body] }, withFacts(text), async () => false);
    expect(r.claims).toBeUndefined();
    const kept = await confirmAdmissions(
      { claims: [body] },
      withFacts('Potem przeniosłem ciało do piwnicy.'),
      async () => true
    );
    expect(kept.admissions?.map((a) => a.scope)).toEqual(['element']);
  });
});

describe('godzina zdania należy do ruchu, przy którym stoi', () => {
  it('„wyszedłem z galerii około 19:25 i pojechałem do domu" — godzina tylko przy wyjściu', () => {
    const text = 'Z galerii wyszedłem około 19:25 i pojechałem do domu.';
    const r = normalizeParseResult(
      {
        claims: [
          fact({ predicate: 'departure', place: 'gabinet', at: '19:25', quote: 'Z galerii wyszedłem około 19:25' }),
          fact({ predicate: 'arrival', place: 'dom:self', at: '19:25', quote: 'pojechałem do domu' }),
        ],
      },
      withFacts(text)
    );
    const [left, home] = r.claims ?? [];
    expect(left.time).toEqual({ from: 19 * 60 + 25, to: 19 * 60 + 25 });
    expect(home.time).toBeUndefined();
  });

  it('dwie godziny w zdaniu — każdy ruch zostaje przy swojej', () => {
    const text = 'Wyszedłem o 19:25 i byłem w domu o 19:50.';
    const r = normalizeParseResult(
      {
        claims: [
          fact({ predicate: 'departure', place: 'gabinet', at: '19:25', quote: 'Wyszedłem o 19:25' }),
          fact({ predicate: 'arrival', place: 'dom:self', at: '19:50', quote: 'byłem w domu o 19:50' }),
        ],
      },
      withFacts(text)
    );
    expect(r.claims?.map((c) => c.time?.from)).toEqual([19 * 60 + 25, 19 * 60 + 50]);
  });
});

describe('zamiar i motyw — osobne pytania drugiego odczytania', () => {
  const answerText = 'Uderzyłem go raz. Chciałem go tylko odsunąć od drzwi, nic więcej.';
  const blow = fact({ predicate: 'violence', object: 'victim', crimeLink: 'act', quote: 'Uderzyłem go raz' });

  it('brak zamiaru ustala wskazanie fragmentu w całej odpowiedzi; sam kandydat Parsera — nie', async () => {
    const scopes: string[] = [];
    const reader = (noIntent: string | null) => async (input: { scope: string }) => {
      scopes.push(input.scope);
      return input.scope === 'intent' ? { admits: null, noIntent } : true;
    };
    const parsed = { claims: [blow], intent: { quote: 'Chciałem go tylko odsunąć od drzwi' } };
    const found = await confirmAdmissions(parsed, withFacts(answerText), reader('Chciałem go tylko odsunąć od drzwi'));
    expect(scopes).toEqual(['act', 'intent']);
    expect(found.circumstances).toEqual([{ quote: 'Chciałem go tylko odsunąć od drzwi', kind: 'no_intent' }]);
    const notFound = await confirmAdmissions(parsed, withFacts(answerText), reader(null));
    expect(notFound.circumstances).toBeUndefined();
  });

  it('motyw zastępowany WŁASNĄ częścią zdania; same cudze słowa — motyw odpada (bez pytania modelu)', async () => {
    const text = 'Kłóciliśmy się o premię, on mówił, że na nią nie zasługuję. Powiedział, że jestem leniwy.';
    const scopes: string[] = [];
    const reader = async (input: { scope: string }) => {
      scopes.push(input.scope);
      return true;
    };
    const r = await confirmAdmissions(
      {
        claims: [],
        motive: [
          { quote: 'Kłóciliśmy się o premię, on mówił, że na nią nie zasługuję', kind: 'conflict' },
          { quote: 'Powiedział, że jestem leniwy', kind: 'conflict' },
        ],
      },
      withFacts(text),
      reader
    );
    expect(r.motives).toEqual([{ quote: 'Kłóciliśmy się o premię', kind: 'conflict' }]);
    expect(scopes).toEqual([]);
  });
});

describe('element czynu — rodzaj czynności z drugiego odczytania', () => {
  const text =
    'Upadł i nie wstawał. Próbowałem go podnieść i polewałem mu twarz wodą. Potem wyniosłem laptop do samochodu.';
  const help = fact({
    predicate: 'action',
    actionType: 'conceal',
    object: 'victim',
    crimeLink: 'element',
    quote: 'Próbowałem go podnieść i polewałem mu twarz wodą',
  });
  const took = fact({
    predicate: 'action',
    actionType: 'take',
    object: 'laptop',
    crimeLink: 'element',
    quote: 'wyniosłem laptop do samochodu',
  });
  const reader =
    (kindOf: (sentence: string) => ElementKind | null) => async (input: { scope: string; sentence: string }) =>
      input.scope === 'kind' ? { admits: null, kind: kindOf(input.sentence) } : true;

  it('czynność, którą drugie odczytanie uznaje za inną niż ukrycie czy zabranie, zostaje faktem, ale nie elementem', async () => {
    const r = await confirmAdmissions(
      { claims: [help, took] },
      withFacts(text),
      reader((s) => (s.includes('polewałem') ? 'other' : 'take'))
    );
    const kept = r.claims?.find((c) => c.quote.includes('polewałem'));
    expect(kept).toMatchObject({ predicate: 'action', actionType: 'other' });
    expect(kept?.crimeLink).toBeUndefined();
    expect(r.admissions).toEqual([
      expect.objectContaining({ scope: 'element', quote: 'wyniosłem laptop do samochodu' }),
    ]);
  });

  it('ukrycie potwierdzone albo brak odczytu rodzaju — element zostaje', async () => {
    const hidden = await confirmAdmissions(
      { claims: [help] },
      withFacts(text),
      reader(() => 'hide')
    );
    expect(hidden.admissions?.map((a) => a.scope)).toEqual(['element']);
    const unread = await confirmAdmissions(
      { claims: [help] },
      withFacts(text),
      reader(() => null)
    );
    expect(unread.admissions?.map((a) => a.scope)).toEqual(['element']);
  });
});

describe('zamiar obok zdania zapisanego jako wiedza z kategorią „act"', () => {
  it('brak zamiaru potwierdzony drugim odczytaniem zostaje okolicznością — to nie powtórzony opis ataku', () => {
    const text = 'Pchnąłem go na regał. Nie chciałem mu zrobić krzywdy, byłem przerażony.';
    const r = normalizeParseResult(
      {
        claims: [
          fact({ predicate: 'violence', object: 'victim', crimeLink: 'act', quote: 'Pchnąłem go na regał' }),
          fact({ predicate: 'knowledge', object: 'zamiar', crimeLink: 'act', quote: 'Nie chciałem mu zrobić krzywdy' }),
        ],
      },
      { ...withFacts(text), intentQuotes: ['Nie chciałem mu zrobić krzywdy'] }
    );
    expect(r.circumstances).toEqual(
      expect.arrayContaining([{ quote: 'Nie chciałem mu zrobić krzywdy', kind: 'no_intent' }])
    );
    expect(r.admissions).toEqual([expect.objectContaining({ scope: 'act', quote: 'Pchnąłem go na regał' })]);
  });
});

describe('treść odwołana w przyznaniu się do kłamstwa', () => {
  it('„skłamałem, że nie byłem w gabinecie" nie daje nowego zaprzeczenia; to, co osoba mówi dalej, zostaje', () => {
    const text = 'Skłamałem w tym, że nie byłem w gabinecie. Byłem tam do 21:40.';
    const r = normalizeParseResult(
      {
        claims: [
          fact({ predicate: 'presence', place: 'gabinet', polarity: 'denied', quote: 'nie byłem w gabinecie' }),
          fact({
            predicate: 'presence',
            place: 'gabinet',
            to: '21:40',
            polarity: 'affirmed',
            quote: 'Byłem tam do 21:40',
          }),
        ],
        admitsLying: { quote: 'Skłamałem w tym, że nie byłem w gabinecie' },
      },
      withFacts(text)
    );
    expect(r.claims?.map((c) => c.quote)).toEqual(['Byłem tam do 21:40']);
    expect(r.retraction).toEqual({ quote: 'Skłamałem w tym, że nie byłem w gabinecie' });
  });

  it('bez spójnika „że" w przyznaniu nic nie jest odcinane', () => {
    expect(retractedSpan('Skłamałem wcześniej', 'Skłamałem wcześniej. Byłem tam.')).toBeNull();
  });
});

describe('rodzaj czynności — także przy ukryciu, które elementem stanie się dopiero później', () => {
  it('„przetarłem sznurek" bez przyznania w tej odpowiedzi też jest czytane; „inna" czynność traci kategorię ukrycia', async () => {
    const text = 'Związał mi ręce. Przetarłem sznurek o kant stołu i uwolniłem się.';
    const rubbed = fact({
      predicate: 'action',
      actionType: 'conceal',
      object: 'sznurek',
      quote: 'Przetarłem sznurek o kant stołu',
    });
    const scopes: string[] = [];
    const r = await confirmAdmissions({ claims: [rubbed] }, withFacts(text), async (input: { scope: string }) => {
      scopes.push(input.scope);
      return input.scope === 'kind' ? { admits: null, kind: 'other' as const } : true;
    });
    expect(scopes).toEqual(['kind']);
    expect(r.claims?.[0]).toMatchObject({ predicate: 'action', actionType: 'other' });
  });
});

describe('ownSentenceClock — godzina należy do czasownika, przy którym stoi', () => {
  const mk = (id: string, quote: string, predicate: Fact['predicate'], extra: Partial<Fact> = {}): Fact =>
    ({
      id,
      origin: { kind: 'testimony', messageId: 'm', speakerId: 'S1', seq: 1 },
      subject: 'S1',
      predicate,
      polarity: 'affirmed',
      quote,
      time: { from: 1325, to: 1325 },
      ...extra,
    }) as Fact;

  it('kilka czynności w jednym zdaniu: godzinę zachowuje tylko pierwsza po niej', () => {
    const answer = 'O 22:05 schowałem listy, spaliłem zdjęcia i zabrałem teczkę.';
    const out = ownSentenceClock(
      [
        mk('a', 'schowałem listy', 'action', { object: 'listy', actionType: 'conceal' }),
        mk('b', 'spaliłem zdjęcia', 'action', { object: 'zdjęcia', actionType: 'conceal' }),
        mk('c', 'zabrałem teczkę', 'action', { object: 'teczka', actionType: 'take' }),
      ],
      answer
    );
    expect(out.map((f) => !!f.time)).toEqual([true, false, false]);
  });

  it('cytat obejmujący całe zdanie nie przejmuje godziny', () => {
    const answer = 'O 22:05 schowałem listy i zabrałem teczkę.';
    const out = ownSentenceClock(
      [
        mk('a', 'schowałem listy', 'action', { object: 'listy', actionType: 'conceal' }),
        mk('b', 'O 22:05 schowałem listy i zabrałem teczkę.', 'action', { object: 'teczka', actionType: 'take' }),
      ],
      answer
    );
    expect(out.map((f) => !!f.time)).toEqual([true, false]);
  });

  it('wyjście z godziną i czynność w innym miejscu tego zdania — czynność traci godzinę wyjścia', () => {
    const answer = 'O 22:40 wyszedłem z biura i na przystanku wyrzuciłem kopertę.';
    const out = ownSentenceClock(
      [
        mk('a', 'O 22:40 wyszedłem z biura', 'departure', { place: 'biuro', time: { from: 1360, to: 1360 } }),
        mk('b', 'na przystanku wyrzuciłem kopertę', 'action', {
          object: 'koperta',
          actionType: 'conceal',
          time: { from: 1360, to: 1360 },
        }),
      ],
      answer
    );
    expect(out.map((f) => !!f.time)).toEqual([true, false]);
  });
});

describe('ten sam opis nie jest dwoma czynami; godzina innego członu', () => {
  const mk = (id: string, quote: string, extra: Partial<Fact>): Fact =>
    ({
      id,
      origin: { kind: 'testimony', messageId: 'm', speakerId: 'S1', seq: 1 },
      subject: 'S1',
      predicate: 'action',
      polarity: 'affirmed',
      quote,
      ...extra,
    }) as Fact;

  it('czynność z cytatem zawartym w opisie ataku odpada', () => {
    const attack = mk('a', 'uderzyłem go w kuchni łomem', {
      predicate: 'violence',
      object: 'victim',
      crimeLink: 'act',
    });
    const echo = mk('b', 'uderzyłem go', { actionType: 'conceal', object: 'victim', crimeLink: 'element' });
    const real = mk('c', 'wyrzuciłem łom', { actionType: 'conceal', object: 'other:łom', crimeLink: 'element' });
    expect(withoutAttackEchoes([attack, echo, real]).map((f) => f.id)).toEqual(['a', 'c']);
  });

  it('godzina stoi przy innym członie, gdy między nią a cytatem jest spójnik albo przecinek', () => {
    const s = 'O 22:40 wyszedłem z biura i na przystanku wyrzuciłem kopertę.';
    const clock = { index: 2, end: 7 };
    expect(clockOfOtherClause(s, clock, 'na przystanku wyrzuciłem kopertę')).toBe(true);
    expect(clockOfOtherClause('O 20:40 zadzwoniłem do niej.', clock, 'zadzwoniłem do niej')).toBe(false);
    expect(clockOfOtherClause('O 23:05 przyszedłem, zamknąłem sejf.', clock, 'zamknąłem sejf')).toBe(true);
  });

  it('jeden fakt z godziną zdania, której nie dotyczy, traci godzinę', () => {
    const answer = 'O 22:40 wyszedłem z biura i na przystanku wyrzuciłem kopertę.';
    const threw = mk('t', 'na przystanku wyrzuciłem kopertę', {
      actionType: 'conceal',
      object: 'other:koperta',
      time: { from: 1360, to: 1360 },
    });
    expect(ownSentenceClock([threw], answer)[0].time).toBeUndefined();
  });
});

describe('pole „planned" — przygotowanie czynu to okoliczność, nie motyw', () => {
  it('u osoby, która w tej odpowiedzi opisuje atak, cytat o planowaniu jest okolicznością, a nie motywem', () => {
    const answer = 'Przygotowałem to dzień wcześniej, kupiłem łom. Wieczorem go uderzyłem.';
    const r = normalizeParseResult(
      {
        claims: [
          {
            subject: 'self',
            predicate: 'violence',
            object: 'victim',
            polarity: 'affirmed',
            crimeLink: 'act',
            quote: 'Wieczorem go uderzyłem',
          },
        ],
        planned: { quote: 'Przygotowałem to dzień wcześniej' },
        motive: [{ quote: 'Przygotowałem to dzień wcześniej', kind: 'reason' }],
      },
      {
        answerText: answer,
        suspectId: 'S1',
        caseData: plannedCase(),
        lastQuestion: 'Co się stało?',
        facts: { registry: EMPTY_REG, messageId: 'm1', seq: 1 },
      }
    );
    expect(r.circumstances).toEqual([{ quote: 'Przygotowałem to dzień wcześniej', kind: 'planned' }]);
    expect(r.motives ?? []).toEqual([]);
  });
});

const EMPTY_REG = { places: [], objects: [], scenePlaces: [] };
function plannedCase(): CaseData {
  return {
    id: 'c',
    suspects: [{ id: 'S1', fullName: 'Adam Pierwszy', gender: 'M' }],
    victim: { fullName: 'Jan Ofiara', deathTime: '21:00–23:00' },
    keyEvidence: [],
    timelineConfig: { startHour: 18, endHour: 2, displayDate: '' },
  } as unknown as CaseData;
}
