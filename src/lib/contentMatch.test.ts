/** Sceneria sprawy — słownik tła (miejsca, osoby, adresy). Relacji między wypowiedziami tu nie
 *  liczymy: robi to silnik faktów. Scenerii potrzebują etykiety rozbieżności. */

import { describe, expect, it } from 'vitest';
import type { CaseData } from '../types';
import { caseSetting } from './contentMatch';

function caseData(): CaseData {
  return {
    id: 'c',
    caseTitle: 'Sprawa galerii',
    caseCode: 'T-1',
    synopsis: '',
    crimeDate: '2026-06-06',
    victim: { fullName: 'Henryk Zduniak', role: 'właściciel', deathTime: '21:00–22:00' },
    suspects: [
      { id: 'S1', fullName: 'Wiktor Sowa', role: 'wspólnik', color: 'rose', gender: 'M', publicProfile: '' },
      { id: 'S2', fullName: 'Marek Duda', role: 'sąsiad', color: 'cyan', gender: 'M', publicProfile: '' },
    ],
    keyEvidence: [
      { id: 'ev-scena', label: 'Biuro na zapleczu', kind: 'scene', type: 'location', description: '', suspectIds: [] },
    ],
    knownLocations: { 'Galeria Cegła i Brąz': { lat: 0, lng: 0, address: 'ul. Kwiatowa 44' } },
    szczegolowePerSuspect: {},
    confrontationSequence: [],
    verificationQuestions: [],
    verdictTemplate: '',
    timelineConfig: { startHour: 19, endHour: 24, displayDate: '06.06.2026' },
  } as unknown as CaseData;
}

const setting = caseSetting(caseData());

describe('caseSetting — co jest tłem sprawy', () => {
  it('nazwy miejsc i nazwiska osób są tłem, a nie treścią', () => {
    expect(setting.places.has('gale')).toBe(true);
    expect(setting.places.has('kwia')).toBe(true);
    expect(setting.people.has('zdun')).toBe(true);
    expect(setting.people.has('wikt')).toBe(true);
  });
});
