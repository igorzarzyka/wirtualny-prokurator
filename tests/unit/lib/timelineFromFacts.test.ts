/** Oś czasu z faktów: scalanie po podmiocie, miejscu i czasie. */

import { describe, expect, it } from 'vitest';
import { REGISTRY, at, between, claim, evid, testCase } from '../../fixtures/factFixtures';
import { EMPTY_FINDINGS } from '../../../src/lib/findings';
import { mergeConfirmedMoments, refutationOf, timelineFromFacts } from '../../../src/lib/timelineFromFacts';
import type { TimelineEvent } from '../../../src/components/timeline/CaseTimeline';

const caseData = testCase();

describe('timelineFromFacts — pasma pobytów', () => {
  it('ten sam pobyt u dwóch świadków to JEDEN pasek z wersją godzin każdego — niezależnie od nazwy', () => {
    const own = claim('S2', { place: 'restauracja', time: between('20:00', '23:00'), label: 'Kolacja' }, 1);
    const other = claim(
      'S1',
      { subject: 'S2', place: 'restauracja', time: between('20:30', '22:30'), label: 'Wieczór w lokalu' },
      2
    );
    const { ranges } = timelineFromFacts([own, other], caseData, REGISTRY);
    expect(ranges).toHaveLength(1);
    expect(ranges[0]).toMatchObject({
      startTime: '20:00',
      endTime: '23:00',
      suspectId: 'S2',
      witnesses: ['S2', 'S1'],
      selfTimesDiffer: true,
    });
    expect(ranges[0].variants).toEqual([
      { suspectId: 'S2', startTime: '20:00', endTime: '23:00' },
      { suspectId: 'S1', startTime: '20:30', endTime: '22:30' },
    ]);
  });

  it('„pobyt w domu" dwóch osób to dwa paski — dom każdej osoby to inne miejsce', () => {
    const a = claim('S1', { place: 'dom:S1', time: between('19:00', '23:00'), label: 'Pobyt w domu' }, 1);
    const b = claim('S2', { place: 'dom:S2', time: between('19:00', '23:00'), label: 'Pobyt w domu' }, 2);
    expect(timelineFromFacts([a, b], caseData, REGISTRY).ranges).toHaveLength(2);
  });

  it('pomieszczenie w budynku to to samo miejsce; inne miejsce — osobny pasek', () => {
    const hall = claim('S1', { place: 'sala', time: between('20:00', '21:00') }, 1);
    const gallery = claim('S1', { place: 'galeria', time: between('20:30', '22:00') }, 2);
    const cafe = claim('S1', { place: 'kawiarnia', time: between('20:30', '22:00') }, 3);
    const { ranges } = timelineFromFacts([hall, gallery, cafe], caseData, REGISTRY);
    expect(ranges.map((r) => [r.startTime, r.endTime])).toEqual([
      ['20:00', '22:00'],
      ['20:30', '22:00'],
    ]);
  });

  it('pobyt podany jednym końcem to PASMO do granicy osi, a nie kropka; domknięty inną chwilą — do niej', () => {
    const open = claim('S3', { place: 'dom:S3', time: between('20:30') }, 1);
    const { ranges, events } = timelineFromFacts([open], caseData, REGISTRY);
    expect(events).toEqual([]);
    expect(ranges.map((r) => [r.startTime, r.endTime])).toEqual([['20:30', '02:00']]);
    const closed = timelineFromFacts(
      [open, claim('S3', { predicate: 'arrival', place: 'kawiarnia', time: at('22:00') }, 2)],
      caseData,
      REGISTRY
    );
    expect(closed.ranges.map((r) => [r.startTime, r.endTime])).toEqual([['20:30', '22:00']]);
  });

  it('ta sama chwila opisana z osobą i bez niej („rozmowa z Henrykiem" / „rozmowa w galerii") to jedna kropka', () => {
    const a = claim(
      'S1',
      { predicate: 'contact', object: 'victim', time: at('20:00'), label: 'Rozmowa z Henrykiem' },
      1
    );
    const b = claim('S1', { predicate: 'contact', place: 'galeria', time: at('20:05'), label: 'Rozmowa w galerii' }, 2);
    const c = claim('S1', { predicate: 'contact', object: 'S2', time: at('20:05'), label: 'Rozmowa z Bogdanem' }, 3);
    const { events } = timelineFromFacts([a, b, c], caseData, REGISTRY);
    expect(events).toHaveLength(2);
  });

  it('zaprzeczenie nie jest wpisem osi — „nie było mnie tam" nie tworzy pobytu', () => {
    const denied = claim('S1', { place: 'galeria', polarity: 'denied', time: between('21:00', '22:00') });
    expect(timelineFromFacts([denied], caseData, REGISTRY)).toEqual({ ranges: [], events: [] });
  });
});

describe('timelineFromFacts — chwile', () => {
  it('wejście w paśmie tej samej osoby w tym samym miejscu jest już opowiedziane przez pasmo', () => {
    const stay = claim('S1', { place: 'galeria', time: between('20:00', '22:00') }, 1);
    const entry = claim('S1', { predicate: 'arrival', place: 'galeria', time: at('20:00') }, 2);
    const call = claim('S1', { predicate: 'contact', object: 'victim', channel: 'call', time: at('21:10') }, 3);
    const { events } = timelineFromFacts([stay, entry, call], caseData, REGISTRY);
    expect(events.map((e) => e.time)).toEqual(['21:10']);
  });

  it('ta sama chwila od dwóch świadków w odstępie do pół godziny to jedna kropka z godzinami obu', () => {
    const a = claim('S1', { subject: 'S3', predicate: 'arrival', place: 'galeria', time: at('21:30') }, 1);
    const b = claim('S2', { subject: 'S3', predicate: 'arrival', place: 'galeria', time: at('21:50') }, 2);
    const { events } = timelineFromFacts([a, b], caseData, REGISTRY);
    expect(events).toHaveLength(1);
    expect(events[0].variants).toEqual([
      { witness: 'S1', time: '21:30' },
      { witness: 'S2', time: '21:50' },
    ]);
  });
});

describe('refutationOf — po identyfikatorach faktów, nie po podobieństwie etykiet', () => {
  it('wpis z faktem obalonym przez dowód jest obalony; ze stroną rozbieżności — sporny', () => {
    const findings = {
      ...EMPTY_FINDINGS,
      lies: [
        {
          suspectId: 'S1' as const,
          claimId: 'c-1',
          messageId: 'm1',
          statement: 'x',
          evidenceId: 'ev-x',
          basis: 'y',
          basisFactId: 'e-1',
          relevance: 'charge' as const,
          kind: 'evidence' as const,
        },
      ],
      crossWitness: [
        {
          id: 'xfact:c-2|c-3',
          topic: 'pobyt',
          statementA: { suspectId: 'S1' as const, text: 'a' },
          statementB: { suspectId: 'S2' as const, text: 'b' },
          severity: 'medium' as const,
          reasoning: '',
        },
      ],
    };
    const data = {
      ...caseData,
      keyEvidence: [{ id: 'ev-x', label: 'Nagranie', type: 'evidence', description: '', suspectIds: [] }],
    } as typeof caseData;
    expect(refutationOf(['c-1'], findings, data)).toEqual({ kind: 'refuted', reason: 'obalone: dowód „Nagranie”' });
    expect(refutationOf(['c-3'], findings, data)?.kind).toBe('disputed');
    expect(refutationOf(['c-9'], findings, data)).toBeNull();
    expect(refutationOf(undefined, findings, data)).toBeNull();
  });
});

describe('timelineFromFacts — co trafia na oś (pola faktu, nie słowa)', () => {
  it('czynności osób trzecich, wiedza i posiadanie nie są wpisami osi', () => {
    const guard = claim(
      'S2',
      {
        subject: 'other:ochroniarz',
        predicate: 'sighting',
        object: 'S2',
        time: at('19:45'),
        label: 'Widzenie przez ochroniarza',
      },
      1
    );
    const knows = claim('S1', { predicate: 'knowledge', object: 'klucz', time: at('20:00') }, 2);
    const has = claim('S1', { predicate: 'possession', object: 'klucz', time: at('20:10') }, 3);
    const errand = claim(
      'S4',
      { predicate: 'action', actionType: 'use', object: 'other:rachunek', time: at('21:15'), label: 'Użycie rachunku' },
      4
    );
    expect(timelineFromFacts([guard, knows, has, errand], caseData, REGISTRY)).toEqual({ ranges: [], events: [] });
  });

  it('czynność związana z czynem albo na przedmiocie sprawy — jest wpisem', () => {
    const took = claim(
      'S1',
      { predicate: 'action', actionType: 'take', object: 'other:obraz', crimeLink: 'element', time: at('22:10') },
      1
    );
    const key = claim('S2', { predicate: 'action', actionType: 'return', object: 'klucz', time: at('20:10') }, 2);
    expect(timelineFromFacts([took, key], caseData, REGISTRY).events).toHaveLength(2);
  });

  it('położenie podpisane polami faktu; wpis o innej osobie mówi, o kim jest', () => {
    const came = claim('S1', { predicate: 'arrival', place: 'galeria', time: at('20:00'), label: 'Galeria' }, 1);
    const victimThere = claim(
      'S2',
      { subject: 'victim', predicate: 'presence', place: 'galeria', time: at('20:10'), label: 'Stan zdrowia' },
      2
    );
    const { events } = timelineFromFacts([came, victimThere], caseData, REGISTRY);
    expect(events.map((e) => e.label)).toEqual(['→ Przyjście — galeria', 'Jan Ofiara: pobyt — galeria']);
  });

  it('pobyt podany tylko końcem jest pasmem OTWARTYM — bez wymyślonego początku i bez fałszywego ⚠', () => {
    const work = claim('S3', { place: 'kawiarnia', time: between(undefined, '22:05') }, 1);
    const again = claim('S3', { place: 'kawiarnia', time: between(undefined, '22:05') }, 2);
    const [r] = timelineFromFacts([work, again], caseData, REGISTRY).ranges;
    expect(r).toMatchObject({ endTime: '22:05', openStart: true });
    expect(r.openEnd).toBeUndefined();
    expect(r.selfTimesDiffer).toBeUndefined();
  });
});

describe('mergeConfirmedMoments — zeznanie potwierdzone dowodem o tej porze to jedna kropka', () => {
  it('chwila z zeznania wchodzi do kropki dowodu; niepotwierdzona zostaje osobno', () => {
    const fe = (id: string, time: string, factIds: string[]): TimelineEvent => ({
      id,
      time,
      label: 'Przyjście — galeria',
      color: 'cyan',
      witnesses: ['S1'],
      source: 'testimony',
      factIds,
      description: 'wszedłem o 21:35',
    });
    const cam: TimelineEvent = {
      id: 'ev-kamera',
      time: '21:35',
      label: 'Nagranie z kamery',
      color: 'cyan',
      source: 'evidence',
      description: 'Wejście.',
    };
    const findings = {
      ...EMPTY_FINDINGS,
      confirmations: [
        { suspectId: 'S1' as const, evidenceId: 'ev-kamera', claimId: 'c-1', evidenceFactId: 'e-1', alibi: false },
      ],
    };
    const out = mergeConfirmedMoments([fe('fe:1', '21:40', ['c-1']), fe('fe:2', '19:00', ['c-2'])], [cam], findings);
    expect(out.map((e) => e.id)).toEqual(['fe:2', 'ev-kamera']);
    const merged = out.find((e) => e.id === 'ev-kamera')!;
    expect(merged.witnesses).toEqual(['S1']);
    expect(merged.factIds).toEqual(['c-1']);
    expect(merged.description).toContain('Potwierdza zeznanie');
  });
});

describe('timelineFromFacts — wejście i wyjście o tej samej porze', () => {
  it('kierunek ruchu widać w podpisie, a dymek mówi, że to dwie wypowiedzi', () => {
    const inn = claim('S1', { predicate: 'arrival', place: 'galeria', time: at('21:35') }, 1);
    const out = claim('S1', { predicate: 'departure', place: 'galeria', time: at('21:35') }, 2);
    const { events } = timelineFromFacts([inn, out], caseData, REGISTRY);
    expect(events.map((e) => e.label).sort()).toEqual(['← Wyjście — galeria', '→ Przyjście — galeria']);
    expect(events.every((e) => (e.description ?? '').includes('o tej samej porze'))).toBe(true);
  });
});

describe('timelineFromFacts — zwyczaj i koniec osi', () => {
  it('zwyczaj nie trafia na oś czasu — nie jest zdarzeniem tego wieczoru', () => {
    const habit = claim('S3', { predicate: 'contact', object: 'victim', time: at('20:00'), habitual: true }, 1);
    const real = claim('S3', { place: 'kawiarnia', time: between('20:00', '22:05') }, 2);
    const { ranges, events } = timelineFromFacts([habit, real], caseData, REGISTRY);
    expect(ranges).toHaveLength(1);
    expect(events.some((e) => e.id.includes(habit.id))).toBe(false);
  });

  it('pobyt „do końca wieczoru" kończy się na godzinie końca osi, nie minutę wcześniej', () => {
    const late = claim('S2', { place: 'dom:S2', time: between('23:00', '01:59'), untilEnd: true }, 1);
    expect(timelineFromFacts([late], caseData, REGISTRY).ranges[0]).toMatchObject({
      startTime: '23:00',
      endTime: '02:00',
    });
  });
});

describe('timelineFromFacts — jeden pobyt pod kilkoma nazwami', () => {
  it('ta sama osoba, ten sam czas, miejsce opisane innymi słowami — jeden pasek; dom nigdy nie jest scalany', () => {
    const named = claim('S1', { place: 'restauracja', time: between('21:00', '23:00') }, 1);
    const other = claim('S1', { place: 'other:lokal przy rzece', time: between('21:03', '22:55') }, 2);
    expect(timelineFromFacts([named, other], caseData, REGISTRY).ranges).toHaveLength(1);
    const home = claim('S2', { place: 'dom:S2', time: between('20:45', '23:00') }, 1);
    const bench = claim('S2', { place: 'other:ławka nad rzeką', time: between('22:00', '22:15') }, 2);
    expect(timelineFromFacts([home, bench], caseData, REGISTRY).ranges).toHaveLength(2);
  });
});

describe('timelineFromFacts — granice wyliczone i koniec osi', () => {
  it('początek wyliczony z innej chwili nie daje „różnych godzin" (⚠), a pobyt do końca osi kończy się na jej końcu', () => {
    const left = claim('S1', { predicate: 'departure', place: 'galeria', time: at('19:12') }, 1);
    const until = claim('S1', { place: 'restauracja', time: between(undefined, '22:55') }, 2);
    const stated = claim('S1', { place: 'restauracja', time: between('21:00', '23:00') }, 3);
    const r = timelineFromFacts([left, until, stated], caseData, REGISTRY).ranges.find((x) =>
      x.label.includes('restauracja')
    )!;
    expect(r.selfTimesDiffer).toBeFalsy();
    const late = claim('S2', { place: 'dom:S2', time: between('23:00', '01:59') }, 1);
    expect(timelineFromFacts([late], caseData, REGISTRY).ranges[0].endTime).toBe('02:00');
  });
});

describe('timelineFromFacts — pobyt bez miejsca i wersje godzin', () => {
  it('pobyt bez miejsca w czasie pobytu tej osoby w znanym miejscu to ten sam pasek', () => {
    const named = claim('S1', { place: 'restauracja', time: between('21:03', '22:55') }, 1, 'a1');
    const unnamed = claim('S1', { time: between('21:00', '23:00'), quote: 'byliśmy razem od 21:00 do 23:00' }, 2, 'a2');
    const { ranges } = timelineFromFacts([named, unnamed], caseData, REGISTRY);
    expect(ranges).toHaveLength(1);
    expect(ranges[0].label).toContain('restauracja');
    expect(ranges[0].factIds).toEqual([named.id, unnamed.id]);
  });

  it('pobyt bez miejsca, który w większości wychodzi poza znany pobyt, zostaje osobno', () => {
    const named = claim('S1', { place: 'restauracja', time: between('21:00', '21:30') }, 1, 'a1');
    const unnamed = claim('S1', { time: between('20:00', '23:00') }, 2, 'a2');
    expect(timelineFromFacts([named, unnamed], caseData, REGISTRY).ranges).toHaveLength(2);
  });

  it('różne godziny w JEDNEJ odpowiedzi to jedna opowieść (bez ⚠); w różnych odpowiedziach — wersje (⚠)', () => {
    const a = claim('S1', { place: 'restauracja', time: between('20:30', '23:00') }, 1, 'a1');
    const b = claim('S1', { place: 'restauracja', time: between('21:00', '23:00') }, 1, 'a1');
    expect(timelineFromFacts([a, b], caseData, REGISTRY).ranges[0].selfTimesDiffer).toBeFalsy();
    const c = claim('S1', { place: 'restauracja', time: between('21:00', '23:00') }, 2, 'a2');
    expect(timelineFromFacts([a, c], caseData, REGISTRY).ranges[0].selfTimesDiffer).toBe(true);
  });

  it('atak ma podpis z pól faktu, a nie „Zdarzenie"', () => {
    const blow = claim(
      'S2',
      { predicate: 'violence', object: 'victim', time: at('22:25'), quote: 'uderzyłem go' },
      1,
      'j'
    );
    const { events } = timelineFromFacts([blow], caseData, REGISTRY);
    expect(events[0].label).toBe('Atak — Jan Ofiara');
  });
});

describe('timelineFromFacts — godzina wyjazdu nie jest początkiem pobytu gdzie indziej', () => {
  it('„o 20:30 wyjechałem i do 23:00 siedziałem w restauracji" wobec „od 21:00 w restauracji" — bez ⚠', () => {
    const left = claim('S1', { predicate: 'departure', place: 'galeria', time: at('20:30') }, 2, 'b');
    const sat = claim('S1', { place: 'restauracja', time: between('20:30', '23:00') }, 2, 'b');
    const stated = claim('S1', { place: 'restauracja', time: between('21:00', '23:00') }, 1, 'a');
    const r = timelineFromFacts([stated, left, sat], caseData, REGISTRY).ranges.find((x) =>
      x.label.includes('restauracja')
    )!;
    expect(r.selfTimesDiffer).toBeFalsy();
  });
});

describe('„⚠ różne godziny" tylko z godzin podanych przy samym pobycie', () => {
  it('początek pobytu równy godzinie wyjazdu z innego miejsca — także z innej odpowiedzi — nie jest inną wersją', () => {
    const left = claim('S1', { predicate: 'departure', place: 'galeria', time: at('19:12') }, 1, 'a1');
    const stayFromDeparture = claim('S1', { place: 'restauracja', time: between('19:12', '22:40') }, 2, 'a2');
    const stayStated = claim('S1', { place: 'restauracja', time: between('19:31', '22:40') }, 3, 'a3');
    const { ranges } = timelineFromFacts([left, stayFromDeparture, stayStated], caseData, REGISTRY);
    const dinner = ranges.find((r) => r.label.includes('restauracja'))!;
    expect(dinner.selfTimesDiffer).toBeUndefined();
  });

  it('godzina pożyczona z innego zdania nie jest inną wersją godzin pobytu', () => {
    const stated = claim('S1', { place: 'restauracja', time: between('19:40', '22:20') }, 1, 'a1');
    const borrowed = claim(
      'S1',
      { place: 'restauracja', time: between('18:55', '22:20'), timeBorrowed: true },
      2,
      'a2'
    );
    const { ranges } = timelineFromFacts([stated, borrowed], caseData, REGISTRY);
    expect(ranges[0].selfTimesDiffer).toBeUndefined();
  });
});

describe('krawędź pasma — godzina podana przy pobycie wygrywa z wyliczoną', () => {
  it('pobyt podany „od 21:03" nie zaczyna się o godzinie wyjazdu z innego miejsca podanej w innej odpowiedzi', () => {
    const left = claim('S1', { predicate: 'departure', place: 'galeria', time: at('19:12') }, 1, 'a1');
    const fromDeparture = claim('S1', { place: 'restauracja', time: between('19:12', '22:55') }, 2, 'a2');
    const stated = claim('S1', { place: 'restauracja', time: between('21:03', '22:55') }, 3, 'a3');
    const dinner = timelineFromFacts([left, fromDeparture, stated], caseData, REGISTRY).ranges.find((r) =>
      r.label.includes('restauracja')
    )!;
    expect(dinner).toMatchObject({ startTime: '21:03', endTime: '22:55' });
  });

  it('gdy podanej godziny brak, pasmo rysuje granica wyliczona', () => {
    const left = claim('S1', { predicate: 'departure', place: 'galeria', time: at('19:12') }, 1, 'a1');
    const until = claim('S1', { place: 'restauracja', time: between(undefined, '22:55') }, 1, 'a1');
    const dinner = timelineFromFacts([left, until], caseData, REGISTRY).ranges.find((r) =>
      r.label.includes('restauracja')
    )!;
    expect(dinner).toMatchObject({ startTime: '19:12', endTime: '22:55' });
  });

  it('„reszta wieczoru" na osi zaczyna się tak samo jak w silniku ustaleń — po czynności opisanej „jak zawsze"', () => {
    const meeting = claim('S3', { place: 'sala', time: between('18:10', '19:05'), pos: 0 }, 1, 'm');
    const lock = claim(
      'S3',
      { predicate: 'action', actionType: 'use', object: 'other:zamek', time: at('19:35'), habitual: true, pos: 40 },
      1,
      'm'
    );
    const rest = claim('S3', { place: 'dom:S3', time: between(undefined, '01:59'), untilEnd: true, pos: 90 }, 1, 'm');
    const home = timelineFromFacts([meeting, lock, rest], caseData, REGISTRY).ranges.find((r) =>
      r.factIds?.includes(rest.id)
    )!;
    expect(home.startTime).toBe('19:35');
  });
});

describe('oś czasu — czynności jednej chwili razem, czas z miejsca albo ze zdania', () => {
  it('czynności z jednego zdania to jeden wpis z podpisem z rodzajów i przedmiotów', () => {
    const letters = claim(
      'S1',
      {
        predicate: 'action',
        actionType: 'conceal',
        object: 'other:listy',
        crimeLink: 'element',
        time: at('22:05'),
        pos: 8,
        sentenceAt: 0,
      },
      5,
      'a5'
    );
    const photos = claim(
      'S1',
      {
        predicate: 'action',
        actionType: 'conceal',
        object: 'other:zdjęcia',
        crimeLink: 'element',
        pos: 30,
        sentenceAt: 0,
      },
      5,
      'a5'
    );
    const folder = claim(
      'S1',
      { predicate: 'action', actionType: 'take', object: 'other:teczka', crimeLink: 'element', pos: 50, sentenceAt: 0 },
      5,
      'a5'
    );
    const { events } = timelineFromFacts([letters, photos, folder], caseData, REGISTRY);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ time: '22:05', label: 'Zacieranie śladów — listy, zdjęcia; zabranie — teczka' });
  });

  it('ta sama czynność na różnych przedmiotach o tej samej porze — jeden wpis', () => {
    const letters = claim(
      'S1',
      { predicate: 'action', actionType: 'conceal', object: 'other:listy', crimeLink: 'element', time: at('22:15') },
      5,
      'a5'
    );
    const photos = claim(
      'S1',
      { predicate: 'action', actionType: 'conceal', object: 'other:zdjęcia', crimeLink: 'element', time: at('22:17') },
      6,
      'a6'
    );
    const { events } = timelineFromFacts([letters, photos], caseData, REGISTRY);
    expect(events.map((e) => e.label)).toEqual(['Zacieranie śladów — listy, zdjęcia']);
  });

  it('czynność bez godziny w miejscu, w którym akta stawiają osobę, stoi w czasie tego pobytu', () => {
    const threw = claim(
      'S1',
      { predicate: 'action', actionType: 'conceal', object: 'other:koperta', crimeLink: 'element', place: 'kawiarnia' },
      5,
      'a5'
    );
    const camera = evid('ev-kamera', {
      subject: 'S1',
      predicate: 'presence',
      place: 'kawiarnia',
      time: between('22:10', '22:14'),
    });
    const { events } = timelineFromFacts([threw], caseData, REGISTRY, { evidenceFacts: [camera] });
    expect(events).toEqual([expect.objectContaining({ time: '22:10' })]);
  });

  it('wersja porzucona po przyznaniu nie trafia na oś', () => {
    const story = claim('S1', { subject: 'S2', predicate: 'departure', place: 'galeria', time: at('22:30') }, 1, 'a1');
    const { events } = timelineFromFacts([story], caseData, REGISTRY, {
      findings: { ...EMPTY_FINDINGS, withdrawn: [story.id] },
    });
    expect(events).toEqual([]);
  });

  it('obalony pobyt „całą noc w mieszkaniu" stoi osobno obok prawdziwego pobytu', () => {
    const claimed = claim(
      'S1',
      { place: 'dom:S1', time: between('20:15', '23:59'), quote: 'całą noc byłem w mieszkaniu' },
      1,
      'a1'
    );
    const real = claim(
      'S1',
      { place: 'dom:S1', time: between('20:15', '22:40'), quote: 'byłem w mieszkaniu do 22:40' },
      5,
      'a5'
    );
    const lie = {
      suspectId: 'S1' as const,
      claimId: claimed.id,
      messageId: 'a1',
      statement: claimed.quote,
      evidenceId: 'ev-kamera',
      basis: 'wyjście 22:40',
      basisFactId: 'e',
      relevance: 'charge' as const,
      kind: 'evidence' as const,
    };
    const { ranges } = timelineFromFacts([claimed, real], caseData, REGISTRY, {
      findings: { ...EMPTY_FINDINGS, lies: [lie] },
    });
    expect(ranges).toHaveLength(2);
  });

  it('koniec pobytu w pomieszczeniu i wyjście z budynku to nie „różne godziny"', () => {
    const show = claim('S2', { place: 'sala', time: between('21:15', '22:20') }, 1, 'a1');
    const came = claim('S2', { predicate: 'arrival', place: 'galeria', time: at('21:05') }, 2, 'a2');
    const left = claim('S2', { predicate: 'departure', place: 'galeria', time: at('22:50') }, 3, 'a3');
    const { ranges } = timelineFromFacts([show, came, left], caseData, REGISTRY);
    expect(ranges.every((r) => !r.selfTimesDiffer)).toBe(true);
  });
});

describe('oś czasu — czynność w domu nie dostaje godziny wyjazdu, a czynności z różnych chwil się nie zlewają', () => {
  it('czynność bez godziny w domu zostaje poza osią (pobyt w domu nie mówi, kiedy to było)', () => {
    const took = claim(
      'S1',
      { predicate: 'action', actionType: 'use', object: 'other:rower', place: 'dom:S1' },
      2,
      'a2'
    );
    const left = evid('ev-kamera', { subject: 'S1', predicate: 'departure', place: 'dom:S1', time: at('22:40') });
    expect(timelineFromFacts([took], caseData, REGISTRY, { evidenceFacts: [left] }).events).toEqual([]);
  });

  it('ukrycie o 22:05 i ukrycie o 22:40 z różnych odpowiedzi to dwa wpisy', () => {
    const a = claim(
      'S1',
      { predicate: 'action', actionType: 'conceal', object: 'other:listy', crimeLink: 'element', time: at('22:05') },
      5,
      'a5'
    );
    const b = claim(
      'S1',
      { predicate: 'action', actionType: 'conceal', object: 'other:koperta', crimeLink: 'element', time: at('22:40') },
      6,
      'a6'
    );
    expect(timelineFromFacts([a, b], caseData, REGISTRY).events).toHaveLength(2);
  });
});
