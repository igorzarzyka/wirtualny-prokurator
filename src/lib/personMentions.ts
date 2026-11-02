/**
 * Czy tekst wymienia osobę w dowolnym przypadku — np. żeby wykryć, że osoba „potwierdza” samą siebie. Rdzenie
 * liczymy z form z `polishNames`. Samo nazwisko albo imię liczy się tylko wtedy, gdy nikt inny w sprawie go nie
 * nosi.
 */

import { accusativeOf, genitiveOf, suggestGender } from './polishNames';
import { sameWordForm } from './facts';

export interface MentionablePerson {
  fullName: string;
  gender?: 'M' | 'F';
}

const LETTER = 'a-ząćęłńóśźżA-ZĄĆĘŁŃÓŚŹŻ';

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Wspólny początek form słowa (co najmniej `min` liter); krótszy — samo słowo. */
function stemOf(forms: Array<string | undefined>, min: number): string {
  const words = forms.filter((w): w is string => !!w);
  if (words.length === 0) return '';
  let prefix = words[0];
  for (const w of words.slice(1)) {
    let i = 0;
    while (i < prefix.length && i < w.length && prefix[i] === w[i]) i++;
    prefix = prefix.slice(0, i);
  }
  return prefix.length >= min ? prefix : words[0];
}

interface Stems {
  /** Rdzenie samego imienia albo nazwiska — co najmniej 3 litery. */
  first: string;
  last: string;
  /** Rdzenie pełnego „imię nazwisko” — wystarczą 2 litery, bo para jest jednoznaczna. */
  firstLoose: string;
  lastLoose: string;
}

/** Imię to przedostatni wyraz (bez tytułu), nazwisko — ostatni. */
function stemsOf(person: MentionablePerson): Stems | null {
  const tokens = (person.fullName ?? '').trim().split(/\s+/).filter(Boolean);
  if (tokens.length < 2) return null;
  const gender = person.gender ?? suggestGender(person.fullName) ?? 'M';
  const gen = genitiveOf(person.fullName, gender)?.split(/\s+/) ?? [];
  const acc = accusativeOf(person.fullName, gender)?.split(/\s+/) ?? [];
  const at = (list: string[], fromEnd: number) => (list.length === tokens.length ? list[list.length - fromEnd] : undefined);
  const firstForms = [tokens[tokens.length - 2], at(gen, 2), at(acc, 2)];
  const lastForms = [tokens[tokens.length - 1], at(gen, 1), at(acc, 1)];
  return {
    first: stemOf(firstForms, 3),
    last: stemOf(lastForms, 3),
    firstLoose: stemOf(firstForms, 2),
    lastLoose: stemOf(lastForms, 2),
  };
}

export function mentionsPerson(text: string, person: MentionablePerson, people: MentionablePerson[] = []): boolean {
  const own = stemsOf(person);
  if (!own || !text) return false;
  const word = (stem: string) => `(?<![${LETTER}])${escapeRe(stem)}[${LETTER}]*`;
  if (new RegExp(`${word(own.firstLoose)}\\s+${word(own.lastLoose)}`).test(text)) return true;

  const others = people
    .filter((p) => p.fullName?.trim() && p.fullName.trim() !== person.fullName.trim())
    .map(stemsOf)
    .filter((s): s is Stems => s !== null);
  const sharesLast = others.some((o) => o.last.startsWith(own.last) || own.last.startsWith(o.last));
  if (!sharesLast && new RegExp(word(own.last)).test(text)) return true;
  const sharesFirst = others.some((o) => o.first.startsWith(own.first) || own.first.startsWith(o.first));
  return !sharesFirst && new RegExp(word(own.first)).test(text);
}

/** Czy tekst wymienia osobę rolą z akt: pierwsze słowo każdej części roli w dowolnej odmianie. */
export function mentionsRole(text: string, role: string | undefined): boolean {
  const heads = (role ?? '')
    .toLowerCase()
    .split(/[,;(]|\s+i\s+|\s+oraz\s+/)
    .map((part) => part.trim().split(/\s+/)[0] ?? '')
    .filter((w) => w.replace(/[^a-ząćęłńóśźż]/g, '').length >= 4);
  if (heads.length === 0) return false;
  const words = (text ?? '').toLowerCase().match(/[a-ząćęłńóśźż]+/g) ?? [];
  return heads.some((h) => words.some((w) => sameWordForm(h, w)));
}
