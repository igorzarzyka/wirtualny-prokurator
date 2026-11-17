import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CaseData } from '../../../src/types';
import { loadCustomCases, persistCustomCases } from '../../../src/lib/caseStorage';

const KEY = 'wp_custom_cases';
const BACKUP_PREFIX = 'wp_custom_cases_backup_';

/** Atrapa localStorage (środowisko 'node'). `failOnSet` symuluje przepełnienie i zablokowany zapis. */
function fakeStorage(failOnSet?: () => never) {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k: string) => (data.has(k) ? data.get(k)! : null),
    setItem: (k: string, v: string) => {
      if (failOnSet) failOnSet();
      data.set(k, String(v));
    },
    removeItem: (k: string) => void data.delete(k),
    clear: () => data.clear(),
    key: (i: number) => Array.from(data.keys())[i] ?? null,
    get length() {
      return data.size;
    },
  };
}

function quotaError(): never {
  throw Object.assign(new Error('The quota has been exceeded.'), { name: 'QuotaExceededError', code: 22 });
}

function savedCase(title: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    caseTitle: title,
    caseCode: 'WL/2026/000001',
    suspects: [],
    keyEvidence: [],
    ...extra,
  };
}

function backupKeys(store: { data: Map<string, string> }): string[] {
  return Array.from(store.data.keys()).filter((k) => k.startsWith(BACKUP_PREFIX));
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('loadCustomCases', () => {
  it('zwraca pustą listę bez błędu, gdy nic nie zapisano', () => {
    vi.stubGlobal('localStorage', fakeStorage());
    expect(loadCustomCases()).toEqual({ cases: [], error: null, notes: [] });
  });

  it('wczytuje zapisane sprawy i nadaje im stabilne id', () => {
    const store = fakeStorage();
    store.data.set(KEY, JSON.stringify([savedCase('Sprawa A'), savedCase('Sprawa B')]));
    vi.stubGlobal('localStorage', store);

    const { cases, error } = loadCustomCases();
    expect(error).toBeNull();
    expect(cases.map((c) => c.caseTitle)).toEqual(['Sprawa A', 'Sprawa B']);
    expect(cases[0].id).not.toBe(cases[1].id);
  });

  it('id wczytanej sprawy nie zmienia się między odczytami, gdy zapis wrócił do pamięci', () => {
    const store = fakeStorage();
    store.data.set(KEY, JSON.stringify([savedCase('Sprawa A')]));
    vi.stubGlobal('localStorage', store);

    const first = loadCustomCases().cases;
    persistCustomCases(first);
    const second = loadCustomCases().cases;
    expect(second[0].id).toBe(first[0].id);
  });

  it('JEDEN uszkodzony wpis nie kasuje całej biblioteki', () => {
    const store = fakeStorage();
    store.data.set(KEY, JSON.stringify([savedCase('Sprawa A'), null, 42, { foo: 'bar' }, savedCase('Sprawa B')]));
    vi.stubGlobal('localStorage', store);

    const { cases, error, notes } = loadCustomCases();
    expect(error).toBeNull();
    expect(cases.map((c) => c.caseTitle)).toEqual(['Sprawa A', 'Sprawa B']);
    expect(notes.join(' ')).toContain('Pominięto 3 uszkodzone zapisy.');
  });

  it('przekazuje notatki migracji z nazwą sprawy, której dotyczą', () => {
    const store = fakeStorage();
    store.data.set(
      KEY,
      JSON.stringify([
        savedCase('Sprawa z mapą', {
          mapConfig: { center: { lat: 52.2297, lng: 21.0122 }, zoom: 12 },
          keyEvidence: [
            {
              id: 'ev-1',
              label: 'Notatka',
              type: 'evidence',
              description: '',
              suspectIds: [],
              location: { lat: 52.2297, lng: 21.0122, address: 'ul. Piękna 12' },
            },
          ],
        }),
      ])
    );
    vi.stubGlobal('localStorage', store);

    const { cases, notes } = loadCustomCases();
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain('Sprawa z mapą');
    expect(notes[0]).toContain('adres bez potwierdzonych współrzędnych');
    expect(cases[0].keyEvidence[0].address).toBe('ul. Piękna 12');
  });

  it('przy nieczytelnym JSON robi kopię ratunkową PRZED zwróceniem pustej listy', () => {
    const store = fakeStorage();
    store.data.set(KEY, '[{"caseTitle":"Sprawa A"'); // obcięty zapis
    vi.stubGlobal('localStorage', store);

    const { cases, error } = loadCustomCases();
    expect(cases).toEqual([]);
    expect(error).toBeTruthy();
    const copies = backupKeys(store);
    expect(copies).toHaveLength(1);
    expect(store.data.get(copies[0])).toBe('[{"caseTitle":"Sprawa A"');
    // Oryginał zostaje nietknięty.
    expect(store.data.get(KEY)).toBe('[{"caseTitle":"Sprawa A"');
    expect(error).toContain(copies[0]);
  });

  it('traktuje zapis niebędący tablicą jak uszkodzony (też z kopią)', () => {
    const store = fakeStorage();
    store.data.set(KEY, JSON.stringify({ caseTitle: 'to nie jest lista' }));
    vi.stubGlobal('localStorage', store);

    const { cases, error } = loadCustomCases();
    expect(cases).toEqual([]);
    expect(error).toBeTruthy();
    expect(backupKeys(store)).toHaveLength(1);
  });

  it('druga kopia ratunkowa w tej samej milisekundzie NIE nadpisuje pierwszej', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1000);
    const store = fakeStorage();
    store.data.set(KEY, 'pierwsza uszkodzona treść');
    vi.stubGlobal('localStorage', store);
    loadCustomCases();

    store.data.set(KEY, 'druga uszkodzona treść');
    loadCustomCases();

    const copies = backupKeys(store).sort();
    expect(copies).toHaveLength(2);
    expect(copies.map((k) => store.data.get(k)).sort()).toEqual([
      'druga uszkodzona treść',
      'pierwsza uszkodzona treść',
    ]);
  });

  it('zgłasza błąd zamiast rzucać, gdy pamięć lokalna jest niedostępna', () => {
    vi.stubGlobal('localStorage', undefined);
    const { cases, error } = loadCustomCases();
    expect(cases).toEqual([]);
    expect(error).toBeTruthy();
  });
});

describe('persistCustomCases', () => {
  it('zapisuje sprawy pod niezmienionym kluczem', () => {
    const store = fakeStorage();
    vi.stubGlobal('localStorage', store);

    const result = persistCustomCases([savedCase('Sprawa A') as unknown as CaseData]);
    expect(result).toEqual({ ok: true });
    expect(JSON.parse(store.data.get(KEY)!)[0].caseTitle).toBe('Sprawa A');
  });

  it('ZWRACA niepowodzenie przy przepełnionej pamięci zamiast je przemilczeć', () => {
    vi.stubGlobal('localStorage', fakeStorage(quotaError));
    const result = persistCustomCases([savedCase('Sprawa A') as unknown as CaseData]);
    expect(result.ok).toBe(false);
    if (result.ok === false) expect(result.message.length).toBeGreaterThan(0);
  });

  it('zwraca niepowodzenie przy dowolnym innym błędzie zapisu', () => {
    vi.stubGlobal(
      'localStorage',
      fakeStorage(() => {
        throw new Error('zapis zablokowany przez ustawienia przeglądarki');
      })
    );
    const result = persistCustomCases([savedCase('Sprawa A') as unknown as CaseData]);
    expect(result.ok).toBe(false);
  });

  it('nie dotyka poprzedniego zapisu, gdy danych nie da się zserializować', () => {
    const store = fakeStorage();
    store.data.set(KEY, JSON.stringify([savedCase('Sprawa poprzednia')]));
    vi.stubGlobal('localStorage', store);

    const cyclic = savedCase('Sprawa cykliczna') as unknown as CaseData & { self?: unknown };
    cyclic.self = cyclic;
    const result = persistCustomCases([cyclic]);

    expect(result.ok).toBe(false);
    expect(JSON.parse(store.data.get(KEY)!)[0].caseTitle).toBe('Sprawa poprzednia');
  });

  it('zwraca niepowodzenie, gdy pamięć lokalna jest niedostępna', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(persistCustomCases([]).ok).toBe(false);
  });
});
