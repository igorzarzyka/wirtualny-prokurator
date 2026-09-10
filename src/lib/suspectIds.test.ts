import { describe, expect, it } from 'vitest';
import type { CharacterBrief } from '../types';
import { resolveSuspectRef, resolveSuspectRefs } from './suspectIds';

function brief(id: CharacterBrief['id'], fullName: string): CharacterBrief {
  return { id, fullName, role: 'świadek', color: 'slate', gender: 'M', publicProfile: '' };
}

/** Sprawa trzyosobowa — S4 celowo NIE istnieje, żeby dało się zamknąć regułę
 *  "zwracamy tylko id realnie obecne na liście". */
const SUSPECTS: CharacterBrief[] = [
  brief('S1', 'Jan Kowalski'),
  brief('S2', 'Anna Nowak'),
  brief('S3', 'Piotr Wiśniewski'),
];

describe('resolveSuspectRef — brudne id od LLM-a', () => {
  it('rozpoznaje czyste id bez naginania (coerced:false)', () => {
    expect(resolveSuspectRef('S1', SUSPECTS)).toEqual({ id: 'S1', coerced: false, reason: 'exact' });
  });

  it('rozpoznaje "S1 — Jan Kowalski" jako S1', () => {
    const res = resolveSuspectRef('S1 — Jan Kowalski', SUSPECTS);
    expect(res.id).toBe('S1');
    expect(res.coerced).toBe(true);
    expect(res.reason).toBe('id_prefix');
  });

  it('rozpoznaje id pisane małą literą', () => {
    expect(resolveSuspectRef('s1', SUSPECTS).id).toBe('S1');
    expect(resolveSuspectRef('s1', SUSPECTS).coerced).toBe(true);
  });

  it('rozpoznaje id w otoczce białych znaków', () => {
    expect(resolveSuspectRef('  S1  ', SUSPECTS).id).toBe('S1');
  });

  it('rozpoznaje id z interpunkcją doklejoną bez spacji', () => {
    expect(resolveSuspectRef('s1:', SUSPECTS).id).toBe('S1');
    expect(resolveSuspectRef('S1—Jan Kowalski', SUSPECTS).id).toBe('S1');
  });

  it('rozpoznaje id ukryte w środku zdania', () => {
    const res = resolveSuspectRef('podejrzany S2 (Anna)', SUSPECTS);
    expect(res.id).toBe('S2');
    expect(res.reason).toBe('id_token');
  });
});

describe('resolveSuspectRef — opakowania', () => {
  it('rozpakowuje tablicę do pierwszego elementu', () => {
    expect(resolveSuspectRef(['S1'], SUSPECTS).id).toBe('S1');
    expect(resolveSuspectRef(['S1'], SUSPECTS).coerced).toBe(true);
  });

  it('rozpakowuje obiekt po polu id oraz suspectId', () => {
    expect(resolveSuspectRef({ id: 'S1' }, SUSPECTS).id).toBe('S1');
    expect(resolveSuspectRef({ suspectId: 'S2' }, SUSPECTS).id).toBe('S2');
  });

  it('rozpakowuje zagnieżdżone opakowanie [{id}]', () => {
    expect(resolveSuspectRef([{ id: 'S3' }], SUSPECTS).id).toBe('S3');
  });
});

describe('resolveSuspectRef — dopasowanie po nazwisku i imieniu', () => {
  it('rozpoznaje pełne imię i nazwisko', () => {
    const res = resolveSuspectRef('Jan Kowalski', SUSPECTS);
    expect(res.id).toBe('S1');
    expect(res.reason).toBe('full_name');
  });

  it('rozpoznaje samo nazwisko, gdy jest jednoznaczne', () => {
    const res = resolveSuspectRef('Kowalski', SUSPECTS);
    expect(res.id).toBe('S1');
    expect(res.reason).toBe('surname');
  });

  it('rozpoznaje samo imię, gdy jest jednoznaczne', () => {
    const res = resolveSuspectRef('Anna', SUSPECTS);
    expect(res.id).toBe('S2');
    expect(res.reason).toBe('first_name');
  });

  it('ignoruje polskie znaki diakrytyczne w nazwisku', () => {
    expect(resolveSuspectRef('wisniewski', SUSPECTS).id).toBe('S3');
    expect(resolveSuspectRef('WIŚNIEWSKI', SUSPECTS).id).toBe('S3');
  });
});

describe('resolveSuspectRef — nigdy nie zgaduje', () => {
  const BRACIA: CharacterBrief[] = [brief('S1', 'Jan Nowak'), brief('S2', 'Anna Nowak')];

  it('przy dwóch podejrzanych o tym samym nazwisku zwraca null z powodem ambiguous_surname', () => {
    expect(resolveSuspectRef('Nowak', BRACIA)).toEqual({
      id: null,
      coerced: true,
      reason: 'ambiguous_surname',
    });
  });

  it('pełne imię i nazwisko rozstrzyga to, czego samo nazwisko nie rozstrzyga', () => {
    expect(resolveSuspectRef('Anna Nowak', BRACIA).id).toBe('S2');
  });

  it('przy dwóch podejrzanych o tym samym imieniu zwraca ambiguous_first_name', () => {
    const imiennicy: CharacterBrief[] = [brief('S1', 'Jan Kowalski'), brief('S2', 'Jan Nowak')];
    expect(resolveSuspectRef('Jan', imiennicy)).toEqual({
      id: null,
      coerced: true,
      reason: 'ambiguous_first_name',
    });
  });

  it('nie zwraca id spoza listy podejrzanych (halucynacja S4)', () => {
    expect(resolveSuspectRef('S4', SUSPECTS).id).toBeNull();
    expect(resolveSuspectRef('S4 — Marek Zieliński', SUSPECTS).id).toBeNull();
  });

  it('śmieci dają null z coerced:true i powodem unmatched', () => {
    expect(resolveSuspectRef('asdf qwerty', SUSPECTS)).toEqual({
      id: null,
      coerced: true,
      reason: 'unmatched',
    });
    expect(resolveSuspectRef({ foo: 1 }, SUSPECTS).reason).toBe('unmatched');
  });
});

describe('resolveSuspectRef — jawny brak wskazania', () => {
  it('"brak" to świadoma odpowiedź, nie naginanie (coerced:false)', () => {
    expect(resolveSuspectRef('brak', SUSPECTS)).toEqual({
      id: null,
      coerced: false,
      reason: 'explicit_null',
    });
  });

  it('traktuje pozostałe sentinele tak samo', () => {
    for (const raw of ['', '   ', 'null', 'NONE', '-', 'Nieustalony', null, undefined, []]) {
      expect(resolveSuspectRef(raw, SUSPECTS)).toEqual({
        id: null,
        coerced: false,
        reason: 'explicit_null',
      });
    }
  });

  it('{id:null} to też jawny brak wskazania', () => {
    expect(resolveSuspectRef({ id: null }, SUSPECTS).reason).toBe('explicit_null');
  });
});

describe('resolveSuspectRefs', () => {
  it('rozwiązuje listę, odrzuca nierozpoznane i usuwa duplikaty zachowując kolejność', () => {
    expect(resolveSuspectRefs(['S2', 's1 — Jan Kowalski', 'Kowalski', 'kompletne śmieci'], SUSPECTS)).toEqual([
      'S2',
      'S1',
    ]);
  });

  it('przyjmuje pojedynczą wartość zamiast tablicy', () => {
    expect(resolveSuspectRefs('Jan Kowalski', SUSPECTS)).toEqual(['S1']);
  });

  it('zwraca pustą listę dla braku wskazań', () => {
    expect(resolveSuspectRefs([], SUSPECTS)).toEqual([]);
    expect(resolveSuspectRefs(['brak', 'S9'], SUSPECTS)).toEqual([]);
  });
});
