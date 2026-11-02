/**
 * Tożsamość sprawy: stałe id (klucz zapisu i Reacta) oraz widoczny kod. Funkcje wołamy przy otwarciu edytora,
 * nie przy imporcie modułu.
 */

const CODE_PREFIX = 'WL';

/** Ile razy losujemy wolny kod przed dodaniem sufiksu. */
const MAX_CODE_ATTEMPTS = 50;

/** Licznik awaryjnego generatora id (dwa wywołania w tej samej milisekundzie). */
let fallbackCounter = 0;

/** `randomUUID` jest dostępne tylko w bezpiecznym kontekście (https, localhost). */
function cryptoRef(): { randomUUID?: () => string } | undefined {
  if (typeof globalThis === 'undefined') return undefined;
  return (globalThis as unknown as { crypto?: { randomUUID?: () => string } }).crypto;
}

/** Sześć cyfr z zerami wiodącymi. */
function randomSixDigits(): string {
  return String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0');
}

/** Stałe id sprawy — klucz zapisu i Reacta. */
export function newCaseId(): string {
  const c = cryptoRef();
  if (c && typeof c.randomUUID === 'function') {
    try {
      return c.randomUUID();
    } catch {
      // Błąd UUID — przechodzimy na wariant awaryjny.
    }
  }
  fallbackCounter += 1;
  const noise = Math.random().toString(36).slice(2, 10);
  return `case-${Date.now().toString(36)}-${fallbackCounter.toString(36)}-${noise}`;
}

/** Proponuje wolny kod WL/RRRR/NNNNNN. Po wyczerpaniu losowań dokleja sufiks, więc wynik jest zawsze unikalny. */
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
