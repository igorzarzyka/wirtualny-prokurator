/** Odmiana rzeczowników po liczebnikach. */

/** Formy: 'one' („1 miejsce”), 'few' („3 miejsca”), 'many' („5 miejsc”). */
export type PluralForm = 'one' | 'few' | 'many';

/**
 * Forma dla liczby. 12–14 (także 112, 213…) wymagają dopełniacza, a 'one' dotyczy tylko liczby 1. Decyduje
 * wartość bezwzględna; ułamki, NaN i Infinity dostają 'many'.
 */
export function plForm(n: number): PluralForm {
  if (!Number.isInteger(n)) return 'many';
  const abs = Math.abs(n);
  if (abs === 1) return 'one';
  const last = abs % 10;
  const lastTwo = abs % 100;
  if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) return 'few';
  return 'many';
}

/** Sam rzeczownik w formie dla `n`. */
export function pluralize(n: number, one: string, few: string, many: string): string {
  const form = plForm(n);
  if (form === 'one') return one;
  if (form === 'few') return few;
  return many;
}

/** Liczba z rzeczownikiem („3 dowody”, „0 dowodów”). Liczba zostaje taka, jaką podano. */
export function countLabel(n: number, one: string, few: string, many: string): string {
  return `${n} ${pluralize(n, one, few, many)}`;
}
