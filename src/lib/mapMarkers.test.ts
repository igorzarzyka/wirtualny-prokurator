import { describe, expect, it } from 'vitest';
import type { CaseData, Message } from '../types';
import { CRIME_HEX, SHARED_HEX, SUSPECT_HEX, buildMapMarkers, evidenceTargets } from './mapMarkers';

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
      { id: 'ev-portier', label: 'Zapis portiera', type: 'evidence', description: '', suspectIds: ['S1', 'S2'], location: at(52.2, 21.0) },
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
    const markers = buildMapMarkers({ caseData: data, citedTargets: { 'ev-a': 'S1', 'ev-b': 'S2' }, locationMentions: [] });
    expect(markers).toHaveLength(1);
    expect(markers[0].color).toBe(SHARED_HEX);
    expect(markers[0].contributions).toHaveLength(2);
  });

  it('miejsce ujawnienia ofiary jest czerwone i tylko ono', () => {
    const data = caseData([
      { id: 'ev-miejsce', label: 'Biuro', kind: 'scene', type: 'location', description: '', suspectIds: [], location: at(52.22, 21.01) },
      { id: 'ev-a', label: 'A', type: 'evidence', description: '', suspectIds: ['S1'], location: at(52.3, 21.1) },
    ]);
    const markers = buildMapMarkers({ caseData: data, citedTargets: { 'ev-a': 'S1' }, locationMentions: [] });
    expect(markers.filter((m) => m.color === CRIME_HEX)).toHaveLength(1);
  });

  it('bez zadeklarowanego miejsca ujawnienia NIE ma czerwonej pinezki', () => {
    const data = caseData([{ id: 'ev-a', label: 'A', type: 'evidence', description: '', suspectIds: ['S1'], location: at(52.3, 21.1) }]);
    const markers = buildMapMarkers({ caseData: data, citedTargets: { 'ev-a': 'S1' }, locationMentions: [] });
    expect(markers.some((m) => m.color === CRIME_HEX)).toBe(false);
  });
});

describe('buildMapMarkers — pinezki i adresy', () => {
  it('różne współrzędne dają osobne pinezki, także odległe o setki kilometrów', () => {
    const data = caseData([
      { id: 'ev-a', label: 'Warszawa', type: 'evidence', description: '', suspectIds: ['S1'], location: at(52.2, 21.0) },
      { id: 'ev-b', label: 'Katowice', type: 'evidence', description: '', suspectIds: ['S2'], location: at(50.26, 19.02) },
    ]);
    expect(buildMapMarkers({ caseData: data, citedTargets: { 'ev-a': 'S1', 'ev-b': 'S2' }, locationMentions: [] })).toHaveLength(2);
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
    const data = caseData([{ id: 'ev-a', label: 'A', type: 'evidence', description: '', suspectIds: ['S1'], location: at(52.2, 21.0) }]);
    expect(buildMapMarkers({ caseData: data, citedTargets: {}, locationMentions: [] })).toHaveLength(0);
  });

  it('dowód bez zapisanych współrzędnych staje na mapie po geokodowaniu w sesji', () => {
    const data = caseData([{ id: 'ev-a', label: 'A', type: 'evidence', description: '', suspectIds: ['S1'], address: 'Mokotowska 12' }]);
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
