/** Czy wzmianka o miejscu jest NAZWĄ albo ADRESEM — reguła formatu, bez listy słów.
 *
 *  Ogólnik („dom", „biuro", „parking") wysłany do geokodera dostałby pinezkę w przypadkowym punkcie
 *  miasta. Nazwa własna i adres mają cechę, którą widać
 *  w samym zapisie wypowiedzi: numer („Różana 11b") albo wielką literę, która NIE wynika z początku
 *  zdania („w Trattorii Nova", „na Podchorążych"). Wzmianka musi też paść w odpowiedzi dosłownie —
 *  nazwa z pytania prokuratora albo dopisana przez model nie jest wzmianką świadka. */

const SENTENCE_END = /[.!?…]/;

export function isNamedPlace(name: string, answer: string): boolean {
  const n = (name ?? '').trim();
  const text = answer ?? '';
  if (n.length < 3) return false;
  const at = text.toLowerCase().indexOf(n.toLowerCase());
  if (at < 0) return false;
  const original = text.slice(at, at + n.length);
  if (/\d/.test(original)) return true;
  for (let i = 0; i < original.length; i++) {
    const ch = original[i];
    if (ch === ch.toLowerCase() || ch.toUpperCase() !== ch) continue;
    // Wielka litera na początku zdania nie świadczy o nazwie.
    const before = text.slice(0, at + i).trimEnd();
    if (before.length === 0 || SENTENCE_END.test(before[before.length - 1])) continue;
    return true;
  }
  return false;
}
