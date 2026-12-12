/** Ustalenia z jednej listy faktów: kłamstwa, rozbieżności, potwierdzenia i przyznania. */

import { describe, expect, it } from 'vitest';
import { REGISTRY, at, between, claim, evid, t, testCase } from '../../fixtures/factFixtures';
import type { CaseRegistry } from '../../../src/lib/facts';
import { relationContext } from '../../../src/lib/factRelations';
import {
  EMPTY_FINDINGS,
  anchorStays,
  closeOpenStays,
  consolidateLies,
  deriveFindings,
  describeLie,
  findingsInvolving,
  toCorroborations,
  toWitnessSupport,
  type EngineLie,
} from '../../../src/lib/findings';

const caseData = testCase();
const ctx = relationContext(caseData, REGISTRY);
const run = (claims: ReturnType<typeof claim>[], evidenceFacts: ReturnType<typeof evid>[] = []) =>
  deriveFindings({ claims, evidenceFacts, ctx, caseData });

describe('deriveFindings — kłamstwa wobec dowodów', () => {
  it('alibi potwierdzone dowodem: potwierdzenie, zero kłamstw', () => {
    const f = run(
      [
        claim('S2', {
          place: 'restauracja',
          time: between('20:00', '23:00'),
          quote: 'Byłem w restauracji od ósmej do jedenastej.',
        }),
      ],
      [evid('ev-rachunek', { subject: 'S2', place: 'restauracja', time: at('21:40') })]
    );
    expect(f.lies).toEqual([]);
    expect(f.confirmations).toEqual([expect.objectContaining({ suspectId: 'S2', evidenceId: 'ev-rachunek' })]);
  });

  it('obalony jest tylko fakt, którego dowód dotyczy — z jego własnym cytatem', () => {
    const home = claim('S1', { place: 'dom:S1', time: between('20:30'), quote: 'resztę wieczoru spędziłem u siebie' });
    const saw = claim('S1', { predicate: 'sighting', object: 'S4', place: 'galeria', quote: 'widziałem tam Dorotę' });
    const f = run(
      [home, saw],
      [evid('ev-kamera', { predicate: 'arrival', place: 'galeria', time: at('21:35'), quote: 'wejście 21:35' })]
    );
    expect(f.lies).toHaveLength(1);
    expect(f.lies[0]).toMatchObject({
      suspectId: 'S1',
      statement: 'resztę wieczoru spędziłem u siebie',
      evidenceId: 'ev-kamera',
      basis: 'wejście 21:35',
      kind: 'evidence',
    });
  });

  it('przyjście o 20:00 i nagranie wejścia o 21:35 to dwie wizyty, nie kłamstwo', () => {
    const came = claim('S1', {
      predicate: 'arrival',
      place: 'galeria',
      time: at('20:00'),
      quote: 'wpadłem do galerii',
    });
    const f = run([came], [evid('ev-kamera', { predicate: 'arrival', place: 'galeria', time: at('21:35') })]);
    expect(f.lies).toEqual([]);
  });

  it('fałszywy powrót do domu jest istotny dla zarzutu, gdy dowód stawia osobę na miejscu zdarzenia w oknie zgonu', () => {
    const f = run(
      [claim('S1', { place: 'dom:S1', time: between('20:30') })],
      [evid('ev-kamera', { place: 'galeria', time: at('21:35') })]
    );
    expect(f.lies[0].relevance).toBe('charge');
  });

  it('zaprzeczony kontakt obalony SMS-em do osoby trzeciej → sprawa uboczna', () => {
    const f = run(
      [claim('S1', { predicate: 'contact', object: 'S3', polarity: 'denied' })],
      [evid('ev-sms', { predicate: 'contact', channel: 'message', object: 'S3', time: at('19:10') })]
    );
    expect(f.lies).toEqual([expect.objectContaining({ relevance: 'side', evidenceId: 'ev-sms' })]);
  });

  it('dowód, który przeczy osobie, nie jest jednocześnie jej potwierdzeniem', () => {
    const f = run(
      [
        claim('S1', { place: 'galeria', time: at('21:35') }),
        claim('S1', { predicate: 'contact', object: 'victim', polarity: 'denied' }),
      ],
      [
        evid('ev-x', { place: 'galeria', time: at('21:35') }),
        evid('ev-x', { predicate: 'contact', object: 'victim', time: at('21:40') }),
      ]
    );
    expect(f.lies).toHaveLength(1);
    expect(f.confirmations).toEqual([]);
  });
});

describe('deriveFindings — zeznanie wobec zeznania', () => {
  it('wcześniejsze zaprzeczenie i późniejsze przyznanie → odwołana wersja jako kłamstwo bez dowodu', () => {
    const denied = claim(
      'S2',
      { predicate: 'contact', object: 'victim', polarity: 'denied', quote: 'nie rozmawiałem z nim' },
      1
    );
    const admitted = claim('S2', { predicate: 'contact', object: 'victim', quote: 'dobrze, rozmawialiśmy' }, 5);
    const f = run([admitted, denied]);
    expect(f.lies).toEqual([
      expect.objectContaining({
        suspectId: 'S2',
        statement: 'nie rozmawiałem z nim',
        basis: 'dobrze, rozmawialiśmy',
        evidenceId: '',
        kind: 'internal',
      }),
    ]);
  });

  it('sprzeczność w obrębie jednej odpowiedzi to autokorekta, nie dwie wersje', () => {
    const a = claim('S2', { predicate: 'contact', object: 'victim', polarity: 'denied' }, 3, 'm3');
    const b = claim('S2', { predicate: 'contact', object: 'victim' }, 3, 'm3');
    expect(run([a, b]).lies).toEqual([]);
  });

  it('dwie osoby o tym samym podmiocie, wykluczające się miejsca → rozbieżność z cytatami obu', () => {
    const fromA = claim(
      'S1',
      { subject: 'S2', place: 'dom:S1', time: between('21:00', '23:00'), quote: 'Bogdan był u mnie cały wieczór' },
      2
    );
    const fromB = claim('S2', { place: 'galeria', time: at('22:00'), quote: 'o dziesiątej byłem w galerii' }, 4);
    const f = run([fromA, fromB]);
    expect(f.crossWitness).toHaveLength(1);
    expect(f.crossWitness[0]).toMatchObject({
      statementA: { suspectId: 'S1', text: 'Bogdan był u mnie cały wieczór' },
      statementB: { suspectId: 'S2', text: 'o dziesiątej byłem w galerii' },
      severity: 'high',
    });
  });

  it('dwa „byliśmy w domu" dwóch osób o dwóch różnych domach — brak rozbieżności', () => {
    const f = run([
      claim('S1', { place: 'dom:S1', time: at('21:00') }),
      claim('S2', { place: 'dom:S2', time: at('21:00') }, 2),
    ]);
    expect(f.crossWitness).toEqual([]);
  });

  it('inny świadek potwierdza wersję osoby → potwierdzenie krzyżowe', () => {
    const own = claim('S2', { place: 'restauracja', time: between('20:00', '23:00') }, 2);
    const other = claim('S1', { subject: 'S2', place: 'restauracja', time: at('21:00') }, 3);
    const f = run([own, other]);
    expect(f.witnessSupport).toEqual([
      expect.objectContaining({ suspectId: 'S2', confirmedBy: 'S1', claimId: own.id }),
    ]);
  });
});

describe('deriveFindings — przyznania z faktów, nigdy z zaprzeczeń', () => {
  it('„kradzież — tak, ale nie ja go zabiłem" → przyznanie elementu, bez przyznania czynu', () => {
    const took = claim(
      'S1',
      { predicate: 'action', actionType: 'take', object: 'laptop', crimeLink: 'element', quote: 'kradzież — tak' },
      4
    );
    const notKilled = claim(
      'S1',
      { predicate: 'violence', object: 'victim', polarity: 'denied', quote: 'nie ja go zabiłem' },
      4
    );
    const f = run([took, notKilled]);
    expect(f.admissions).toEqual([
      expect.objectContaining({ suspectId: 'S1', scope: 'element', quote: 'kradzież — tak' }),
    ]);
  });

  it('element czynu wynika z KATEGORII czynności i związku z przestępstwem — nie z czasownika', () => {
    // Zacieranie śladów — decyduje kategoria i czas po zdarzeniu.
    expect(
      run([
        claim('S1', {
          predicate: 'action',
          actionType: 'conceal',
          verb: 'przetrzeć',
          object: 'other:klamka',
          crimeLink: 'element',
          relativeToAct: 'after',
          label: 'Zacieranie śladów',
          quote: 'potem przetarłem klamkę, żeby nie zostały ślady',
        }),
      ]).admissions
    ).toEqual([expect.objectContaining({ scope: 'element', label: 'Zacieranie śladów' })]);
    // Czynność bez związku z czynem nie jest przyznaniem.
    expect(
      run([claim('S1', { predicate: 'action', actionType: 'take', object: 'other:kurtka', crimeLink: 'none' })])
        .admissions
    ).toEqual([]);
    expect(run([claim('S1', { predicate: 'action', actionType: 'conceal', object: 'other:list' })]).admissions).toEqual(
      []
    );
  });

  it('przemoc wobec ofiary, twierdząca, o sobie → przyznanie czynu', () => {
    const f = run([claim('S3', { predicate: 'violence', object: 'victim', quote: 'uderzyłem go statuetką' })]);
    expect(f.admissions).toEqual([expect.objectContaining({ suspectId: 'S3', scope: 'act' })]);
  });

  it('przemoc wobec kogoś innego niż ofiara nie jest przyznaniem do czynu', () => {
    expect(run([claim('S3', { predicate: 'violence', object: 'S2' })]).admissions).toEqual([]);
  });

  it('cudza przemoc opisana przez świadka nie jest przyznaniem świadka', () => {
    expect(run([claim('S1', { subject: 'S3', predicate: 'violence', object: 'victim' })]).admissions).toEqual([]);
  });

  it('obecność na miejscu zdarzenia (nawet w oknie zgonu) to ustalony fakt, a nie przyznanie się do czynu', () => {
    // Przyznaniem jest tylko przemoc wobec ofiary albo czynność z crimeLink.
    expect(run([claim('S1', { place: 'sala', time: at('21:30') })]).admissions).toEqual([]);
    expect(run([claim('S1', { place: 'sala', time: at('19:00') })]).admissions).toEqual([]);
  });
});

describe('deriveFindings — alibi i kłamstwo o czyn się wykluczają', () => {
  it('potwierdzony pobyt gdzie indziej nie jest alibi, gdy inny dowód obala wersję tej osoby w sprawie czynu', () => {
    const stay = claim('S3', { place: 'kawiarnia', time: between('21:00', '22:30') }, 1);
    const home = claim('S3', { place: 'dom:S3', time: between('20:30') }, 2);
    const f = run(
      [stay, home],
      [
        evid('ev-kasa', { subject: 'S3', place: 'kawiarnia', time: at('21:40') }),
        evid('ev-kamera', { subject: 'S3', predicate: 'arrival', place: 'galeria', time: at('21:35') }),
      ]
    );
    expect(f.lies.some((l) => l.suspectId === 'S3' && l.relevance === 'charge')).toBe(true);
    expect(f.confirmations.filter((c) => c.suspectId === 'S3').every((c) => !c.alibi)).toBe(true);
  });

  it('bez kłamstwa o czyn potwierdzony pobyt gdzie indziej przez CAŁE okno zgonu jest alibi; przez jego część — nie', () => {
    const f = run(
      [claim('S3', { place: 'kawiarnia', time: between('20:45', '23:15') }, 1)],
      [evid('ev-kasa', { subject: 'S3', place: 'kawiarnia', time: at('21:40') })]
    );
    expect(f.confirmations).toEqual([expect.objectContaining({ suspectId: 'S3', alibi: true })]);
    const part = run(
      [claim('S3', { place: 'kawiarnia', time: between('21:00', '22:30') }, 1)],
      [evid('ev-kasa', { subject: 'S3', place: 'kawiarnia', time: at('21:40') })]
    );
    expect(part.confirmations).toEqual([expect.objectContaining({ suspectId: 'S3', alibi: false })]);
  });

  it('nie ma alibi ten, kto sam mówi, że w oknie zgonu wrócił na miejsce zdarzenia', () => {
    const f = run(
      [
        claim('S3', { place: 'kawiarnia', time: between('20:45', '23:15') }, 1),
        claim('S3', { predicate: 'arrival', place: 'galeria', time: at('21:50') }, 2),
      ],
      [evid('ev-kasa', { subject: 'S3', place: 'kawiarnia', time: at('21:40') })]
    );
    expect(f.confirmations.some((c) => c.alibi)).toBe(false);
  });
});

describe('deriveFindings — determinizm i filtrowanie', () => {
  it('ta sama lista faktów w innej kolejności daje identyczne ustalenia', () => {
    const facts = [
      claim('S1', { place: 'dom:S1', time: between('20:30') }, 1),
      claim('S1', { predicate: 'contact', object: 'victim', polarity: 'denied' }, 2),
      claim('S1', { predicate: 'contact', object: 'victim' }, 6),
      claim('S2', { subject: 'S1', place: 'galeria', time: at('21:40') }, 3),
    ];
    const ev = [
      evid('ev-kamera', { place: 'galeria', time: at('21:35') }),
      evid('ev-sms', { predicate: 'contact', object: 'victim', time: at('20:00') }),
    ];
    expect(run([...facts].reverse(), [...ev].reverse())).toEqual(run(facts, ev));
  });

  it('findingsInvolving zostawia tylko ustalenia z udziałem wskazanych faktów', () => {
    const old = claim('S1', { predicate: 'contact', object: 'victim', polarity: 'denied' }, 1);
    const fresh = claim('S1', { place: 'dom:S1', time: between('20:30') }, 2);
    const f = run(
      [old, fresh],
      [
        evid('ev-kamera', { place: 'galeria', time: at('21:35') }),
        evid('ev-sms', { predicate: 'contact', object: 'victim' }),
      ]
    );
    expect(f.lies).toHaveLength(2);
    expect(findingsInvolving(f, [fresh.id]).lies).toEqual([expect.objectContaining({ claimId: fresh.id })]);
  });
});

describe('deriveFindings — jedna nieprawdziwa wersja to jedna sprzeczność', () => {
  it('twierdzenie obalone dowodem nie wraca jako kilka „wykluczających się wersji" z każdym późniejszym zdaniem', () => {
    // „Resztę wieczoru” — pobyt do końca osi.
    const home = claim(
      'S1',
      { place: 'dom:S1', time: between('20:45', '02:00'), quote: 'resztę wieczoru spędziłem u siebie' },
      1,
      'a1'
    );
    const later = ['21:35', '21:40', '21:50'].map((t, i) =>
      claim('S1', { place: 'galeria', time: at(t), quote: `byłem tam o ${t}` }, 5 + i, `a${5 + i}`)
    );
    const f = run([home, ...later], [evid('ev-kamera', { predicate: 'arrival', place: 'galeria', time: at('21:35') })]);
    expect(f.lies).toHaveLength(1);
    expect(f.lies[0]).toMatchObject({ kind: 'evidence', statement: 'resztę wieczoru spędziłem u siebie' });
  });

  it('kilka par tej samej zmiany wersji to JEDEN wpis z pozostałymi wypowiedziami w „more"', () => {
    const a = claim(
      'S2',
      { predicate: 'departure', place: 'galeria', time: at('20:10'), quote: 'wyszłam o 20:10' },
      1,
      'b1'
    );
    const b = claim(
      'S2',
      { predicate: 'departure', place: 'galeria', time: at('21:30'), quote: 'wyszłam o 21:30' },
      3,
      'b3'
    );
    const c = claim(
      'S2',
      { predicate: 'departure', place: 'galeria', time: at('21:40'), quote: 'wyszłam o 21:40' },
      5,
      'b5'
    );
    const f = run([a, b, c]);
    expect(f.lies).toHaveLength(1);
    expect(f.lies[0].kind).toBe('inconsistency');
    expect(f.lies[0].messageIds).toEqual(expect.arrayContaining(['b1', 'b3', 'b5']));
  });

  it('dwa wejścia z wyjściem pomiędzy to dwie wizyty tej samej osoby, nie dwie wersje', () => {
    const f = run([
      claim('S1', { predicate: 'arrival', place: 'galeria', time: at('20:00') }, 1, 'c1'),
      claim('S1', { predicate: 'departure', place: 'galeria', time: at('20:45') }, 2, 'c2'),
      claim('S1', { predicate: 'arrival', place: 'galeria', time: at('21:35') }, 4, 'c4'),
    ]);
    expect(f.lies).toEqual([]);
  });

  it('kategoria „act" (sam atak na ofiarę) to przyznanie DO CZYNU, nie do elementu', () => {
    const f = run([
      claim('S1', { predicate: 'violence', object: 'other:Henryk', crimeLink: 'act', quote: 'uderzyłem go' }),
    ]);
    expect(f.admissions).toEqual([expect.objectContaining({ scope: 'act', quote: 'uderzyłem go' })]);
  });
});

describe('deriveFindings — pobyt „do końca wieczoru" nie jest domykany późniejszą wersją', () => {
  it('„resztę wieczoru u siebie", a później „byłem w galerii o 21:35" — zmiana wersji (bez dowodu)', () => {
    const home = claim(
      'S1',
      { place: 'dom:S1', time: between('20:45', '02:00'), quote: 'resztę wieczoru spędziłem u siebie' },
      1,
      'd1'
    );
    const there = claim('S1', { place: 'galeria', time: at('21:35'), quote: 'byłem tam o 21:35' }, 6, 'd6');
    const f = run([home, there]);
    expect(f.lies).toEqual([
      expect.objectContaining({ kind: 'inconsistency', statement: 'resztę wieczoru spędziłem u siebie' }),
    ]);
  });
});

describe('deriveFindings — zwyczaj, odwołana wersja, scalanie rozbieżności, alibi z wyjścia', () => {
  it('zwyczaj („mieszkam sama", „czasem dzwonił") niczemu nie przeczy', () => {
    const habit = claim('S2', { place: 'dom:S2', habitual: true, quote: 'Mieszkam sama' }, 1, 'h1');
    const visit = claim(
      'S2',
      { place: 'galeria', time: at('19:45'), quote: 'Przyszłam do galerii koło 19:45' },
      2,
      'h2'
    );
    const phoned = claim(
      'S3',
      { predicate: 'contact', object: 'victim', channel: 'call', habitual: true, quote: 'dzwonił i pytał' },
      3,
      'h3'
    );
    const notThatDay = claim(
      'S3',
      { predicate: 'contact', object: 'victim', polarity: 'denied', quote: 'do Henryka nie zaglądałem' },
      4,
      'h4'
    );
    expect(run([habit, visit, phoned, notThatDay]).lies).toEqual([]);
  });

  it('cała relacja z odwołanej wersji (ta sama odpowiedź, ten czas i miejsce) jest oznaczona', () => {
    const visit = claim(
      'S1',
      { place: 'galeria', time: between('20:00', '20:45'), quote: 'byłem w galerii od 20:00 do 20:45' },
      1,
      'r1'
    );
    const talk = claim(
      'S1',
      {
        predicate: 'contact',
        object: 'victim',
        place: 'galeria',
        time: at('20:00'),
        quote: 'rozmawiałem z Henrykiem o 20:00',
      },
      1,
      'r1'
    );
    const denied = claim(
      'S1',
      { place: 'galeria', polarity: 'denied', time: between('20:00', '20:45'), quote: 'mnie tam wtedy nie było' },
      6,
      'r6'
    );
    const f = run([visit, talk, denied]);
    expect(f.retracted).toEqual(expect.arrayContaining([visit.id, talk.id]));
  });

  it('kilka par tych samych dwóch osób o jednym wątku to JEDNA rozbieżność, parafrazy bez powtórzeń', () => {
    const a1 = claim(
      'S1',
      { subject: 'S3', place: 'galeria', time: at('21:00'), quote: 'Duda był wtedy w galerii' },
      1,
      'x1'
    );
    const b1 = claim(
      'S3',
      { place: 'kawiarnia', time: between('20:00', '22:05'), quote: 'byłem w kawiarni do 22:05' },
      2,
      'x2'
    );
    const b2 = claim(
      'S3',
      { place: 'kawiarnia', time: between('20:30', '22:05'), quote: 'cały czas w kawiarni' },
      3,
      'x3'
    );
    const f = run([a1, b1, b2]);
    expect(f.crossWitness).toHaveLength(1);
    expect(f.crossWitness[0].more ?? []).toEqual([]);
  });

  it('potwierdzone dowodem WYJŚCIE z miejsca zdarzenia przed oknem zgonu jest alibi', () => {
    const left = claim(
      'S2',
      { predicate: 'departure', place: 'galeria', time: at('20:10'), quote: 'wyszłam o 20:10' },
      1,
      'd1'
    );
    const f = run(
      [left],
      [evid('ev-ochrona', { subject: 'S2', predicate: 'departure', place: 'galeria', time: at('20:10') })]
    );
    expect(f.confirmations).toEqual([expect.objectContaining({ suspectId: 'S2', alibi: true })]);
  });
});

describe('describeLie — notatka w czacie to pełne zdanie', () => {
  it('zmiana wersji i dwie wersje są opisane zdaniem z osobą, bez surowych pól', () => {
    const base = {
      suspectId: 'S2' as const,
      claimId: 'a',
      messageId: 'm',
      statement: 'Wyszłam koło 20:10',
      evidenceId: '',
      basis: 'pojechałam do mieszkania',
      basisFactId: 'b',
      relevance: 'side' as const,
    };
    expect(
      describeLie({ ...base, kind: 'inconsistency' } as unknown as Parameters<typeof describeLie>[0], caseData)
    ).toBe('Bogdan Drugi podał dwie różne wersje: „Wyszłam koło 20:10” oraz „pojechałam do mieszkania”.');
    expect(describeLie({ ...base, kind: 'internal' } as unknown as Parameters<typeof describeLie>[0], caseData)).toBe(
      'Bogdan Drugi najpierw: „Wyszłam koło 20:10”, a później: „pojechałam do mieszkania”.'
    );
  });
});

describe('deriveFindings — obecność, wizyty i istotność kłamstwa', () => {
  it('„nikogo nie widziałem" od osoby, której tam nie było, nie jest rozbieżnością z cudzą obecnością', () => {
    const away = claim('S1', { place: 'restauracja', time: between('21:00', '23:00') }, 1, 'k1');
    const nobody = claim(
      'S1',
      {
        predicate: 'sighting',
        object: '*',
        place: 'galeria',
        polarity: 'denied',
        time: between('21:30', '22:30'),
        quote: 'nikogo tam nie mogłem widzieć',
      },
      2,
      'k2'
    );
    const left = claim(
      'S2',
      { predicate: 'departure', place: 'galeria', time: at('22:10'), quote: 'wyszłam bramą' },
      3,
      'j1'
    );
    expect(run([away, nobody, left]).crossWitness).toEqual([]);
    const there = claim('S1', { place: 'galeria', time: between('21:30', '22:30') }, 2, 'k2');
    expect(run([there, nobody, left]).crossWitness).toHaveLength(1);
  });

  it('dwa wyjścia o różnych godzinach z wejściem pomiędzy (nawet bez godziny) to dwie wizyty', () => {
    const first = claim(
      'S2',
      { predicate: 'departure', place: 'galeria', time: at('20:10'), quote: 'wyszłam ze spotkania' },
      1,
      'a'
    );
    const second = claim(
      'S2',
      { predicate: 'departure', place: 'galeria', time: at('22:10'), quote: 'wyszłam bramą' },
      2,
      'b'
    );
    expect(run([first, second]).lies).toHaveLength(1);
    const back = claim('S2', { predicate: 'arrival', place: 'galeria', quote: 'kierownik mnie wpuścił' }, 2, 'b');
    expect(run([first, second, back]).lies).toEqual([]);
    const home = claim('S2', { place: 'dom:S2', time: between('20:45', '21:30') }, 1, 'a');
    expect(run([first, second, home]).lies).toEqual([]);
  });

  it('cytat bez godziny dostaje godzinę faktu obok — „„Wyszłam bramą” (ok. 22:10)"', () => {
    const first = claim(
      'S2',
      {
        predicate: 'departure',
        place: 'galeria',
        time: at('20:10'),
        quote: 'Kiedy wychodziłam ze spotkania, około 20:10',
      },
      1,
      'a'
    );
    const second = claim(
      'S2',
      { predicate: 'departure', place: 'galeria', time: at('22:10'), quote: 'Wyszłam bramą' },
      2,
      'b'
    );
    const [lie] = run([first, second]).lies;
    expect(lie.statementClock).toBeUndefined();
    expect(lie.basisClock).toBe('22:10');
    expect(describeLie(lie, caseData)).toContain('„Wyszłam bramą” (ok. 22:10)');
  });

  it('kłamstwo, które osobę z miejsca zdarzenia ODSUWA (była gdzie indziej), jest sprawą uboczną', () => {
    const atScene = claim(
      'S3',
      { place: 'galeria', time: between('20:45', '23:00'), quote: 'cały wieczór byłem u siebie na terenie' },
      1,
      'm'
    );
    const lies = run([atScene], [evid('ev-bar', { subject: 'S3', place: 'kawiarnia', time: at('21:44') })]).lies;
    expect(lies).toEqual([expect.objectContaining({ kind: 'evidence', relevance: 'side' })]);
  });

  it('czynność przed oknem zgonu na rzeczy, która nie jest narzędziem, nie jest elementem czynu', () => {
    const folder = claim(
      'S1',
      {
        predicate: 'action',
        actionType: 'take',
        object: 'laptop',
        crimeLink: 'element',
        time: at('20:30'),
        quote: 'zabrałem teczkę',
      },
      1,
      'f'
    );
    expect(run([folder]).admissions).toEqual([]);
    const body = claim(
      'S2',
      {
        predicate: 'action',
        actionType: 'conceal',
        object: 'victim',
        time: at('22:08'),
        quote: 'przeciągnęłam go do piwnicy',
      },
      2,
      'b'
    );
    expect(run([body]).admissions).toEqual([expect.objectContaining({ suspectId: 'S2', scope: 'element' })]);
  });

  it('ten sam czyn opisany dwa razy to jedno przyznanie, drugi opis w „more"', () => {
    const a = claim('S2', { predicate: 'violence', object: 'victim', quote: 'uderzyłam go łokciem' }, 1, 'x');
    const b = claim('S2', { predicate: 'violence', object: 'victim', quote: 'uderzyłam go mocno w bok' }, 2, 'y');
    const adm = run([a, b]).admissions;
    expect(adm).toHaveLength(1);
    expect(adm[0].more).toEqual(['uderzyłam go mocno w bok']);
  });
});

describe('deriveFindings — powrót, zaprzeczenia i elementy czynu', () => {
  it('„odjechałem o 19:10 i już się tam nie pokazałem" nie przeczy nagraniu wyjazdu ani własnemu wyjazdowi', () => {
    const left = claim(
      'S1',
      { predicate: 'departure', place: 'galeria', time: at('19:10'), quote: 'odjechałem o 19:10' },
      1,
      'k'
    );
    const notBack = claim(
      'S1',
      {
        predicate: 'arrival',
        place: 'galeria',
        polarity: 'denied',
        time: at('19:10'),
        quote: 'już się tam nie pokazałem',
      },
      1,
      'k'
    );
    const camera = evid('ev-kamera', { predicate: 'departure', place: 'galeria', time: at('19:10') });
    const f = run([left, notBack], [camera]);
    expect(f.lies).toEqual([]);
    // Nagrany powrót po wyjeździe — kłamstwo.
    const back = run([left, notBack], [evid('ev-k2', { predicate: 'arrival', place: 'galeria', time: at('21:20') })]);
    expect(back.lies).toEqual([expect.objectContaining({ claimId: notBack.id, kind: 'evidence' })]);
  });

  it('„do rana nie ruszałem się z domu" po godzinie przyjścia do domu przeczy dowodowi z innego miejsca', () => {
    const home = claim(
      'S2',
      { predicate: 'arrival', place: 'dom:S2', time: at('19:50'), quote: 'w domu byłem za dziesięć ósma' },
      1,
      'j'
    );
    const stayed = claim(
      'S2',
      { predicate: 'departure', polarity: 'denied', quote: 'do rana nie ruszałem się z domu' },
      1,
      'j'
    );
    const f = run(
      [home, stayed],
      [evid('ev-taxi', { subject: 'S2', predicate: 'arrival', place: 'galeria', time: at('21:25') })]
    );
    expect(f.lies).toEqual([expect.objectContaining({ claimId: stayed.id, kind: 'evidence' })]);
  });

  it('zaprzeczenie o CUDZEJ osobie od kogoś, kogo tam nie było, nie jest rozbieżnością', () => {
    const away = claim('S1', { place: 'restauracja', time: between('21:20', '23:40') }, 1, 'k1');
    const notThere = claim(
      'S1',
      { subject: 'S2', place: 'galeria', polarity: 'denied', time: at('22:50'), quote: 'nikogo tam wtedy nie było' },
      2,
      'k2'
    );
    const left = claim(
      'S2',
      { predicate: 'departure', place: 'galeria', time: at('22:50'), quote: 'wyszedłem bocznym wyjściem' },
      3,
      'j1'
    );
    expect(run([away, notThere, left]).crossWitness).toEqual([]);
    // Świadek na miejscu — rozbieżność.
    const there = claim('S1', { place: 'galeria', time: between('21:00', '23:00') }, 1, 'k1');
    expect(run([there, notThere, left]).crossWitness).toHaveLength(1);
  });

  it('zabranie przedmiotu, który nie jest rzeczą ofiary, narzędziem ani ciałem, nie jest elementem czynu', () => {
    const folder = claim(
      'S1',
      {
        predicate: 'action',
        actionType: 'take',
        object: 'other:teczka',
        crimeLink: 'element',
        quote: 'zabrałem tę teczkę z biura',
      },
      1,
      'f'
    );
    expect(run([folder]).admissions).toEqual([]);
    const laptop = claim(
      'S1',
      { predicate: 'action', actionType: 'take', object: 'laptop', crimeLink: 'element', quote: 'zabrałem laptopa' },
      1,
      'g'
    );
    expect(run([laptop]).admissions).toEqual([expect.objectContaining({ scope: 'element' })]);
  });

  it('podpis przyznania od modelu zostaje tylko, gdy dotyczy cytatu', () => {
    const odd = claim(
      'S2',
      { predicate: 'violence', object: 'victim', label: 'Kopaczka', quote: 'kopnęłam go w brzuch' },
      1,
      'v'
    );
    expect(run([odd]).admissions[0].label).toBe('Atak na ofiarę');
    const good = claim(
      'S2',
      { predicate: 'violence', object: 'victim', label: 'Kopnięcie ofiary', quote: 'kopnęłam go w brzuch' },
      1,
      'w'
    );
    expect(run([good]).admissions[0].label).toBe('Kopnięcie ofiary');
  });

  it('to samo potwierdzenie w dwóch parafrazach jest jednym wpisem, a podpis nie powtarza nazwiska', () => {
    const own1 = claim(
      'S1',
      { predicate: 'departure', place: 'galeria', time: at('19:15'), label: 'Adam Pierwszy wyjazd' },
      1,
      'a'
    );
    const own2 = claim('S1', { predicate: 'departure', place: 'galeria', time: at('19:20') }, 2, 'b');
    const saw = claim('S3', { subject: 'S1', predicate: 'departure', place: 'galeria', time: at('19:15') }, 3, 'c');
    const f = run([own1, own2, saw]);
    expect(f.witnessSupport).toHaveLength(1);
    // Podpis z pól faktu.
    expect(toWitnessSupport(f, caseData)[0].fact).toBe('Adam Pierwszy — wyjście — galeria');
  });
});

describe('deriveFindings — obalone twierdzenia i potwierdzenia', () => {
  it('twierdzenie obalone dowodem nie tworzy rozbieżności z innym świadkiem', () => {
    const home = claim(
      'S3',
      { place: 'dom:S3', time: between('19:35', '23:00'), quote: 'potem już siedziałem w mieszkaniu' },
      1,
      'm'
    );
    const seen = claim(
      'S1',
      { subject: 'S3', place: 'galeria', time: at('21:25'), quote: 'widziałem go w galerii' },
      2,
      'k'
    );
    const pub = evid('ev-bar', { subject: 'S3', place: 'kawiarnia', time: at('21:40') });
    const f = run([home, seen], [pub]);
    expect(f.lies).toEqual([expect.objectContaining({ claimId: home.id, kind: 'evidence' })]);
    expect(f.crossWitness).toEqual([]);
  });

  it('potwierdzenie przez innego świadka wymaga tej samej chwili', () => {
    const back = claim(
      'S3',
      { predicate: 'arrival', place: 'galeria', time: at('21:15'), quote: 'wróciłem kwadrans po dziewiątej' },
      1,
      'm'
    );
    const sawEarlier = claim(
      'S1',
      { subject: 'S3', place: 'galeria', time: at('19:15'), quote: 'przy wejściu stał portier' },
      2,
      'k'
    );
    const sawUntimed = claim('S2', { subject: 'S3', place: 'galeria', quote: 'portier był na miejscu' }, 3, 'j');
    expect(run([back, sawEarlier, sawUntimed]).witnessSupport).toEqual([]);
    const sawThen = claim(
      'S1',
      { subject: 'S3', predicate: 'arrival', place: 'galeria', time: at('21:15'), quote: 'widziałem, jak wracał' },
      2,
      'k'
    );
    expect(run([back, sawThen]).witnessSupport).toHaveLength(1);
  });

  it('„resztę wieczoru u siebie" zaczyna się po ostatniej czynności tej osoby gdzie indziej (nie po spotkaniu)', () => {
    const meeting = claim('S3', { place: 'sala', time: between('18:10', '19:05') }, 1, 'm');
    const lockGate = claim(
      'S3',
      {
        predicate: 'action',
        actionType: 'use',
        object: 'other:zamek',
        place: 'galeria',
        time: at('19:35'),
        quote: 'zamknąłem warsztat',
      },
      1,
      'm'
    );
    const rest = claim(
      'S3',
      {
        place: 'dom:S3',
        time: between(undefined, '01:59'),
        untilEnd: true,
        quote: 'potem już siedziałem w mieszkaniu',
      },
      1,
      'm'
    );
    const seenAtGate = claim(
      'S1',
      { subject: 'S3', place: 'galeria', time: at('19:15'), quote: 'przy wejściu stał portier' },
      2,
      'k'
    );
    const f = run([meeting, lockGate, rest, seenAtGate]);
    expect(f.crossWitness).toEqual([]);
  });

  it('godzina przy cytacie pobytu do końca okresu to „od …", a nie ostatnia minuta osi', () => {
    const home = claim(
      'S2',
      { place: 'dom:S2', time: between('19:50', '01:59'), untilEnd: true, quote: 'z domu nie wychodziłem' },
      1,
      'j'
    );
    const [lie] = run(
      [home],
      [evid('ev-h', { subject: 'S2', predicate: 'arrival', place: 'galeria', time: at('21:25') })]
    ).lies;
    expect(lie.statementClock).toBe('od 19:50');
  });
});

describe('deriveFindings — obecność obserwatora z kierunkiem ruchu', () => {
  it('„odjechałem o 19:10 — kto przyszedł później, tego nie widziałem" nie przeczy późniejszym ruchom innych', () => {
    const left = claim(
      'S1',
      { predicate: 'departure', place: 'galeria', time: at('19:10'), quote: 'odjechałem o 19:10' },
      1,
      'k'
    );
    const nobody = claim(
      'S1',
      {
        predicate: 'sighting',
        object: '*',
        polarity: 'denied',
        place: 'galeria',
        time: between('19:10'),
        quote: 'kto przyszedł później, tego nie widziałem',
      },
      1,
      'k'
    );
    const cameLater = claim(
      'S2',
      { predicate: 'arrival', place: 'galeria', time: at('21:25'), quote: 'pojechałem tam' },
      2,
      'j'
    );
    const leftLater = claim(
      'S3',
      { predicate: 'departure', place: 'galeria', time: at('20:25'), quote: 'wyszedłem tylnym wyjściem' },
      3,
      'm'
    );
    expect(run([left, nobody, cameLater, leftLater]).crossWitness).toEqual([]);
  });

  it('obserwator, który przyszedł wcześniej i był na miejscu, przeczy cudzej obecności w tym czasie', () => {
    const came = claim('S1', { predicate: 'arrival', place: 'galeria', time: at('20:00') }, 1, 'k');
    const nobody = claim(
      'S1',
      {
        predicate: 'sighting',
        object: '*',
        polarity: 'denied',
        place: 'galeria',
        time: between('21:00', '22:00'),
        quote: 'nikogo tam nie było',
      },
      1,
      'k'
    );
    const other = claim('S2', { place: 'galeria', time: at('21:30'), quote: 'byłam w galerii o 21:30' }, 2, 'j');
    expect(run([came, nobody, other]).crossWitness).toHaveLength(1);
  });

  it('obecny tylko przez część okresu — przeczy wyłącznie temu, co zaszło, gdy sam był na miejscu', () => {
    const stay = claim('S1', { place: 'galeria', time: between('20:00', '20:40') }, 1, 'k');
    const nobody = claim(
      'S1',
      { predicate: 'sighting', object: '*', polarity: 'denied', place: 'galeria', time: between('20:00', '23:00') },
      1,
      'k'
    );
    const late = claim('S2', { place: 'galeria', time: at('22:00') }, 2, 'j');
    const early = claim('S3', { place: 'galeria', time: at('20:20') }, 3, 'm');
    const f = run([stay, nobody, late, early]);
    expect(f.crossWitness).toHaveLength(1);
    expect(f.crossWitness[0].statementB.suspectId === 'S3' || f.crossWitness[0].statementA.suspectId === 'S3').toBe(
      true
    );
  });
});

describe('closeOpenStays — granice pobytu z wyjścia i z kolejności opowieści', () => {
  it('pobyt „od 18:20" kończy się wyjściem z tego samego miejsca, a nie dopiero następnym miejscem', () => {
    const meeting = claim('S1', { place: 'galeria', time: between('18:20') }, 1, 'k');
    const left = claim('S1', { predicate: 'departure', place: 'galeria', time: at('19:10') }, 1, 'k');
    const dinner = claim('S1', { place: 'restauracja', time: between('21:20', '23:40') }, 1, 'k');
    const [closed] = closeOpenStays([meeting, left, dinner], ctx);
    expect(closed.time).toEqual({ from: t('18:20'), to: t('19:10') });
  });

  it('„resztę wieczoru" bez początku zaczyna się po ostatniej chwili opowiedzianej WCZEŚNIEJ w tej odpowiedzi — także bez miejsca', () => {
    const meeting = claim('S3', { place: 'sala', time: between('18:10', '19:05'), pos: 0 }, 1, 'm');
    const lock = claim(
      'S3',
      { predicate: 'action', actionType: 'use', object: 'other:zamek', time: at('19:35'), pos: 40 },
      1,
      'm'
    );
    const rest = claim('S3', { place: 'dom:S3', time: between(undefined, '01:59'), untilEnd: true, pos: 90 }, 1, 'm');
    const laterSeen = claim('S3', { predicate: 'sighting', object: 'S2', time: at('20:55'), pos: 150 }, 1, 'm');
    const closed = closeOpenStays([meeting, lock, rest, laterSeen], ctx).find((f) => f.id === rest.id)!;
    expect(closed.time?.from).toBe(t('19:35'));
    expect(closed.derivedFrom).toBe(true);
    expect(closed.untilEnd).toBe(true);
  });

  it('pobyt „do końca", po którym ta sama odpowiedź przenosi osobę gdzie indziej, do końca nie trwa', () => {
    const bench = claim('S2', { place: 'kawiarnia', time: between('22:40', '01:59'), untilEnd: true, pos: 10 }, 1, 'j');
    const goesHome = claim('S2', { predicate: 'arrival', place: 'dom:S2', pos: 60 }, 1, 'j');
    const homeAt = claim('S2', { predicate: 'arrival', place: 'dom:S2', time: at('22:55') }, 2, 'j2');
    const closed = closeOpenStays([bench, goesHome, homeAt], ctx).find((f) => f.id === bench.id)!;
    expect(closed.untilEnd).toBeUndefined();
    expect(closed.time).toEqual({ from: t('22:40'), to: t('22:55') });
  });

  it('pobyt w miejscu nazwanym swobodnie kończy się powrotem do domu podanym w innej odpowiedzi', () => {
    const bench = claim('S2', { place: 'other:ławka w parku', time: between('22:40') }, 1, 'j');
    const home = claim('S2', { predicate: 'arrival', place: 'dom:S2', time: at('22:55') }, 2, 'j2');
    const closed = closeOpenStays([bench, home], ctx).find((f) => f.id === bench.id)!;
    expect(closed.time).toEqual({ from: t('22:40'), to: t('22:55') });
  });

  it('pobyt „do końca" bez ruchu po nim w tej samej odpowiedzi zostaje do końca', () => {
    const home = claim('S2', { place: 'dom:S2', time: between('19:50', '01:59'), untilEnd: true, pos: 10 }, 1, 'j');
    const tv = claim('S2', { place: 'dom:S2', time: at('23:20'), pos: 60 }, 1, 'j');
    const closed = closeOpenStays([home, tv], ctx).find((f) => f.id === home.id)!;
    expect(closed).toBe(home);
  });
});

describe('deriveFindings — ruch, „nie wychodziłam", elementy i sprostowania', () => {
  it('wyjście z jednego miejsca i przyjście do innego o tej samej godzinie to podróż, nie dwie wersje', () => {
    const left = claim(
      'S2',
      { predicate: 'departure', place: 'galeria', time: at('19:25'), quote: 'wyszedłem około 19:25' },
      1,
      'a'
    );
    const home = claim(
      'S2',
      { predicate: 'arrival', place: 'dom:S2', time: at('19:25'), quote: 'pojechałem do domu' },
      3,
      'c'
    );
    expect(run([left, home]).lies).toEqual([]);
    // Dwa przyjścia w różne miejsca o tej samej chwili — wykluczające się wersje.
    const there = claim('S2', { predicate: 'arrival', place: 'kawiarnia', time: at('19:25') }, 4, 'd');
    expect(run([home, there]).lies).toHaveLength(1);
  });

  it('„nie ruszałem się z domu" (zakotwiczone godziną powrotu) przeczy nagranemu WYJŚCIU z domu', () => {
    const back = claim(
      'S2',
      { predicate: 'arrival', place: 'dom:S2', time: at('19:50'), quote: 'byłem w domu za dziesięć ósma' },
      1,
      'j'
    );
    const stayed = claim(
      'S2',
      { predicate: 'departure', polarity: 'denied', quote: 'do rana nie ruszałem się z domu' },
      1,
      'j'
    );
    const out = evid('ev-wyjazd', {
      subject: 'S2',
      predicate: 'departure',
      place: 'dom:S2',
      time: at('20:30'),
      quote: 'start spod domu o 20:30',
    });
    expect(run([back, stayed], [out]).lies).toEqual([
      expect.objectContaining({ claimId: stayed.id, kind: 'evidence' }),
    ]);
    // Zwykły pobyt nie jest obalony wyjściem w środku.
    const plain = claim('S2', { place: 'dom:S2', time: between('19:50', '23:00') }, 2, 'k');
    expect(run([plain], [out]).lies).toEqual([]);
  });

  it('elementem czynu jest tylko zabranie albo ukrycie — próba ratowania nim nie jest, choćby z kategorią „element"', () => {
    const revive = claim(
      'S2',
      {
        predicate: 'action',
        actionType: 'other',
        object: 'victim',
        crimeLink: 'element',
        quote: 'próbowałem go ocucić',
      },
      1,
      'x'
    );
    const blow = claim('S2', { predicate: 'violence', object: 'victim', quote: 'uderzyłem go' }, 1, 'x');
    expect(run([revive, blow]).admissions.map((a) => a.scope)).toEqual(['act']);
  });

  it('ukrycie zwykłej rzeczy: u osoby, która przyznała się do ataku — element; u innej, bez osadzenia w czasie — nie', () => {
    const hid = claim(
      'S1',
      {
        predicate: 'action',
        actionType: 'conceal',
        object: 'other:teczka',
        crimeLink: 'element',
        quote: 'schowałem teczkę do szafy',
      },
      1,
      'k'
    );
    expect(run([hid]).admissions).toEqual([]);
    const deleted = claim(
      'S2',
      {
        predicate: 'action',
        actionType: 'conceal',
        object: 'other:zdjęcia',
        time: at('23:50'),
        quote: 'skasowałem zdjęcia',
      },
      2,
      'j'
    );
    const blow = claim('S2', { predicate: 'violence', object: 'victim', quote: 'uderzyłem go' }, 1, 'i');
    expect(
      run([blow, deleted])
        .admissions.map((a) => a.scope)
        .sort()
    ).toEqual(['act', 'element']);
    expect(run([deleted]).admissions).toEqual([]);
  });

  it('sprostowanie w tej samej odpowiedzi nie jest kłamstwem — kłamstwem jest wersja tam, gdzie padła pierwotnie', () => {
    const first = claim(
      'S1',
      { predicate: 'contact', object: 'victim', polarity: 'denied', quote: 'w ogóle się nie kontaktowaliśmy' },
      1,
      'k1'
    );
    const admits = claim(
      'S1',
      {
        predicate: 'contact',
        object: 'victim',
        channel: 'call',
        time: at('18:40'),
        quote: 'faktycznie zadzwonił do mnie przed siódmą',
      },
      2,
      'k2'
    );
    const recalls = claim(
      'S1',
      {
        predicate: 'contact',
        object: 'victim',
        polarity: 'denied',
        quote: 'stąd moje słowa, że się nie kontaktowaliśmy',
      },
      2,
      'k2'
    );
    const billing = evid('ev-billing', {
      subject: 'victim',
      predicate: 'contact',
      object: 'S1',
      channel: 'call',
      time: at('18:40'),
    });
    const lies = run([first, admits, recalls], [billing]).lies.filter((l) => l.kind === 'evidence');
    expect(lies.map((l) => l.claimId)).toEqual([first.id]);
  });

  it('„resztę wieczoru u siebie" zaczyna się po czynności z godziną opowiedzianej wcześniej — także z dopiskiem „jak zawsze"', () => {
    const meeting = claim('S3', { place: 'sala', time: between('18:10', '19:05'), pos: 0 }, 1, 'm');
    const lock = claim(
      'S3',
      { predicate: 'action', actionType: 'use', object: 'other:zamek', time: at('19:35'), habitual: true, pos: 40 },
      1,
      'm'
    );
    const rest = claim('S3', { place: 'dom:S3', time: between(undefined, '01:59'), untilEnd: true, pos: 90 }, 1, 'm');
    const closed = closeOpenStays([meeting, lock, rest], ctx).find((f) => f.id === rest.id)!;
    expect(closed.time?.from).toBe(t('19:35'));
  });
});

describe('toWitnessSupport — jedna pozycja na jedną potwierdzoną rzecz', () => {
  it('dwie wypowiedzi tej samej osoby o tym samym wyjściu, potwierdzone przez tego samego świadka — raz', () => {
    const own1 = claim('S2', { predicate: 'departure', place: 'galeria', time: at('19:25') }, 1, 'a');
    const own2 = claim('S2', { predicate: 'departure', place: 'galeria', time: at('19:40') }, 3, 'c');
    const saw1 = claim('S1', { subject: 'S2', predicate: 'departure', place: 'galeria', time: at('19:27') }, 2, 'b');
    const saw2 = claim('S1', { subject: 'S2', predicate: 'departure', place: 'galeria', time: at('19:39') }, 4, 'd');
    const support = toWitnessSupport(run([own1, own2, saw1, saw2]), caseData);
    expect(support).toEqual([{ fact: 'Bogdan Drugi — wyjście — galeria', confirmedBy: ['S1'], about: 'S2' }]);
  });
});

describe('godzina pożyczona z innego zdania — „nie wychodziłam" i „resztę wieczoru"', () => {
  it('zaprzeczone wyjście z godziną z innego zdania liczy się od przyjścia podanego w tej odpowiedzi — i przeczy nagranemu wyjściu', () => {
    const back = claim(
      'S2',
      { predicate: 'arrival', place: 'kawiarnia', time: at('19:50'), pos: 0, quote: 'przyszedłem za dziesięć ósma' },
      1,
      'j'
    );
    const stayed = claim(
      'S2',
      {
        predicate: 'departure',
        place: 'kawiarnia',
        polarity: 'denied',
        time: at('23:30'),
        timeBorrowed: true,
        pos: 70,
        quote: 'do zamknięcia stamtąd nie wychodziłem',
      },
      1,
      'j'
    );
    const left = evid('ev-kamera', { subject: 'S2', predicate: 'departure', place: 'kawiarnia', time: at('20:25') });
    const f = run([back, stayed], [left]);
    expect(f.lies).toEqual([expect.objectContaining({ claimId: stayed.id, kind: 'evidence' })]);
    const anchored = anchorStays([back, stayed], ctx).find((x) => x.id === stayed.id)!;
    expect(anchored).toMatchObject({ predicate: 'presence', stayed: true, time: { from: t('19:50') } });
    expect(anchored.timeBorrowed).toBeUndefined();
  });

  it('„resztę wieczoru" z godziną z wcześniejszego zdania zaczyna się po ostatniej chwili opowiedzianej przed nią', () => {
    const meeting = claim('S3', { place: 'sala', time: between('18:10', '19:05'), pos: 0 }, 1, 'm');
    const lock = claim(
      'S3',
      { predicate: 'action', actionType: 'use', object: 'other:zamek', place: 'galeria', time: at('19:35'), pos: 40 },
      1,
      'm'
    );
    const rest = claim(
      'S3',
      {
        place: 'dom:S3',
        time: between('19:05', '01:59'),
        untilEnd: true,
        timeBorrowed: true,
        pos: 80,
        quote: 'potem już siedziałem w mieszkaniu',
      },
      1,
      'm'
    );
    const seenLater = claim(
      'S3',
      { predicate: 'sighting', object: '*', place: 'galeria', time: at('20:55'), pos: 120 },
      1,
      'm'
    );
    const closed = closeOpenStays([meeting, lock, rest, seenLater], ctx).find((x) => x.id === rest.id)!;
    expect(closed.time?.from).toBe(t('19:35'));
  });

  it('chwila z PÓŹNIEJSZEJ odpowiedzi nie przesuwa początku „reszty wieczoru" — pierwsza wersja dalej przeczy dowodowi', () => {
    const lock = claim(
      'S3',
      { predicate: 'action', actionType: 'use', object: 'other:zamek', place: 'galeria', time: at('19:35'), pos: 10 },
      1,
      'm'
    );
    const rest = claim(
      'S3',
      {
        place: 'dom:S3',
        time: between(undefined, '01:59'),
        untilEnd: true,
        pos: 50,
        quote: 'potem już siedziałem w mieszkaniu',
      },
      1,
      'm'
    );
    const pubLater = claim(
      'S3',
      { place: 'kawiarnia', time: between('20:10', '20:40'), pos: 0, quote: 'wyszedłem do kawiarni' },
      2,
      'm2'
    );
    const closed = closeOpenStays([lock, rest, pubLater], ctx).find((x) => x.id === rest.id)!;
    expect(closed.time?.from).toBe(t('19:35'));
    const f = run([lock, rest, pubLater], [evid('ev-karta', { subject: 'S3', place: 'kawiarnia', time: at('20:20') })]);
    expect(f.lies.some((l) => l.claimId === rest.id)).toBe(true);
  });
});

describe('zaprzeczenie po wyjeździe z tej samej odpowiedzi — od chwili wyjazdu', () => {
  it('„potem mnie tam już nie było" z godziną wyjazdu (pożyczoną) nie przeczy własnemu wyjazdowi z innej odpowiedzi', () => {
    const left = claim(
      'S1',
      { predicate: 'departure', place: 'sala', time: at('19:12'), pos: 0, quote: 'wyjechałem o 19:12' },
      1,
      'k1'
    );
    const notThere = claim(
      'S1',
      {
        place: 'galeria',
        polarity: 'denied',
        time: at('19:12'),
        timeBorrowed: true,
        pos: 40,
        quote: 'potem mnie tam już nie było',
      },
      1,
      'k1'
    );
    const leftAgain = claim(
      'S1',
      { predicate: 'departure', place: 'galeria', time: at('19:12'), quote: 'po wyjeździe o 19:12' },
      2,
      'k2'
    );
    const f = run([left, notThere, leftAgain]);
    expect(f.lies).toEqual([]);
    // Nagrany powrót po wyjeździe obala zaprzeczenie.
    const back = run(
      [left, notThere],
      [evid('ev-kam', { subject: 'S1', predicate: 'arrival', place: 'galeria', time: at('21:20') })]
    );
    expect(back.lies).toEqual([expect.objectContaining({ claimId: notThere.id, kind: 'evidence' })]);
  });
});

describe('zabranie rzeczy ofiary — rola przedmiotu z rejestru akt', () => {
  it('przedmiot z akt, którego rejestr nie przypisuje ofierze, nie staje się „rzeczą ofiary" przez pole odpowiedzi', () => {
    const took = claim(
      'S1',
      {
        predicate: 'action',
        actionType: 'take',
        object: 'klucz',
        owner: 'victim',
        crimeLink: 'element',
        quote: 'zabrałem klucz',
      },
      1,
      'k'
    );
    expect(run([took]).admissions).toEqual([]);
  });

  it('przedmiot spoza akt z polem „rzecz ofiary" i rzecz ofiary z rejestru — element (także u osoby, która zaprzecza zabójstwu)', () => {
    const wallet = claim(
      'S1',
      {
        predicate: 'action',
        actionType: 'take',
        object: 'other:portfel',
        owner: 'victim',
        crimeLink: 'element',
        quote: 'zabrałem mu portfel',
      },
      1,
      'k'
    );
    expect(run([wallet]).admissions.map((a) => a.scope)).toEqual(['element']);
    const laptop = claim(
      'S3',
      { predicate: 'action', actionType: 'take', object: 'laptop', crimeLink: 'element', quote: 'wziąłem laptop' },
      1,
      'm'
    );
    expect(run([laptop]).admissions.map((a) => a.scope)).toEqual(['element']);
  });
});

describe('elementy czynu z jednego fragmentu odpowiedzi', () => {
  it('„zabrałem portfel i zegarek" opisane dwoma faktami (zachodzące cytaty) to jedno przyznanie', () => {
    const blow = claim('S2', { predicate: 'violence', object: 'victim', quote: 'uderzyłem go', pos: 0 }, 1, 'w');
    const watch = claim(
      'S2',
      {
        predicate: 'action',
        actionType: 'take',
        object: 'other:zegarek',
        owner: 'victim',
        crimeLink: 'element',
        quote: 'zabrałem jego portfel i zegarek',
        pos: 20,
      },
      1,
      'w'
    );
    const wallet = claim(
      'S2',
      {
        predicate: 'action',
        actionType: 'take',
        object: 'other:portfel',
        owner: 'victim',
        crimeLink: 'element',
        quote: 'zabrałem jego portfel',
        pos: 20,
      },
      1,
      'w'
    );
    const elements = run([blow, watch, wallet]).admissions.filter((a) => a.scope === 'element');
    expect(elements).toHaveLength(1);
    expect(elements[0].more).toEqual(['zabrałem jego portfel']);
  });

  it('dwie różne czynności albo dwa fragmenty w różnych miejscach odpowiedzi zostają osobno', () => {
    const blow = claim('S2', { predicate: 'violence', object: 'victim', quote: 'uderzyłem go', pos: 0 }, 1, 'w');
    const took = claim(
      'S2',
      {
        predicate: 'action',
        actionType: 'take',
        object: 'other:portfel',
        owner: 'victim',
        quote: 'zabrałem portfel',
        pos: 20,
      },
      1,
      'w'
    );
    const hid = claim(
      'S2',
      {
        predicate: 'action',
        actionType: 'conceal',
        object: 'other:portfel',
        owner: 'victim',
        quote: 'wyrzuciłem portfel do kosza',
        pos: 80,
      },
      1,
      'w'
    );
    const tookLater = claim(
      'S2',
      {
        predicate: 'action',
        actionType: 'take',
        object: 'other:telefon',
        owner: 'victim',
        quote: 'zabrałem też telefon',
        pos: 140,
      },
      1,
      'w'
    );
    const elements = run([blow, took, hid, tookLater]).admissions.filter((a) => a.scope === 'element');
    expect(elements).toHaveLength(3);
  });
});

describe('pobyt „bez wyjścia" — od przyjścia, także z godziną końca', () => {
  it('początkiem jest przyjście podane w odpowiedzi, nie późniejsza chwila opowieści — wyjście pomiędzy przeczy', () => {
    const came = claim(
      'S1',
      {
        predicate: 'arrival',
        place: 'kawiarnia',
        time: at('18:20'),
        pos: 0,
        quote: 'przyszedłem dwadzieścia po szóstej',
      },
      1,
      'k'
    );
    const sat = claim(
      'S1',
      { place: 'kawiarnia', time: between(undefined, '20:40'), pos: 40, quote: 'siedziałem przy barze do 20:40' },
      1,
      'k'
    );
    const stayed = claim(
      'S1',
      {
        predicate: 'departure',
        place: 'kawiarnia',
        polarity: 'denied',
        pos: 90,
        quote: 'do zamknięcia nigdzie nie wychodziłem',
      },
      1,
      'k'
    );
    const out = evid('ev-kam', { subject: 'S1', predicate: 'departure', place: 'kawiarnia', time: at('19:20') });
    expect(anchorStays([came, sat, stayed], ctx).find((x) => x.id === stayed.id)).toMatchObject({
      stayed: true,
      time: { from: t('18:20') },
    });
    expect(run([came, sat, stayed], [out]).lies).toEqual([
      expect.objectContaining({ claimId: stayed.id, kind: 'evidence' }),
    ]);
  });

  it('zaprzeczone wyjście z własną godziną końca to pobyt bez wyjścia do tej godziny', () => {
    const came = claim('S2', { predicate: 'arrival', place: 'galeria', time: at('19:10'), pos: 0 }, 1, 'j');
    const stayed = claim(
      'S2',
      {
        predicate: 'departure',
        place: 'galeria',
        polarity: 'denied',
        time: between(undefined, '21:40'),
        pos: 30,
        quote: 'nie oddaliłem się do 21:40',
      },
      1,
      'j'
    );
    const anchored = anchorStays([came, stayed], ctx).find((x) => x.id === stayed.id)!;
    expect(anchored).toMatchObject({ predicate: 'presence', stayed: true, time: { from: t('19:10'), to: t('21:40') } });
    expect(anchored.untilEnd).toBeUndefined();
    expect(
      run(
        [came, stayed],
        [evid('ev-k', { subject: 'S2', predicate: 'departure', place: 'galeria', time: at('20:15') })]
      ).lies
    ).toHaveLength(1);
    expect(
      run(
        [came, stayed],
        [evid('ev-k', { subject: 'S2', predicate: 'departure', place: 'galeria', time: at('22:30') })]
      ).lies
    ).toEqual([]);
  });
});

describe('zaprzeczenie powrotu podane samym końcem i koniec pobytu „bez wyjścia"', () => {
  it('„tego wieczoru już tam nie wróciłem" (tylko koniec okresu) po wyjeździe z tej odpowiedzi liczy się od wyjazdu', () => {
    const before = claim(
      'S1',
      { place: 'galeria', time: between('17:40', '19:12'), quote: 'od 17:40 byłem na spotkaniu w galerii' },
      1,
      'a1'
    );
    const left = claim(
      'S1',
      { predicate: 'departure', place: 'galeria', time: at('19:12'), pos: 0, quote: 'wyjechałem o 19:12' },
      2,
      'a2'
    );
    const never = claim(
      'S1',
      {
        place: 'galeria',
        polarity: 'denied',
        time: between(undefined, '01:59'),
        untilEnd: true,
        pos: 50,
        quote: 'tego wieczoru już tam nie wróciłem',
      },
      2,
      'a2'
    );
    const anchored = anchorStays([before, left, never], ctx).find((x) => x.id === never.id)!;
    expect(anchored.time).toEqual({ from: t('19:12'), to: t('01:59') });
    expect(run([before, left, never]).lies).toEqual([]);
    // Nagrany powrót po wyjeździe obala zaprzeczenie.
    const back = run(
      [before, left, never],
      [evid('ev-kam', { subject: 'S1', predicate: 'arrival', place: 'galeria', time: at('21:20') })]
    );
    expect(back.lies).toEqual([expect.objectContaining({ claimId: never.id, kind: 'evidence' })]);
  });

  it('zaprzeczenie z samym końcem SPRZED wyjazdu dotyczy czasu przed nim — zostaje bez zmian', () => {
    const left = claim(
      'S1',
      { predicate: 'departure', place: 'galeria', time: at('20:30'), pos: 40, quote: 'wyszedłem o 20:30' },
      1,
      'b1'
    );
    const notYet = claim(
      'S1',
      {
        place: 'galeria',
        polarity: 'denied',
        time: between(undefined, '19:00'),
        pos: 0,
        quote: 'do 19:00 mnie tam nie było',
      },
      1,
      'b1'
    );
    expect(anchorStays([left, notYet], ctx).find((x) => x.id === notYet.id)!.time).toEqual({ to: t('19:00') });
  });

  it('„nikt nie wychodził" z godzinami pobytu opisanego w tej odpowiedzi kończy się z tym pobytem, nie z końcem osi', () => {
    const sat = claim(
      'S2',
      {
        place: 'kawiarnia',
        time: between('19:05', '21:15'),
        pos: 0,
        quote: 'od 19:05 do 21:15 siedzieliśmy w kawiarni',
      },
      1,
      'c1'
    );
    const nobody = claim(
      'S2',
      {
        predicate: 'departure',
        polarity: 'denied',
        time: between('19:05', '21:15'),
        timeBorrowed: true,
        pos: 60,
        quote: 'nikt z nas nie wychodził z sali',
      },
      1,
      'c1'
    );
    const anchored = anchorStays([sat, nobody], ctx).find((x) => x.id === nobody.id)!;
    expect(anchored).toMatchObject({ predicate: 'presence', stayed: true, time: { from: t('19:05'), to: t('21:15') } });
    expect(anchored.untilEnd).toBeUndefined();
    const later = run(
      [sat, nobody],
      [evid('ev-k', { subject: 'S2', predicate: 'departure', place: 'kawiarnia', time: at('22:40') })]
    );
    expect(later.lies).toEqual([]);
    const during = run(
      [sat, nobody],
      [evid('ev-k', { subject: 'S2', predicate: 'departure', place: 'kawiarnia', time: at('20:10') })]
    );
    expect(during.lies).toEqual([expect.objectContaining({ claimId: nobody.id })]);
  });

  it('„nie wychodziłem" po przyjściu kończy wyjście podane dalej w tej samej odpowiedzi; bez niego — do końca okresu', () => {
    const came = claim(
      'S3',
      {
        predicate: 'arrival',
        place: 'kawiarnia',
        time: at('18:20'),
        pos: 0,
        quote: 'przyszedłem dwadzieścia po szóstej',
      },
      1,
      'd1'
    );
    const stayed = claim(
      'S3',
      { predicate: 'departure', place: 'kawiarnia', polarity: 'denied', pos: 40, quote: 'nigdzie nie wychodziłem' },
      1,
      'd1'
    );
    const out = claim(
      'S3',
      { predicate: 'departure', place: 'kawiarnia', time: at('23:10'), pos: 80, quote: 'wyszedłem dopiero o 23:10' },
      1,
      'd1'
    );
    const bounded = anchorStays([came, stayed, out], ctx).find((x) => x.id === stayed.id)!;
    expect(bounded.time).toEqual({ from: t('18:20'), to: t('23:10') });
    expect(bounded.untilEnd).toBeUndefined();
    const open = anchorStays([came, stayed], ctx).find((x) => x.id === stayed.id)!;
    expect(open).toMatchObject({ time: { from: t('18:20'), to: t('01:59') }, untilEnd: true });
  });
});

describe('przyznanie do czynu — tylko z opisu czynu', () => {
  it('zdanie o zamiarze zapisane jako wiedza z kategorią „act" nie jest przyznaniem; opis ciosu — jest', () => {
    const blow = claim(
      'S2',
      {
        predicate: 'violence',
        object: 'victim',
        crimeLink: 'act',
        time: at('21:30'),
        quote: 'pchnąłem go na regał',
        pos: 0,
      },
      1,
      'e1'
    );
    const intent = claim(
      'S2',
      {
        predicate: 'knowledge',
        object: 'other:zabójstwo',
        crimeLink: 'act',
        quote: 'nie chciałem mu zrobić krzywdy',
        pos: 40,
      },
      1,
      'e1'
    );
    const f = run([intent, blow]);
    expect(f.admissions.filter((a) => a.scope === 'act')).toEqual([
      expect.objectContaining({ factId: blow.id, quote: 'pchnąłem go na regał' }),
    ]);
    expect(
      f.admissions.some((a) => a.factId === intent.id || (a.more ?? []).includes('nie chciałem mu zrobić krzywdy'))
    ).toBe(false);
  });
});

describe('pobyt „bez wyjścia" a przejście między pokojami', () => {
  const home: CaseRegistry = {
    ...REGISTRY,
    places: [
      ...REGISTRY.places,
      { key: 'mieszkanie', name: 'mieszkanie przy Lipowej', homeOf: ['S3'] },
      { key: 'kuchnia', name: 'kuchnia', within: 'mieszkanie' },
    ],
  };
  const hctx = relationContext(caseData, home);
  it('wyjście z pokoju w tym samym mieszkaniu nie kończy pobytu „nigdzie nie wychodziłem"', () => {
    const came = claim(
      'S3',
      { predicate: 'arrival', place: 'dom:S3', time: at('18:20'), pos: 0, quote: 'wróciłem dwadzieścia po szóstej' },
      1,
      'h1'
    );
    const downstairs = claim(
      'S3',
      { predicate: 'departure', place: 'kuchnia', time: at('19:40'), pos: 30, quote: 'o 19:40 wyszedłem z kuchni' },
      1,
      'h1'
    );
    const stayed = claim(
      'S3',
      {
        predicate: 'departure',
        place: 'dom:S3',
        polarity: 'denied',
        pos: 70,
        quote: 'z mieszkania nigdzie nie wychodziłem',
      },
      1,
      'h1'
    );
    const anchored = anchorStays([came, downstairs, stayed], hctx).find((x) => x.id === stayed.id)!;
    expect(anchored).toMatchObject({ stayed: true, time: { from: t('18:20'), to: t('01:59') }, untilEnd: true });
    const out = evid('ev-kam', { subject: 'S3', predicate: 'departure', place: 'mieszkanie', time: at('21:15') });
    const f = deriveFindings({ claims: [came, downstairs, stayed], evidenceFacts: [out], ctx: hctx, caseData });
    expect(f.lies).toEqual([expect.objectContaining({ claimId: stayed.id, kind: 'evidence' })]);
  });
});

describe('potwierdzenie przez innego świadka — ta sama chwila, własna godzina', () => {
  it('pobyty, które się tylko stykają, nie potwierdzają się; zachodzące na siebie — tak, z miejscem ogólniejszym w podpisie', () => {
    const own = claim(
      'S1',
      { place: 'sala', time: between('20:30', '21:00'), quote: 'od 20:30 byłem w sali głównej' },
      1,
      'w1'
    );
    const touching = claim(
      'S2',
      { subject: 'S1', place: 'galeria', time: between('20:00', '20:30'), quote: 'Adam był w galerii do 20:30' },
      2,
      'w2'
    );
    expect(run([own, touching]).witnessSupport).toEqual([]);
    const overlapping = claim(
      'S2',
      { subject: 'S1', place: 'galeria', time: between('20:40', '20:50'), quote: 'o tej porze Adam był w galerii' },
      2,
      'w3'
    );
    const support = run([own, overlapping]).witnessSupport;
    expect(support).toHaveLength(1);
    expect(support[0].label).toContain('galeria');
    expect(support[0].label).not.toContain('sala');
  });

  it('godzina pożyczona z innego zdania nie jest chwilą faktu — nie potwierdza', () => {
    const own = claim(
      'S1',
      { place: 'galeria', time: at('20:45'), timeBorrowed: true, quote: 'leżałem tam na podłodze' },
      1,
      'w4'
    );
    const seen = claim(
      'S2',
      { subject: 'S1', place: 'galeria', time: between('20:30', '21:00'), quote: 'Adam był wtedy w galerii' },
      2,
      'w5'
    );
    expect(run([own, seen]).witnessSupport).toEqual([]);
  });
});

describe('element czynu powtórzony w przyznaniu', () => {
  it('cytatem głównym jest zdanie z odpowiedzi z przyznaniem do ataku; wcześniejsza wersja obronna zostaje obok', () => {
    const early = claim(
      'S1',
      {
        predicate: 'action',
        actionType: 'conceal',
        object: 'other:nagrania',
        crimeLink: 'element',
        time: at('21:50'),
        quote: 'musiałem przypadkiem skasować nagrania',
      },
      1,
      'e1'
    );
    const blow = claim(
      'S1',
      { predicate: 'violence', object: 'victim', time: at('21:20'), quote: 'uderzyłem go statuetką', pos: 0 },
      2,
      'e2'
    );
    const later = claim(
      'S1',
      {
        predicate: 'action',
        actionType: 'conceal',
        object: 'other:nagrania',
        crimeLink: 'element',
        time: at('21:50'),
        quote: 'skasowałem nagrania z kamery',
        pos: 40,
      },
      2,
      'e2'
    );
    const elements = run([early, blow, later]).admissions.filter((a) => a.scope === 'element');
    expect(elements).toEqual([
      expect.objectContaining({
        quote: 'skasowałem nagrania z kamery',
        more: ['musiałem przypadkiem skasować nagrania'],
      }),
    ]);
  });
});

describe('zaprzeczony powrót zapisany jako zaprzeczone wyjście', () => {
  it('„wyszedłem o 20:10… już tam nie wracałem" to brak powrotu po wyjściu, a nie pobyt bez wyjścia', () => {
    const came = claim(
      'S2',
      { predicate: 'arrival', place: 'kawiarnia', time: at('19:30'), pos: 0, quote: 'przyszedłem o 19:30' },
      1,
      'r1'
    );
    const left = claim(
      'S2',
      { predicate: 'departure', place: 'kawiarnia', time: at('20:10'), pos: 30, quote: 'o 20:10 wyszedłem' },
      1,
      'r1'
    );
    const went = claim(
      'S2',
      { predicate: 'arrival', place: 'galeria', time: at('20:25'), pos: 60, quote: 'o 20:25 byłem w galerii' },
      1,
      'r1'
    );
    const never = claim(
      'S2',
      {
        predicate: 'departure',
        place: 'kawiarnia',
        polarity: 'denied',
        relativeToAct: 'after',
        pos: 90,
        quote: 'do kawiarni już nie wracałem',
      },
      1,
      'r1'
    );
    const anchored = anchorStays([came, left, went, never], ctx).find((x) => x.id === never.id)!;
    expect(anchored).toMatchObject({ predicate: 'arrival', polarity: 'denied', time: { from: t('20:10') } });
    expect(anchored.stayed).toBeUndefined();
    const pool = claim(
      'S2',
      { place: 'galeria', time: between('20:25', '21:30'), quote: 'do 21:30 byłem w galerii' },
      2,
      'r2'
    );
    const f = run(
      [came, left, went, never, pool],
      [evid('ev-g', { subject: 'S2', place: 'galeria', time: between('20:25', '21:30') })]
    );
    expect(f.lies).toEqual([]);
  });

  it('zaprzeczone wyjście PRZED opisanym wyjściem („nie wychodziłem… o 23:10 wyszedłem") zostaje pobytem bez wyjścia', () => {
    const came = claim(
      'S2',
      { predicate: 'arrival', place: 'kawiarnia', time: at('19:30'), pos: 0, quote: 'przyszedłem o 19:30' },
      1,
      'r3'
    );
    const stayed = claim(
      'S2',
      { predicate: 'departure', place: 'kawiarnia', polarity: 'denied', pos: 30, quote: 'nigdzie nie wychodziłem' },
      1,
      'r3'
    );
    const left = claim(
      'S2',
      { predicate: 'departure', place: 'kawiarnia', time: at('23:10'), pos: 60, quote: 'wyszedłem dopiero o 23:10' },
      1,
      'r3'
    );
    const anchored = anchorStays([came, stayed, left], ctx).find((x) => x.id === stayed.id)!;
    expect(anchored).toMatchObject({ predicate: 'presence', stayed: true, time: { from: t('19:30'), to: t('23:10') } });
  });
});

describe('zaprzeczony kontakt obok telefonu w tej samej odpowiedzi', () => {
  it('„nie widzieliśmy się, rozmawialiśmy tylko przez telefon" przeczy spotkaniu, a nie własnemu telefonowi z innej odpowiedzi', () => {
    const noMeet = claim(
      'S2',
      {
        predicate: 'contact',
        object: 'victim',
        channel: 'any',
        polarity: 'denied',
        quote: 'tego dnia się z nim nie widziałem',
      },
      1,
      'c1'
    );
    const phoned = claim(
      'S2',
      { predicate: 'contact', object: 'victim', channel: 'call', quote: 'rozmawialiśmy tylko przez telefon' },
      1,
      'c1'
    );
    const morning = claim(
      'S2',
      { predicate: 'contact', object: 'victim', channel: 'call', time: at('09:00'), quote: 'zadzwonił rano' },
      2,
      'c2'
    );
    expect(run([noMeet, phoned, morning]).lies).toEqual([]);
    const met = claim(
      'S2',
      { predicate: 'contact', object: 'victim', channel: 'meet', time: at('20:15'), quote: 'wpuścił mnie do biura' },
      3,
      'c3'
    );
    expect(run([noMeet, phoned, met]).lies).toEqual([
      expect.objectContaining({ claimId: noMeet.id, kind: 'internal' }),
    ]);
  });
});

describe('jedna nieprawdziwa wersja powtórzona w dwóch odpowiedziach', () => {
  it('dwa razy „nie wychodziłem" obalone tym samym dowodem to jedno kłamstwo', () => {
    const came = claim(
      'S1',
      {
        predicate: 'arrival',
        place: 'kawiarnia',
        time: at('18:20'),
        pos: 0,
        quote: 'przyszedłem dwadzieścia po szóstej',
      },
      1,
      'd1'
    );
    const first = claim(
      'S1',
      {
        predicate: 'departure',
        place: 'kawiarnia',
        polarity: 'denied',
        pos: 40,
        quote: 'z kawiarni nigdzie nie wychodziłem',
      },
      1,
      'd1'
    );
    const came2 = claim(
      'S1',
      { predicate: 'arrival', place: 'kawiarnia', time: at('18:20'), pos: 0, quote: 'byłem tam od 18:20' },
      2,
      'd2'
    );
    const second = claim(
      'S1',
      { predicate: 'departure', place: 'kawiarnia', polarity: 'denied', pos: 30, quote: 'nie wychodziłem' },
      2,
      'd2'
    );
    const out = evid('ev-kam', { subject: 'S1', predicate: 'departure', place: 'kawiarnia', time: at('20:40') });
    const lies = run([came, first, came2, second], [out]).lies.filter((l) => l.kind === 'evidence');
    expect(lies).toHaveLength(1);
    expect(lies[0].factIds).toEqual(expect.arrayContaining([first.id, second.id]));
  });
});

describe('rozbieżność z wersji odwołanej przyznaniem do czynu', () => {
  it('twierdzenie sprawcy sprzed przyznania o innej osobie nie tworzy już rozbieżności z tą osobą', () => {
    const accuse = claim(
      'S1',
      { subject: 'S2', predicate: 'departure', place: 'galeria', time: at('21:30'), quote: 'uciekł tylnym wyjściem' },
      1,
      'x1'
    );
    const there = claim(
      'S1',
      { place: 'galeria', time: between('21:00', '22:00'), quote: 'byłem wtedy w galerii' },
      1,
      'x1'
    );
    const denial = claim(
      'S2',
      { place: 'galeria', polarity: 'denied', time: between('21:00', '22:00'), quote: 'wtedy mnie tam nie było' },
      2,
      'x2'
    );
    expect(run([accuse, there, denial]).crossWitness).toHaveLength(1);
    const confession = claim(
      'S1',
      { predicate: 'violence', object: 'victim', time: at('21:20'), quote: 'to ja go uderzyłem' },
      5,
      'x5'
    );
    expect(run([accuse, there, denial, confession]).crossWitness).toEqual([]);
  });
});

describe('„już tam nie byłem" po wyjściu podanym we wcześniejszej odpowiedzi', () => {
  it('zaprzeczenie bez godziny w późniejszej odpowiedzi liczy się od tamtego wyjścia — bez fałszywej zmiany wersji', () => {
    const visit = claim(
      'S2',
      { place: 'galeria', time: between('19:30', '20:10'), pos: 0, quote: 'byłem w galerii od 19:30' },
      1,
      'p1'
    );
    const left = claim(
      'S2',
      { predicate: 'departure', place: 'galeria', time: at('20:10'), pos: 40, quote: 'o 20:10 wyszedłem' },
      1,
      'p1'
    );
    const later = claim(
      'S2',
      { place: 'galeria', polarity: 'denied', pos: 10, quote: 'w galerii tego wieczoru już nie byłem' },
      2,
      'p2'
    );
    const anchored = anchorStays([visit, left, later], ctx).find((x) => x.id === later.id)!;
    expect(anchored.time).toEqual({ from: t('20:10') });
    expect(run([visit, left, later]).lies).toEqual([]);
  });

  it('zaprzeczenie sprzed przyznania („w ogóle tam nie byłem", potem „byłem do 20:10") zostaje zmianą wersji', () => {
    const never = claim(
      'S2',
      { place: 'galeria', polarity: 'denied', pos: 0, quote: 'w galerii w ogóle nie byłem' },
      1,
      'p3'
    );
    const visit = claim(
      'S2',
      { place: 'galeria', time: between('19:30', '20:10'), pos: 0, quote: 'byłem w galerii od 19:30' },
      2,
      'p4'
    );
    const left = claim(
      'S2',
      { predicate: 'departure', place: 'galeria', time: at('20:10'), pos: 40, quote: 'o 20:10 wyszedłem' },
      2,
      'p4'
    );
    expect(anchorStays([never, visit, left], ctx).find((x) => x.id === never.id)!.time).toBeUndefined();
    expect(run([never, visit, left]).lies).toEqual([expect.objectContaining({ claimId: never.id, kind: 'internal' })]);
  });
});

describe('zaprzeczenie spotkania wobec nagrania, na którym dwie osoby się spotykają', () => {
  it('„tamtego dnia się z nim nie spotkałem" jest obalone spotkaniem zapisanym w dowodzie', () => {
    const denied = claim('S2', {
      predicate: 'sighting',
      object: 'victim',
      polarity: 'denied',
      quote: 'tamtego dnia się z nim nie spotkałem',
    });
    const meet = evid('ev-kamera', {
      subject: 'S2',
      predicate: 'sighting',
      object: 'victim',
      place: 'galeria',
      time: at('20:10'),
    });
    const f = run([denied], [meet]);
    expect(f.lies).toEqual([expect.objectContaining({ suspectId: 'S2', evidenceId: 'ev-kamera', kind: 'evidence' })]);
  });
});

describe('alibi z ciągu potwierdzonych miejsc pobytu', () => {
  it('wyjście z miejsca zdarzenia przed oknem + przyjście gdzie indziej i pobyt tam pokrywają okno — oba dowody to alibi', () => {
    const f = run(
      [
        claim(
          'S3',
          { predicate: 'departure', place: 'galeria', time: at('20:35'), quote: 'wyszedłem z galerii o 20:35' },
          1
        ),
        claim(
          'S3',
          { predicate: 'arrival', place: 'kawiarnia', time: at('21:05'), quote: 'o 21:05 wszedłem do kawiarni' },
          1
        ),
        claim(
          'S3',
          { place: 'kawiarnia', time: between('21:05', '23:30'), quote: 'siedziałem tam do wpół do dwunastej' },
          1
        ),
      ],
      [
        evid('ev-drzwi', { subject: 'S3', predicate: 'departure', place: 'galeria', time: at('20:35') }),
        evid('ev-kasa', { subject: 'S3', predicate: 'presence', place: 'kawiarnia', time: between('21:05', '23:30') }),
      ]
    );
    expect(
      f.confirmations
        .filter((c) => c.alibi)
        .map((c) => c.evidenceId)
        .sort()
    ).toEqual(['ev-drzwi', 'ev-kasa']);
  });

  it('pobyt gdzie indziej od połowy okna, bez potwierdzonego wyjścia z miejsca zdarzenia — nie alibi', () => {
    const f = run(
      [claim('S3', { place: 'kawiarnia', time: between('22:00', '23:30') }, 1)],
      [evid('ev-kasa', { subject: 'S3', predicate: 'presence', place: 'kawiarnia', time: between('22:00', '23:30') })]
    );
    expect(f.confirmations.some((c) => c.alibi)).toBe(false);
  });
});

describe('wersja porzucona po przyznaniu się do czynu', () => {
  it('twierdzenia o innych osobach bez potwierdzenia znikają z ustaleń; potwierdzone zostają', () => {
    const attacker = claim(
      'S1',
      { subject: 'S2', predicate: 'violence', object: 'S1', quote: 'popchnął mnie na ścianę' },
      1
    );
    const saw = claim('S1', { predicate: 'sighting', object: 'S2', place: 'galeria', quote: 'widziałem go w sali' }, 1);
    const came = claim(
      'S1',
      {
        subject: 'S2',
        predicate: 'arrival',
        place: 'galeria',
        time: at('20:10'),
        quote: 'przyszedł około dziesięć po ósmej',
      },
      1
    );
    const elsewhere = claim('S2', { place: 'kawiarnia', time: between('21:00', '23:00') }, 2);
    const confess = claim(
      'S1',
      { predicate: 'violence', object: 'victim', crimeLink: 'act', quote: 'to ja go uderzyłem' },
      5,
      'a5'
    );
    const f = run(
      [attacker, saw, came, elsewhere, confess],
      [evid('ev-wejscie', { subject: 'S2', predicate: 'arrival', place: 'galeria', time: at('20:12') })]
    );
    expect(f.withdrawn).toEqual(expect.arrayContaining([attacker.id, saw.id]));
    expect(f.withdrawn).not.toContain(came.id);
    expect(f.crossWitness).toEqual([]);
  });

  it('zaprzeczenie w odpowiedzi z przyznaniem odwołuje dawną opowieść, a nie robi z niej zmiany wersji', () => {
    const rode = claim(
      'S1',
      { predicate: 'action', actionType: 'use', object: 'other:rower', quote: 'wziąłem rower' },
      1
    );
    const confess = claim(
      'S1',
      { predicate: 'violence', object: 'victim', crimeLink: 'act', quote: 'to ja go uderzyłem' },
      5,
      'a5'
    );
    const invented = claim(
      'S1',
      {
        predicate: 'action',
        actionType: 'use',
        object: 'other:rower',
        polarity: 'denied',
        quote: 'przejażdżkę rowerem zmyśliłem',
      },
      5,
      'a5'
    );
    const f = run([rode, confess, invented]);
    expect(f.lies).toEqual([]);
    expect(f.withdrawn).toContain(rode.id);
  });

  it('najpierw zaprzeczenie, potem przyznanie — to nadal zmiana wersji', () => {
    const denied = claim(
      'S1',
      { predicate: 'contact', object: 'S2', channel: 'any', polarity: 'denied', quote: 'nie kontaktowałem się z nim' },
      1
    );
    const confess = claim(
      'S1',
      { predicate: 'violence', object: 'victim', crimeLink: 'act', quote: 'to ja go uderzyłem' },
      5,
      'a5'
    );
    const called = claim(
      'S1',
      { predicate: 'contact', object: 'S2', channel: 'call', quote: 'zadzwoniłem do niego' },
      5,
      'a5'
    );
    expect(run([denied, confess, called]).lies.map((l) => l.kind)).toEqual(['internal']);
  });
});

describe('przyznanie: jeden element opisany kilka razy i potwierdzenie dowodami', () => {
  const confess = (seq: number, m: string) =>
    claim('S1', { predicate: 'violence', object: 'victim', crimeLink: 'act', quote: 'to ja go uderzyłem' }, seq, m);

  it('czynności tego samego rodzaju z jednego zdania i przedmiot nazwany w innym opisie to jeden element', () => {
    const bag = claim(
      'S1',
      {
        predicate: 'action',
        actionType: 'conceal',
        object: 'other:torba',
        crimeLink: 'element',
        quote: 'wrzuciłem do rzeki torbę z łomem i szalikiem',
        pos: 40,
        sentenceAt: 30,
      },
      5,
      'a5'
    );
    const bar = claim(
      'S1',
      {
        predicate: 'action',
        actionType: 'conceal',
        object: 'other:łom',
        crimeLink: 'element',
        quote: 'łom wyrzuciłem',
        pos: 10,
        sentenceAt: 0,
      },
      6,
      'a6'
    );
    const letters = claim(
      'S1',
      {
        predicate: 'action',
        actionType: 'conceal',
        object: 'other:listy',
        crimeLink: 'element',
        relativeToAct: 'after',
        quote: 'schowałem listy',
        pos: 100,
        sentenceAt: 90,
      },
      6,
      'a6'
    );
    const photos = claim(
      'S1',
      {
        predicate: 'action',
        actionType: 'conceal',
        object: 'other:zdjęcia',
        crimeLink: 'element',
        relativeToAct: 'after',
        quote: 'spaliłem zdjęcia',
        pos: 120,
        sentenceAt: 90,
      },
      6,
      'a6'
    );
    const f = run([confess(5, 'a5'), bag, bar, letters, photos]);
    const elements = f.admissions.filter((a) => a.scope === 'element');
    expect(elements).toHaveLength(2);
    expect(elements.map((a) => a.label).sort()).toEqual([
      'Zacieranie śladów — listy, zdjęcia',
      'Zacieranie śladów — torba, łom',
    ]);
  });

  it('opis z wersji obronnej i opis z przyznania — cytatem głównym jest przyznanie', () => {
    const defensive = claim(
      'S1',
      {
        predicate: 'action',
        actionType: 'conceal',
        object: 'other:listy',
        crimeLink: 'element',
        relativeToAct: 'after',
        quote: 'spaliłem je, bo były mokre',
      },
      2,
      'a2'
    );
    const confessed = claim(
      'S1',
      {
        predicate: 'action',
        actionType: 'conceal',
        object: 'other:listy z szuflady',
        crimeLink: 'element',
        relativeToAct: 'after',
        quote: 'spaliłem listy z szuflady',
      },
      5,
      'a5'
    );
    const f = run([defensive, confess(5, 'a5'), confessed]);
    expect(f.admissions.filter((a) => a.scope === 'element')).toEqual([
      expect.objectContaining({ quote: 'spaliłem listy z szuflady', more: ['spaliłem je, bo były mokre'] }),
    ]);
  });

  it('kontakt i ślad na przedmiocie z przyznania potwierdzone dowodami', () => {
    const called = claim(
      'S1',
      { predicate: 'contact', object: 'S3', channel: 'call', time: at('22:20'), quote: 'zadzwoniłem do niej o 22:20' },
      5,
      'a5'
    );
    const bag = claim(
      'S1',
      {
        predicate: 'action',
        actionType: 'conceal',
        object: 'other:torba',
        place: 'restauracja',
        quote: 'wyrzuciłem torbę',
      },
      5,
      'a5'
    );
    const f = run(
      [confess(5, 'a5'), called, bag],
      [
        evid('ev-billing', { subject: 'S1', predicate: 'contact', object: 'S3', channel: 'call', time: at('22:20') }),
        evid('ev-odcisk', { subject: 'S1', predicate: 'possession', object: 'other:torba' }),
      ]
    );
    expect((f.corroborations ?? []).map((c) => c.evidenceId).sort()).toEqual(['ev-billing', 'ev-odcisk']);
  });
});

describe('potwierdzenia przyznania w raporcie — jedna pozycja na dowód', () => {
  it('przy kilku faktach jednego dowodu zostaje ten, którego słowa najbardziej pokrywają się z przyznaniem', () => {
    const called = claim(
      'S1',
      {
        predicate: 'contact',
        object: 'S3',
        channel: 'message',
        time: at('22:20'),
        quote: 'napisałem do niej „Jestem"',
      },
      5,
      'a5'
    );
    const sent = evid('ev-sms', {
      subject: 'S1',
      predicate: 'contact',
      object: 'S3',
      channel: 'message',
      time: at('22:20'),
      quote: 'o 22:20 napisał do niej „Jestem"',
    });
    const reply = evid('ev-sms', {
      subject: 'S3',
      predicate: 'contact',
      object: 'S1',
      channel: 'message',
      time: at('22:25'),
      quote: 'o 22:25 odpisała „Czekam"',
    });
    const findings = {
      ...EMPTY_FINDINGS,
      corroborations: [
        { suspectId: 'S1' as const, evidenceId: 'ev-sms', claimId: called.id, evidenceFactId: reply.id },
        { suspectId: 'S1' as const, evidenceId: 'ev-sms', claimId: called.id, evidenceFactId: sent.id },
      ],
    };
    expect(toCorroborations(findings, [called], [sent, reply])).toEqual([
      {
        suspectId: 'S1',
        evidenceId: 'ev-sms',
        said: 'napisałem do niej „Jestem"',
        basis: 'o 22:20 napisał do niej „Jestem"',
      },
    ]);
  });
});

describe('„nie wyjeżdżałem" bez nazwy miejsca i wyliczona granica pobytu', () => {
  it('„poszedłem do kawiarni. Po drodze nigdzie nie wstępowałem" nie znaczy „zostałem w kawiarni do końca"', () => {
    const came = claim(
      'S2',
      { predicate: 'arrival', place: 'kawiarnia', time: at('21:05'), pos: 0, quote: 'poszedłem do kawiarni' },
      1,
      'a1'
    );
    const noStop = claim(
      'S2',
      { predicate: 'departure', polarity: 'denied', pos: 30, quote: 'po drodze nigdzie nie wstępowałem' },
      1,
      'a1'
    );
    const left = evid('ev-kasa', { subject: 'S2', predicate: 'departure', place: 'kawiarnia', time: at('22:50') });
    expect(run([came, noStop], [left]).lies).toEqual([]);
  });

  it('„wróciłem do mieszkania… do rana nie ruszałem się" nadal jest pobytem bez wyjścia', () => {
    const came = claim(
      'S2',
      {
        predicate: 'arrival',
        place: 'dom:S2',
        time: at('21:00'),
        pos: 0,
        quote: 'wróciłem do mieszkania o dziewiątej',
      },
      1,
      'a1'
    );
    const stayed = claim(
      'S2',
      { predicate: 'departure', polarity: 'denied', pos: 40, quote: 'do rana nie ruszałem się' },
      1,
      'a1'
    );
    const out = evid('ev-kamera', { subject: 'S2', predicate: 'departure', place: 'dom:S2', time: at('22:30') });
    expect(run([came, stayed], [out]).lies.map((l) => l.claimId)).toEqual([stayed.id]);
  });

  it('pobyt „reszty nocy" liczony od wyliczonej chwili nie przeczy wyjściu z poprzedniego miejsca tuż po niej', () => {
    const sat = claim(
      'S2',
      { place: 'kawiarnia', time: between('21:00', '22:30'), pos: 0, quote: 'siedziałem tam do wpół do jedenastej' },
      1,
      'a1'
    );
    const home = claim(
      'S2',
      {
        place: 'dom:S2',
        time: { to: t('23:59') },
        untilEnd: true,
        pos: 50,
        quote: 'resztę nocy spędziłem w mieszkaniu',
      },
      1,
      'a1'
    );
    const left = evid('ev-kasa', { subject: 'S2', predicate: 'departure', place: 'kawiarnia', time: at('22:50') });
    expect(run([sat, home], [left]).lies).toEqual([]);
  });
});

describe('zaprzeczenie kontaktu od końca rozmowy', () => {
  it('„później już się z nią nie kontaktowałem" obejmuje późniejsze wiadomości', () => {
    const call = claim(
      'S3',
      {
        predicate: 'contact',
        object: 'S1',
        channel: 'call',
        time: between('21:30', '21:45'),
        quote: 'rozmawialiśmy przez telefon',
      },
      1,
      'a1'
    );
    const none = claim(
      'S3',
      {
        predicate: 'contact',
        object: 'S1',
        channel: 'any',
        polarity: 'denied',
        time: { from: t('21:45') },
        quote: 'później już się z nim nie kontaktowałam',
      },
      1,
      'a1'
    );
    const sms = evid('ev-sms', {
      subject: 'S1',
      predicate: 'contact',
      object: 'S3',
      channel: 'message',
      time: at('22:20'),
    });
    expect(run([call, none], [sms]).lies.map((l) => l.claimId)).toEqual([none.id]);
  });

  it('„tamtego dnia się z nim nie spotkałam, rozmawialiśmy przez telefon" nadal dotyczy tylko spotkania', () => {
    const call = claim(
      'S3',
      { predicate: 'contact', object: 'S1', channel: 'call', quote: 'rozmawialiśmy przez telefon' },
      1,
      'a1'
    );
    const none = claim(
      'S3',
      {
        predicate: 'contact',
        object: 'S1',
        channel: 'any',
        polarity: 'denied',
        quote: 'tamtego dnia się z nim nie spotkałam',
      },
      1,
      'a1'
    );
    const sms = evid('ev-sms', {
      subject: 'S1',
      predicate: 'contact',
      object: 'S3',
      channel: 'message',
      time: at('22:20'),
    });
    expect(run([call, none], [sms]).lies).toEqual([]);
  });
});

describe('potwierdzenie przyznania wymaga zgodnej godziny przy położeniu', () => {
  it('pobyt bez godziny nie „potwierdza" zapisu wyjścia z tego miejsca', () => {
    const confess = claim(
      'S1',
      { predicate: 'violence', object: 'victim', crimeLink: 'act', quote: 'to ja go uderzyłem' },
      5,
      'a5'
    );
    const alone = claim('S1', { place: 'galeria', quote: 'byłem tam sam' }, 5, 'a5');
    const left = claim(
      'S1',
      { predicate: 'departure', place: 'galeria', time: at('22:40'), quote: 'o 22:40 wyszedłem' },
      5,
      'a5'
    );
    const camera = evid('ev-kamera', { subject: 'S1', predicate: 'departure', place: 'galeria', time: at('22:40') });
    expect((run([confess, alone, left], [camera]).corroborations ?? []).map((c) => c.claimId)).toEqual([left.id]);
  });
});

describe('consolidateLies — jedna fałszywa wersja to jedna pozycja', () => {
  const lie = (claimId: string, basisFactId: string, statement: string, basis: string): EngineLie => ({
    suspectId: 'S3',
    claimId,
    messageId: `m-${claimId}`,
    statement,
    evidenceId: `ev-${basisFactId}`,
    basis,
    basisFactId,
    relevance: 'side',
    kind: 'evidence',
  });

  it('dwie wypowiedzi obalone tym samym zapisem to jedna pozycja z drugą wypowiedzią w „Także”', () => {
    const merged = consolidateLies([
      lie('c1', 'e1', 'cały wieczór siedziałem w pracowni', 'rejestr bramy: wyjście o 18:40'),
      lie('c2', 'e1', 'z pracowni nie ruszałem się do nocy', 'rejestr bramy: wyjście o 18:40'),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].more).toEqual(['z pracowni nie ruszałem się do nocy']);
    expect(merged[0].messageIds).toEqual(['m-c1', 'm-c2']);
  });

  it('ta sama wypowiedź obalona dwoma zapisami to jedna pozycja bez treści akt w „Także”', () => {
    const merged = consolidateLies([
      lie('c1', 'e1', 'cały wieczór siedziałem w pracowni', 'rejestr bramy: wyjście o 18:40'),
      lie('c1', 'e2', 'cały wieczór siedziałem w pracowni', 'bilet z parkingu: wjazd o 19:05'),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].more).toEqual([]);
    expect(merged[0].factIds).toEqual(['c1', 'e1', 'e2']);
  });

  it('różne zapisy i różne wypowiedzi zostają osobnymi pozycjami', () => {
    const merged = consolidateLies([
      lie('c1', 'e1', 'cały wieczór siedziałem w pracowni', 'rejestr bramy: wyjście o 18:40'),
      lie('c2', 'e2', 'nigdy nie miałem klucza do szafy', 'protokół: klucz w kieszeni kurtki'),
    ]);
    expect(merged).toHaveLength(2);
  });

  it('zaprzeczenie spotkania i zauważenia obalone tym samym spotkaniem z zapisu to jedna pozycja', () => {
    const merged = consolidateLies([
      lie('c1', 'ev:e1#0~meet~victim', 'nie widziałem się z nią tamtego dnia', 'nagranie: oboje przy furtce o 17:05'),
      lie('c2', 'ev:e1#0~saw~victim', 'w ogóle jej nie spotkałem', 'nagranie: oboje przy furtce o 17:05'),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].more).toEqual(['w ogóle jej nie spotkałem']);
    expect(merged[0].factIds).toEqual(['c1', 'ev:e1#0~meet~victim', 'c2', 'ev:e1#0~saw~victim']);
  });

  it('spotkania z różnymi osobami w jednym zapisie zostają osobnymi pozycjami', () => {
    const merged = consolidateLies([
      lie('c1', 'ev:e1#0~meet~victim', 'nie widziałem się z nią tamtego dnia', 'nagranie: oboje przy furtce o 17:05'),
      lie('c2', 'ev:e1#0~saw~S1', 'jego tam nie było', 'nagranie: obaj przy furtce o 17:05'),
    ]);
    expect(merged).toHaveLength(2);
  });
});

describe('zmiana wersji o rzeczy wymaga jej nazwania w obu wypowiedziach', () => {
  it('zaprzeczenie rozmowy o sprawach firmy i „zwykła rozmowa” bez nazwy tych spraw to nie zmiana wersji', () => {
    const f = run([
      claim(
        'S2',
        {
          predicate: 'knowledge',
          object: 'other:sprawy firmy',
          polarity: 'denied',
          quote: 'Nie było mowy o sprawach firmy',
        },
        1
      ),
      claim(
        'S2',
        {
          predicate: 'knowledge',
          object: 'other:sprawy firmy',
          polarity: 'affirmed',
          quote: 'To była zwykła rozmowa przy kolacji',
        },
        2
      ),
    ]);
    expect(f.lies.filter((l) => l.kind === 'internal')).toHaveLength(0);
  });

  it('wiedza zaprzeczona i potwierdzona z nazwą rzeczy w obu wypowiedziach to zmiana wersji', () => {
    const f = run([
      claim(
        'S2',
        {
          predicate: 'knowledge',
          object: 'other:długi wspólnika',
          polarity: 'denied',
          quote: 'Nic nie wiedziałem o długach wspólnika',
        },
        1
      ),
      claim(
        'S2',
        {
          predicate: 'knowledge',
          object: 'other:długi wspólnika',
          polarity: 'affirmed',
          quote: 'O długach wspólnika wiedziałem od dawna',
        },
        2
      ),
    ]);
    expect(f.lies.filter((l) => l.kind === 'internal')).toHaveLength(1);
  });
});
