/** Istotność dowodu dla zarzutu decyduje, czy kłamstwo trafia do raportu jako „istotne dla zarzutu",
 *  czy jako poboczne. Reguła musi działać dla dowolnej sprawy, a przy niepewności milczeć. */

import { describe, expect, it } from 'vitest';
import type { CaseData } from '../types';
import { deathWindowMinutes, evidenceRelevance, isWithinDeathWindow } from './evidenceRelevance';

type Evidence = CaseData['keyEvidence'][number];

function caseData(deathTime = '22:30–23:30', evidence: Evidence[] = []): CaseData {
  return {
    id: 'c',
    caseTitle: 't',
    caseCode: 'T',
    synopsis: '',
    crimeDate: '2026-01-01',
    victim: { fullName: 'Jan Ofiara', role: 'prezes', deathTime },
    suspects: [],
    keyEvidence: evidence,
    szczegolowePerSuspect: {},
    confrontationSequence: [],
    verificationQuestions: [],
    verdictTemplate: '',
    timelineConfig: { startHour: 18, endHour: 24, displayDate: '' },
  } as unknown as CaseData;
}

const ev = (overrides: Partial<Evidence>): Evidence =>
  ({ id: 'e1', label: '', type: 'evidence', description: '', suspectIds: [], ...overrides }) as Evidence;

const scene = ev({
  id: 'ev-scene',
  kind: 'scene',
  label: 'Biuro pracowni',
  address: 'ul. Mokotowska 12',
  description: 'Miejsce ujawnienia zwłok.',
});

describe('deathWindowMinutes — okno zgonu jest polem tekstowym, nie godziną', () => {
  it('czyta zakres z półpauzą i ze zwykłym myślnikiem', () => {
    expect(deathWindowMinutes(caseData('22:30–23:30'))).toEqual({ from: 1350, to: 1410 });
    expect(deathWindowMinutes(caseData('21:00-23:00'))).toEqual({ from: 1260, to: 1380 });
  });

  it('pojedyncza godzina daje okno zerowej długości', () => {
    expect(deathWindowMinutes(caseData('21:00'))).toEqual({ from: 1260, to: 1260 });
  });

  it('godzina w tekście opisowym nadal jest odczytana', () => {
    expect(deathWindowMinutes(caseData('około 22:15, wg opinii biegłego'))).toEqual({ from: 1335, to: 1335 });
  });

  it('bez żadnej godziny zwraca null — nie zgadujemy', () => {
    expect(deathWindowMinutes(caseData('późnym wieczorem'))).toBeNull();
  });
});

describe('isWithinDeathWindow', () => {
  it('okno przechodzące przez północ nie jest zbiorem pustym', () => {
    const data = caseData('23:30–00:30');
    expect(isWithinDeathWindow('23:45', data)).toBe(true);
    expect(isWithinDeathWindow('00:15', data)).toBe(true);
    expect(isWithinDeathWindow('01:00', data)).toBe(false);
  });

  it('brak godziny dowodu albo nieczytelne okno to zawsze false', () => {
    expect(isWithinDeathWindow(undefined, caseData())).toBe(false);
    expect(isWithinDeathWindow('22:45', caseData('późnym wieczorem'))).toBe(false);
  });
});

describe('evidenceRelevance — czy dowód dotyczy samego czynu', () => {
  it('dowód opisujący przemoc jest istotny dla zarzutu', () => {
    const data = caseData('22:30–23:30', [scene]);
    expect(evidenceRelevance(ev({ label: 'Statuetka', description: 'Narzędzie, którym zadano cios.' }), data)).toBe('charge');
  });

  it('dowód umiejscowiony w oknie zgonu jest istotny dla zarzutu', () => {
    const data = caseData('22:30–23:30', [scene]);
    expect(evidenceRelevance(ev({ label: 'Log wejść', description: 'Karta otwiera drzwi.', time: '22:40' }), data)).toBe('charge');
  });

  it('dowód spod tego samego adresu jest istotny, choć adres zapisano inaczej', () => {
    const data = caseData('22:30–23:30', [scene]);
    const found = ev({ id: 'ev-kamera', label: 'Zapis kamery', description: 'Nagranie z wejścia.', address: 'Mokotowska 12, Warszawa' });
    expect(evidenceRelevance(found, data)).toBe('charge');
  });

  it('sąsiedni budynek na tej samej ulicy NIE jest miejscem zdarzenia', () => {
    // Porównywany jak tekst, adres dawał ulicę i miasto „za darmo" — kawiarnia obok liczyła się jak
    // miejsce zbrodni i każde kłamstwo o niej wychodziło jako istotne dla zarzutu.
    const data = caseData('22:30–23:30', [scene]);
    const cafe = ev({ id: 'ev-kasa', label: 'Wydruk z kasy', description: 'Obsługa ostatniego klienta.', address: 'ul. Mokotowska 14, Warszawa' });
    expect(evidenceRelevance(cafe, data)).toBe('side');
  });

  it('treść zbieżna z opisem miejsca zdarzenia jest istotna dla zarzutu', () => {
    const data = caseData('22:30–23:30', [scene]);
    const found = ev({ id: 'ev-drzwi', label: 'Drzwi biura', description: 'Ślady na drzwiach biura pracowni.' });
    expect(evidenceRelevance(found, data)).toBe('charge');
  });

  it('dowód o sprawie ubocznej pozostaje poboczny', () => {
    const data = caseData('22:30–23:30', [scene]);
    expect(evidenceRelevance(ev({ label: 'E-mail ws. przetargu', description: 'Korespondencja handlowa.' }), data)).toBe('side');
    expect(evidenceRelevance(ev({ label: 'SMS-y', description: 'Wiadomości świadczące o romansie.' }), data)).toBe('side');
  });

  it('sam dowód miejsca ujawnienia nie obciąża przez podobieństwo do siebie, a brak dowodu to side', () => {
    const data = caseData('22:30–23:30', [scene]);
    expect(evidenceRelevance(scene, data)).toBe('side');
    expect(evidenceRelevance(undefined, data)).toBe('side');
  });
});
