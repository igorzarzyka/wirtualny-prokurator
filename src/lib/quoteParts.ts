/** Podział tekstu na zwykły tekst i cytaty — parami znaków cudzysłowu, od lewej do prawej.
 *
 *  Wyrażenie rozpoznające tylko «…» i "…" cięłoby polskie cytaty „…" (otwarcie „, zamknięcie ” albo ")
 *  od ZAMKNIĘCIA pierwszego cytatu do zamknięcia drugiego — w ramce „z zeznań" lądowałoby „oraz
 *  „Wyszłam o…", a kropka zostawałaby sama w osobnej linii. Tu otwarcie wyznacza, czym cytat się kończy. */

import type { Message } from '../types';
import { quoteAppearsInText, quoteIsVerbatimIn } from './textLabels';

export interface QuotePart {
  text: string;
  quoted: boolean;
}

/** Znak otwierający → dopuszczalne znaki zamykające. */
const PAIRS: Record<string, string> = {
  '„': '”"“',
  '«': '»',
  '“': '”',
  '"': '"',
};

/** Tekst w polskim cudzysłowie, z cudzysłowem WEWNĘTRZNYM zamienionym na «…» — nazwa dowodu
 *  „Wydruk z kasy kawiarni „Ziarno"" dałaby podwójne zamknięcie i rozsypany cytat. */
export function inQuotes(text: string): string {
  const inner = (text ?? '').trim().replace(/[„“"]([^„“”"]*)[”"]/g, '«$1»');
  return `„${inner}"`;
}

/** Osoby, które cytat wypowiedziały: najpierw dosłowne wystąpienie w ich odpowiedziach, a dopiero gdy go nie ma —
 *  wystąpienie przybliżone (większość słów). Samo podobieństwo słów nie może przebić dosłownego cytatu:
 *  „nie było mnie wtedy w domu" jednej osoby i „mnie tam wtedy nie było" drugiej mają te same słowa. */
export function quoteSpeakers(quote: string, messages: Message[]): string[] {
  const said = (messages ?? []).filter((m) => m.sender === 'suspect');
  const exact = said.filter((m) => quoteIsVerbatimIn(quote, m.text));
  const hits = exact.length > 0 ? exact : said.filter((m) => quoteAppearsInText(quote, m.text));
  return Array.from(new Set(hits.map((m) => m.suspectId)));
}

/** Czyje słowa przytacza pytanie — tylko z wypowiedzi, które padły PRZED nim. Gdy cytat padł u kilku osób,
 *  pierwszeństwo ma przesłuchiwany, a bez niego — ostatnia z nich. Przybliżone dopasowanie u kilku osób
 *  (bez przesłuchiwanego wśród nich) nie daje podpisu: cytat bez źródła jest lepszy niż ze złym nazwiskiem. */
export function quoteSpeaker(quote: string, earlier: Message[], addresseeId?: string): string | null {
  const said = (earlier ?? []).filter((m) => m.sender === 'suspect');
  const exact = said.filter((m) => quoteIsVerbatimIn(quote, m.text));
  if (exact.length > 0) {
    if (addresseeId && exact.some((m) => m.suspectId === addresseeId)) return addresseeId;
    return exact[exact.length - 1].suspectId;
  }
  const near = said.filter((m) => quoteAppearsInText(quote, m.text));
  const people = new Set(near.map((m) => m.suspectId));
  if (people.size === 1) return near[0].suspectId;
  if (addresseeId && people.has(addresseeId)) return addresseeId;
  return null;
}

export function splitQuotes(text: string): QuotePart[] {
  const out: QuotePart[] = [];
  let plain = '';
  let i = 0;
  const s = text ?? '';
  while (i < s.length) {
    const closers = PAIRS[s[i]];
    if (closers) {
      let j = i + 1;
      let depth = 0;
      // Polski cudzysłów bywa zagnieżdżony („Wydruk z kasy „Ziarno"") — zamknięcie liczy poziomy.
      while (j < s.length) {
        if (s[i] === '„' && s[j] === '„') depth++;
        else if (closers.includes(s[j])) {
          if (depth === 0) break;
          depth--;
        }
        j++;
      }
      if (j < s.length && j > i + 1) {
        if (plain) out.push({ text: plain, quoted: false });
        plain = '';
        out.push({ text: s.slice(i + 1, j), quoted: true });
        i = j + 1;
        continue;
      }
    }
    plain += s[i];
    i++;
  }
  if (plain) out.push({ text: plain, quoted: false });
  return out;
}
