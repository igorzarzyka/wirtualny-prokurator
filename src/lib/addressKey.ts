/** Klucz adresu: ulica i numer budynku, bez przedrostka („ul.", „al.") i bez miasta.
 *
 *  Powód istnienia: adres porównywany jak zwykły tekst albo po samej odległości sklejał sąsiednie
 *  budynki. Kawiarnia pod numerem 46 uchodziła za miejsce zbrodni spod numeru 44 — w raporcie (wspólne
 *  rdzenie ulicy i miasta) i na mapie (34 m to mniej niż próg scalania pinezek). Jedna definicja dla
 *  obu miejsc, żeby raport i mapa nie mogły się co do tego rozjechać.
 *
 *  Numer budynku jest warunkiem koniecznym — bez niego zwracamy `null`, czyli brak dopasowania.
 *  Ulicą jest ostatni człon przed numerem: „Belvedere, ul. Agrykola 1" to ulica Agrykola. Kod
 *  pocztowy jest pomijany, żeby jego cyfry nie udawały numeru domu. */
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

/** Czy dwa adresy mogą opisywać to samo miejsce: ten sam klucz albo któregoś klucza brak (adres
 *  bez numeru, wzmianka bez adresu). Różne numery tej samej ulicy to zawsze dwa różne miejsca. */
export function addressesCompatible(a: string | null | undefined, b: string | null | undefined): boolean {
  return !a || !b || a === b;
}
