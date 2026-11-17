/** Fakty z akt: model proponuje, kod sprawdza. Testy na surowym JSON-ie. */

import { describe, expect, it } from 'vitest';
import type { CaseData } from '../../../src/types';
import { normalizeEvidenceFacts, normalizeRegistry } from '../../../src/agents/EvidenceFacts';
import { evidenceFactsKey } from '../../../src/lib/evidenceFactsCache';
import { clockMentioned, mentionedClockMinutes } from '../../../src/lib/polishClock';

function caseData(evidence: Partial<CaseData['keyEvidence'][number]>[] = []): CaseData {
  return {
    id: 'c1',
    caseTitle: 't',
    caseCode: 'T',
    synopsis: '',
    crimeDate: '',
    victim: { fullName: 'Jan Ofiara', role: '', deathTime: '21:00–23:00' },
    suspects: [
      { id: 'S1', fullName: 'Adam Pierwszy' },
      { id: 'S2', fullName: 'Bogdan Drugi' },
    ],
    keyEvidence: evidence.map((e, i) => ({
      id: `ev${i + 1}`,
      label: '',
      type: 'evidence',
      description: '',
      suspectIds: [],
      ...e,
    })),
    szczegolowePerSuspect: {},
    confrontationSequence: [],
    verificationQuestions: [],
    verdictTemplate: '',
    timelineConfig: { startHour: 18, endHour: 2, displayDate: '' },
  } as unknown as CaseData;
}

const data = caseData([
  {
    label: 'Nagranie z kamery',
    description: 'Kamera przy wejściu do galerii rejestruje Adama Pierwszego wchodzącego o 21:35.',
    time: '21:35',
  },
  { label: 'Miejsce zdarzenia', description: 'Ciało ujawniono w sali głównej galerii.', kind: 'scene' },
]);

const registryRaw = {
  places: [
    { key: 'galeria', name: 'galeria' },
    { key: 'sala główna', name: 'sala główna', within: 'galeria' },
    { key: 'pętla', name: 'pętla', within: 'pętla' },
  ],
  objects: [
    { key: 'statuetka', name: 'statuetka', role: 'weapon' },
    { key: 'klucz', name: 'klucz', role: 'coś' },
  ],
  scenePlace: 'sala główna',
};

describe('normalizeRegistry', () => {
  it('klucze jako slug, zawieranie tylko do istniejącego miejsca, rola tylko ze słownika', () => {
    const r = normalizeRegistry(registryRaw, data);
    expect(r.places.map((p) => p.key)).toEqual(['galeria', 'sala_główna', 'pętla']);
    expect(r.places.find((p) => p.key === 'sala_główna')?.within).toBe('galeria');
    expect(r.places.find((p) => p.key === 'pętla')?.within).toBeUndefined();
    expect(r.objects).toEqual([
      { key: 'statuetka', name: 'statuetka', role: 'weapon' },
      { key: 'klucz', name: 'klucz' },
    ]);
    expect(r.scenePlaces).toEqual(['sala_główna']);
  });

  it('bez dowodu `scene` miejsca zdarzenia nie zgadujemy', () => {
    const noScene = caseData([{ label: 'x', description: 'y' }]);
    expect(normalizeRegistry(registryRaw, noScene).scenePlaces).toEqual([]);
  });
});

describe('normalizeEvidenceFacts — każdy slot sprawdzony w opisie dowodu', () => {
  const good = {
    evidenceId: 'ev1',
    subject: 'S1',
    predicate: 'arrival',
    place: 'galeria',
    at: '21:35',
    polarity: 'affirmed',
    quote: 'rejestruje Adama Pierwszego wchodzącego o 21:35',
  };

  it('poprawny fakt przechodzi z kluczem miejsca i godziną w minutach', () => {
    const { facts } = normalizeEvidenceFacts({ ...registryRaw, facts: [good] }, data);
    expect(facts).toEqual([
      expect.objectContaining({
        id: 'ev:ev1#0',
        origin: { kind: 'evidence', evidenceId: 'ev1' },
        subject: 'S1',
        predicate: 'arrival',
        place: 'galeria',
        time: { from: 21 * 60 + 35, to: 21 * 60 + 35 },
        polarity: 'affirmed',
      }),
    ]);
  });

  it('odrzuca: cytat spoza opisu, nieznany predykat, nieznany dowód, nieznaną polaryzację', () => {
    const raw = {
      ...registryRaw,
      facts: [
        { ...good, quote: 'Adam wszedł tylnym wejściem' },
        { ...good, predicate: 'obecność' },
        { ...good, evidenceId: 'ev9' },
        { ...good, polarity: 'maybe' },
      ],
    };
    expect(normalizeEvidenceFacts(raw, data).facts).toEqual([]);
  });

  it('godzina, której w zdaniu nie ma: twierdzenie dostaje godzinę swojego zdania, zaprzeczenie odpada', () => {
    const kept = normalizeEvidenceFacts({ ...registryRaw, facts: [{ ...good, at: '20:00' }] }, data).facts;
    expect(kept).toHaveLength(1);
    expect(kept[0].time).toEqual({ from: 21 * 60 + 35, to: 21 * 60 + 35 });
    const denied = normalizeEvidenceFacts(
      { ...registryRaw, facts: [{ ...good, at: '20:00', polarity: 'denied' }] },
      data
    ).facts;
    expect(denied).toEqual([]);
  });

  it('osoba po nazwisku → id; ofiara → victim; miejsce po nazwie z rejestru → klucz', () => {
    const { facts } = normalizeEvidenceFacts(
      {
        ...registryRaw,
        facts: [
          { ...good, subject: 'Adam Pierwszy', place: 'Galeria' },
          {
            evidenceId: 'ev2',
            subject: 'Jan Ofiara',
            predicate: 'presence',
            place: 'sala główna',
            polarity: 'affirmed',
            quote: 'Ciało ujawniono w sali głównej galerii',
          },
        ],
      },
      data
    );
    expect(facts.map((f) => [f.subject, f.place])).toEqual([
      ['S1', 'galeria'],
      ['victim', 'sala_główna'],
    ]);
  });

  it('miejsce spoza rejestru, którego nazwa nie padła w opisie, jest pomijane', () => {
    const { facts } = normalizeEvidenceFacts(
      { ...registryRaw, facts: [{ ...good, place: 'parking podziemny' }] },
      data
    );
    expect(facts[0].place).toBeUndefined();
  });
});

describe('godziny w źródle', () => {
  it('rozpoznaje zapis cyfrowy, z kropką, samą godzinę po przyimku i słowny', () => {
    expect(mentionedClockMinutes('wyszedłem o 21, wróciłem 22.15')).toEqual(
      expect.arrayContaining([21 * 60, 22 * 60 + 15])
    );
    expect(clockMentioned(22 * 60 + 5, 'o dwudziestej drugiej pięć')).toBe(true);
    expect(clockMentioned(20 * 60, 'byłem tam od ósmej')).toBe(true);
    expect(clockMentioned(20 * 60, 'byłem tam cały wieczór')).toBe(false);
    expect(clockMentioned(0, 'wróciłem koło północy')).toBe(true);
  });
});

describe('klucz pamięci faktów', () => {
  it('zmiana opisu dowodu daje nowy klucz; ta sama treść — ten sam', () => {
    const a = caseData([{ label: 'x', description: 'opis' }]);
    const b = caseData([{ label: 'x', description: 'opis' }]);
    const c = caseData([{ label: 'x', description: 'opis zmieniony' }]);
    expect(evidenceFactsKey(a)).toBe(evidenceFactsKey(b));
    expect(evidenceFactsKey(a)).not.toBe(evidenceFactsKey(c));
  });
});

describe('normalizeRegistry — miejsce nadrzędne w innej odmianie', () => {
  it('„within" w innym przypadku niż nazwa miejsca („w hali" przy miejscu „hala") wskazuje to miejsce', () => {
    const r = normalizeRegistry(
      {
        places: [
          { key: 'hala', name: 'hala' },
          { key: 'zaplecze', name: 'zaplecze', within: 'hali' },
          { key: 'kort', name: 'kort', within: 'stadion' },
        ],
      },
      data
    );
    expect(r.places.find((p) => p.key === 'zaplecze')?.within).toBe('hala');
    expect(r.places.find((p) => p.key === 'kort')?.within).toBeUndefined();
  });
});

describe('normalizeEvidenceFacts — brak wartości zapisany słowem', () => {
  it('„null" jako tekst w polach godzin nie unieważnia godziny z „at"', () => {
    const { facts } = normalizeEvidenceFacts(
      {
        ...registryRaw,
        facts: [
          {
            evidenceId: 'ev1',
            subject: 'S1',
            predicate: 'arrival',
            object: 'null',
            place: 'galeria',
            at: '21:35',
            from: 'null',
            to: 'null',
            polarity: 'affirmed',
            quote: 'rejestruje Adama Pierwszego wchodzącego o 21:35',
          },
        ],
      },
      data
    );
    expect(facts).toEqual([
      expect.objectContaining({ predicate: 'arrival', time: { from: 21 * 60 + 35, to: 21 * 60 + 35 } }),
    ]);
    expect(facts[0].object).toBeUndefined();
  });
});
