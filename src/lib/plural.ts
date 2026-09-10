/** Odmiana polskich rzeczowników przez liczebniki (bez zależności od Reacta/DOM/Intl).
 *  Aplikacja w kilkunastu miejscach doklejała na sztywno dopełniacz mnogi ("{n} dowodów",
 *  "{n} miejsc"), co jest poprawne tylko dla części liczb — przy 1 i przy 2–4 wychodziły
 *  potworki typu "1 miejsc" / "3 dowodów". Ten moduł jest jedynym źródłem prawdy o formie. */

/** Trzy formy gramatyczne polskiego rzeczownika po liczebniku:
 *  'one' = mianownik lp. ("1 miejsce"), 'few' = mianownik lm. ("3 miejsca"),
 *  'many' = dopełniacz lm. ("5 miejsc"). */
export type PluralForm = 'one' | 'few' | 'many';

/** Wybiera formę gramatyczną dla liczby.
 *
 *  Pułapka, przez którą naiwne `n % 10 >= 2 && n % 10 <= 4` daje zły wynik: nastolatki.
 *  12/13/14 kończą się cyfrą 2/3/4, ale wymagają dopełniacza ("12 dowodów", nie "12 dowody"),
 *  i dotyczy to każdej setki — 112, 213, 1014 też. Dlatego oprócz `n % 10` sprawdzamy
 *  `n % 100`, żeby wyciąć końcówki 12–14.
 *
 *  Druga pułapka: forma 'one' należy się WYŁĄCZNIE liczbie 1, nie każdemu `n % 10 === 1` —
 *  21 to "21 dowodów" (dopełniacz), a nie "21 dowód".
 *
 *  Znak i ułamki: o formie decyduje wartość bezwzględna (−3 odmienia się jak 3), a liczby
 *  niecałkowite (oraz NaN/Infinity, które też nie są całkowite) dostają 'many' — po ułamku
 *  polszczyzna wymaga dopełniacza ("2,5 dowodu"/"0,5 miejsca"), więc to bezpieczny domyślny
 *  wybór zamiast losowej formy z reszty dzielenia. */
export function plForm(n: number): PluralForm {
  if (!Number.isInteger(n)) return 'many';
  const abs = Math.abs(n);
  if (abs === 1) return 'one';
  const last = abs % 10;
  const lastTwo = abs % 100;
  if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) return 'few';
  return 'many';
}

/** Zwraca SAM rzeczownik w formie pasującej do `n` (bez liczby) — do miejsc, gdzie liczba
 *  jest renderowana osobno, np. w innym elemencie/kolorze niż tekst. */
export function pluralize(n: number, one: string, few: string, many: string): string {
  const form = plForm(n);
  if (form === 'one') return one;
  if (form === 'few') return few;
  return many;
}

/** Zwraca gotową etykietę "liczba + rzeczownik" ("3 dowody", "0 dowodów", "1 miejsce").
 *  Liczba trafia do wyniku dokładnie taka, jaką podano — forma zależy od wartości
 *  bezwzględnej, ale minus czy ułamek nie znika z tekstu. */
export function countLabel(n: number, one: string, few: string, many: string): string {
  return `${n} ${pluralize(n, one, few, many)}`;
}
