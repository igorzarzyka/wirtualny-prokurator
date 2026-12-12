/** Normalizacja faktu: godzina i miejsce. */

import { describe, expect, it } from 'vitest';
import {
  groundEvidencePersons,
  normalizeRawFact,
  normalizeRawFacts,
  uncoveredEvidenceClocks,
  withEvidenceMeetings,
  type RawFactContext,
} from '../../../src/lib/factNormalize';
import { REGISTRY, testCase } from '../../fixtures/factFixtures';
import type { CaseRegistry, Fact } from '../../../src/lib/facts';

const caseData = testCase();

function ctxFor(answer: string, question: string, registry: CaseRegistry = REGISTRY): RawFactContext {
  return {
    origin: { kind: 'testimony', messageId: 'm1', speakerId: 'S2', seq: 1 },
    source: answer,
    timeSource: `${answer} ${question}`,
    placeSource: `${answer} ${question}`,
    groundingText: `${answer} ${question}`,
    question,
    speakerId: 'S2',
    caseData,
    registry,
    idPrefix: 't:m1',
  };
}

describe('godzina faktu — najpierw ze zdania odpowiedzi, z pytania tylko gdy zdanie jej nie podaje', () => {
  const question = 'Co Pan robił między 20:52 a 21:26?';
  const answer = 'Około wpół do dziewiątej wyszedłem jeszcze raz z domu. Potem pojechałem pod halę.';

  it('zdanie ma własną godzinę — fakt dostaje TĘ godzinę, a nie przepisaną z pytania', () => {
    const r = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'departure',
        place: 'dom:self',
        at: '20:52',
        polarity: 'affirmed',
        quote: 'wyszedłem jeszcze raz z domu',
      },
      0,
      ctxFor(answer, question)
    );
    expect('fact' in r && r.fact.time).toEqual({ from: 20 * 60 + 30, to: 20 * 60 + 30 });
  });

  it('zaprzeczenie z godziną z pytania, choć zdanie podaje inną — odpada', () => {
    const r = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'presence',
        place: 'dom:self',
        at: '20:52',
        polarity: 'denied',
        quote: 'wyszedłem jeszcze raz z domu',
      },
      0,
      ctxFor(answer, question)
    );
    expect('reason' in r).toBe(true);
  });

  it('zdanie bez godziny („wtedy mnie tam nie było") bierze godzinę z pytania', () => {
    const r = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'presence',
        place: 'galeria',
        at: '20:52',
        polarity: 'denied',
        quote: 'wtedy mnie tam nie było',
      },
      0,
      ctxFor('Nie, wtedy mnie tam nie było.', question)
    );
    expect('fact' in r && r.fact.time).toEqual({ from: 20 * 60 + 52, to: 20 * 60 + 52 });
  });
});

describe('miejsce nazwane ulicą z adresu w aktach', () => {
  const registry: CaseRegistry = {
    ...REGISTRY,
    places: [...REGISTRY.places, { key: 'pod_debem', name: 'restauracja Pod Dębem', site: 'ul kwiatowa 7 kraków' }],
  };

  it('„przy Kwiatowej" (ulica odmieniona) to miejsce rejestru spod adresu „ul. Kwiatowa 7"', () => {
    const r = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'presence',
        place: 'ul. Kwiatowej',
        from: '21:00',
        to: '23:00',
        polarity: 'affirmed',
        quote: 'siedzieliśmy przy Kwiatowej',
      },
      0,
      ctxFor('Od 21:00 do 23:00 siedzieliśmy przy Kwiatowej.', '', registry)
    );
    expect('fact' in r && r.fact.place).toBe('pod_debem');
  });

  it('ulica o nazwie nieodmiennej też', () => {
    const named: CaseRegistry = {
      ...REGISTRY,
      places: [...REGISTRY.places, { key: 'kino', name: 'kino', site: 'ul jana pawła 4 kraków' }],
    };
    const r = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'presence',
        place: 'ul. Jana Pawła',
        at: '20:00',
        polarity: 'affirmed',
        quote: 'byłem przy Jana Pawła',
      },
      0,
      ctxFor('O 20:00 byłem przy Jana Pawła.', '', named)
    );
    expect('fact' in r && r.fact.place).toBe('kino');
  });
});

describe('miejsce faktu — z odpowiedzi, z pytania tylko przez „tam"', () => {
  const question = 'Telefon ofiary logował się do stacji obejmującej galerię do 22:14. Proszę się odnieść.';

  it('zdanie bez nazwy miejsca nie dostaje miejsca z pytania', () => {
    const r = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'presence',
        place: 'galeria',
        from: '22:14',
        polarity: 'affirmed',
        quote: 'nic nie wiem o telefonie po 22:14',
      },
      0,
      ctxFor('O tym, co działo się z telefonem po 22:14, nic nie wiem.', question)
    );
    expect('fact' in r && r.fact.place).toBeUndefined();
  });

  it('„byłem tam" odsyła do miejsca z pytania; nazwa w innej odmianie („w sali") też się liczy', () => {
    const there = normalizeRawFact(
      { subject: 'self', predicate: 'presence', place: 'galeria', polarity: 'affirmed', quote: 'byłem tam do końca' },
      0,
      ctxFor('Byłem tam do końca.', 'Czy był Pan w galerii?')
    );
    expect('fact' in there && there.fact.place).toBe('galeria');
    const hall = normalizeRawFact(
      { subject: 'self', predicate: 'presence', place: 'sala', polarity: 'affirmed', quote: 'siedziałem w sali' },
      0,
      ctxFor('Siedziałem w sali z gośćmi.', '')
    );
    expect('fact' in hall && hall.fact.place).toBe('sala');
  });
});

describe('godzina mówiona w zdaniu faktu', () => {
  it('„byłem tam mniej więcej za dziesięć ósma" daje przyjście o 19:50, a zaprzeczenie wyjścia od tej godziny nie odpada', () => {
    const answer =
      'Pojechałem autobusem do domu, byłem tam mniej więcej za dziesięć ósma. Do rana nie ruszałem się z domu.';
    const came = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'arrival',
        place: 'dom:self',
        at: '19:50',
        polarity: 'affirmed',
        quote: 'byłem tam mniej więcej za dziesięć ósma',
      },
      0,
      ctxFor(answer, '')
    );
    expect('fact' in came && came.fact.time).toEqual({ from: 19 * 60 + 50, to: 19 * 60 + 50 });
    const stayed = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'departure',
        place: 'dom:self',
        from: '19:50',
        polarity: 'denied',
        quote: 'Do rana nie ruszałem się z domu',
      },
      1,
      ctxFor(answer, '')
    );
    expect('fact' in stayed).toBe(true);
  });

  it('pozycja cytatu w odpowiedzi — kolejność opowieści', () => {
    const answer = 'Posiedziałem w parku. Potem wróciłem do domu.';
    const first = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'presence',
        place: 'dom:self',
        polarity: 'affirmed',
        quote: 'Posiedziałem w parku',
      },
      0,
      ctxFor(answer, '')
    );
    const second = normalizeRawFact(
      { subject: 'self', predicate: 'arrival', place: 'dom:self', polarity: 'affirmed', quote: 'wróciłem do domu' },
      1,
      ctxFor(answer, '')
    );
    expect('fact' in first && first.fact.pos).toBe(0);
    expect('fact' in second && second.fact.pos).toBe(answer.indexOf('wróciłem do domu'));
  });
});

describe('osoba w fakcie z akt musi być w dowodzie wymieniona', () => {
  const evidenceCase = {
    ...caseData,
    keyEvidence: [
      {
        id: 'ev-cam',
        label: 'Kamera przy wejściu',
        description: 'O 21:20 przez wejście przechodzi osoba w czapce z daszkiem, twarzy nie widać.',
      },
      { id: 'ev-card', label: 'Płatność kartą', description: 'O 21:12 płatność kartą Bogdana Drugiego w kawiarni.' },
    ],
  } as unknown as typeof caseData;
  const evidenceCtx = (id: string, text: string): RawFactContext => ({
    origin: { kind: 'evidence', evidenceId: id },
    source: text,
    timeSource: text,
    placeSource: text,
    personSource: text,
    caseData: evidenceCase,
    registry: REGISTRY,
    idPrefix: `ev:${id}`,
  });

  it('nagranie osoby nieustalonej nie staje się nagraniem podejrzanej, nawet gdy model ją wskazał', () => {
    const text = 'Kamera przy wejściu. O 21:20 przez wejście przechodzi osoba w czapce z daszkiem, twarzy nie widać.';
    const r = normalizeRawFact(
      {
        subject: 'S2',
        predicate: 'arrival',
        place: 'galeria',
        at: '21:20',
        polarity: 'affirmed',
        quote: 'O 21:20 przez wejście przechodzi osoba w czapce z daszkiem',
      },
      0,
      evidenceCtx('ev-cam', text)
    );
    expect('fact' in r && r.fact.subject).toBe('other:osoba nieustalona');
  });

  it('osoba wymieniona w dowodzie zostaje; fakty zapisane wcześniej są poprawiane przy odczycie', () => {
    const text = 'Płatność kartą. O 21:12 płatność kartą Bogdana Drugiego w kawiarni.';
    const r = normalizeRawFact(
      {
        subject: 'S2',
        predicate: 'presence',
        place: 'kawiarnia',
        at: '21:12',
        polarity: 'affirmed',
        quote: 'O 21:12 płatność kartą Bogdana Drugiego',
      },
      0,
      evidenceCtx('ev-card', text)
    );
    expect('fact' in r && r.fact.subject).toBe('S2');
    const cached = [
      {
        id: 'ev:ev-cam#0',
        origin: { kind: 'evidence', evidenceId: 'ev-cam' },
        subject: 'S2',
        predicate: 'arrival',
        polarity: 'affirmed',
        quote: 'x',
      },
      {
        id: 'ev:ev-card#0',
        origin: { kind: 'evidence', evidenceId: 'ev-card' },
        subject: 'S2',
        predicate: 'presence',
        polarity: 'affirmed',
        quote: 'y',
      },
    ] as Fact[];
    expect(groundEvidencePersons(cached, evidenceCase).map((f) => f.subject)).toEqual([
      'other:osoba nieustalona',
      'S2',
    ]);
  });
});

describe('miejsce faktu — dom mówiącego i nazwa z innego zdania odpowiedzi', () => {
  const withHome: CaseRegistry = {
    ...REGISTRY,
    places: [...REGISTRY.places, { key: 'mieszkanie', name: 'mieszkanie przy Lipowej', homeOf: ['S2'] }],
  };

  it('własny dom mówiącego (miejsce rejestru) nie musi być nazwany w zdaniu — „Wróciłem za dziesięć ósma"', () => {
    const r = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'arrival',
        place: 'mieszkanie',
        at: '19:50',
        polarity: 'affirmed',
        quote: 'Wróciłem raczej za dziesięć ósma',
      },
      0,
      ctxFor('Wróciłem raczej za dziesięć ósma. Potem czytałem książkę.', 'Co robił Pan w domu przy Lipowej?', withHome)
    );
    expect('fact' in r && r.fact.place).toBe('mieszkanie');
  });

  it('miejsce nazwane w innym zdaniu tej samej odpowiedzi się liczy; nazwane tylko w pytaniu — nie', () => {
    const named = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'presence',
        place: 'kawiarnia',
        from: '21:00',
        to: '22:00',
        polarity: 'affirmed',
        quote: 'Siedziałam od 21:00 do 22:00',
      },
      0,
      ctxFor('Poszłam do kawiarni. Siedziałam od 21:00 do 22:00.', '')
    );
    expect('fact' in named && named.fact.place).toBe('kawiarnia');
    const onlyInQuestion = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'presence',
        place: 'kawiarnia',
        from: '21:00',
        to: '22:00',
        polarity: 'affirmed',
        quote: 'Siedziałam od 21:00 do 22:00',
      },
      0,
      ctxFor('Siedziałam od 21:00 do 22:00.', 'Czy była Pani w kawiarni?')
    );
    expect('fact' in onlyInQuestion && onlyInQuestion.fact.place).toBeUndefined();
  });
});

describe('cytat z kilku zdań, godzina pożyczona, pobyt „od … do końca"', () => {
  const withHome: CaseRegistry = {
    ...REGISTRY,
    places: [...REGISTRY.places, { key: 'mieszkanie', name: 'mieszkanie przy Lipowej', homeOf: ['S2'] }],
  };
  const answer =
    'Wróciłem do mieszkania przy Lipowej za dziesięć ósma. Nakarmiłem psa sąsiadki. O wpół do dwunastej zgasiłem światło. Do rana nie ruszałem się z domu.';

  it('cytat sklejony z dwóch zdań, które nie stoją obok siebie, nie kasuje faktu — fakt dostaje zdanie, którego nie zajmuje inny fakt', () => {
    const facts = normalizeRawFacts(
      [
        {
          subject: 'self',
          predicate: 'action',
          object: 'pies',
          actionType: 'other',
          place: 'mieszkanie',
          polarity: 'affirmed',
          quote: 'Nakarmiłem psa sąsiadki',
        },
        {
          subject: 'self',
          predicate: 'presence',
          place: 'mieszkanie',
          from: '19:50',
          to: 'end',
          polarity: 'affirmed',
          quote: 'Nakarmiłem psa sąsiadki. Do rana nie ruszałem się z domu',
        },
      ],
      ctxFor(answer, '', withHome),
      10
    );
    const stay = facts.find((f) => f.predicate === 'presence');
    expect(stay?.quote).toBe('Do rana nie ruszałem się z domu');
    expect(stay?.time?.from).toBe(19 * 60 + 50);
    expect(stay?.untilEnd).toBe(true);
  });

  it('godzina, której zdanie faktu nie podaje (z innego zdania), jest oznaczona jako pożyczona; własna — nie', () => {
    const borrowed = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'departure',
        place: 'mieszkanie',
        at: '23:30',
        polarity: 'denied',
        quote: 'Do rana nie ruszałem się z domu',
      },
      0,
      ctxFor(answer, '', withHome)
    );
    expect('fact' in borrowed && borrowed.fact.timeBorrowed).toBe(true);
    const own = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'arrival',
        place: 'mieszkanie',
        at: '19:50',
        polarity: 'affirmed',
        quote: 'Wróciłem do mieszkania przy Lipowej za dziesięć ósma',
      },
      0,
      ctxFor(answer, '', withHome)
    );
    expect('fact' in own && own.fact.timeBorrowed).toBeUndefined();
  });

  it('pobyt „od … do końca" z początkiem innym niż godzina zdania dostaje godzinę zdania, koniec zostaje', () => {
    const r = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'presence',
        place: 'mieszkanie',
        from: '19:20',
        to: 'end',
        polarity: 'affirmed',
        quote: 'Wróciłem do mieszkania przy Lipowej za dziesięć ósma',
      },
      0,
      ctxFor(answer, '', withHome)
    );
    expect('fact' in r && r.fact.time?.from).toBe(19 * 60 + 50);
    expect('fact' in r && r.fact.untilEnd).toBe(true);
  });
});

describe('osoba sprawy jako dopełnienie faktu z zeznania', () => {
  const withRoles = {
    ...caseData,
    suspects: caseData.suspects.map((s) => (s.id === 'S3' ? { ...s, role: 'kierownik zmiany' } : s)),
  } as typeof caseData;
  const ctx = (answer: string): RawFactContext => ({ ...ctxFor(answer, ''), caseData: withRoles });

  it('osoba niewymieniona ani nazwiskiem, ani rolą to osoba nieustalona — nie inna osoba sprawy', () => {
    const r = normalizeRawFact(
      { subject: 'self', predicate: 'violence', object: 'S3', polarity: 'affirmed', quote: 'popchnąłem go na regał' },
      0,
      ctx('Przepychaliśmy się w magazynie. Wtedy popchnąłem go na regał.')
    );
    expect('fact' in r && r.fact.object).toBe('other:osoba nieustalona');
  });

  it('osoba wymieniona rolą z akt, w innej odmianie, zostaje', () => {
    const r = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'contact',
        object: 'S3',
        channel: 'talk',
        polarity: 'affirmed',
        quote: 'rozmawiałem z kierownikiem',
      },
      0,
      ctx('Po południu rozmawiałem z kierownikiem.')
    );
    expect('fact' in r && r.fact.object).toBe('S3');
  });
});

describe('brak wartości zapisany przez model słowem', () => {
  it('„null" w polach „from"/„to"/„object" to brak wartości — godzina z „at" zostaje, przedmiotu nie ma', () => {
    const answer = 'O 19:05 wszedłem do galerii.';
    const r = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'arrival',
        object: 'null',
        place: 'galeria',
        at: '19:05',
        from: 'null',
        to: 'null',
        polarity: 'affirmed',
        quote: 'O 19:05 wszedłem do galerii',
      },
      0,
      ctxFor(answer, '')
    );
    expect('fact' in r && r.fact.time).toEqual({ from: 19 * 60 + 5, to: 19 * 60 + 5 });
    expect('fact' in r && r.fact.object).toBeUndefined();
  });
});

describe('przedmiot z rejestru musi paść w źródle faktu', () => {
  it('przedmiot rejestru niewymieniony w źródle — fakt odpada; wymieniony w innej odmianie albo w pytaniu — zostaje', () => {
    const wrong = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'action',
        actionType: 'conceal',
        object: 'statuetka',
        polarity: 'affirmed',
        quote: 'skasowałem nagrania z rejestratora',
      },
      0,
      ctxFor('Potem skasowałem nagrania z rejestratora.', 'Co Pan robił po wyjściu gości?')
    );
    expect('reason' in wrong).toBe(true);
    const named = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'action',
        actionType: 'conceal',
        object: 'statuetka',
        polarity: 'affirmed',
        quote: 'schowałem statuetkę do szafy',
      },
      0,
      ctxFor('Potem schowałem statuetkę do szafy.', '')
    );
    expect('fact' in named && named.fact.object).toBe('statuetka');
    const byPronoun = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'action',
        actionType: 'conceal',
        object: 'statuetka',
        polarity: 'affirmed',
        quote: 'schowałem ją do szafy',
      },
      0,
      ctxFor('Schowałem ją do szafy.', 'Co zrobił Pan ze statuetką?')
    );
    expect('fact' in byPronoun && byPronoun.fact.object).toBe('statuetka');
  });
});

describe('przemoc wobec samego siebie', () => {
  it('„uderzył mnie" zapisane jako atak mówiącego na samego siebie odpada', () => {
    const r = normalizeRawFact(
      { subject: 'self', predicate: 'violence', object: 'self', polarity: 'affirmed', quote: 'Uderzył mnie w twarz' },
      0,
      ctxFor('Ktoś wyskoczył zza drzwi. Uderzył mnie w twarz.', '')
    );
    expect('reason' in r).toBe(true);
  });
});

describe('„do końca okresu" to granica pobytu, nie godzina ruchu', () => {
  const answer = 'Potem posiedziałem chwilę w parku i wróciłem do domu.';
  it('wyjście i przyjście z „end" nie lądują na końcu osi; pobyt z „end" — tak', () => {
    const left = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'departure',
        place: 'park',
        to: 'end',
        polarity: 'affirmed',
        quote: 'wróciłem do domu',
      },
      0,
      ctxFor(answer, '')
    );
    expect('fact' in left && left.fact.time).toBeUndefined();
    expect('fact' in left && left.fact.untilEnd).toBeUndefined();
    const home = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'presence',
        place: 'dom:self',
        to: 'end',
        polarity: 'affirmed',
        quote: 'wróciłem do domu',
      },
      1,
      ctxFor(answer, '')
    );
    expect('fact' in home && home.fact.untilEnd).toBe(true);
  });
});

describe('miejsce i godzina faktu położenia', () => {
  it('miejsce wpisane przez model w pole dopełnienia przy wyjściu trafia do pola miejsca', () => {
    const r = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'departure',
        object: 'dom:self',
        polarity: 'denied',
        quote: 'Wieczorem nie wychodziłem z domu',
      },
      0,
      ctxFor('Wieczorem nie wychodziłem z domu.', '')
    );
    expect('fact' in r && r.fact.place).toBe('dom:S2');
    expect('fact' in r && r.fact.object).toBeUndefined();
  });

  it('„tam" w zdaniu, które samo nazywa INNE miejsce sprawy, nie przenosi miejsca z innego zdania', () => {
    const answer =
      'W piątki gram w szachy w kawiarni, więc pojechałem prosto tam. W galerii tego dnia w ogóle nie byłem.';
    const moved = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'departure',
        place: 'galeria',
        polarity: 'affirmed',
        quote: 'pojechałem prosto tam',
      },
      0,
      ctxFor(answer, '')
    );
    expect('fact' in moved && moved.fact.place).toBeUndefined();
    const there = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'arrival',
        place: 'galeria',
        polarity: 'affirmed',
        quote: 'pojechałem tam jeszcze raz',
      },
      0,
      ctxFor('Najpierw byłem w galerii. Potem pojechałem tam jeszcze raz.', '')
    );
    expect('fact' in there && there.fact.place).toBe('galeria');
  });

  it('z przedziału zostaje granica podana w zdaniu, odpada tylko pożyczona z innego zdania', () => {
    const r = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'presence',
        place: 'kawiarnia',
        from: '19:10',
        to: '21:40',
        polarity: 'affirmed',
        quote: 'Siedziałem w kawiarni do 21:40',
      },
      0,
      ctxFor('Przyszedłem o 19:10. Siedziałem w kawiarni do 21:40.', '')
    );
    expect('fact' in r && r.fact.time).toEqual({ to: 21 * 60 + 40 });
  });
});

describe('„po" / „przed" przed godziną to granica, nie chwila zdarzenia', () => {
  it('„po 20:41 pojechałem do domu" nie daje przyjazdu o 20:41; „o 20:41 wyszedłem" — daje', () => {
    const answer = 'Po 20:41 pojechałem prosto do domu. O 20:41 wyszedłem z budynku.';
    const home = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'arrival',
        place: 'dom:self',
        at: '20:41',
        polarity: 'affirmed',
        quote: 'Po 20:41 pojechałem prosto do domu',
      },
      0,
      ctxFor(answer, '')
    );
    expect('fact' in home && home.fact.time).toBeUndefined();
    const out = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'departure',
        place: 'galeria',
        at: '20:41',
        polarity: 'affirmed',
        quote: 'O 20:41 wyszedłem z budynku',
      },
      1,
      ctxFor('Byłem w galerii. O 20:41 wyszedłem z budynku.', '')
    );
    expect('fact' in out && out.fact.time).toEqual({ from: 20 * 60 + 41, to: 20 * 60 + 41 });
  });
});

describe('brak polaryzacji w odpowiedzi modelu', () => {
  it('cytat bez przeczenia to twierdzenie; z przeczeniem fakt odpada', () => {
    const answer = 'Wrzuciłem torbę do rzeki. Nie wracałem już do magazynu.';
    const thrown = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'action',
        actionType: 'conceal',
        object: 'torba',
        quote: 'Wrzuciłem torbę do rzeki',
      },
      0,
      ctxFor(answer, '')
    );
    expect('fact' in thrown && thrown.fact.polarity).toBe('affirmed');
    const back = normalizeRawFact(
      { subject: 'self', predicate: 'arrival', place: 'magazyn', quote: 'Nie wracałem już do magazynu' },
      1,
      ctxFor(answer, '')
    );
    expect('reason' in back).toBe(true);
  });

  it('wyjazd „po 20:41" zachowuje godzinę, przyjazd „po 20:41" — nie', () => {
    const answer = 'Po 20:41 wyjechałem z galerii. Po 20:41 dojechałem do kawiarni.';
    const out = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'departure',
        place: 'galeria',
        at: '20:41',
        polarity: 'affirmed',
        quote: 'Po 20:41 wyjechałem z galerii',
      },
      0,
      ctxFor(answer, '')
    );
    expect('fact' in out && out.fact.time).toEqual({ from: 20 * 60 + 41, to: 20 * 60 + 41 });
    const came = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'arrival',
        place: 'kawiarnia',
        at: '20:41',
        polarity: 'affirmed',
        quote: 'Po 20:41 dojechałem do kawiarni',
      },
      1,
      ctxFor(answer, '')
    );
    expect('fact' in came && came.fact.time).toBeUndefined();
  });
});

describe('zdarzenie spoza badanego okresu (oś 18:00–02:00, dzień zdarzenia: czwartek 1 stycznia)', () => {
  const fact = (answer: string, quote: string, extra: Record<string, unknown> = {}) => {
    const r = normalizeRawFact(
      { subject: 'self', predicate: 'departure', place: 'dom:self', polarity: 'affirmed', quote, ...extra },
      0,
      ctxFor(answer, '')
    );
    return 'fact' in r ? r.fact : null;
  };

  it('pora dnia poza osią — „rano … pojechałem do pracy" nie należy do badanego wieczoru', () => {
    const answer = 'Rano odwiozłem syna do szkoły, potem pojechałem na targ. Wieczorem byłem w domu.';
    expect(fact(answer, 'potem pojechałem na targ')?.habitual).toBe(true);
    expect(fact(answer, 'Wieczorem byłem w domu', { predicate: 'presence' })?.habitual).toBeUndefined();
  });

  it('„do rana" to granica pobytu, a nie pora zdarzenia', () => {
    const answer = 'Wróciłem o 20:00. Do rana nie ruszałem się z domu.';
    expect(fact(answer, 'Do rana nie ruszałem się z domu', { polarity: 'denied' })?.habitual).toBeUndefined();
  });

  it('inny dzień tygodnia albo inna data — poza okresem; ten sam dzień — w okresie', () => {
    expect(
      fact('W piątek spaliłem wszystkie listy.', 'spaliłem wszystkie listy', {
        predicate: 'action',
        object: 'listy',
        actionType: 'conceal',
      })?.habitual
    ).toBe(true);
    expect(
      fact('30 grudnia kupiłem nóż w sklepie.', 'kupiłem nóż w sklepie', {
        predicate: 'action',
        object: 'nóż',
        actionType: 'take',
      })?.habitual
    ).toBe(true);
    expect(
      fact('W czwartek o 20:00 wyszedłem z domu.', 'o 20:00 wyszedłem z domu', { at: '20:00' })?.habitual
    ).toBeUndefined();
    expect(
      fact('Następnego dnia pojechałem na komisariat.', 'pojechałem na komisariat', { place: 'komisariat' })?.habitual
    ).toBe(true);
  });
});

describe('miejsce zaprzeczenia musi paść w jego zdaniu', () => {
  it('„po drodze nigdzie nie wstępowałem" nie dostaje miejsca celu z innego zdania', () => {
    const answer = 'Poszedłem prosto do kawiarni. Po drodze nigdzie nie wstępowałem.';
    const denied = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'presence',
        place: 'kawiarnia',
        polarity: 'denied',
        quote: 'Po drodze nigdzie nie wstępowałem',
      },
      0,
      ctxFor(answer, '')
    );
    expect('fact' in denied && denied.fact.place).toBeUndefined();
    const came = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'arrival',
        place: 'kawiarnia',
        at: '21:35',
        polarity: 'affirmed',
        quote: 'Wszedłem o 21:35',
      },
      1,
      ctxFor(`${answer} Wszedłem o 21:35.`, '')
    );
    expect('fact' in came && came.fact.place).toBe('kawiarnia');
  });

  it('„tam" odsyła do miejsca z pytania, a nie do miejsca z późniejszego zdania odpowiedzi', () => {
    const question = 'Czy widział Pan kogoś przy galerii między 21:00 a 22:00?';
    const answer = 'Nie widziałem, nie było mnie tam wtedy. Od 21:20 byłem w kawiarni.';
    const r = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'presence',
        place: 'kawiarnia',
        from: '21:00',
        to: '22:00',
        polarity: 'denied',
        quote: 'nie było mnie tam wtedy',
      },
      0,
      ctxFor(answer, question)
    );
    expect('fact' in r && r.fact.place).toBe('galeria');
    expect('fact' in r && r.fact.timeFromQuestion).toBe(true);
  });
});

describe('godzina pożyczona z innego zdania odpowiedzi', () => {
  it('jest oznaczona jako pożyczona, ale nie jako godzina z pytania', () => {
    const answer = 'Do 21:55 czekałem w samochodzie. Wcześniej wybiegł tylnym wyjściem.';
    const r = normalizeRawFact(
      {
        subject: 'S1',
        predicate: 'departure',
        place: 'galeria',
        at: '21:55',
        polarity: 'affirmed',
        quote: 'Wcześniej wybiegł tylnym wyjściem',
      },
      0,
      ctxFor(answer, 'Proszę opisać, co działo się w galerii.')
    );
    expect('fact' in r && r.fact.timeBorrowed).toBe(true);
    expect('fact' in r && r.fact.timeFromQuestion).toBeUndefined();
  });
});

describe('inny przedmiot o podobnej nazwie', () => {
  const registry: CaseRegistry = {
    ...REGISTRY,
    objects: [
      ...REGISTRY.objects,
      { key: 'pasek', name: 'pasek skórzany ofiary' },
      { key: 'lina', name: 'lina holownicza', role: 'weapon' },
    ],
  };

  it('„paskiem parcianym" to nie „pasek skórzany" z akt — fakt zostaje z nazwą, jak padła', () => {
    const r = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'possession',
        object: 'pasek',
        polarity: 'affirmed',
        quote: 'miałem torbę związaną paskiem parcianym',
      },
      0,
      ctxFor('Miałem torbę związaną paskiem parcianym.', '', registry)
    );
    expect('fact' in r && r.fact.object).toBe('other:paskiem parcianym');
  });

  it('sama nazwa bez określenia albo z interpunkcją po niej — to przedmiot z akt', () => {
    const r = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'action',
        actionType: 'use',
        object: 'lina',
        polarity: 'affirmed',
        quote: 'związałem go liną',
      },
      0,
      ctxFor('Związałem go liną, którą kupiłem wcześniej.', '', registry)
    );
    expect('fact' in r && r.fact.object).toBe('lina');
  });
});

describe('fakty z akt — spotkanie z jednego dowodu i kompletność godzin', () => {
  const ev = (id: string, f: Partial<Fact>): Fact =>
    ({
      id,
      origin: { kind: 'evidence', evidenceId: 'ev-domofon' },
      subject: 'S2',
      predicate: 'arrival',
      polarity: 'affirmed',
      quote: 'opis',
      ...f,
    }) as Fact;

  it('dwie osoby w tym samym miejscu w tej samej chwili jednego nagrania — spotkały się i widziały', () => {
    const out = withEvidenceMeetings(
      [
        ev('e1', { subject: 'victim', place: 'galeria', time: { from: 1111, to: 1111 } }),
        ev('e2', { subject: 'S2', place: 'sala', time: { from: 1111, to: 1111 } }),
      ],
      REGISTRY
    );
    expect(out.filter((f) => f.predicate === 'contact')).toEqual([expect.objectContaining({ channel: 'meet' })]);
    expect(
      out
        .filter((f) => f.predicate === 'sighting')
        .map((f) => `${f.subject}>${f.object}`)
        .sort()
    ).toEqual(['S2>victim', 'victim>S2']);
  });

  it('różne chwile albo różne miejsca — żadnego spotkania', () => {
    const later = withEvidenceMeetings(
      [
        ev('e1', { subject: 'victim', place: 'galeria', time: { from: 1111, to: 1111 } }),
        ev('e2', { place: 'galeria', time: { from: 1171, to: 1171 } }),
      ],
      REGISTRY
    );
    const elsewhere = withEvidenceMeetings(
      [
        ev('e1', { subject: 'victim', place: 'galeria', time: { from: 1111, to: 1111 } }),
        ev('e2', { place: 'kawiarnia', time: { from: 1111, to: 1111 } }),
      ],
      REGISTRY
    );
    expect(later).toHaveLength(2);
    expect(elsewhere).toHaveLength(2);
  });

  it('godzina z opisu dowodu bez faktu to luka odczytu', () => {
    const gaps = uncoveredEvidenceClocks(
      [{ id: 'ev-domofon', description: 'Wejście o 21:05, wyjście o 22:50.' }],
      [ev('e1', { time: { from: 21 * 60 + 5, to: 21 * 60 + 5 } })]
    );
    expect(gaps.get('ev-domofon')).toEqual([22 * 60 + 50]);
  });
});

describe('pora dnia a godzina mówiona', () => {
  it('„kwadrans po dziewiątej" to w badanym wieczorze 21:15, nie poranek', () => {
    const r = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'arrival',
        place: 'dom:self',
        at: '21:15',
        polarity: 'affirmed',
        quote: 'Wróciłem ze spaceru kwadrans po dziewiątej',
      },
      0,
      ctxFor('Wróciłem ze spaceru kwadrans po dziewiątej.', '')
    );
    expect('fact' in r && r.fact.habitual).toBeUndefined();
  });

  it('pora z następnego członu zdania nie przechodzi na zaprzeczenie przed nim', () => {
    const r = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'sighting',
        object: 'victim',
        polarity: 'denied',
        quote: 'Z nim tamtego dnia się nie spotkałem',
      },
      0,
      ctxFor('Z nim tamtego dnia się nie spotkałem, pisaliśmy tylko rano.', '')
    );
    expect('fact' in r && r.fact.habitual).toBeUndefined();
  });
});

describe('przedmiot w fakcie z akt musi paść w zdaniu cytatu', () => {
  it('„drzwi wyważono od zewnątrz" nie jest czynnością na narzędziu wymienionym w innym zdaniu opisu', () => {
    const text = 'Miejsce zdarzenia. Ofiarę uderzono statuetką. Drzwi wyważono od zewnątrz.';
    const r = normalizeRawFact(
      {
        subject: 'S1',
        predicate: 'action',
        actionType: 'conceal',
        object: 'statuetka',
        polarity: 'affirmed',
        quote: 'Drzwi wyważono od zewnątrz',
      },
      0,
      {
        origin: { kind: 'evidence', evidenceId: 'ev-x' },
        source: text,
        timeSource: text,
        placeSource: text,
        personSource: `${text} Adam Pierwszy`,
        caseData,
        registry: REGISTRY,
        idPrefix: 'ev:x',
      }
    );
    expect('reason' in r).toBe(true);
  });
});

describe('zaprzeczenie musi mieć przeczenie w cytacie; ruch to chwila', () => {
  it('cytat bez przeczenia nie daje faktu zaprzeczonego', () => {
    const r = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'departure',
        place: 'dom:self',
        polarity: 'denied',
        quote: 'Martwiłem się, że ktoś zauważy, że wyjechałem',
      },
      0,
      ctxFor('Martwiłem się, że ktoś zauważy, że wyjechałem.', '')
    );
    expect('reason' in r).toBe(true);
  });

  it('twierdzący ruch z przedziałem godzin (z pytania) zostaje bez godziny', () => {
    const r = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'departure',
        place: 'galeria',
        from: '21:00',
        to: '22:00',
        polarity: 'affirmed',
        quote: 'nie było mnie tam wtedy',
      },
      0,
      ctxFor('Powtarzam, nie było mnie tam wtedy.', 'Co Pan robił przy galerii między 21:00 a 22:00?')
    );
    expect('fact' in r && r.fact.time).toBeUndefined();
  });
});

describe('niepewność, przytoczenie i nieobecność — reguły gramatyki', () => {
  const norm = (answer: string, raw: Record<string, unknown>, question = '') =>
    normalizeRawFact({ subject: 'self', ...raw }, 0, ctxFor(answer, question));

  it('„nie wiem, kiedy odjechał" to niepewność, a nie zaprzeczenie wyjazdu', () => {
    const r = norm('Słyszałem silnik, ale nie wiem, kiedy odjechał.', {
      subject: 'S1',
      predicate: 'departure',
      polarity: 'denied',
      quote: 'nie wiem, kiedy odjechał',
    });
    expect('reason' in r).toBe(true);
  });

  it('przytoczenie własnych dawnych słów nie jest obecnym zaprzeczeniem; pewność wyrażona teraz — jest', () => {
    const reported = norm('Wtedy powiedziałem, że nigdzie nie wyjeżdżałem, bo się wstydziłem.', {
      predicate: 'departure',
      place: 'dom:self',
      polarity: 'denied',
      quote: 'nigdzie nie wyjeżdżałem',
    });
    expect('reason' in reported).toBe(true);
    const now = norm('Wróciłem o 22:00 i jestem pewien, że potem nie wyjeżdżałem.', {
      predicate: 'departure',
      place: 'dom:self',
      polarity: 'denied',
      quote: 'potem nie wyjeżdżałem',
    });
    expect('fact' in now).toBe(true);
  });

  it('„nie było mnie na X" to zaprzeczony pobyt, a przedział z tego samego zdania jest jego czasem', () => {
    const r = norm('Między dziewiątą a dziesiątą nie było mnie w galerii.', {
      predicate: 'departure',
      place: 'galeria',
      polarity: 'denied',
      quote: 'nie było mnie w galerii',
    });
    expect('fact' in r && r.fact.predicate).toBe('presence');
    expect('fact' in r && r.fact.time).toEqual({ from: 21 * 60, to: 22 * 60 });
  });
});

describe('ruch zaprzeczony w samym cytacie', () => {
  it('„przez całą noc nigdzie nie wyjeżdżałem z mieszkania" jest zaprzeczeniem, choćby model wpisał twierdzenie', () => {
    const r = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'departure',
        place: 'dom:self',
        polarity: 'affirmed',
        quote: 'Przez całą noc nigdzie nie wyjeżdżałem z mieszkania',
      },
      0,
      ctxFor('Przez całą noc nigdzie nie wyjeżdżałem z mieszkania.', '')
    );
    expect('fact' in r && r.fact.polarity).toBe('denied');
  });

  it('„nie byłem cały czas w mieszkaniu" i „wyszedłem, choć nie chciałem" zostają twierdzeniem', () => {
    const notAllTime = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'departure',
        place: 'dom:self',
        polarity: 'affirmed',
        quote: 'nie byłem cały czas w mieszkaniu',
      },
      0,
      ctxFor('Owszem, nie byłem cały czas w mieszkaniu.', '')
    );
    expect('fact' in notAllTime && notAllTime.fact.polarity).toBe('affirmed');
    const mixed = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'departure',
        place: 'dom:self',
        polarity: 'affirmed',
        quote: 'wyszedłem, choć nie chciałem',
      },
      0,
      ctxFor('Wyszedłem, choć nie chciałem.', '')
    );
    expect('fact' in mixed && mixed.fact.polarity).toBe('affirmed');
  });

  it('„mówiąc, że nigdzie nie wyjeżdżałem" to przytoczenie, nie obecne zaprzeczenie', () => {
    const r = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'departure',
        place: 'dom:self',
        polarity: 'denied',
        quote: 'nigdzie nie wyjeżdżałem',
      },
      0,
      ctxFor('Mówiąc, że nigdzie nie wyjeżdżałem, miałem na myśli noc.', '')
    );
    expect('reason' in r).toBe(true);
  });
});

describe('przeczenie częściowe', () => {
  it('„nie byłem cały czas w mieszkaniu" nie jest zaprzeczeniem pobytu w mieszkaniu', () => {
    const r = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'presence',
        place: 'dom:self',
        polarity: 'denied',
        quote: 'nie byłem cały czas w mieszkaniu',
      },
      0,
      ctxFor('Owszem, nie byłem cały czas w mieszkaniu.', '')
    );
    expect('reason' in r).toBe(true);
  });

  it('„przez całą noc nie wyjeżdżałem" pozostaje zaprzeczeniem', () => {
    const r = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'departure',
        place: 'dom:self',
        polarity: 'denied',
        quote: 'przez całą noc nie wyjeżdżałem z mieszkania',
      },
      0,
      ctxFor('Przez całą noc nie wyjeżdżałem z mieszkania.', '')
    );
    expect('fact' in r && r.fact.polarity).toBe('denied');
  });
});

describe('spotkanie z nagrania wizyty w czyimś domu', () => {
  it('wejście gościa do domu osoby, którą nagranie wymienia, to spotkanie z tą osobą', () => {
    const registry: CaseRegistry = {
      ...REGISTRY,
      places: [...REGISTRY.places, { key: 'dom_ofiary', name: 'dom ofiary', homeOf: ['victim'] }],
    };
    const visit = {
      id: 'e1',
      origin: { kind: 'evidence', evidenceId: 'ev-domofon' },
      subject: 'S2',
      predicate: 'arrival',
      place: 'dom_ofiary',
      time: { from: 1111, to: 1111 },
      polarity: 'affirmed',
      quote: 'Jan Ofiara wpuszcza Bogdana Drugiego do mieszkania',
    } as Fact;
    const out = withEvidenceMeetings([visit], registry, caseData);
    expect(out.some((f) => f.predicate === 'sighting' && f.subject === 'S2' && f.object === 'victim')).toBe(true);
  });
});

describe('gramatyka cytatu w fakcie — ruch, zawężone przeczenie, zaprzeczony pobyt', () => {
  const registry: CaseRegistry = {
    places: [
      { key: 'biblioteka', name: 'biblioteka' },
      { key: 'warsztat', name: 'warsztat' },
    ],
    objects: [],
    scenePlaces: ['biblioteka'],
  };
  const norm = (answer: string, raw: Record<string, unknown>) =>
    normalizeRawFact({ subject: 'self', ...raw }, 0, ctxFor(answer, '', registry));

  it('„nie wracałem do X” odczytane jako zaprzeczone wyjście staje się zaprzeczonym przyjściem', () => {
    const r = norm('Nie wracałem do biblioteki po spotkaniu.', {
      predicate: 'departure',
      place: 'biblioteka',
      polarity: 'denied',
      quote: 'Nie wracałem do biblioteki po spotkaniu',
    });
    expect('fact' in r && r.fact.predicate).toBe('arrival');
    expect('fact' in r && r.fact.polarity).toBe('denied');
  });

  it('przyjście bez czasownika ruchu to pobyt', () => {
    const r = norm('Wieczorem odebrałam telefon od siostry.', {
      predicate: 'arrival',
      place: 'dom:self',
      polarity: 'affirmed',
      quote: 'Wieczorem odebrałam telefon od siostry',
    });
    expect('fact' in r && r.fact.predicate).toBe('presence');
  });

  it('twierdzący ruch, którego cytat zaprzecza, odpada', () => {
    const r = norm('Byłem w warsztacie, nie wracałem do biblioteki.', {
      predicate: 'departure',
      place: 'biblioteka',
      polarity: 'affirmed',
      quote: 'Byłem w warsztacie, nie wracałem do biblioteki',
    });
    expect('reason' in r).toBe(true);
  });

  it('„nikogo obcego” nie jest zaprzeczeniem widzenia kogokolwiek', () => {
    const r = norm('Nie widziałem nikogo obcego przy bramie.', {
      predicate: 'sighting',
      object: '*',
      place: 'warsztat',
      polarity: 'denied',
      quote: 'Nie widziałem nikogo obcego',
    });
    expect('reason' in r).toBe(true);
  });

  it('„nie byłem w X” odczytane jako niewidzenie staje się zaprzeczonym pobytem', () => {
    const r = norm('Nie byłem w bibliotece o tej porze.', {
      predicate: 'sighting',
      object: '*',
      place: 'biblioteka',
      polarity: 'denied',
      quote: 'Nie byłem w bibliotece o tej porze',
    });
    expect('fact' in r && r.fact.predicate).toBe('presence');
    expect('fact' in r && r.fact.object).toBeUndefined();
    expect('fact' in r && r.fact.place).toBe('biblioteka');
  });
});

describe('przedział godzin ze zdania i z pytania', () => {
  const norm = (answer: string, raw: Record<string, unknown>, question = '') =>
    normalizeRawFact({ subject: 'self', ...raw }, 0, ctxFor(answer, question));

  it('model podał tylko początek przedziału „od 19:00 do północy” — fakt dostaje cały przedział ze zdania', () => {
    const r = norm('Nie opuszczałem galerii w czasie od 19:00 do północy.', {
      predicate: 'departure',
      place: 'galeria',
      from: '19:00',
      polarity: 'denied',
      quote: 'Nie opuszczałem galerii w czasie od 19:00 do północy',
    });
    expect('fact' in r && r.fact.time).toEqual({ from: 19 * 60, to: 0 });
  });

  it('„w tym czasie” z godziną z pytania „od godziny 19:00 do północy” obejmuje cały przedział pytania', () => {
    const r = norm(
      'Nie opuszczałem galerii w tym czasie.',
      {
        predicate: 'departure',
        place: 'galeria',
        from: '19:00',
        polarity: 'denied',
        quote: 'Nie opuszczałem galerii w tym czasie',
      },
      'Proszę opisać, co Pan robił wieczorem od godziny 19:00 do północy.'
    );
    expect('fact' in r && r.fact.time).toEqual({ from: 19 * 60, to: 0 });
  });

  it('zaprzeczenie bez godziny w odpowiedzi na pytanie o przedział dostaje przedział pytania', () => {
    const r = norm(
      'Nie, nie wychodziłem z galerii.',
      { predicate: 'departure', place: 'galeria', polarity: 'denied', quote: 'nie wychodziłem z galerii' },
      'Czy wychodził Pan z galerii między 20:00 a 21:00?'
    );
    expect('fact' in r && r.fact.time).toEqual({ from: 20 * 60, to: 21 * 60 });
  });
});

describe('zawężone przeczenie i przeczenie zdania nadrzędnego przy konkretnej osobie', () => {
  const norm = (answer: string, raw: Record<string, unknown>) =>
    normalizeRawFact({ subject: 'self', ...raw }, 0, ctxFor(answer, ''));

  it('„nie miałem żadnych ważnych spotkań” nie przeczy kontaktowi z osobą, której cytat nie wymienia', () => {
    const r = norm('Nie miałem żadnych ważnych spotkań ani wizyt, wieczór spędziłem z Adamem Pierwszym.', {
      predicate: 'contact',
      object: 'Adam Pierwszy',
      channel: 'meet',
      polarity: 'denied',
      quote: 'Nie miałem żadnych ważnych spotkań ani wizyt',
    });
    expect('reason' in r).toBe(true);
  });

  it('zaprzeczenie kontaktu bez zawężenia zostaje', () => {
    const r = norm('Z Adamem Pierwszym tego wieczoru nie rozmawiałem.', {
      predicate: 'contact',
      object: 'Adam Pierwszy',
      polarity: 'denied',
      quote: 'Z Adamem Pierwszym tego wieczoru nie rozmawiałem',
    });
    expect('fact' in r && r.fact.object).toBe('S1');
  });

  it('„nie widziałem powodu, aby nasze relacje były złe” nie przeczy relacji', () => {
    const r = norm('Nie widziałem powodu, aby nasze relacje z Adamem Pierwszym były złe.', {
      predicate: 'relation',
      object: 'Adam Pierwszy',
      relationKind: 'conflict',
      polarity: 'denied',
      quote: 'Nie widziałem powodu, aby nasze relacje z Adamem Pierwszym były złe',
    });
    expect('reason' in r).toBe(true);
  });

  it('„nie wiedziałem, że…” zostaje zaprzeczoną wiedzą', () => {
    const r = norm('Nie wiedziałem, że klucz do magazynu wisiał w biurze.', {
      predicate: 'knowledge',
      object: 'klucz do magazynu',
      polarity: 'denied',
      quote: 'Nie wiedziałem, że klucz do magazynu wisiał w biurze',
    });
    expect('fact' in r && r.fact.polarity).toBe('denied');
  });
});

describe('koniec przedziału ze zdania a koniec badanego okresu', () => {
  it('„od godziny 19:00 do północy byłem w galerii” z końcem okresu od modelu kończy się o północy', () => {
    const r = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'presence',
        place: 'galeria',
        from: '19:00',
        to: 'end',
        polarity: 'affirmed',
        quote: 'od godziny 19:00 do północy byłem w galerii',
      },
      0,
      ctxFor('Wieczorem, od godziny 19:00 do północy byłem w galerii.', '')
    );
    expect('fact' in r && r.fact.time).toEqual({ from: 19 * 60, to: 0 });
    expect('fact' in r && r.fact.untilEnd).toBeUndefined();
  });

  it('„od 21:00 byłem w galerii” bez końca w zdaniu zostaje pobytem do końca okresu', () => {
    const r = normalizeRawFact(
      {
        subject: 'self',
        predicate: 'presence',
        place: 'galeria',
        from: '21:00',
        to: 'end',
        polarity: 'affirmed',
        quote: 'od 21:00 byłem w galerii',
      },
      0,
      ctxFor('Od 21:00 byłem w galerii.', '')
    );
    expect('fact' in r && r.fact.untilEnd).toBe(true);
  });
});
