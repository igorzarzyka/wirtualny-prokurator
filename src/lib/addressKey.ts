/**
 * Klucz adresu: ulica i numer budynku, bez skrótu („ul.”, „al.”) i miasta. Wspólny dla raportu i mapy. Bez
 * numeru — `null`. Ulicą jest ostatni człon przed numerem; kod pocztowy pomijamy.
 */
export function addressKey(address: string | undefined): string | null {
  const text = (address ?? '').toLowerCase().replace(/\b\d{2}-\d{3}\b/g, ' ');
  const number = /\d+[a-z]?(?:\/\d+[a-z]?)?/.exec(text);
  if (!number) return null;
  const segment = text.slice(0, number.index).split(',').map((s) => s.trim()).filter(Boolean).pop() ?? '';
  const street = segment
    .replace(/[^a-ząćęłńóśźż\s.]/g, ' ')
    .replace(/^(?:ul|ulica|al|aleja|aleje|pl|plac|os|osiedle)\.?\s+/, '')
    .replace(/\./g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return street ? `${street} ${number[0]}` : null;
}

/**
 * Czy dwa adresy mogą być tym samym miejscem: ten sam klucz albo brak któregoś klucza. Różne numery to różne
 * miejsca.
 */
export function addressesCompatible(a: string | null | undefined, b: string | null | undefined): boolean {
  return !a || !b || a === b;
}
