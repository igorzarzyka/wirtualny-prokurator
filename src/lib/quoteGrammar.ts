/** Gramatyka cytatu: kierunek ruchu, zawężone przeczenia i zaprzeczony własny pobyt. */

import { sameWordForm } from './facts';

export type Move = 'arrival' | 'departure';

const PAST_PERSONAL = /(?:łem|łam|łeś|łaś|liśmy|łyśmy|liście|łyście)$/;
const PAST_THIRD = /(?:ł|ła|ło|li|ły)$/;

/** Czasownik w czasie przeszłym (krótkie słowa na „-ły” to zwykle przymiotniki). */
export function isPastVerb(word: string): boolean {
  return PAST_PERSONAL.test(word) || (word.length >= 6 && PAST_THIRD.test(word));
}

/** Rdzenie czasowników ruchu (iść, jechać, biec) i rzeczowników od nich. */
const ROOT = '(?:sz(?:ed[łl]|ł(?:a|am|aś|y|yśmy|yście)?$|li(?:śmy|ście)?$)|j[śd]|chod[zź]|jecha|jeżdż|jazd|bieg|biec)';
const AWAY = new RegExp(`^(?:(?:wy|ode|od)${ROOT}|opu(?:ś[cć]|szcz)|ucie[kc]|wyrusz)`);
const TOWARD = new RegExp(`^(?:(?:przy|we|w|do)${ROOT}|(?:po|za)?wr(?:ó[cćt]|ac|o[ct])|dotar|dotrzeć|przyby)`);
const ANY_WAY = new RegExp(`^(?:po|pó|prze|ze|z|za|na|nad|obe|ob|roze|roz|u)?${ROOT}`);

/** Kierunek słowa ruchu: `neutral` dla ruchu bez kierunku, `null` dla innych słów. */
function moveOf(word: string): Move | 'neutral' | null {
  if (AWAY.test(word)) return 'departure';
  if (TOWARD.test(word)) return 'arrival';
  return ANY_WAY.test(word) ? 'neutral' : null;
}

/** Przyimki przed nazwą miejsca: „do” to przyjście, „z” i „od” — wyjście, pozostałe — pobyt. */
const PREPOSITION_MOVE = new Map<string, Move | null>([
  ['do', 'arrival'],
  ['z', 'departure'],
  ['ze', 'departure'],
  ['od', 'departure'],
  ['spod', 'departure'],
  ['sprzed', 'departure'],
  ['zza', 'departure'],
  ['w', null],
  ['we', null],
  ['na', null],
  ['przy', null],
  ['u', null],
  ['obok', null],
  ['koło', null],
  ['pod', null],
  ['przed', null],
  ['za', null],
  ['nad', null],
  ['po', null],
  ['przez', null],
]);

/** Spójniki dzielące zdanie na człony. */
const CONJUNCTIONS = new Set(['i', 'a', 'ale', 'lecz', 'oraz', 'bo', 'więc', 'albo', 'lub']);

interface Token {
  word: string;
  clause: number;
}

/** Słowa tekstu z numerem członu zdania. */
function tokensOf(text: string): Token[] {
  const tokens: Token[] = [];
  let clause = 0;
  for (const [w] of (text ?? '').toLowerCase().matchAll(/[a-ząćęłńóśźż]+|[,;:.!?—–()]/g)) {
    if (/[a-ząćęłńóśźż]/.test(w) && !CONJUNCTIONS.has(w)) tokens.push({ word: w, clause });
    else clause++;
  }
  return tokens;
}

/** Czasownik: forma przeszła, imiesłów na „-ąc” albo słowo ruchu. */
function verbLike(word: string): boolean {
  return isPastVerb(word) || word.endsWith('ąc') || moveOf(word) !== null;
}

/** Człon z zaprzeczonym czasownikiem („nie wracałem”, „bez wychodzenia”). */
function negatedClause(tokens: Token[], clause: number): boolean {
  return tokens.some((t, i) => {
    const next = tokens[i + 1];
    if (t.clause !== clause || next?.clause !== clause) return false;
    return (t.word === 'nie' && verbLike(next.word)) || (t.word === 'bez' && moveOf(next.word) !== null);
  });
}

/** Przyimek rządzący słowem: najwyżej dwa słowa wcześniej, w tym samym członie. */
function prepositionBefore(tokens: Token[], i: number): string | undefined {
  for (let j = i - 1; j >= Math.max(0, i - 3); j--) {
    if (tokens[j].clause !== tokens[i].clause || verbLike(tokens[j].word)) return undefined;
    if (PREPOSITION_MOVE.has(tokens[j].word)) return tokens[j].word;
  }
  return undefined;
}

/** Pozycje słów tworzących pełną nazwę miejsca. */
function nameSpans(tokens: Token[], names: readonly string[][]): Set<number> {
  const at = new Set<number>();
  for (const name of names.filter((n) => n.length > 0)) {
    for (let i = 0; i + name.length <= tokens.length; i++) {
      if (name.every((w, j) => sameWordForm(w, tokens[i + j].word))) name.forEach((_, j) => at.add(i + j));
    }
  }
  return at;
}

/** Ruch zgodny z cytatem: `presence`, gdy cytat nie mówi o ruchu, `null`, gdy ruch ma w nim przeciwną polaryzację. */
export function settleMove(
  predicate: Move,
  denied: boolean,
  quote: string,
  placeNames: readonly string[][]
): Move | 'presence' | null {
  const tokens = tokensOf(quote);
  const inName = nameSpans(tokens, placeNames);
  const isPlace = (w: string) => placeNames.some((n) => n.some((p) => sameWordForm(p, w)));
  const byPlace = new Set<Move>();
  const byVerb = new Set<Move>();
  let fitting = false;
  let opposite = false;
  tokens.forEach((t, i) => {
    const preposition = isPlace(t.word) ? prepositionBefore(tokens, i) : undefined;
    const viaPlace = preposition ? PREPOSITION_MOVE.get(preposition) : undefined;
    const viaVerb = inName.has(i) ? null : moveOf(t.word);
    if (!viaPlace && !viaVerb) return;
    if (negatedClause(tokens, t.clause) !== denied) {
      opposite = true;
      return;
    }
    fitting = true;
    if (viaPlace) byPlace.add(viaPlace);
    if (viaVerb && viaVerb !== 'neutral') byVerb.add(viaVerb);
  });
  // Przyimek przed nazwą miejsca rozstrzyga przed przedrostkiem („wyszedłem do sklepu” to przyjście do sklepu).
  const direction = byPlace.size > 0 ? byPlace : byVerb;
  if (direction.size === 1) return [...direction][0];
  if (fitting) return predicate;
  if (opposite) return null;
  return !denied && tokens.some((t) => verbLike(t.word)) ? 'presence' : predicate;
}

/** Zaimki przeczące i „żaden” w różnych przypadkach. */
const NEGATIVE_PRONOUN =
  /^(?:nikt|nikogo|nikomu|nikim|nic|niczego|niczemu|niczym|żad(?:en|na|ne|nego|nej|nych|nym|nymi|ną|nemu))$/;
/** Zaimki względne otwierające zdanie podrzędne („nikogo, kto…”). */
const RELATIVE_PRONOUN = /^(?:co|czego|czemu|czym|kto|kogo|komu|kim|któr[a-ząćęłńóśźż]*|jak(?:i[a-ząćęłńóśźż]*|a|ą))$/;
/** Przyimki wyjątku: „poza”, „oprócz”, „z wyjątkiem”. */
const EXCEPTION = new Set(['poza', 'oprócz', 'prócz', 'wyjątkiem']);
/** Zaimki wskazujące — „nikogo tego wieczoru” nie zawęża przeczenia. */
const DEMONSTRATIVE = new Set(['owego', 'owej', 'owych', 'tamtego', 'tamtej', 'tamtych']);
/** Przymiotnik w dopełniaczu po zaimku: „nikogo obcego”, „żadnych ważnych”. */
const GENITIVE_MODIFIER = /(?:ego|ej|ych|ich)$/;

function narrowed(tokens: Token[], i: number): boolean {
  const next = tokens[i + 1];
  const word = next?.word ?? '';
  if (next?.clause === tokens[i].clause && word.length >= 5 && GENITIVE_MODIFIER.test(word) && !DEMONSTRATIVE.has(word))
    return true;
  if (RELATIVE_PRONOUN.test(word)) return true;
  return tokens.some((t, j) => EXCEPTION.has(t.word) && (j > i || t.clause === tokens[i].clause));
}

/** Pozycja ciągu słów w dłuższym ciągu albo -1. */
function indexOfRun(words: string[], run: string[]): number {
  if (run.length === 0) return -1;
  for (let i = 0; i + run.length <= words.length; i++) {
    if (run.every((w, j) => words[i + j] === w)) return i;
  }
  return -1;
}

/** Czy przeczenie jest zawężone: „niczego, co…”, „nikogo obcego”, „nikogo poza…”. */
export function narrowedNegation(quote: string, sentence: string): boolean {
  const tokens = tokensOf(sentence || quote);
  const own = tokensOf(quote).map((t) => t.word);
  const start = indexOfRun(
    tokens.map((t) => t.word),
    own
  );
  const pronouns = tokens.map((_, i) => i).filter((i) => NEGATIVE_PRONOUN.test(tokens[i].word));
  const quoted = pronouns.filter((i) => start >= 0 && i >= start && i < start + own.length);
  const candidates = quoted.length > 0 ? quoted : pronouns;
  return candidates.length > 0 && candidates.every((i) => narrowed(tokens, i));
}

/** Spójniki zdania dopełnieniowego: „że”, „żeby”, „aby”, „by”, „iż”. */
const COMPLEMENT = new Set(['że', 'żeby', 'ażeby', 'aby', 'by', 'iż']);
/** Słowa przeczenia. */
const NEGATION_WORDS = new Set(['nie', 'ani', 'nigdy']);

/**
 * Czy przeczenie stoi tylko w członie tuż przed zdaniem „że/żeby/aby…”, którym cytat się kończy.
 * „Nie widziałem powodu, aby nasze relacje były złe” nie przeczy samym relacjom.
 */
export function negationOutsideComplement(quote: string): boolean {
  const tokens = tokensOf(quote);
  const start = tokens.findIndex((t, i) => i > 0 && COMPLEMENT.has(t.word) && tokens[i - 1].clause !== t.clause);
  if (start < 0) return false;
  const clause = tokens[start].clause;
  if (tokens.some((t) => t.clause > clause)) return false;
  const negations = tokens.filter((t) => NEGATION_WORDS.has(t.word));
  if (negations.length === 0 || negations.some((t) => t.clause >= clause)) return false;
  return negations.some((t) => t.clause === tokens[start - 1].clause);
}

/** Formy „być” w 1. osobie czasu przeszłego. */
const OWN_BE = new Set(['byłem', 'byłam', 'byliśmy', 'byłyśmy']);
/** Przysłówki miejsca zastępujące nazwę. */
const DEICTIC = new Set(['tam', 'tu', 'tutaj']);

/** Czy zaraz po „byłem” stoi to miejsce: przyimek pobytu z nazwą albo „tam”. */
function placeAfter(tokens: Token[], i: number, isPlace: (w: string) => boolean): boolean {
  const near = tokens.slice(i + 1, i + 5).filter((t) => t.clause === tokens[i].clause);
  if (near.slice(0, 2).some((t) => DEICTIC.has(t.word))) return true;
  const at = near.findIndex((t) => PREPOSITION_MOVE.get(t.word) === null);
  return at >= 0 && at <= 1 && near.slice(at + 1, at + 3).some((t) => isPlace(t.word));
}

/** „Nie byłem w X” bez innych czasowników — zaprzeczony własny pobyt, a nie widzenie. */
export function deniesOwnStay(quote: string, placeNames: readonly string[][]): boolean {
  const tokens = tokensOf(quote);
  const isPlace = (w: string) => placeNames.some((n) => n.some((p) => sameWordForm(p, w)));
  const verbs = tokens.filter((t) => isPastVerb(t.word) || (t.word.endsWith('ć') && !t.word.endsWith('ość')));
  if (verbs.length === 0 || !verbs.every((t) => OWN_BE.has(t.word))) return false;
  return tokens.some((t, i) => OWN_BE.has(t.word) && tokens[i - 1]?.word === 'nie' && placeAfter(tokens, i, isPlace));
}
