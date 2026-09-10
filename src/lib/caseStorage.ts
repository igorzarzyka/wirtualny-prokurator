/** Odczyt i zapis biblioteki spraw użytkownika w pamięci przeglądarki. Cienka warstwa nad
 *  localStorage — całą naprawę danych robi `caseMigrations`, tutaj jest wyłącznie obsługa
 *  awarii I/O. Powstała, bo poprzednia wersja (w App.tsx) miała trzy ciche tryby utraty pracy:
 *
 *  1. `catch { return [] }` wokół CAŁEGO odczytu: jeden uszkodzony wpis (albo obcięty JSON)
 *     kasował użytkownikowi całą listę spraw, a aplikacja wyglądała, jakby nigdy nic nie było
 *     zapisane. Tutaj uszkodzony wpis wypada sam, a niedająca się sparsować całość jest
 *     najpierw KOPIOWANA do klucza zapasowego — dopiero potem zwracamy pustą listę.
 *  2. `console.warn` przy przepełnionym quota: zapis się nie udawał, a interfejs meldował
 *     sukces. Tutaj niepowodzenie wraca do wołającego jako wynik, nie ląduje w konsoli.
 *  3. Sam dostęp do `localStorage` potrafi RZUCIĆ (tryb prywatny, zablokowane pliki cookie,
 *     iframe z ograniczeniami) — i to już przy odczycie właściwości, nie przy wywołaniu
 *     metody. Dlatego każde dotknięcie pamięci jest w osobnym try/catch.
 */

import type { CaseData } from '../types';
import { migrateCase } from './caseMigrations';
import { countLabel } from './plural';

/** Klucz biblioteki. NIE zmieniać — pod nim leżą sprawy zapisane przez wcześniejsze wersje. */
const STORAGE_KEY = 'wp_custom_cases';

/** Prefiks kopii ratunkowej zrobionej przed odrzuceniem nieczytelnej zawartości. */
const BACKUP_PREFIX = 'wp_custom_cases_backup_';

export interface LoadResult {
  cases: CaseData[];
  /** Komunikat o awarii odczytu — `null` gdy odczyt się udał (także gdy nic nie było zapisane). */
  error: string | null;
  /** Co migracja zmieniła w danych; do pokazania użytkownikowi, nie do logu. */
  notes: string[];
}

/** Wynik zapisu. Wariant udany deklaruje `message?: undefined` celowo: projekt kompiluje się
 *  bez `strictNullChecks`, a w tym trybie TypeScript nie zawęża unii po dyskryminatorze
 *  logicznym, więc `if (!r.ok) r.message` byłoby błędem kompilacji u każdego wołającego. */
export type PersistResult = { ok: true; message?: undefined } | { ok: false; message: string };

/** Uchwyt do pamięci albo `null`. Samo sięgnięcie po właściwość bywa wyjątkiem, stąd try. */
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

/** Zapisuje surową, nieczytelną zawartość pod kluczem zapasowym i zwraca jego nazwę.
 *  Sufiks rozstrzyga kolizję w tej samej milisekundzie — kopia ratunkowa nie może nadpisać
 *  wcześniejszej kopii ratunkowej, bo to byłaby dokładnie ta strata, której unikamy. */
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
      // Brak miejsca albo zablokowany zapis — kopii nie będzie, ale oryginał zostaje nietknięty
      // (nic tu nie kasujemy), więc użytkownik wciąż może odzyskać dane ręcznie.
      return null;
    }
  }
  return null;
}

/** Komunikat o nieudanym odczycie/parsowaniu — zawsze mówi, gdzie leży kopia, albo że jej nie ma. */
function corruptedMessage(backupKey: string | null): string {
  const where = backupKey
    ? `Kopia poprzedniej zawartości leży w pamięci przeglądarki pod kluczem „${backupKey}".`
    : 'Nie udało się zrobić kopii zapasowej, ale oryginalny wpis NIE został skasowany.';
  return `Zapis własnych spraw jest uszkodzony i nie dało się go odczytać. ${where}`;
}

/** Wczytuje bibliotekę spraw. Nigdy nie rzuca: awaria wraca jako `error`, a częściowe
 *  odzyskanie danych (część wpisów uszkodzona) jako lista `cases` + `notes`. */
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
    // Uszkodzonej całości nie da się naprawić po kawałku, ale nie wolno jej też po cichu
    // zgubić — najpierw kopia, dopiero potem pusta lista.
    return { cases: [], error: corruptedMessage(backupRawContent(raw)), notes };
  }
  if (!Array.isArray(parsed)) {
    return { cases: [], error: corruptedMessage(backupRawContent(raw)), notes };
  }

  const cases: CaseData[] = [];
  let dropped = 0;
  for (const entry of parsed) {
    // try/catch wokół KAŻDEGO wpisu osobno: nieoczekiwany kształt jednej sprawy nie może
    // zabrać ze sobą pozostałych — to była przyczyna znikania całej biblioteki.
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

/** Etykieta sprawy do komunikatów — tytuł, a gdy go brak, sygnatura. */
function caseLabel(c: CaseData): string {
  if (typeof c.caseTitle === 'string' && c.caseTitle.trim() !== '') return c.caseTitle.trim();
  if (typeof c.caseCode === 'string' && c.caseCode.trim() !== '') return c.caseCode.trim();
  return 'Sprawa bez tytułu';
}

/** Rozpoznaje przepełnienie pamięci. Przeglądarki nazywają ten sam błąd na cztery sposoby,
 *  a Firefox oddaje wyłącznie kod liczbowy — sprawdzanie samej nazwy przepuszczałoby awarię
 *  jako „nieznany błąd" i użytkownik nie wiedziałby, że wystarczy zwolnić miejsce. */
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

/** Zapisuje bibliotekę spraw. Niepowodzenie WRACA do wołającego — interfejs nie ma prawa
 *  zameldować „zapisano", kiedy przeglądarka odmówiła. */
export function persistCustomCases(cases: CaseData[]): PersistResult {
  let payload: string;
  try {
    payload = JSON.stringify(cases ?? []);
  } catch (e) {
    // Cykl w danych albo wartość nie do zserializowania — pamięci nawet nie dotykamy,
    // żeby nie podmienić poprawnego zapisu na połowiczny.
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
