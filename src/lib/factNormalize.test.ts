/** Normalizacja faktu z odpowiedzi — godzina i miejsce sprawdzane strukturalnie. */

import { describe, expect, it } from 'vitest';
import { groundEvidencePersons, normalizeRawFact, normalizeRawFacts, uncoveredEvidenceClocks, withEvidenceMeetings, type RawFactContext } from './factNormalize';
import { REGISTRY, testCase } from './factFixtures';
import type { CaseRegistry, Fact } from './facts';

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
      { subject: 'self', predicate: 'departure', place: 'dom:self', at: '20:52', polarity: 'affirmed', quote: 'wyszedłem jeszcze raz z domu' },
      0,
      ctxFor(answer, question)
    );
    expect('fact' in r && r.fact.time).toEqual({ from: 20 * 60 + 30, to: 20 * 60 + 30 });
  });

  it('zaprzeczenie z godziną z pytania, choć zdanie podaje inną — odpada', () => {
    const r = normalizeRawFact(
      { subject: 'self', predicate: 'presence', place: 'dom:self', at: '20:52', polarity: 'denied', quote: 'wyszedłem jeszcze raz z domu' },
      0,
      ctxFor(answer, question)
    );
    expect('reason' in r).toBe(true);
  });

  it('zdanie bez godziny („wtedy mnie tam nie było") bierze godzinę z pytania', () => {
    const r = normalizeRawFact(
      { subject: 'self', predicate: 'presence', place: 'galeria', at: '20:52', polarity: 'denied', quote: 'wtedy mnie tam nie było' },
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
      { subject: 'self', predicate: 'presence', place: 'ul. Kwiatowej', from: '21:00', to: '23:00', polarity: 'affirmed', quote: 'siedzieliśmy przy Kwiatowej' },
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
      { subject: 'self', predicate: 'presence', place: 'ul. Jana Pawła', at: '20:00', polarity: 'affirmed', quote: 'byłem przy Jana Pawła' },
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
      { subject: 'self', predicate: 'presence', place: 'galeria', from: '22:14', polarity: 'affirmed', quote: 'nic nie wiem o telefonie po 22:14' },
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
    const answer = 'Pojechałem autobusem do domu, byłem tam mniej więcej za dziesięć ósma. Do rana nie ruszałem się z domu.';
    const came = normalizeRawFact(
      { subject: 'self', predicate: 'arrival', place: 'dom:self', at: '19:50', polarity: 'affirmed', quote: 'byłem tam mniej więcej za dziesięć ósma' },
      0,
      ctxFor(answer, '')
    );
    expect('fact' in came && came.fact.time).toEqual({ from: 19 * 60 + 50, to: 19 * 60 + 50 });
    const stayed = normalizeRawFact(
      { subject: 'self', predicate: 'departure', place: 'dom:self', from: '19:50', polarity: 'denied', quote: 'Do rana nie ruszałem się z domu' },
      1,
      ctxFor(answer, '')
    );
    expect('fact' in stayed).toBe(true);
  });

  it('pozycja cytatu w odpowiedzi — kolejność opowieści', () => {
    const answer = 'Posiedziałem w parku. Potem wróciłem do domu.';
    const first = normalizeRawFact({ subject: 'self', predicate: 'presence', place: 'dom:self', polarity: 'affirmed', quote: 'Posiedziałem w parku' }, 0, ctxFor(answer, ''));
    const second = normalizeRawFact({ subject: 'self', predicate: 'arrival', place: 'dom:self', polarity: 'affirmed', quote: 'wróciłem do domu' }, 1, ctxFor(answer, ''));
    expect('fact' in first && first.fact.pos).toBe(0);
    expect('fact' in second && second.fact.pos).toBe(answer.indexOf('wróciłem do domu'));
  });
});

describe('osoba w fakcie z akt musi być w dowodzie wymieniona', () => {
  const evidenceCase = {
    ...caseData,
    keyEvidence: [
      { id: 'ev-cam', label: 'Kamera przy wejściu', description: 'O 21:20 przez wejście przechodzi osoba w czapce z daszkiem, twarzy nie widać.' },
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
      { subject: 'S2', predicate: 'arrival', place: 'galeria', at: '21:20', polarity: 'affirmed', quote: 'O 21:20 przez wejście przechodzi osoba w czapce z daszkiem' },
      0,
      evidenceCtx('ev-cam', text)
    );
    expect('fact' in r && r.fact.subject).toBe('other:osoba nieustalona');
  });

  it('osoba wymieniona w dowodzie zostaje; fakty zapisane wcześniej są poprawiane przy odczycie', () => {
    const text = 'Płatność kartą. O 21:12 płatność kartą Bogdana Drugiego w kawiarni.';
    const r = normalizeRawFact(
      { subject: 'S2', predicate: 'presence', place: 'kawiarnia', at: '21:12', polarity: 'affirmed', quote: 'O 21:12 płatność kartą Bogdana Drugiego' },
      0,
      evidenceCtx('ev-card', text)
    );
    expect('fact' in r && r.fact.subject).toBe('S2');
    const cached = [
      { id: 'ev:ev-cam#0', origin: { kind: 'evidence', evidenceId: 'ev-cam' }, subject: 'S2', predicate: 'arrival', polarity: 'affirmed', quote: 'x' },
      { id: 'ev:ev-card#0', origin: { kind: 'evidence', evidenceId: 'ev-card' }, subject: 'S2', predicate: 'presence', polarity: 'affirmed', quote: 'y' },
    ] as Fact[];
    expect(groundEvidencePersons(cached, evidenceCase).map((f) => f.subject)).toEqual(['other:osoba nieustalona', 'S2']);
  });
});

describe('miejsce faktu — dom mówiącego i nazwa z innego zdania odpowiedzi', () => {
  const withHome: CaseRegistry = {
    ...REGISTRY,
    places: [...REGISTRY.places, { key: 'mieszkanie', name: 'mieszkanie przy Lipowej', homeOf: ['S2'] }],
  };

  it('własny dom mówiącego (miejsce rejestru) nie musi być nazwany w zdaniu — „Wróciłem za dziesięć ósma"', () => {
    const r = normalizeRawFact(
      { subject: 'self', predicate: 'arrival', place: 'mieszkanie', at: '19:50', polarity: 'affirmed', quote: 'Wróciłem raczej za dziesięć ósma' },
      0,
      ctxFor('Wróciłem raczej za dziesięć ósma. Potem czytałem książkę.', 'Co robił Pan w domu przy Lipowej?', withHome)
    );
    expect('fact' in r && r.fact.place).toBe('mieszkanie');
  });

  it('miejsce nazwane w innym zdaniu tej samej odpowiedzi się liczy; nazwane tylko w pytaniu — nie', () => {
    const named = normalizeRawFact(
      { subject: 'self', predicate: 'presence', place: 'kawiarnia', from: '21:00', to: '22:00', polarity: 'affirmed', quote: 'Siedziałam od 21:00 do 22:00' },
      0,
      ctxFor('Poszłam do kawiarni. Siedziałam od 21:00 do 22:00.', '')
    );
    expect('fact' in named && named.fact.place).toBe('kawiarnia');
    const onlyInQuestion = normalizeRawFact(
      { subject: 'self', predicate: 'presence', place: 'kawiarnia', from: '21:00', to: '22:00', polarity: 'affirmed', quote: 'Siedziałam od 21:00 do 22:00' },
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
  const answer = 'Wróciłem do mieszkania przy Lipowej za dziesięć ósma. Nakarmiłem psa sąsiadki. O wpół do dwunastej zgasiłem światło. Do rana nie ruszałem się z domu.';

  it('cytat sklejony z dwóch zdań, które nie stoją obok siebie, nie kasuje faktu — fakt dostaje zdanie, którego nie zajmuje inny fakt', () => {
    const facts = normalizeRawFacts(
      [
        { subject: 'self', predicate: 'action', object: 'pies', actionType: 'other', place: 'mieszkanie', polarity: 'affirmed', quote: 'Nakarmiłem psa sąsiadki' },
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
      { subject: 'self', predicate: 'departure', place: 'mieszkanie', at: '23:30', polarity: 'denied', quote: 'Do rana nie ruszałem się z domu' },
      0,
      ctxFor(answer, '', withHome)
    );
    expect('fact' in borrowed && borrowed.fact.timeBorrowed).toBe(true);
    const own = normalizeRawFact(
      { subject: 'self', predicate: 'arrival', place: 'mieszkanie', at: '19:50', polarity: 'affirmed', quote: 'Wróciłem do mieszkania przy Lipowej za dziesięć ósma' },
      0,
      ctxFor(answer, '', withHome)
    );
    expect('fact' in own && own.fact.timeBorrowed).toBeUndefined();
  });

  it('pobyt „od … do końca" z początkiem innym niż godzina zdania dostaje godzinę zdania, koniec zostaje', () => {
    const r = normalizeRawFact(
      { subject: 'self', predicate: 'presence', place: 'mieszkanie', from: '19:20', to: 'end', polarity: 'affirmed', quote: 'Wróciłem do mieszkania przy Lipowej za dziesięć ósma' },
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
      { subject: 'self', predicate: 'contact', object: 'S3', channel: 'talk', polarity: 'affirmed', quote: 'rozmawiałem z kierownikiem' },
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
      { subject: 'self', predicate: 'arrival', object: 'null', place: 'galeria', at: '19:05', from: 'null', to: 'null', polarity: 'affirmed', quote: 'O 19:05 wszedłem do galerii' },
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
      { subject: 'self', predicate: 'action', actionType: 'conceal', object: 'statuetka', polarity: 'affirmed', quote: 'skasowałem nagrania z rejestratora' },
      0,
      ctxFor('Potem skasowałem nagrania z rejestratora.', 'Co Pan robił po wyjściu gości?')
    );
    expect('reason' in wrong).toBe(true);
    const named = normalizeRawFact(
      { subject: 'self', predicate: 'action', actionType: 'conceal', object: 'statuetka', polarity: 'affirmed', quote: 'schowałem statuetkę do szafy' },
      0,
      ctxFor('Potem schowałem statuetkę do szafy.', '')
    );
    expect('fact' in named && named.fact.object).toBe('statuetka');
    const byPronoun = normalizeRawFact(
      { subject: 'self', predicate: 'action', actionType: 'conceal', object: 'statuetka', polarity: 'affirmed', quote: 'schowałem ją do szafy' },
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
      { subject: 'self', predicate: 'departure', place: 'park', to: 'end', polarity: 'affirmed', quote: 'wróciłem do domu' },
      0,
      ctxFor(answer, '')
    );
    expect('fact' in left && left.fact.time).toBeUndefined();
    expect('fact' in left && left.fact.untilEnd).toBeUndefined();
    const home = normalizeRawFact(
      { subject: 'self', predicate: 'presence', place: 'dom:self', to: 'end', polarity: 'affirmed', quote: 'wróciłem do domu' },
      1,
      ctxFor(answer, '')
    );
    expect('fact' in home && home.fact.untilEnd).toBe(true);
  });
});

describe('miejsce i godzina faktu położenia', () => {
  it('miejsce wpisane przez model w pole dopełnienia przy wyjściu trafia do pola miejsca', () => {
    const r = normalizeRawFact(
      { subject: 'self', predicate: 'departure', object: 'dom:self', polarity: 'denied', quote: 'Wieczorem nie wychodziłem z domu' },
      0,
      ctxFor('Wieczorem nie wychodziłem z domu.', '')
    );
    expect('fact' in r && r.fact.place).toBe('dom:S2');
    expect('fact' in r && r.fact.object).toBeUndefined();
  });

  it('„tam" w zdaniu, które samo nazywa INNE miejsce sprawy, nie przenosi miejsca z innego zdania', () => {
    const answer = 'W piątki gram w szachy w kawiarni, więc pojechałem prosto tam. W galerii tego dnia w ogóle nie byłem.';
    const moved = normalizeRawFact(
      { subject: 'self', predicate: 'departure', place: 'galeria', polarity: 'affirmed', quote: 'pojechałem prosto tam' },
      0,
      ctxFor(answer, '')
    );
    expect('fact' in moved && moved.fact.place).toBeUndefined();
    const there = normalizeRawFact(
      { subject: 'self', predicate: 'arrival', place: 'galeria', polarity: 'affirmed', quote: 'pojechałem tam jeszcze raz' },
      0,
      ctxFor('Najpierw byłem w galerii. Potem pojechałem tam jeszcze raz.', '')
    );
    expect('fact' in there && there.fact.place).toBe('galeria');
  });

  it('z przedziału zostaje granica podana w zdaniu, odpada tylko pożyczona z innego zdania', () => {
    const r = normalizeRawFact(
      { subject: 'self', predicate: 'presence', place: 'kawiarnia', from: '19:10', to: '21:40', polarity: 'affirmed', quote: 'Siedziałem w kawiarni do 21:40' },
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
      { subject: 'self', predicate: 'arrival', place: 'dom:self', at: '20:41', polarity: 'affirmed', quote: 'Po 20:41 pojechałem prosto do domu' },
      0,
      ctxFor(answer, '')
    );
    expect('fact' in home && home.fact.time).toBeUndefined();
    const out = normalizeRawFact(
      { subject: 'self', predicate: 'departure', place: 'galeria', at: '20:41', polarity: 'affirmed', quote: 'O 20:41 wyszedłem z budynku' },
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
      { subject: 'self', predicate: 'action', actionType: 'conceal', object: 'torba', quote: 'Wrzuciłem torbę do rzeki' },
      0,
      ctxFor(answer, '')
    );
    expect('fact' in thrown && thrown.fact.polarity).toBe('affirmed');
    const back = normalizeRawFact({ subject: 'self', predicate: 'arrival', place: 'magazyn', quote: 'Nie wracałem już do magazynu' }, 1, ctxFor(answer, ''));
    expect('reason' in back).toBe(true);
  });

  it('wyjazd „po 20:41" zachowuje godzinę, przyjazd „po 20:41" — nie', () => {
    const answer = 'Po 20:41 wyjechałem z galerii. Po 20:41 dojechałem do kawiarni.';
    const out = normalizeRawFact(
      { subject: 'self', predicate: 'departure', place: 'galeria', at: '20:41', polarity: 'affirmed', quote: 'Po 20:41 wyjechałem z galerii' },
      0,
      ctxFor(answer, '')
    );
    expect('fact' in out && out.fact.time).toEqual({ from: 20 * 60 + 41, to: 20 * 60 + 41 });
    const came = normalizeRawFact(
      { subject: 'self', predicate: 'arrival', place: 'kawiarnia', at: '20:41', polarity: 'affirmed', quote: 'Po 20:41 dojechałem do kawiarni' },
      1,
      ctxFor(answer, '')
    );
    expect('fact' in came && came.fact.time).toBeUndefined();
  });
});

describe('zdarzenie spoza badanego okresu (oś 18:00–02:00, dzień zdarzenia: czwartek 1 stycznia)', () => {
  const fact = (answer: string, quote: string, extra: Record<string, unknown> = {}) => {
    const r = normalizeRawFact({ subject: 'self', predicate: 'departure', place: 'dom:self', polarity: 'affirmed', quote, ...extra }, 0, ctxFor(answer, ''));
    return 'fact' in r ? r.fact : null;
  };

  it('pora dnia poza osią — „rano … pojechałem do pracy" nie należy do badanego wieczoru', () => {
    const answer = 'Rano zjedliśmy śniadanie, potem pojechałem do pracy. Wieczorem byłem w domu.';
    expect(fact(answer, 'potem pojechałem do pracy')?.habitual).toBe(true);
    expect(fact(answer, 'Wieczorem byłem w domu', { predicate: 'presence' })?.habitual).toBeUndefined();
  });

  it('„do rana" to granica pobytu, a nie pora zdarzenia', () => {
    const answer = 'Wróciłem o 20:00. Do rana nie ruszałem się z domu.';
    expect(fact(answer, 'Do rana nie ruszałem się z domu', { polarity: 'denied' })?.habitual).toBeUndefined();
  });

  it('inny dzień tygodnia albo inna data — poza okresem; ten sam dzień — w okresie', () => {
    expect(fact('W piątek usunąłem wszystkie wiadomości.', 'usunąłem wszystkie wiadomości', { predicate: 'action', object: 'wiadomości', actionType: 'conceal' })?.habitual).toBe(true);
    expect(fact('30 grudnia kupiłem nóż w sklepie.', 'kupiłem nóż w sklepie', { predicate: 'action', object: 'nóż', actionType: 'take' })?.habitual).toBe(true);
    expect(fact('W czwartek o 20:00 wyszedłem z domu.', 'o 20:00 wyszedłem z domu', { at: '20:00' })?.habitual).toBeUndefined();
    expect(fact('Następnego dnia pojechałem na komisariat.', 'pojechałem na komisariat', { place: 'komisariat' })?.habitual).toBe(true);
  });
});

describe('miejsce zaprzeczenia musi paść w jego zdaniu', () => {
  it('„po drodze nigdzie się nie zatrzymywałem" nie dostaje miejsca celu podróży z innego zdania', () => {
    const answer = 'Pojechałem prosto do kawiarni. Po drodze nigdzie się nie zatrzymywałem.';
    const denied = normalizeRawFact(
      { subject: 'self', predicate: 'presence', place: 'kawiarnia', polarity: 'denied', quote: 'Po drodze nigdzie się nie zatrzymywałem' },
      0,
      ctxFor(answer, '')
    );
    expect('fact' in denied && denied.fact.place).toBeUndefined();
    const came = normalizeRawFact(
      { subject: 'self', predicate: 'arrival', place: 'kawiarnia', at: '21:35', polarity: 'affirmed', quote: 'Wszedłem o 21:35' },
      1,
      ctxFor(`${answer} Wszedłem o 21:35.`, '')
    );
    expect('fact' in came && came.fact.place).toBe('kawiarnia');
  });

  it('„tam" odsyła do miejsca z pytania, a nie do miejsca z późniejszego zdania odpowiedzi', () => {
    const question = 'Czy widział Pan kogoś przy galerii między 21:00 a 22:00?';
    const answer = 'Nie, bo mnie tam wtedy nie było. Od 21:10 siedziałem w kawiarni.';
    const r = normalizeRawFact(
      { subject: 'self', predicate: 'presence', place: 'kawiarnia', from: '21:00', to: '22:00', polarity: 'denied', quote: 'mnie tam wtedy nie było' },
      0,
      ctxFor(answer, question)
    );
    expect('fact' in r && r.fact.place).toBe('galeria');
    expect('fact' in r && r.fact.timeFromQuestion).toBe(true);
  });
});

describe('godzina pożyczona z innego zdania odpowiedzi', () => {
  it('jest oznaczona jako pożyczona, ale nie jako godzina z pytania', () => {
    const answer = 'Byłem przypięty do 21:55. Wcześniej uciekł przez okno.';
    const r = normalizeRawFact(
      { subject: 'S1', predicate: 'departure', place: 'galeria', at: '21:55', polarity: 'affirmed', quote: 'Wcześniej uciekł przez okno' },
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
    objects: [...REGISTRY.objects, { key: 'opaska', name: 'opaska sportowa ofiary' }, { key: 'przewod', name: 'przewód zasilający', role: 'weapon' }],
  };

  it('„opaskami zaciskowymi" to nie „opaska sportowa" z akt — fakt zostaje z nazwą, jak padła', () => {
    const r = normalizeRawFact(
      { subject: 'self', predicate: 'possession', object: 'opaska', polarity: 'affirmed', quote: 'miałem ręce związane opaskami zaciskowymi' },
      0,
      ctxFor('Miałem ręce związane opaskami zaciskowymi.', '', registry)
    );
    expect('fact' in r && r.fact.object).toBe('other:opaskami zaciskowymi');
  });

  it('sama nazwa bez określenia albo z interpunkcją po niej — to przedmiot z akt', () => {
    const r = normalizeRawFact(
      { subject: 'self', predicate: 'action', actionType: 'use', object: 'przewod', polarity: 'affirmed', quote: 'udusiłem go przewodem' },
      0,
      ctxFor('Udusiłem go przewodem, który kupiłem wcześniej.', '', registry)
    );
    expect('fact' in r && r.fact.object).toBe('przewod');
  });
});

describe('fakty z akt — spotkanie z jednego dowodu i kompletność godzin', () => {
  const ev = (id: string, f: Partial<Fact>): Fact =>
    ({ id, origin: { kind: 'evidence', evidenceId: 'ev-domofon' }, subject: 'S2', predicate: 'arrival', polarity: 'affirmed', quote: 'opis', ...f }) as Fact;

  it('dwie osoby w tym samym miejscu w tej samej chwili jednego nagrania — spotkały się i widziały', () => {
    const out = withEvidenceMeetings(
      [ev('e1', { subject: 'victim', place: 'galeria', time: { from: 1111, to: 1111 } }), ev('e2', { subject: 'S2', place: 'sala', time: { from: 1111, to: 1111 } })],
      REGISTRY
    );
    expect(out.filter((f) => f.predicate === 'contact')).toEqual([expect.objectContaining({ channel: 'meet' })]);
    expect(out.filter((f) => f.predicate === 'sighting').map((f) => `${f.subject}>${f.object}`).sort()).toEqual(['S2>victim', 'victim>S2']);
  });

  it('różne chwile albo różne miejsca — żadnego spotkania', () => {
    const later = withEvidenceMeetings([ev('e1', { subject: 'victim', place: 'galeria', time: { from: 1111, to: 1111 } }), ev('e2', { place: 'galeria', time: { from: 1171, to: 1171 } })], REGISTRY);
    const elsewhere = withEvidenceMeetings([ev('e1', { subject: 'victim', place: 'galeria', time: { from: 1111, to: 1111 } }), ev('e2', { place: 'kawiarnia', time: { from: 1111, to: 1111 } })], REGISTRY);
    expect(later).toHaveLength(2);
    expect(elsewhere).toHaveLength(2);
  });

  it('godzina z opisu dowodu bez faktu to luka odczytu', () => {
    const gaps = uncoveredEvidenceClocks(
      [{ id: 'ev-domofon', description: 'Wejście o 19:12, wyjście o 20:41.' }],
      [ev('e1', { time: { from: 19 * 60 + 12, to: 19 * 60 + 12 } })]
    );
    expect(gaps.get('ev-domofon')).toEqual([20 * 60 + 41]);
  });
});
