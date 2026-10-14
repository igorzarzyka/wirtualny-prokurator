/** Warstwa opisowa wolno budować WYŁĄCZNIE ze słów i godzin, które w sprawie padły. */

import { describe, expect, it } from 'vitest';
import type { CaseData, Message } from '../types';
import { caseClockTimes, caseVocabulary, foreignClockTimes, foreignSpelledTimes, foreignWords, inventedEvidenceKinds } from './caseVocabulary';

function caseData(): CaseData {
  return {
    id: 'c',
    caseTitle: 't',
    caseCode: 'T',
    synopsis: 'Napad w galerii przy Kwiatowej.',
    crimeDate: '2026-01-01',
    victim: { fullName: 'Jan Ofiara', role: 'właściciel', deathTime: '21:00–22:00' },
    suspects: [{ id: 'S1', fullName: 'Wiktor Sowa', role: 'wspólnik', color: 'rose', gender: 'M', publicProfile: '' }],
    keyEvidence: [
      { id: 'ev-kamera', label: 'Nagranie z kamery', type: 'evidence', description: 'Wejście o 21:35.', suspectIds: ['S1'] },
    ],
    szczegolowePerSuspect: {},
    confrontationSequence: [],
    verificationQuestions: [],
    verdictTemplate: '',
    timelineConfig: { startHour: 19, endHour: 24, displayDate: '01.01.2026' },
  } as unknown as CaseData;
}

const said = (text: string): Message => ({ id: 'm1', sender: 'suspect', text, timestamp: new Date(), suspectId: 'S1' });

describe('caseVocabulary', () => {
  const vocabulary = caseVocabulary(caseData(), [said('Byłem w galerii i rozmawiałem z portierem.')]);

  it('wymyślony przedmiot dowodowy to słowa spoza sprawy', () => {
    // Uzasadnienie powołuje się na rejestr logowań, którego nikt nie wprowadził.
    expect(foreignWords('Rejestr logowań pokazuje otwarcie drzwi.', vocabulary).length).toBeGreaterThanOrEqual(2);
  });

  it('słowa z akt i z protokołu nie są wymysłem', () => {
    expect(foreignWords('Nagranie z kamery pokazuje wejście do galerii.', vocabulary)).toEqual([]);
  });

  it('język prawa i protokołu nie jest wymysłem — to ocena, nie fakt ze sprawy', () => {
    expect(foreignWords('Kwalifikacja czynu wymaga rozważenia nagłego wzburzenia.', vocabulary)).toEqual([]);
  });
});

describe('caseClockTimes', () => {
  it('godzina, której nikt nie podał, jest wymysłem', () => {
    const known = caseClockTimes(caseData(), [said('Wyszedłem o 20:00.')]);
    expect(foreignClockTimes('Wejście o 21:35 i wyjście o 20:00.', known)).toEqual([]);
    expect(foreignClockTimes('Log pokazuje otwarcie o 21:40.', known)).toEqual(['21:40']);
  });
});

describe('inventedEvidenceKinds — rodzaj poszlaki musi być w sprawie', () => {
  const vocabulary = caseVocabulary(caseData(), [said('Byłem w galerii i rozmawiałem z portierem.')]);

  it('rodzaj dowodu, którego nikt nie wprowadził, jest wymysłem', () => {
    // Trzeci, za każdym razem inny przypadek tego samego zjawiska: proza dopisała poszlakę
    // fizyczną, której nie ma na liście dowodów. Krótkie słowa („krew", „ślad") w ogóle nie
    // przechodzą przez regułę obcych słów.
    expect(inventedEvidenceKinds('Na miejscu ujawniono ślady krwi.', vocabulary)).toContain('krew');
    expect(inventedEvidenceKinds('Badanie DNA wskazuje na podejrzanego.', vocabulary)).toContain('DNA');
  });

  it('rodzaj dowodu obecny w aktach przechodzi', () => {
    expect(inventedEvidenceKinds('Nagranie z kamery pokazuje wejście.', vocabulary)).toEqual([]);
  });

  it('zdanie bez rodzaju dowodu nic nie zgłasza', () => {
    expect(inventedEvidenceKinds('Podejrzany nie potrafi wyjaśnić tej rozbieżności.', vocabulary)).toEqual([]);
  });
});

describe('foreignSpelledTimes — godzina słowna w pytaniu musi padać w materiale', () => {
  const caseData = { victim: { deathTime: '21:00–22:00' }, synopsis: '', keyEvidence: [] } as any;
  const messages = [{ id: 'a', sender: 'suspect', text: 'Za kwadrans siódma zamknąłem sklep.', timestamp: new Date(0) }] as any;

  it('przekręcona godzina („kwadrans po siódmej" zamiast „za kwadrans siódma") jest obca', () => {
    expect(foreignSpelledTimes('Czy kiedy zamykał Pan sklep około kwadransa po siódmej, widział Pan kogoś?', caseData, messages)).toEqual(['07:15']);
  });

  it('godzina, która padła (słowami albo cyframi, o tej samej porze doby), nie jest obca', () => {
    expect(foreignSpelledTimes('Czy kiedy zamykał Pan sklep za kwadrans siódma, widział Pan kogoś?', caseData, messages)).toEqual([]);
    expect(foreignSpelledTimes('Co Pan robił koło dziewiątej?', caseData, [{ id: 'b', sender: 'suspect', text: 'O 21:00 byłem w domu.', timestamp: new Date(0) }] as any)).toEqual([]);
  });
});

