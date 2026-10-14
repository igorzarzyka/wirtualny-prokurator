import { afterEach, describe, expect, it, vi } from 'vitest';
import { newCaseId, suggestCaseCode } from './caseIdentity';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const CODE_SHAPE = /^WL\/\d{4}\/\d{6}/;

/** Duża lista prawdopodobnych kodów — imituje bazę spraw, w której losowanie ma szansę trafić
 *  w zajęty numer. */
function blocklist(year: number, count: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    out.push(`WL/${year}/${String(i).padStart(6, '0')}`);
    out.push(`WL/${year - 1}/${String(i).padStart(6, '0')}`);
  }
  return out;
}

describe('newCaseId', () => {
  it('zwraca niepusty string', () => {
    const id = newCaseId();
    expect(typeof id).toBe('string');
    expect(id.length).toBeGreaterThan(0);
  });

  it('nie powtarza identyfikatora w wielu wywołaniach', () => {
    const ids = new Set<string>();
    for (let i = 0; i < 5000; i++) ids.add(newCaseId());
    expect(ids.size).toBe(5000);
  });

  it('generuje unikalne id także bez crypto.randomUUID', () => {
    vi.stubGlobal('crypto', undefined);
    const ids = new Set<string>();
    for (let i = 0; i < 5000; i++) {
      const id = newCaseId();
      expect(id.length).toBeGreaterThan(0);
      ids.add(id);
    }
    expect(ids.size).toBe(5000);
  });

  it('generuje unikalne id, gdy crypto.randomUUID istnieje, ale rzuca', () => {
    vi.stubGlobal('crypto', {
      randomUUID: () => {
        throw new Error('niedostępne w niebezpiecznym kontekście');
      },
    });
    const first = newCaseId();
    const second = newCaseId();
    expect(first.length).toBeGreaterThan(0);
    expect(second).not.toBe(first);
  });
});

describe('suggestCaseCode', () => {
  it('zwraca kod w formacie WL/RRRR/NNNNNN dla pustej listy', () => {
    const code = suggestCaseCode([]);
    expect(code).toMatch(CODE_SHAPE);
    expect(code.startsWith(`WL/${new Date().getFullYear()}/`)).toBe(true);
  });

  // 200 losowań przy 20 000 zajętych kodów to celowo duży wsad — i jedyny test w projekcie,
  // który przy pełnym zrównolegleniu potrafił przekroczyć domyślny limit 5 s. Limit podany
  // wprost zdejmuje zależność wyniku od obciążenia maszyny; asercje zostają bez zmian.
  it(
    'nigdy nie zwraca kodu obecnego na liście zajętych',
    () => {
      const year = new Date().getFullYear();
      const codes = blocklist(year, 20000);
      const taken = new Set(codes);
      for (let i = 0; i < 200; i++) {
        const code = suggestCaseCode(codes);
        expect(taken.has(code)).toBe(false);
        expect(code).toMatch(CODE_SHAPE);
      }
    },
    20000
  );

  it('zwraca unikat nawet gdy losowanie zawsze trafia w zajęty kod', () => {
    // Zamrożone Math.random = każdy kandydat identyczny; wynik musi się rozejść sufiksem,
    // bo bez tego funkcja oddałaby kod już zajęty.
    vi.spyOn(Math, 'random').mockReturnValue(0.42);
    const first = suggestCaseCode([]);
    const second = suggestCaseCode([first]);
    const third = suggestCaseCode([first, second]);
    expect(second).not.toBe(first);
    expect(third).not.toBe(first);
    expect(third).not.toBe(second);
    expect(second).toMatch(CODE_SHAPE);
    expect(third).toMatch(CODE_SHAPE);
  });

  it('kolejne sprawy zakładane bez przeładowania strony dostają różne kody', () => {
    const used: string[] = [];
    for (let i = 0; i < 50; i++) {
      const code = suggestCaseCode(used);
      expect(used).not.toContain(code);
      used.push(code);
    }
    expect(new Set(used).size).toBe(50);
  });
});
