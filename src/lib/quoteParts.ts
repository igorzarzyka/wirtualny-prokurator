/**
 * Podział tekstu na zwykły tekst i cytaty według par cudzysłowów, od lewej. Znak otwierający wyznacza, czym
 * cytat się kończy.
 */

import type { Message } from '../types';
import { quoteAppearsInText, quoteIsVerbatimIn } from './textLabels';

export interface QuotePart {
  text: string;
  quoted: boolean;
}

/** Znak otwierający → możliwe znaki zamykające. */
const PAIRS: Record<string, string> = {
  '„': '”"“',
  '«': '»',
  '“': '”',
  '"': '"',
};

/** Tekst w polskim cudzysłowie; cudzysłów wewnętrzny zamieniamy na «…». */
export function inQuotes(text: string): string {
  const inner = (text ?? '').trim().replace(/[„“"]([^„“”"]*)[”"]/g, '«$1»');
  return `„${inner}"`;
}

/** Kto wypowiedział cytat: najpierw dosłowne wystąpienie, potem przybliżone (większość słów). */
export function quoteSpeakers(quote: string, messages: Message[]): string[] {
  const said = (messages ?? []).filter((m) => m.sender === 'suspect');
  const exact = said.filter((m) => quoteIsVerbatimIn(quote, m.text));
  const hits = exact.length > 0 ? exact : said.filter((m) => quoteAppearsInText(quote, m.text));
  return Array.from(new Set(hits.map((m) => m.suspectId)));
}

/**
 * Czyje słowa przytacza pytanie — tylko z wypowiedzi sprzed pytania. Przy kilku osobach pierwszeństwo ma
 * przesłuchiwany, potem ostatnia z nich. Przybliżone dopasowanie u kilku osób nie daje podpisu.
 */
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
      // Zagnieżdżony cudzysłów — liczymy poziomy.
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
