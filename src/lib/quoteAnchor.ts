/** Cytat sprowadzony do DOSŁOWNEGO brzmienia z protokołu.
 *
 *  Powód istnienia: raport deklaruje przy przyznaniach i kłamstwach, że opiera się na „dosłownym
 *  cytacie sprawdzonym w protokole", więc nie wystarczy, że większość znaczących słów cytatu gdzieś
 *  w wypowiedzi występuje. Cytat przepisany przez model bywa też za każdym razem inaczej
 *  sparafrazowany, a od treści wpisu zależy klasyfikacja wagi.
 *
 *  ZASADA: cytat w raporcie to CIĄGŁY fragment JEDNEJ odpowiedzi — nigdy zlepek kilku fragmentów,
 *  bo żaden dowód nie może odnosić się do takiego zlepka. Gdy cytatu nie da się znaleźć dosłownie,
 *  bierzemy JEDNO prawdziwe zdanie z protokołu. */

import { sentencesOf } from './sentences';
import { sharedTokenCount } from './textLabels';

export interface AnchoredQuote {
  /** Brzmienie z protokołu — zawsze ciągły fragment jednej wypowiedzi. */
  text: string;
  /** Czy to dosłowny fragment cytowanego tekstu (a nie zdanie dobrane po treści). */
  exact: boolean;
}

/** Tekst znormalizowany do porównania razem z mapą pozycji na tekst oryginalny. */
function normalizeWithMap(text: string): { norm: string; map: number[] } {
  let norm = '';
  const map: number[] = [];
  let lastWasSpace = true;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const isLetter = /[a-ząćęłńóśźż0-9]/i.test(ch);
    if (isLetter) {
      norm += ch.toLowerCase();
      map.push(i);
      lastWasSpace = false;
    } else if (!lastWasSpace) {
      norm += ' ';
      map.push(i);
      lastWasSpace = true;
    }
  }
  return { norm: norm.trim(), map };
}

/** Koniec cytatu przesunięty tak, żeby nie urywał się w środku nawiasu. */
function closeBrackets(source: string, from: number, to: number): number {
  const slice = source.slice(from, to + 1);
  const open = (slice.match(/[([]/g) ?? []).length;
  const closed = (slice.match(/[)\]]/g) ?? []).length;
  if (open <= closed) return to;
  const next = source.slice(to + 1).search(/[)\]]/);
  return next >= 0 && next <= 60 ? to + 1 + next : to;
}

/** Dosłowny, CIĄGŁY fragment tekstu źródłowego — albo `null`. */
export function anchorQuote(quote: string, sourceText: string): AnchoredQuote | null {
  const q = normalizeWithMap(quote ?? '');
  const src = normalizeWithMap(sourceText ?? '');
  if (q.norm.length < 3 || src.norm.length === 0) return null;
  const at = src.norm.indexOf(q.norm);
  if (at < 0) return null;
  const from = src.map[at];
  const to = src.map[Math.min(at + q.norm.length - 1, src.map.length - 1)];
  return { text: (sourceText ?? '').slice(from, closeBrackets(sourceText ?? '', from, to) + 1).trim(), exact: true };
}

/** Zdanie protokołu najbliższe treścią podanemu tekstowi — kotwica dla PARAFRAZY. */
export function bestMatchingSentence(text: string, sourceText: string): string | null {
  let best: { sentence: string; score: number } | null = null;
  for (const s of sentencesOf(sourceText ?? '')) {
    const score = sharedTokenCount(s, text ?? '');
    if (score >= 2 && (best === null || score > best.score)) best = { sentence: s.trim(), score };
  }
  return best ? best.sentence : null;
}

/** Cytat zakotwiczony w POJEDYNCZEJ odpowiedzi — nigdy w kilku naraz.
 *
 *  Każda odpowiedź jest osobną wypowiedzią, na osobne pytanie. Szukanie cytatu w sklejonym
 *  transkrypcie pozwalało zbudować twierdzenie z fragmentów trzech różnych momentów przesłuchania. */
export function anchorInAnswers(quote: string, answers: string[]): AnchoredQuote | null {
  for (const answer of answers) {
    const exact = anchorQuote(quote, answer);
    if (exact) return exact;
  }
  let best: { text: string; score: number } | null = null;
  for (const answer of answers) {
    const sentence = bestMatchingSentence(quote, answer);
    if (!sentence) continue;
    const score = sharedTokenCount(sentence, quote ?? '');
    if (best === null || score > best.score) best = { text: sentence, score };
  }
  return best ? { text: best.text, exact: false } : null;
}
