import { describe, expect, it } from 'vitest';
import { migrateCase } from '../../../src/lib/caseMigrations';

/** Minimalny poprawny zapis sprawy; testy dodają tylko badane pole. */
function saved(partial: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    caseTitle: 'Sprawa testowa',
    caseCode: 'WL/2026/000001',
    synopsis: '',
    crimeDate: '2026-01-01',
    victim: { fullName: 'Ofiara Testowa', role: 'ofiara', deathTime: '22:00' },
    suspects: [],
    keyEvidence: [],
    szczegolowePerSuspect: {},
    confrontationSequence: [],
    verificationQuestions: [],
    verdictTemplate: '',
    timelineConfig: { startHour: 19, endHour: 24, displayDate: '2026-01-01' },
    ...partial,
  };
}

function ev(partial: Record<string, unknown>): Record<string, unknown> {
  return { type: 'evidence', description: '', suspectIds: [], ...partial };
}

describe('migrateCase — płeć sprzeczna z imieniem i nazwiskiem', () => {
  it('poprawia płeć wstawioną po cichu przez dawny formularz i zostawia notatkę', () => {
    const result = migrateCase(saved({ suspects: [{ id: 'S3', fullName: 'Ewa Nowicka', gender: 'M' }] }))!;
    expect(result.case.suspects[0].gender).toBe('F');
    expect(result.notes.some((n) => n.includes('Ewa Nowicka') && n.includes('kobieta'))).toBe(true);
  });

  it('nie rusza płci potwierdzonej świadomie w edytorze', () => {
    const result = migrateCase(
      saved({ suspects: [{ id: 'S1', fullName: 'Ewa Nowicka', gender: 'M', genderConfirmed: true }] })
    )!;
    expect(result.case.suspects[0].gender).toBe('M');
    expect(result.notes).toEqual([]);
  });

  it('nie zgaduje przy słabym sygnale i jest idempotentna', () => {
    const weak = migrateCase(saved({ suspects: [{ id: 'S1', fullName: 'Noemi Nowak', gender: 'F' }] }))!;
    expect(weak.case.suspects[0].gender).toBe('F');
    const once = migrateCase(saved({ suspects: [{ id: 'S1', fullName: 'Ewa Nowicka', gender: 'M' }] }))!.case;
    const twice = migrateCase(once)!;
    expect(twice.case.suspects[0].gender).toBe('F');
    expect(twice.notes).toEqual([]);
  });
});

describe('migrateCase — pola scenariusza podejrzanego', () => {
  it('przenosi truthful/privateNotes na scenarioTruthful/scenarioNotes', () => {
    const result = migrateCase(
      saved({ suspects: [{ id: 'S1', fullName: 'Jan Kowalski', truthful: false, privateNotes: 'kłamie o alibi' }] })
    );
    const s = result!.case.suspects[0] as unknown as Record<string, unknown>;
    expect(s.scenarioTruthful).toBe(false);
    expect(s.scenarioNotes).toBe('kłamie o alibi');
    expect(s.truthful).toBeUndefined();
    expect(s.privateNotes).toBeUndefined();
  });

  it('nie rusza podejrzanego, który ma już nowe pola', () => {
    const result = migrateCase(
      saved({
        suspects: [{ id: 'S1', fullName: 'Jan Kowalski', scenarioTruthful: true, scenarioNotes: 'mówi prawdę' }],
      })
    );
    const s = result!.case.suspects[0] as unknown as Record<string, unknown>;
    expect(s.scenarioTruthful).toBe(true);
    expect(s.scenarioNotes).toBe('mówi prawdę');
  });

  it('zachowuje scenarioTruthful === false przy powtórnej migracji', () => {
    const once = migrateCase(saved({ suspects: [{ id: 'S1', fullName: 'Jan', truthful: false }] }))!.case;
    const twice = migrateCase(once)!.case;
    expect((twice.suspects[0] as unknown as Record<string, unknown>).scenarioTruthful).toBe(false);
  });
});

describe('migrateCase — stabilne id sprawy', () => {
  it('nadaje id zapisowi, który go nie ma', () => {
    const result = migrateCase(saved());
    expect(typeof result!.case.id).toBe('string');
    expect(result!.case.id.length).toBeGreaterThan(0);
  });

  it('NIE zmienia raz nadanego id przy ponownej migracji (idempotencja klucza zapisu)', () => {
    const first = migrateCase(saved())!.case;
    const second = migrateCase(first)!.case;
    const third = migrateCase(second)!.case;
    expect(second.id).toBe(first.id);
    expect(third.id).toBe(first.id);
  });

  it('nie podmienia id nadanego wcześniej przez aplikację', () => {
    const result = migrateCase(saved({ id: 'case-istniejace-123' }));
    expect(result!.case.id).toBe('case-istniejace-123');
  });

  it('dwie różne sprawy bez id dostają RÓŻNE id (kod sprawy nie jest kluczem)', () => {
    const a = migrateCase(saved({ caseCode: 'WL/2026/000009' }))!.case;
    const b = migrateCase(saved({ caseCode: 'WL/2026/000009' }))!.case;
    expect(a.id).not.toBe(b.id);
  });

  it('traktuje pusty string w id jako brak id', () => {
    const result = migrateCase(saved({ id: '   ' }));
    expect(result!.case.id.trim().length).toBeGreaterThan(0);
  });
});

describe('migrateCase — uzupełnianie pola kind', () => {
  it('dowód o id "ev-ofiara" dostaje kind "scene" (jednorazowa naprawa starych zapisów)', () => {
    const result = migrateCase(saved({ keyEvidence: [ev({ id: 'ev-ofiara', label: 'Ciało w biurze' })] }));
    expect(result!.case.keyEvidence[0].kind).toBe('scene');
  });

  it('każdy inny dowód dostaje kind "exhibit"', () => {
    const result = migrateCase(
      saved({ keyEvidence: [ev({ id: 'ev-noz', label: 'Nóż' }), ev({ id: 'ev-dowod-1-4821', label: 'Paragon' })] })
    );
    expect(result!.case.keyEvidence.map((e) => e.kind)).toEqual(['exhibit', 'exhibit']);
  });

  it('NIE patrzy na etykietę — dowód z "ofiara" w nazwie zostaje exhibit', () => {
    const result = migrateCase(
      saved({
        keyEvidence: [
          ev({ id: 'ev-1', label: 'Telefon ofiary' }),
          ev({ id: 'ev-2', label: 'Miejsce ujawnienia ofiary — ul. Piękna 12' }),
          ev({ id: 'ev-3', label: 'Akt ofiarowania darowizny' }),
        ],
      })
    );
    expect(result!.case.keyEvidence.map((e) => e.kind)).toEqual(['exhibit', 'exhibit', 'exhibit']);
  });

  it('nie nadpisuje kind zadeklarowanego przez autora sprawy', () => {
    const result = migrateCase(
      saved({
        keyEvidence: [
          ev({ id: 'ev-ofiara', label: 'Zwykły dowód', kind: 'exhibit' }),
          ev({ id: 'ev-x', label: 'Biuro', kind: 'scene' }),
        ],
      })
    );
    expect(result!.case.keyEvidence.map((e) => e.kind)).toEqual(['exhibit', 'scene']);
  });

  it('nierozpoznaną wartość kind naprawia tak samo jak brak pola', () => {
    const result = migrateCase(saved({ keyEvidence: [ev({ id: 'ev-1', label: 'Nóż', kind: 'miejsce' })] }));
    expect(result!.case.keyEvidence[0].kind).toBe('exhibit');
  });
});

describe('migrateCase — zmyślone współrzędne ze środka mapy', () => {
  const mapConfig = { center: { lat: 52.2297, lng: 21.0122 }, zoom: 12 };

  it('kasuje lokalizację równą środkowi mapy, ale zachowuje adres', () => {
    const result = migrateCase(
      saved({
        mapConfig,
        keyEvidence: [
          ev({ id: 'ev-1', label: 'Notatka', location: { lat: 52.2297, lng: 21.0122, address: 'ul. Piękna 12' } }),
        ],
      })
    );
    const e = result!.case.keyEvidence[0];
    expect(e.location).toBeUndefined();
    expect(e.address).toBe('ul. Piękna 12');
  });

  it('toleruje mikroskopijną różnicę zapisu współrzędnych (1e-7 to wciąż środek mapy)', () => {
    const result = migrateCase(
      saved({
        mapConfig,
        keyEvidence: [
          ev({
            id: 'ev-1',
            label: 'Notatka',
            location: { lat: 52.22970001, lng: 21.01220001, address: 'ul. Piękna 12' },
          }),
        ],
      })
    );
    expect(result!.case.keyEvidence[0].location).toBeUndefined();
  });

  it('zostawia nietkniętą lokalizację faktycznie różną od środka mapy', () => {
    const result = migrateCase(
      saved({
        mapConfig,
        keyEvidence: [
          ev({ id: 'ev-1', label: 'Bar', location: { lat: 52.4064, lng: 16.9252, address: 'ul. Święty Marcin 5' } }),
        ],
      })
    );
    const e = result!.case.keyEvidence[0];
    expect(e.location).toEqual({ lat: 52.4064, lng: 16.9252, address: 'ul. Święty Marcin 5' });
    expect(e.address).toBe('ul. Święty Marcin 5');
  });

  it('dokłada notatkę z poprawną odmianą liczebnika', () => {
    const centre = { lat: 52.2297, lng: 21.0122, address: 'adres' };
    const result = migrateCase(
      saved({
        mapConfig,
        keyEvidence: [
          ev({ id: 'ev-1', label: 'A', location: { ...centre } }),
          ev({ id: 'ev-2', label: 'B', location: { ...centre } }),
          ev({ id: 'ev-3', label: 'C', location: { ...centre } }),
        ],
      })
    );
    expect(result!.notes.join(' ')).toContain('3 dowody: adres bez potwierdzonych współrzędnych');
  });

  it('jest idempotentna — drugi przebieg nie zgłasza już żadnej naprawy', () => {
    const first = migrateCase(
      saved({
        mapConfig,
        keyEvidence: [
          ev({ id: 'ev-1', label: 'Notatka', location: { lat: 52.2297, lng: 21.0122, address: 'ul. Piękna 12' } }),
        ],
      })
    )!;
    const second = migrateCase(first.case)!;
    expect(second.notes).toEqual([]);
    expect(second.case.keyEvidence[0].address).toBe('ul. Piękna 12');
    expect(second.case.keyEvidence[0].location).toBeUndefined();
  });

  it('bez mapConfig nie rusza żadnych współrzędnych (nie ma z czym porównać)', () => {
    const result = migrateCase(
      saved({
        keyEvidence: [
          ev({ id: 'ev-1', label: 'Bar', location: { lat: 52.2297, lng: 21.0122, address: 'ul. Piękna 12' } }),
        ],
      })
    );
    expect(result!.case.keyEvidence[0].location).toEqual({ lat: 52.2297, lng: 21.0122, address: 'ul. Piękna 12' });
    expect(result!.notes).toEqual([]);
  });

  it('kasuje lokalizację, której współrzędnych w ogóle nie da się odczytać', () => {
    const result = migrateCase(
      saved({
        mapConfig,
        keyEvidence: [ev({ id: 'ev-1', label: 'X', location: { lat: null, lng: 'brak', address: 'ul. Długa 1' } })],
      })
    );
    const e = result!.case.keyEvidence[0];
    expect(e.location).toBeUndefined();
    expect(e.address).toBe('ul. Długa 1');
  });

  it('nie nadpisuje adresu wpisanego wprost przez autora adresem z lokalizacji', () => {
    const result = migrateCase(
      saved({
        mapConfig,
        keyEvidence: [
          ev({
            id: 'ev-1',
            label: 'X',
            address: 'ul. Autorska 7',
            location: { lat: 52.2297, lng: 21.0122, address: 'ul. Zmyślona 1' },
          }),
        ],
      })
    );
    expect(result!.case.keyEvidence[0].address).toBe('ul. Autorska 7');
  });

  it('dowód bez lokalizacji i bez adresu nie dostaje pustego pola address', () => {
    const result = migrateCase(saved({ mapConfig, keyEvidence: [ev({ id: 'ev-1', label: 'Nóż' })] }));
    expect('address' in (result!.case.keyEvidence[0] as object)).toBe(false);
    expect(result!.notes).toEqual([]);
  });
});

describe('migrateCase — odrzucanie śmieci', () => {
  it('zwraca null dla wartości, które nie są sprawą', () => {
    for (const garbage of [null, undefined, 42, 'sprawa', true, [], [{ caseTitle: 'x' }]]) {
      expect(migrateCase(garbage)).toBeNull();
    }
  });

  it('zwraca null dla obiektu bez tytułu i bez sygnatury', () => {
    expect(migrateCase({})).toBeNull();
    expect(migrateCase({ caseTitle: '   ', caseCode: '' })).toBeNull();
    expect(migrateCase({ foo: 'bar', suspects: [] })).toBeNull();
  });

  it('zwraca null, gdy suspects albo keyEvidence nie są tablicami', () => {
    expect(migrateCase(saved({ suspects: { S1: {} } }))).toBeNull();
    expect(migrateCase(saved({ keyEvidence: 'brak' }))).toBeNull();
  });

  it('przyjmuje zapis, w którym brakuje tablic — uzupełnia je pustymi', () => {
    const result = migrateCase({ caseTitle: 'Sprawa szczątkowa' });
    expect(result!.case.suspects).toEqual([]);
    expect(result!.case.keyEvidence).toEqual([]);
  });

  it('nie modyfikuje obiektu wejściowego', () => {
    const input = saved({ suspects: [{ id: 'S1', fullName: 'Jan', truthful: true }] });
    migrateCase(input);
    expect((input.suspects as Array<Record<string, unknown>>)[0].truthful).toBe(true);
    expect((input as Record<string, unknown>).id).toBeUndefined();
  });
});
