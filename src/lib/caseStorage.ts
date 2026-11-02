/**
 * Odczyt i zapis biblioteki spraw w localStorage. Naprawę danych robi `caseMigrations`; tutaj jest obsługa
 * błędów: uszkodzony wpis odpada sam, nieczytelna całość trafia najpierw do kopii zapasowej, a błąd zapisu
 * wraca do wołającego. Każdy dostęp do pamięci jest w try/catch.
 */

import type { CaseData } from '../types';
import { migrateCase } from './caseMigrations';
import { countLabel } from './plural';

/** Klucz biblioteki — nie zmieniać, są pod nim starsze zapisy. */
const STORAGE_KEY = 'wp_custom_cases';

/** Prefiks kopii zapasowej. */
const BACKUP_PREFIX = 'wp_custom_cases_backup_';

export interface LoadResult {
  cases: CaseData[];
  /** Komunikat o błędzie odczytu; `null`, gdy odczyt się udał. */
  error: string | null;
  /** Zmiany z migracji — do pokazania użytkownikowi. */
  notes: string[];
}

/** Wynik zapisu. `message?: undefined` w wariancie udanym, bo bez `strictNullChecks` unia nie zawęża się po `ok`. */
export type PersistResult = { ok: true; message?: undefined } | { ok: false; message: string };

/** Dostęp do pamięci albo `null` (samo odczytanie właściwości może rzucić). */
function storage(): Storage | null {
  try {
    const s = (globalThis as unknown as { localStorage?: Storage }).localStorage;
    return s ?? null;
  } catch {
    return null;
  }
}

function describeError(e: unknown): string {
  if (e && typeof e === 'object' && typeof (e as any).message === 'string') return (e as any).message;
  return String(e);
}

/**
 * Zapisuje nieczytelną zawartość pod kluczem zapasowym i zwraca jego nazwę. Sufiks zapobiega nadpisaniu
 * wcześniejszej kopii.
 */
function backupRawContent(raw: string): string | null {
  const store = storage();
  if (!store) return null;
  const stamp = Date.now();
  for (let attempt = 0; attempt < 100; attempt++) {
    const key = attempt === 0 ? `${BACKUP_PREFIX}${stamp}` : `${BACKUP_PREFIX}${stamp}-${attempt}`;
    try {
      if (store.getItem(key) !== null) continue;
      store.setItem(key, raw);
      return key;
    } catch {
      // Brak miejsca — kopii nie będzie, ale oryginał zostaje.
      return null;
    }
  }
  return null;
}

/** Komunikat o nieudanym odczycie, z informacją o kopii. */
function corruptedMessage(backupKey: string | null): string {
  const where = backupKey
    ? `Kopia poprzedniej zawartości leży w pamięci przeglądarki pod kluczem „${backupKey}".`
    : 'Nie udało się zrobić kopii zapasowej, ale oryginalny wpis NIE został skasowany.';
  return `Zapis własnych spraw jest uszkodzony i nie dało się go odczytać. ${where}`;
}

/** Wczytuje bibliotekę spraw. Nie rzuca: błąd wraca jako `error`, częściowe odzyskanie jako `cases` i `notes`. */
export function loadCustomCases(): LoadResult {
  const notes: string[] = [];
  const store = storage();
  if (!store) {
    return { cases: [], error: 'Pamięć lokalna przeglądarki jest niedostępna (tryb prywatny lub zablokowane pliki cookie). Sprawy nie zostaną wczytane ani zapisane.', notes };
  }

  let raw: string | null = null;
  try {
    raw = store.getItem(STORAGE_KEY);
  } catch (e) {
    return { cases: [], error: `Nie udało się odczytać zapisanych spraw (${describeError(e)}).`, notes };
  }
  if (raw === null || raw === '') return { cases: [], error: null, notes };

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // Nieczytelną całość najpierw kopiujemy, potem zwracamy pustą listę.
    return { cases: [], error: corruptedMessage(backupRawContent(raw)), notes };
  }
  if (!Array.isArray(parsed)) {
    return { cases: [], error: corruptedMessage(backupRawContent(raw)), notes };
  }

  const cases: CaseData[] = [];
  let dropped = 0;
  for (const entry of parsed) {
    // try/catch dla każdego wpisu osobno.
    try {
      const migrated = migrateCase(entry);
      if (!migrated) {
        dropped += 1;
        continue;
      }
      cases.push(migrated.case);
      for (const note of migrated.notes) notes.push(`${caseLabel(migrated.case)}: ${note}`);
    } catch {
      dropped += 1;
    }
  }

  if (dropped > 0) {
    notes.push(`Pominięto ${countLabel(dropped, 'uszkodzony zapis', 'uszkodzone zapisy', 'uszkodzonych zapisów')}.`);
  }
  return { cases, error: null, notes };
}

/** Nazwa sprawy do komunikatów — tytuł albo sygnatura. */
function caseLabel(c: CaseData): string {
  if (typeof c.caseTitle === 'string' && c.caseTitle.trim() !== '') return c.caseTitle.trim();
  if (typeof c.caseCode === 'string' && c.caseCode.trim() !== '') return c.caseCode.trim();
  return 'Sprawa bez tytułu';
}

/** Rozpoznaje przepełnienie pamięci (przeglądarki zgłaszają je różnie, Firefox samym kodem). */
function isQuotaError(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const name = (e as any).name;
  const code = (e as any).code;
  return (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    code === 22 ||
    code === 1014
  );
}

/** Zapisuje bibliotekę spraw. Błąd zapisu wraca do wołającego. */
export function persistCustomCases(cases: CaseData[]): PersistResult {
  let payload: string;
  try {
    payload = JSON.stringify(cases ?? []);
  } catch (e) {
    // Dane nie do zserializowania — nie ruszamy zapisu.
    return { ok: false, message: `Nie udało się przygotować spraw do zapisu (${describeError(e)}). Poprzedni zapis pozostał nietknięty.` };
  }

  const store = storage();
  if (!store) {
    return { ok: false, message: 'Pamięć lokalna przeglądarki jest niedostępna (tryb prywatny lub zablokowane pliki cookie). Zmiany nie zostały zapisane.' };
  }

  try {
    store.setItem(STORAGE_KEY, payload);
    return { ok: true };
  } catch (e) {
    if (isQuotaError(e)) {
      return { ok: false, message: 'Brak miejsca w pamięci przeglądarki — zmiany NIE zostały zapisane. Usuń niepotrzebne sprawy i spróbuj ponownie.' };
    }
    return { ok: false, message: `Nie udało się zapisać spraw (${describeError(e)}). Zmiany NIE zostały utrwalone.` };
  }
}
