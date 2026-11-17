/** Relacje faktów na scenariuszach zapisanych jako fakty. Nazwy miejsc i osób to tylko klucze. */

import { describe, expect, it } from 'vitest';
import { REGISTRY, at, between, claim, evid, testCase } from '../../fixtures/factFixtures';
import { chargeRelevance, relate, relationContext } from '../../../src/lib/factRelations';
import { placeRelation, sameFreeName, sameObject, withPlaceSites } from '../../../src/lib/facts';

const ctx = relationContext(testCase(), REGISTRY);

describe('relate — dowód, który BUDUJE wersję, nie może jej obalać', () => {
  it('pobyt w restauracji 20:00–23:00 wobec rachunku z tej restauracji o 21:40 → potwierdza', () => {
    const c = claim('S2', { place: 'restauracja', time: between('20:00', '23:00') });
    const e = evid('ev-rachunek', { subject: 'S2', place: 'restauracja', time: at('21:40') });
    expect(relate(c, e, ctx)).toBe('supports');
  });

  it('„nie oddaliłem się do 22:05" wobec „zamykanie lokalu do 22:05, bez oddalania się" → potwierdza', () => {
    // Dwa takie same zaprzeczenia to nie sprzeczność.
    const c = claim('S2', { place: 'kawiarnia', time: between(undefined, '22:05') });
    const e = evid('ev-pracownica', { subject: 'S2', place: 'kawiarnia', time: between('21:00', '22:05') });
    expect(relate(c, e, ctx)).toBe('supports');
  });

  it('pobyt w sali wobec pobytu w galerii, która tę salę zawiera → to samo miejsce', () => {
    const c = claim('S1', { place: 'sala', time: at('21:00') });
    const e = evid('ev', { place: 'galeria', time: between('20:00', '22:00') });
    expect(relate(c, e, ctx)).toBe('supports');
  });
});

describe('relate — wspólne tło nie jest relacją', () => {
  it('zwrot klucza o 20:00 wobec obecności w sali o 21:00 → brak relacji', () => {
    const e = evid('ev-klucz', {
      subject: 'S3',
      predicate: 'action',
      actionType: 'return',
      object: 'klucz',
      place: 'magazyn',
      time: at('20:00'),
    });
    expect(relate(claim('S3', { place: 'sala', time: at('21:00') }), e, ctx)).toBe('unrelated');
    expect(relate(claim('S1', { place: 'sala', time: at('21:00') }), e, ctx)).toBe('unrelated');
  });

  it('inny podmiot — brak relacji, choćby miejsce i godzina były te same', () => {
    const a = claim('S1', { place: 'dom:S1', time: at('21:00') });
    const b = claim('S2', { place: 'dom:S2', time: at('21:00') });
    expect(relate(a, b, ctx)).toBe('unrelated');
  });

  it('miejsce spoza rejestru — nie wiadomo, więc nie obala', () => {
    const c = claim('S1', { place: 'other:u kolegi', time: at('21:30') });
    const e = evid('ev', { place: 'galeria', time: at('21:30') });
    expect(relate(c, e, ctx)).toBe('unrelated');
  });
});

describe('relate — sprzeczność POŁOŻENIA', () => {
  it('wejście 21:30 i nagranie 21:35 to ta sama chwila; wejście 21:00 nagraniu z 21:35 NIE przeczy — można wejść dwa razy', () => {
    const e = evid('ev-kamera', { predicate: 'arrival', place: 'galeria', time: at('21:35') });
    expect(relate(claim('S1', { predicate: 'arrival', place: 'galeria', time: at('21:30') }), e, ctx)).toBe('supports');
    expect(relate(claim('S1', { predicate: 'arrival', place: 'galeria', time: at('21:00') }), e, ctx)).toBe(
      'unrelated'
    );
  });

  it('dwie godziny TEGO SAMEGO wejścia w zeznaniach jednej osoby to dwie wersje', () => {
    const first = claim('S1', { predicate: 'departure', place: 'galeria', time: at('20:45') }, 1);
    const second = claim('S1', { predicate: 'departure', place: 'galeria', time: at('22:00') }, 5);
    expect(relate(first, second, ctx)).toBe('contradicts');
  });

  it('dwa różne miejsca w pewnie wspólnym czasie → sprzeczność', () => {
    const c = claim('S1', { place: 'restauracja', time: between('20:00', '23:00') });
    const e = evid('ev-kamera', { predicate: 'arrival', place: 'galeria', time: at('21:35') });
    expect(relate(c, e, ctx)).toBe('contradicts');
  });

  it('dwa punkty w różnych miejscach: 21:00 i 21:05 da się pogodzić, 21:00 i 21:00 — nie', () => {
    const a = claim('S1', { place: 'kawiarnia', time: at('21:00') });
    expect(relate(a, evid('ev', { place: 'galeria', time: at('21:05') }), ctx)).toBe('unrelated');
    expect(relate(a, evid('ev', { place: 'galeria', time: at('21:00') }), ctx)).toBe('contradicts');
  });

  it('„wyszedłem o 20:30" nie przeczy kamerze o 21:35 — można było wrócić', () => {
    const left = claim('S1', { predicate: 'departure', place: 'galeria', time: at('20:30') });
    const camera = evid('ev-kamera', { place: 'galeria', time: at('21:35') });
    expect(relate(left, camera, ctx)).toBe('unrelated');
  });

  it('„potem byłem w domu" (od 20:30) przeczy kamerze w galerii o 21:35', () => {
    const home = claim('S1', { place: 'dom:S1', time: between('20:30') });
    const camera = evid('ev-kamera', { place: 'galeria', time: at('21:35') });
    expect(relate(home, camera, ctx)).toBe('contradicts');
  });

  it('„nigdy tam nie byłem" przeczy każdej obecności w tym miejscu', () => {
    const never = claim('S1', { place: 'galeria', polarity: 'denied' });
    expect(relate(never, evid('ev', { predicate: 'arrival', place: 'sala', time: at('21:35') }), ctx)).toBe(
      'contradicts'
    );
  });

  it('„nie było mnie tam po 21:00" przeczy wejściu o 21:35, ale nie o 21:05', () => {
    const notAfter = claim('S1', { place: 'galeria', polarity: 'denied', time: between('21:00') });
    expect(relate(notAfter, evid('ev', { predicate: 'arrival', place: 'galeria', time: at('21:35') }), ctx)).toBe(
      'contradicts'
    );
    expect(relate(notAfter, evid('ev', { predicate: 'arrival', place: 'galeria', time: at('21:05') }), ctx)).toBe(
      'unrelated'
    );
  });

  it('„nie wychodziłem z domu" to obecność w domu, nie jej zaprzeczenie', () => {
    const stayed = claim('S1', { predicate: 'departure', polarity: 'denied', place: 'dom:S1' });
    expect(relate(stayed, evid('ev', { place: 'dom:S1', time: at('21:00') }), ctx)).toBe('supports');
  });

  it('oś przez północ: pobyt 23:30–00:30 obejmuje wejście o 00:10', () => {
    const stay = claim('S1', { place: 'galeria', time: between('23:30', '00:30') });
    const inside = evid('ev', { place: 'galeria', time: at('00:10') });
    expect(relate(stay, inside, ctx)).toBe('supports');
  });

  it('wejście w środku zadeklarowanego pobytu niczego nie przesądza', () => {
    const stay = claim('S2', { place: 'restauracja', time: between('20:00', '23:00') });
    expect(
      relate(stay, evid('ev', { subject: 'S2', predicate: 'arrival', place: 'restauracja', time: at('21:35') }), ctx)
    ).toBe('unrelated');
    expect(
      relate(stay, evid('ev', { subject: 'S2', predicate: 'arrival', place: 'restauracja', time: at('20:05') }), ctx)
    ).toBe('supports');
  });
});

describe('relate — wypowiedź złożona: każdy fakt osobno', () => {
  it('„od 20:30 byłem w domu i rozmawiałem z Dorotą" wobec wejścia do galerii o 21:35 — obalony jest tylko pobyt w domu', () => {
    const home = claim('S1', { place: 'dom:S1', time: between('20:30') });
    const talk = claim('S1', { predicate: 'contact', object: 'S4' });
    const camera = evid('ev-kamera', { predicate: 'arrival', place: 'galeria', time: at('21:35') });
    expect(relate(home, camera, ctx)).toBe('contradicts');
    expect(relate(talk, camera, ctx)).toBe('unrelated');
  });
});

describe('relate — stany: kontakt, widzenie, posiadanie', () => {
  it('„nie kontaktowałem się z nim" przeczy SMS-owi; „nie dzwoniłem" — już nie', () => {
    const sms = evid('ev-sms', { predicate: 'contact', channel: 'message', object: 'victim', time: at('20:10') });
    expect(relate(claim('S1', { predicate: 'contact', object: 'victim', polarity: 'denied' }), sms, ctx)).toBe(
      'contradicts'
    );
    expect(
      relate(claim('S1', { predicate: 'contact', channel: 'call', object: 'victim', polarity: 'denied' }), sms, ctx)
    ).toBe('unrelated');
  });

  it('„nie widziałam nikogo" bez miejsca i czasu nie przeczy niczemu', () => {
    const nobody = claim('S4', { predicate: 'sighting', object: '*', polarity: 'denied' });
    expect(
      relate(nobody, claim('S4', { predicate: 'sighting', object: 'victim', place: 'sala', time: at('20:00') }, 2), ctx)
    ).toBe('unrelated');
    expect(relate(nobody, claim('S4', { predicate: 'contact', object: 'victim', time: at('20:00') }, 2), ctx)).toBe(
      'unrelated'
    );
  });

  it('„nie widziałam nikogo w sali 21:00–21:30" przeczy NAGRANIU, na którym widzi ofiarę o 21:15 — ale nie jej własnym słowom', () => {
    const nobody = claim('S4', {
      predicate: 'sighting',
      object: '*',
      polarity: 'denied',
      place: 'sala',
      time: between('21:00', '21:30'),
    });
    const recorded = evid('ev-k', {
      subject: 'S4',
      predicate: 'sighting',
      object: 'victim',
      place: 'sala',
      time: at('21:15'),
    });
    expect(relate(nobody, recorded, ctx)).toBe('contradicts');
    // Własne „nikogo” to „nikogo obcego” wobec osób, które ta osoba wymienia.
    const saw = claim('S4', { predicate: 'sighting', object: 'victim', place: 'sala', time: at('21:15') }, 2);
    expect(relate(nobody, saw, ctx)).toBe('unrelated');
  });

  it('kontakt o różnych porach to dwie rozmowy, nie dwie wersje', () => {
    const a = claim('S1', { predicate: 'contact', object: 'S2', time: at('19:00') });
    const b = evid('ev', { predicate: 'contact', object: 'S2', time: at('21:00') });
    expect(relate(a, b, ctx)).toBe('unrelated');
  });
});

describe('relate — czynność na przedmiocie', () => {
  it('porównanie idzie po RODZAJU czynności, nie po czasowniku: „oddałem" i „zwrócono" to to samo', () => {
    const e = evid('ev-klucz', {
      predicate: 'action',
      actionType: 'return',
      verb: 'zwrócić',
      object: 'klucz',
      time: at('20:00'),
    });
    const c = claim('S1', {
      predicate: 'action',
      actionType: 'return',
      verb: 'oddać',
      object: 'klucz',
      time: at('19:00'),
    });
    expect(relate(c, e, ctx)).toBe('contradicts');
  });

  it('czynność spoza zamkniętej listy porównuje się tylko przy identycznym czasowniku', () => {
    const a = claim('S1', {
      predicate: 'action',
      actionType: 'other',
      verb: 'podpisać',
      object: 'klucz',
      time: at('19:00'),
    });
    const same = evid('ev', {
      predicate: 'action',
      actionType: 'other',
      verb: 'podpisać',
      object: 'klucz',
      time: at('19:05'),
    });
    const unknownVerb = evid('ev', { predicate: 'action', actionType: 'other', object: 'klucz', time: at('19:05') });
    expect(relate(a, same, ctx)).toBe('supports');
    expect(relate(a, unknownVerb, ctx)).toBe('unrelated');
  });

  it('ten sam zwrot tego samego klucza o innej godzinie → sprzeczność; inna czynność → brak relacji', () => {
    const e = evid('ev-klucz', { predicate: 'action', actionType: 'return', object: 'klucz', time: at('20:00') });
    expect(
      relate(claim('S1', { predicate: 'action', actionType: 'return', object: 'klucz', time: at('19:00') }), e, ctx)
    ).toBe('contradicts');
    expect(
      relate(claim('S1', { predicate: 'action', actionType: 'return', object: 'klucz', time: at('20:05') }), e, ctx)
    ).toBe('supports');
    expect(
      relate(claim('S1', { predicate: 'action', actionType: 'take', object: 'klucz', time: at('19:00') }), e, ctx)
    ).toBe('unrelated');
  });

  it('„nie zabierałem laptopa" wobec dowodu, że go zabrał → sprzeczność', () => {
    const e = evid('ev-laptop', { predicate: 'action', actionType: 'take', object: 'laptop' });
    expect(
      relate(claim('S1', { predicate: 'action', actionType: 'take', object: 'laptop', polarity: 'denied' }), e, ctx)
    ).toBe('contradicts');
  });
});

describe('chargeRelevance — istotność ze slotów', () => {
  it('obecność na miejscu zdarzenia w oknie zgonu → zarzut; poza oknem albo w domu → uboczne', () => {
    expect(chargeRelevance(claim('S1', { place: 'sala', time: at('21:30') }), ctx)).toBe('charge');
    expect(chargeRelevance(claim('S1', { place: 'sala', time: at('19:00') }), ctx)).toBe('side');
    expect(chargeRelevance(claim('S1', { place: 'dom:S1', time: at('21:30') }), ctx)).toBe('side');
  });

  it('zaprzeczenie obecności na miejscu zdarzenia bez godziny → zarzut', () => {
    expect(chargeRelevance(claim('S1', { place: 'galeria', polarity: 'denied' }), ctx)).toBe('charge');
  });

  it('kontakt z osobą trzecią → uboczne; z ofiarą w oknie zgonu → zarzut', () => {
    expect(chargeRelevance(claim('S1', { predicate: 'contact', object: 'S3', time: at('21:30') }), ctx)).toBe('side');
    expect(chargeRelevance(claim('S1', { predicate: 'contact', object: 'victim', time: at('21:30') }), ctx)).toBe(
      'charge'
    );
  });

  it('przedmiot, którego właścicielem jest ofiara, czyni czynność istotną — także spoza rejestru', () => {
    expect(
      chargeRelevance(
        claim('S1', { predicate: 'action', actionType: 'take', object: 'other:portfel', owner: 'victim' }),
        ctx
      )
    ).toBe('charge');
    expect(
      chargeRelevance(
        claim('S1', { predicate: 'action', actionType: 'take', object: 'other:portfel', owner: 'S1' }),
        ctx
      )
    ).toBe('side');
  });

  it('czynność na rzeczy ofiary albo narzędziu → zarzut; na kluczu → uboczne; przemoc → zarzut', () => {
    expect(chargeRelevance(claim('S1', { predicate: 'action', actionType: 'take', object: 'laptop' }), ctx)).toBe(
      'charge'
    );
    expect(chargeRelevance(claim('S1', { predicate: 'action', actionType: 'return', object: 'klucz' }), ctx)).toBe(
      'side'
    );
    expect(chargeRelevance(claim('S1', { predicate: 'violence', object: 'victim' }), ctx)).toBe('charge');
  });
});

describe('relate — teren z akt: części jednego budynku to jedno miejsce', () => {
  // Dwa różne klucze miejsc bez zawierania nie są automatycznie rozłączne.
  const reg = {
    places: [
      { key: 'galeria', name: 'galeria', site: 'kazimierza wielkiego 44' },
      { key: 'wejscie', name: 'wejście służbowe', site: 'kazimierza wielkiego 44' },
      { key: 'zaplecze', name: 'zaplecze' },
      { key: 'kawiarnia', name: 'kawiarnia', site: 'rynek 1' },
    ],
    objects: [],
    scenePlaces: ['galeria'],
  };
  const c2 = relationContext(testCase(), reg);

  it('ten sam adres z akt — to samo miejsce: obecność o 21:35 i nagranie wejścia o 21:35 się potwierdzają', () => {
    const said = claim('S1', { place: 'galeria', time: at('21:35') });
    const cam = evid('ev-kamera', { predicate: 'arrival', place: 'wejscie', time: at('21:35') });
    expect(relate(said, cam, c2)).toBe('supports');
  });

  it('różne adresy — różne miejsca; miejsce bez adresu wobec miejsca z adresem — nie wiadomo (nigdy „obala")', () => {
    const cafe = claim('S3', { subject: 'S3', place: 'kawiarnia', time: at('21:35') });
    const gallery = evid('ev-kamera', { subject: 'S3', predicate: 'arrival', place: 'galeria', time: at('21:35') });
    expect(relate(cafe, gallery, c2)).toBe('contradicts');
    // Miejsce bez adresu wobec miejsca z adresem — nie wiadomo.
    const back = claim('S2', { subject: 'S2', predicate: 'departure', place: 'zaplecze', time: at('20:10') }, 1);
    const out = claim('S2', { subject: 'S2', predicate: 'departure', place: 'galeria', time: at('20:10') }, 2);
    expect(relate(back, out, c2)).toBe('unrelated');
  });
});

describe('withPlaceSites — teren miejsca z adresów dowodów', () => {
  it('miejsca z dowodów spod jednego adresu dostają ten sam teren; miejsce spod kilku adresów — żaden', () => {
    const reg = {
      places: [
        { key: 'galeria', name: 'galeria' },
        { key: 'wejscie', name: 'wejście' },
        { key: 'ulica', name: 'ulica' },
      ],
      objects: [],
      scenePlaces: [],
    };
    const ev = (id: string, place: string) => evid(id, { place });
    const withSites = withPlaceSites(
      reg,
      [ev('ev-a', 'galeria'), ev('ev-b', 'wejscie'), ev('ev-a', 'ulica'), ev('ev-c', 'ulica')],
      [
        { id: 'ev-a', address: 'Kazimierza Wielkiego 44, Wrocław' },
        { id: 'ev-b', location: { address: 'kazimierza wielkiego 44 wrocław' } },
        { id: 'ev-c', address: 'Rynek 1' },
      ]
    );
    const site = (k: string) => withSites.places.find((p) => p.key === k)?.site;
    expect(site('galeria')).toBe(site('wejscie'));
    expect(site('galeria')).toBeTruthy();
    expect(site('ulica')).toBeUndefined();
    expect(placeRelation('galeria', 'wejscie', withSites)).toBe('same');
  });
});

describe('relate — kontakt w obie strony, cudza nieobecność, otwarte końce', () => {
  const ctx = relationContext(testCase(), REGISTRY);

  it('„nie rozmawiałem z nim" przeczy billingowi, w którym to OFIARA dzwoniła do mówiącego', () => {
    const denied = claim('S1', {
      predicate: 'contact',
      object: 'victim',
      polarity: 'denied',
      quote: 'z Janem nie rozmawiałem',
    });
    const billing = evid('ev-billing', {
      subject: 'victim',
      predicate: 'contact',
      object: 'S1',
      channel: 'call',
      time: at('18:05'),
    });
    expect(relate(denied, billing, ctx)).toBe('contradicts');
  });

  it('zaprzeczenie bez czasu o CUDZEJ obecności niczemu nie przeczy; o własnej — przeczy', () => {
    const notThere = claim('S2', {
      subject: 'S1',
      place: 'galeria',
      polarity: 'denied',
      quote: 'kierownika tam nie było',
    });
    const was = claim('S1', { place: 'galeria', time: at('20:10') });
    expect(relate(notThere, was, ctx)).toBe('unrelated');
    const never = claim('S1', { place: 'galeria', polarity: 'denied', quote: 'nigdy tam nie byłem' });
    expect(relate(never, evid('ev-k', { place: 'galeria', time: at('21:35') }), ctx)).toBe('contradicts');
  });

  it('nieobecność „w trakcie zdarzenia" (bez godziny) dotyczy okna zgonu, nie całego wieczoru', () => {
    const during = claim('S1', {
      place: 'galeria',
      polarity: 'denied',
      relativeToAct: 'during',
      quote: 'wtedy mnie tam nie było',
    });
    expect(relate(during, evid('ev-a', { place: 'galeria', time: at('19:00') }), ctx)).toBe('unrelated');
    expect(relate(during, evid('ev-b', { place: 'galeria', time: at('21:35') }), ctx)).toBe('contradicts');
  });

  it('otwarty początek („przed spotkaniem") nie jest godziną z tolerancją — chwila tuż po początku osi się w nim mieści', () => {
    const before = claim('S1', {
      predicate: 'contact',
      object: 'victim',
      polarity: 'denied',
      time: between(undefined, '18:30'),
    });
    const call = evid('ev-billing', {
      subject: 'victim',
      predicate: 'contact',
      object: 'S1',
      channel: 'call',
      time: at('18:05'),
    });
    expect(relate(before, call, ctx)).toBe('contradicts');
  });
});

describe('teren miejsc — adresy wymienione wprost i dom osoby', () => {
  it('przejazd z adresu A pod adres B nie nadaje adresu B miejscu A; adres w cytacie decyduje', () => {
    const reg = {
      places: [
        { key: 'mieszkanie', name: 'mieszkanie Bogdana', homeOf: ['S2'] },
        { key: 'polna3', name: 'ul. Polna 3' },
      ],
      objects: [],
      scenePlaces: [],
    };
    // Ulica w opisie w innym przypadku niż w adresie.
    const facts = [
      evid('ev-taxi', {
        subject: 'S2',
        predicate: 'departure',
        place: 'mieszkanie',
        time: at('21:10'),
        quote: 'start o 21:10 przy ul. Lipowej 8',
      }),
      evid('ev-taxi', {
        subject: 'S2',
        predicate: 'arrival',
        place: 'polna3',
        time: at('21:25'),
        quote: 'koniec o 21:25 przy ul. Polnej 3',
      }),
      evid('ev-kurtka', {
        subject: 'S2',
        predicate: 'possession',
        object: 'kurtka',
        place: 'mieszkanie',
        quote: 'kurtka zabezpieczona w mieszkaniu',
      }),
    ];
    const sites = withPlaceSites(reg, facts, [
      {
        id: 'ev-taxi',
        address: 'ul. Polna 3, Kraków',
        description: 'start przy ul. Lipowej 8, koniec przy ul. Polnej 3',
      },
      { id: 'ev-kurtka', address: 'ul. Lipowa 8, Kraków', description: 'kurtka z mieszkania przy ul. Lipowej 8' },
    ]);
    expect(sites.places.find((p) => p.key === 'mieszkanie')?.site).toContain('lipowa 8');
    expect(sites.places.find((p) => p.key === 'polna3')?.site).toContain('polna 3');
    expect(placeRelation('dom:S2', 'polna3', sites)).toBe('different');
  });

  it('dom osoby bez adresu wobec miejsca z adresem to RÓŻNE miejsca (nie „nie wiadomo")', () => {
    const reg = {
      places: [
        { key: 'dom_dozorcy', name: 'mieszkanie dozorcy', homeOf: ['S3'] },
        { key: 'pub', name: 'pub', site: 'ul słoneczna 45 kraków' },
      ],
      objects: [],
      scenePlaces: [],
    };
    expect(placeRelation('dom:S3', 'pub', reg)).toBe('different');
  });
});

describe('relate — ruch między miejscami i „nie wychodziłam"', () => {
  const ctx = relationContext(testCase(), REGISTRY);

  it('wyjście z A i przyjście do B (różne miejsca) to podróż — bez relacji, także o tej samej godzinie', () => {
    const left = claim('S2', { predicate: 'departure', place: 'galeria', time: at('22:10') });
    const home = claim('S2', { predicate: 'arrival', place: 'dom:S2', time: at('22:10') });
    expect(relate(left, home, ctx)).toBe('unrelated');
    expect(relate(home, left, ctx)).toBe('unrelated');
  });

  it('„nie wychodziłam" bez godziny (o sobie) przeczy każdemu wyjściu z tego miejsca', () => {
    const never = claim('S2', {
      predicate: 'departure',
      place: 'dom:S2',
      polarity: 'denied',
      quote: 'w ogóle nie wychodziłam z domu',
    });
    const out = evid('ev-x', { subject: 'S2', predicate: 'departure', place: 'dom:S2', time: at('21:30') });
    expect(relate(never, out, ctx)).toBe('contradicts');
  });
});

describe('spotkanie a rozmowa twarzą w twarz', () => {
  it('„nie widziałem się z nią" (zaprzeczone spotkanie) przeczy rozmowie w cztery oczy; „nie dzwoniłem" — nie', () => {
    const noMeeting = claim('S2', {
      predicate: 'contact',
      object: 'victim',
      channel: 'meet',
      polarity: 'denied',
      quote: 'tego dnia się z nim nie widziałem',
    });
    const talked = claim(
      'S2',
      {
        predicate: 'contact',
        object: 'victim',
        channel: 'talk',
        time: at('19:20'),
        quote: 'rozmawialiśmy w jego biurze',
      },
      2,
      'm2'
    );
    expect(relate(noMeeting, talked, ctx)).toBe('contradicts');
    const noCall = claim('S2', {
      predicate: 'contact',
      object: 'victim',
      channel: 'call',
      polarity: 'denied',
      quote: 'nie dzwoniłem do niego',
    });
    expect(relate(noCall, talked, ctx)).toBe('unrelated');
    const noTalk = claim('S2', {
      predicate: 'contact',
      object: 'victim',
      channel: 'talk',
      polarity: 'denied',
      quote: 'nie rozmawialiśmy',
    });
    const met = claim(
      'S2',
      { predicate: 'contact', object: 'victim', channel: 'meet', time: at('19:20'), quote: 'minęliśmy się w drzwiach' },
      2,
      'm2'
    );
    expect(relate(noTalk, met, ctx)).toBe('unrelated');
  });
});

describe('relate — godzina z innego zdania odpowiedzi nie tworzy sprzeczności', () => {
  const ctx = relationContext(testCase(), REGISTRY);

  it('chwila z pożyczoną godziną liczy się jak chwila bez godziny', () => {
    const ran = claim('S1', {
      subject: 'S2',
      predicate: 'departure',
      place: 'galeria',
      time: at('22:30'),
      timeBorrowed: true,
    });
    const stay = claim('S2', { predicate: 'presence', place: 'kawiarnia', time: between('21:00', '23:00') }, 2);
    expect(relate(ran, stay, ctx)).toBe('unrelated');
  });

  it('godzina z pytania („wtedy") należy do faktu', () => {
    const came = claim('S2', {
      predicate: 'arrival',
      place: 'galeria',
      time: at('22:30'),
      timeBorrowed: true,
      timeFromQuestion: true,
    });
    const camera = evid('ev-kamera', {
      subject: 'S2',
      predicate: 'presence',
      place: 'kawiarnia',
      time: between('21:00', '23:00'),
    });
    expect(relate(came, camera, ctx)).toBe('contradicts');
  });
});

describe('nazwy swobodne tej samej rzeczy', () => {
  it('ten sam przedmiot w innej odmianie i z dodatkowym określeniem', () => {
    expect(sameFreeName('other:klucz do piwnicy', 'other:zapasowy klucz do piwnicy')).toBe(true);
    expect(sameFreeName('other:klucz do piwnicy', 'other:drzwi piwnicy')).toBe(false);
    expect(sameObject('other:statuetką', 'statuetka', REGISTRY)).toBe(true);
    expect(sameObject('other:statuetka z brązu', 'statuetka', REGISTRY)).toBe(false);
  });

  it('miejsce spoza rejestru w innej odmianie to to samo miejsce', () => {
    expect(placeRelation('other:pracownia', 'other:pracowni', REGISTRY)).toBe('same');
    expect(placeRelation('other:pracownia', 'other:piwnica', REGISTRY)).toBe('unknown');
  });

  it('ta sama czynność opisana dwiema nazwami przedmiotu', () => {
    const ctx = relationContext(testCase(), REGISTRY);
    const said = claim('S1', {
      predicate: 'action',
      actionType: 'conceal',
      object: 'other:klucz do piwnicy',
      time: at('22:05'),
    });
    const log = evid('ev-rejestr', {
      predicate: 'action',
      actionType: 'conceal',
      object: 'other:zapasowy klucz do piwnicy',
      time: at('22:05'),
    });
    expect(relate(said, log, ctx)).toBe('supports');
  });
});
