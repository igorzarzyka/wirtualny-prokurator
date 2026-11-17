import { describe, expect, it } from 'vitest';
import type { CaseData, Message } from '../../../src/types';
import {
  CRIME_HEX,
  SHARED_HEX,
  SUSPECT_HEX,
  buildMapMarkers,
  caseCentre,
  evidenceTargets,
  mapSummary,
  matchMentionToEvidence,
  spreadOverlapping,
  type Prominence,
} from '../../../src/lib/mapMarkers';

const at = (lat: number, lng: number, address = 'adres z geokodera') => ({ lat, lng, address });

function caseData(evidence: CaseData['keyEvidence']): CaseData {
  return {
    id: 'c',
    caseTitle: 't',
    caseCode: 'T',
    synopsis: '',
    crimeDate: '2026-01-01',
    victim: { fullName: 'Ofiara', role: 'ofiara', deathTime: '21:00' },
    suspects: [
      { id: 'S1', fullName: 'Alicja Sońska', role: '', color: 'rose', gender: 'F', publicProfile: '' },
      { id: 'S2', fullName: 'Ewa Nowicka', role: '', color: 'violet', gender: 'F', publicProfile: '' },
    ],
    keyEvidence: evidence,
    szczegolowePerSuspect: {},
    confrontationSequence: [],
    verificationQuestions: [],
    verdictTemplate: '',
    timelineConfig: { startHour: 18, endHour: 24, displayDate: '' },
  };
}

describe('buildMapMarkers — kolor z jednej reguły', () => {
  it('dowód dotyczący dwóch osób ma kolor osoby, której go PRZEDSTAWIONO — nie pierwszej z listy', () => {
    const data = caseData([
      {
        id: 'ev-portier',
        label: 'Zapis portiera',
        type: 'evidence',
        description: '',
        suspectIds: ['S1', 'S2'],
        location: at(52.2, 21.0),
      },
    ]);
    const [marker] = buildMapMarkers({ caseData: data, citedTargets: { 'ev-portier': 'S2' }, locationMentions: [] });
    expect(marker.color).toBe(SUSPECT_HEX.violet);
    expect(marker.people).toEqual(['S2']);
  });

  it('pinezka z wkładami kilku osób jest szara', () => {
    const data = caseData([
      { id: 'ev-a', label: 'A', type: 'evidence', description: '', suspectIds: ['S1'], location: at(52.2, 21.0) },
      { id: 'ev-b', label: 'B', type: 'evidence', description: '', suspectIds: ['S2'], location: at(52.2, 21.0) },
    ]);
    const markers = buildMapMarkers({
      caseData: data,
      citedTargets: { 'ev-a': 'S1', 'ev-b': 'S2' },
      locationMentions: [],
    });
    expect(markers).toHaveLength(1);
    expect(markers[0].color).toBe(SHARED_HEX);
    expect(markers[0].contributions).toHaveLength(2);
  });

  it('miejsce znalezienia ciała ma znacznik zbrodni i tylko ono', () => {
    const data = caseData([
      {
        id: 'ev-miejsce',
        label: 'Biuro',
        kind: 'scene',
        type: 'location',
        description: '',
        suspectIds: [],
        location: at(52.22, 21.01),
      },
      { id: 'ev-a', label: 'A', type: 'evidence', description: '', suspectIds: ['S1'], location: at(52.3, 21.1) },
    ]);
    const markers = buildMapMarkers({ caseData: data, citedTargets: { 'ev-a': 'S1' }, locationMentions: [] });
    expect(markers.filter((m) => m.color === CRIME_HEX)).toHaveLength(1);
  });

  it('bez zadeklarowanego miejsca ujawnienia NIE ma czerwonej pinezki', () => {
    const data = caseData([
      { id: 'ev-a', label: 'A', type: 'evidence', description: '', suspectIds: ['S1'], location: at(52.3, 21.1) },
    ]);
    const markers = buildMapMarkers({ caseData: data, citedTargets: { 'ev-a': 'S1' }, locationMentions: [] });
    expect(markers.some((m) => m.color === CRIME_HEX)).toBe(false);
  });
});

describe('buildMapMarkers — pinezki i adresy', () => {
  it('ten sam budynek geokodowany dwa razy to JEDNA pinezka (45 m to nadal to samo miejsce)', () => {
    const data = caseData([
      {
        id: 'ev-miejsce',
        label: 'Biuro',
        kind: 'scene',
        type: 'location',
        description: '',
        suspectIds: [],
        location: at(52.2, 21.0),
      },
      {
        id: 'ev-log',
        label: 'Log kart',
        type: 'evidence',
        description: '',
        suspectIds: ['S1'],
        location: at(52.20035, 21.00035),
      },
    ]);
    const markers = buildMapMarkers({ caseData: data, citedTargets: { 'ev-log': 'S1' }, locationMentions: [] });
    expect(markers).toHaveLength(1);
    expect(markers[0].prominence).toBe('crime');
  });

  it('różne współrzędne dają osobne pinezki, także odległe o setki kilometrów', () => {
    const data = caseData([
      {
        id: 'ev-a',
        label: 'Warszawa',
        type: 'evidence',
        description: '',
        suspectIds: ['S1'],
        location: at(52.2, 21.0),
      },
      {
        id: 'ev-b',
        label: 'Katowice',
        type: 'evidence',
        description: '',
        suspectIds: ['S2'],
        location: at(50.26, 19.02),
      },
    ]);
    expect(
      buildMapMarkers({ caseData: data, citedTargets: { 'ev-a': 'S1', 'ev-b': 'S2' }, locationMentions: [] })
    ).toHaveLength(2);
  });

  it('adres wpisany przez autora ma pierwszeństwo przed surowym zapisem geokodera', () => {
    const data = caseData([
      {
        id: 'ev-a',
        label: 'A',
        type: 'evidence',
        description: '',
        suspectIds: ['S1'],
        address: 'ul. Mokotowska 12, Warszawa',
        location: at(52.2, 21.0, 'Sucré, 12, Mokotowska, Krucza, Śródmieście Południowe, województwo mazowieckie'),
      },
    ]);
    const [marker] = buildMapMarkers({ caseData: data, citedTargets: { 'ev-a': 'S1' }, locationMentions: [] });
    expect(marker.displayAddress).toBe('ul. Mokotowska 12, Warszawa');
  });

  it('dowód jeszcze nieprzedstawiony nie jest na mapie', () => {
    const data = caseData([
      { id: 'ev-a', label: 'A', type: 'evidence', description: '', suspectIds: ['S1'], location: at(52.2, 21.0) },
    ]);
    expect(buildMapMarkers({ caseData: data, citedTargets: {}, locationMentions: [] })).toHaveLength(0);
  });

  it('dowód bez zapisanych współrzędnych staje na mapie po geokodowaniu w sesji', () => {
    const data = caseData([
      { id: 'ev-a', label: 'A', type: 'evidence', description: '', suspectIds: ['S1'], address: 'Mokotowska 12' },
    ]);
    const markers = buildMapMarkers({
      caseData: data,
      citedTargets: { 'ev-a': 'S1' },
      locationMentions: [],
      evidenceGeo: { 'ev-a': at(52.22, 21.02) },
    });
    expect(markers).toHaveLength(1);
  });

  it('miejsce wymienione przez świadka ma kolor tego świadka', () => {
    const data = caseData([]);
    const markers = buildMapMarkers({
      caseData: data,
      citedTargets: {},
      locationMentions: [{ name: 'Hotel Katowice', suspectId: 'S2', quote: 'Byłam w hotelu' }],
      mentionGeo: { 'Hotel Katowice': at(50.26, 19.02) },
    });
    expect(markers[0].color).toBe(SUSPECT_HEX.violet);
  });
});

describe('wzmianki ze zeznań — najpierw lokalizacja z akt, dopiero potem geokoder', () => {
  const rachunek = {
    id: 'ev-rachunek',
    label: 'Rachunek z Trattoria Nova',
    type: 'evidence' as const,
    description: 'Rachunek za kolację.',
    suspectIds: ['S1'],
    address: 'ul. Puławska 42, Warszawa',
    location: at(52.2, 21.02),
  };

  it('nazwa lokalu z zeznania dołącza do dowodu z adresem — wynik geokodera (Kijów) jest ignorowany', () => {
    const markers = buildMapMarkers({
      caseData: caseData([rachunek]),
      citedTargets: {},
      locationMentions: [{ name: 'Trattoria Nova', suspectId: 'S1', quote: 'Byłam w Trattorii Nova' }],
      mentionGeo: { 'Trattoria Nova': at(50.45, 30.52) },
    });
    expect(markers).toHaveLength(1);
    expect(markers[0].location.lat).toBeCloseTo(52.2);
    expect(markers[0].displayAddress).toBe('ul. Puławska 42, Warszawa');
  });

  it('pasuje też odmieniona nazwa; niejednoznaczne dopasowanie nie jest zgadywane', () => {
    const data = caseData([rachunek]);
    expect(matchMentionToEvidence('Trattorii Nova', data)?.id).toBe('ev-rachunek');
    const two = caseData([
      { ...rachunek, id: 'ev-a', label: 'Biuro zarządu' },
      { ...rachunek, id: 'ev-b', label: 'Biuro ochrony' },
    ]);
    expect(matchMentionToEvidence('Biuro', two)).toBeNull();
  });

  it('dowód bez adresu i współrzędnych nie jest kandydatem', () => {
    const data = caseData([{ ...rachunek, address: undefined, location: undefined }]);
    expect(matchMentionToEvidence('Trattoria Nova', data)).toBeNull();
  });

  it('środek sprawy: z konfiguracji mapy, a bez niej — z miejsca znalezienia ciała', () => {
    const scene = {
      id: 'ev-s',
      label: 'Biuro',
      kind: 'scene' as const,
      type: 'location' as const,
      description: '',
      suspectIds: [],
      location: at(50.06, 19.94),
    };
    const withConfig = { ...caseData([scene]), mapConfig: { center: { lat: 52.23, lng: 21.01 }, zoom: 12 } };
    expect(caseCentre(withConfig)).toEqual({ lat: 52.23, lng: 21.01 });
    expect(caseCentre(caseData([scene]))).toEqual({ lat: 50.06, lng: 19.94 });
    expect(caseCentre(caseData([]))).toBeNull();
  });
});

describe('evidenceTargets', () => {
  it('bierze adresata PIERWSZEGO pytania cytującego dowód i pomija napomnienia', () => {
    const msg = (suspectId: string, citedEvidenceId: string, isAdmonition = false): Message => ({
      id: Math.random().toString(),
      sender: 'prosecutor',
      text: '',
      timestamp: new Date(),
      suspectId,
      citedEvidenceId,
      isAdmonition,
    });
    expect(evidenceTargets([msg('S1', 'ev-a', true), msg('S2', 'ev-a'), msg('S1', 'ev-a')])).toEqual({ 'ev-a': 'S2' });
  });
});

describe('spreadOverlapping — ikony nie zachodzą na siebie na ekranie', () => {
  const icon = (id: string, x: number, y: number, prominence: Prominence = 'cited', radius = 15) => ({
    id,
    x,
    y,
    radius,
    prominence,
  });
  const norm = (m: Map<string, { dx: number; dy: number }>) =>
    [...m.entries()].map(([id, s]) => `${id}:${s.dx},${s.dy}`).sort();

  it('rozsuwa stykające się ikony, a znacznik zbrodni zostaje w swoim punkcie', () => {
    const shifts = spreadOverlapping([icon('a', 100, 100), icon('crime', 104, 103, 'crime')]);
    expect(shifts.get('crime')).toEqual({ dx: 0, dy: 0 });
    const s = shifts.get('a') as { dx: number; dy: number };
    expect(Math.hypot(104 - (100 + s.dx), 103 - (100 + s.dy))).toBeGreaterThanOrEqual(30);
  });

  it('ikony daleko od siebie nie są ruszane', () => {
    const shifts = spreadOverlapping([icon('a', 0, 0), icon('b', 200, 200)]);
    expect(shifts.get('a')).toEqual({ dx: 0, dy: 0 });
    expect(shifts.get('b')).toEqual({ dx: 0, dy: 0 });
  });

  it('jest deterministyczny — kolejność wejścia nie zmienia układu', () => {
    const input = [icon('a', 10, 10), icon('b', 12, 11), icon('c', 11, 13)];
    expect(norm(spreadOverlapping(input))).toEqual(norm(spreadOverlapping([...input].reverse())));
  });
});

describe('buildMapMarkers — różne adresy to różne pinezki', () => {
  // Współrzędne z OpenStreetMap: numery 44 i 46 leżą ok. 34 m od siebie.
  const galeria = {
    id: 'ev-miejsce',
    label: 'Magazyn galerii',
    kind: 'scene' as const,
    type: 'location' as const,
    description: '',
    suspectIds: [],
    address: 'ul. Kazimierza Wielkiego 44, Wrocław',
    location: at(51.1080105, 17.0304612),
  };
  const kasa = (location: ReturnType<typeof at>) => ({
    id: 'ev-kasa',
    label: 'Wydruk z kasy',
    type: 'evidence' as const,
    description: '',
    suspectIds: ['S1'],
    address: 'ul. Kazimierza Wielkiego 46, Wrocław',
    location,
  });

  it('sąsiednie numery zostają osobno, a kawiarnia nie dostaje nagłówka miejsca zbrodni', () => {
    const markers = buildMapMarkers({
      caseData: caseData([galeria, kasa(at(51.1080455, 17.0309384))]),
      citedTargets: { 'ev-kasa': 'S1' },
      locationMentions: [],
    });
    expect(markers).toHaveLength(2);
    const cafe = markers.find((m) => m.contributions.some((c) => c.evidenceId === 'ev-kasa'));
    expect(cafe?.prominence).toBe('cited');
    expect(cafe?.displayAddress).toBe('ul. Kazimierza Wielkiego 46, Wrocław');
  });

  it('identyczne współrzędne i różne numery (numer nieznany w OSM) — nadal dwie pinezki', () => {
    const markers = buildMapMarkers({
      caseData: caseData([galeria, kasa(at(51.1080105, 17.0304612))]),
      citedTargets: { 'ev-kasa': 'S1' },
      locationMentions: [],
    });
    expect(markers).toHaveLength(2);
  });

  it('ten sam adres w innym zapisie to jedna pinezka', () => {
    const log = {
      id: 'ev-log',
      label: 'Log kart',
      type: 'evidence' as const,
      description: '',
      suspectIds: ['S1'],
      address: 'Kazimierza Wielkiego 44',
      location: at(51.10805, 17.0305),
    };
    const markers = buildMapMarkers({
      caseData: caseData([galeria, log]),
      citedTargets: { 'ev-log': 'S1' },
      locationMentions: [],
    });
    expect(markers).toHaveLength(1);
    expect(markers[0].prominence).toBe('crime');
  });
});

describe('matchMentionToEvidence — sama ulica', () => {
  it('wzmianka ulicy, na której stoi kilka dowodów, trafia do miejsca zdarzenia — nie do dowodu, którego opis ją wymienia', () => {
    const scene = {
      id: 'ev-scena',
      label: 'Miejsce znalezienia ciała',
      type: 'location',
      kind: 'scene',
      description: 'ciało w magazynie',
      address: 'ul. Polna 5, Kraków',
      suspectIds: [],
    };
    const ride = {
      id: 'ev-taxi',
      label: 'Kurs taksówki',
      type: 'evidence',
      description: 'koniec przy ul. Polnej 3, ok. 80 m od bramy hali',
      address: 'ul. Polna 3, Kraków',
      suspectIds: ['S2'],
    };
    const data = { keyEvidence: [scene, ride], suspects: [] } as unknown as CaseData;
    // Ulica w zeznaniu w innym przypadku niż w adresie.
    expect(matchMentionToEvidence('hala przy Polnej', data)?.id).toBe('ev-scena');
  });
});

describe('buildMapMarkers — numery pinezek zgodne z listą', () => {
  const data = caseData([
    {
      id: 'ev-late',
      label: 'Bilet',
      type: 'evidence',
      description: '',
      suspectIds: ['S1'],
      time: '23:10',
      location: at(52.21, 21.0),
    },
    {
      id: 'ev-early',
      label: 'Rejestr',
      type: 'evidence',
      description: '',
      suspectIds: ['S2'],
      time: '19:20',
      location: at(52.22, 21.0),
    },
    {
      id: 'ev-night',
      label: 'Paragon',
      type: 'evidence',
      description: '',
      suspectIds: ['S2'],
      time: '00:40',
      location: at(52.23, 21.0),
    },
  ]);
  const markers = buildMapMarkers({
    caseData: data,
    citedTargets: { 'ev-late': 'S1', 'ev-early': 'S2', 'ev-night': 'S2' },
    locationMentions: [{ name: 'Przystań', suspectId: 'S1', quote: 'byłam na przystani' }],
    mentionGeo: { Przystań: at(52.24, 21.0) },
  });

  it('dowody według godziny na osi sprawy (także po północy), wzmianki na końcu', () => {
    expect(markers.map((m) => [m.index, m.label])).toEqual([
      [1, 'Rejestr'],
      [2, 'Bilet'],
      [3, 'Paragon'],
      [4, 'Przystań'],
    ]);
  });

  it('wzmianki liczone jako nazwy miejsc, z podziałem na te z pinezką i bez', () => {
    const summary = mapSummary(markers, {
      mentionNames: ['Przystań', 'Stara hala'],
      presentedEvidence: 4,
      unresolvedAddresses: 0,
    });
    expect(summary).toMatchObject({
      places: 4,
      fromRecords: 3,
      mentionOnly: 1,
      locatedEvidence: 3,
      mentions: 2,
      mentionsOnMap: 1,
    });
  });
});
