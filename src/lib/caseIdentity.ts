/** Tożsamość sprawy: stabilny identyfikator wewnętrzny (klucz zapisu, klucz Reacta) oraz
 *  propozycja kodu widocznego dla użytkownika. Wydzielone z CaseEditor.tsx, gdzie `caseCode`
 *  powstawał RAZ, w zasięgu modułu (`CASE_TEMPLATE`), czyli raz na załadowanie strony —
 *  dwie sprawy założone bez przeładowania dostawały ten sam kod, a ponieważ kod był kluczem
 *  w localStorage, druga sprawa po cichu nadpisywała pierwszą. Stąd rozdział ról: kluczem
 *  zapisu jest `newCaseId()` (niewidoczny, nigdy się nie powtarza), a `caseCode` schodzi do
 *  roli etykiety dla prokuratora. Obie funkcje wołamy przy OTWARCIU edytora — w tym module
 *  nic nie wykonuje się w czasie importu, żeby nie wrócić do tej samej pułapki. */

const CODE_PREFIX = 'WL';

/** Ile razy próbujemy wylosować wolny kod, zanim przejdziemy na sufiks rozróżniający.
 *  Pętla musi być ograniczona: przy dużej liczbie zajętych kodów losowanie potrafi się
 *  zapętlić na długo, a edytor czeka na wynik synchronicznie. */
const MAX_CODE_ATTEMPTS = 50;

/** Licznik awaryjnego generatora id. Dwa wywołania w tej samej milisekundzie mają identyczne
 *  `Date.now()`, więc sam czas nie wystarcza do rozróżnienia — licznik gwarantuje unikalność
 *  w obrębie procesu, a `Math.random()` zmniejsza ryzyko kolizji między kartami przeglądarki. */
let fallbackCounter = 0;

/** Dostęp do `crypto` przez `unknown`, bo `randomUUID` bywa nieobecne mimo istnienia obiektu:
 *  przeglądarki wystawiają je tylko w bezpiecznym kontekście (https / localhost), więc appka
 *  serwowana po http z adresu w LAN ma `crypto`, ale bez `randomUUID`. */
function cryptoRef(): { randomUUID?: () => string } | undefined {
  if (typeof globalThis === 'undefined') return undefined;
  return (globalThis as unknown as { crypto?: { randomUUID?: () => string } }).crypto;
}

/** Losowe sześć cyfr z wiodącymi zerami — kod ma być stałej szerokości, żeby lista spraw
 *  nie „skakała” wizualnie. */
function randomSixDigits(): string {
  return String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0');
}

/** Stabilny, wewnętrzny identyfikator sprawy — klucz zapisu i klucz Reacta. */
export function newCaseId(): string {
  const c = cryptoRef();
  if (c && typeof c.randomUUID === 'function') {
    try {
      return c.randomUUID();
    } catch {
      // Nieudane UUID nie może wywrócić zakładania sprawy — schodzimy niżej, na wariant awaryjny.
    }
  }
  fallbackCounter += 1;
  const noise = Math.random().toString(36).slice(2, 10);
  return `case-${Date.now().toString(36)}-${fallbackCounter.toString(36)}-${noise}`;
}

/** Proponuje NIEUŻYWANY kod widoczny w formacie WL/RRRR/NNNNNN.
 *  Kolizja kodu nie kasuje już żadnych danych (od tego jest `newCaseId`), ale dwie sprawy
 *  o tym samym numerze są dla użytkownika nie do rozróżnienia — dlatego funkcja ZAWSZE
 *  zwraca coś unikalnego: po wyczerpaniu losowań dokleja sufiks rozróżniający. Pętla sufiksu
 *  kończy się zawsze, bo `existingCodes` jest skończone, a każdy obrót daje inny łańcuch. */
export function suggestCaseCode(existingCodes: string[]): string {
  const taken = new Set(existingCodes ?? []);
  const year = new Date().getFullYear();
  const prefix = `${CODE_PREFIX}/${year}/`;

  for (let i = 0; i < MAX_CODE_ATTEMPTS; i++) {
    const candidate = `${prefix}${randomSixDigits()}`;
    if (!taken.has(candidate)) return candidate;
  }

  const base = `${prefix}${randomSixDigits()}`;
  let suffix = 1;
  let candidate = `${base}-${suffix}`;
  while (taken.has(candidate)) {
    suffix += 1;
    candidate = `${base}-${suffix}`;
  }
  return candidate;
}
