/** Gdy raport deklaruje „dosłowny cytat sprawdzony w protokole", cytat musi być dosłownym,
 *  CIĄGŁYM fragmentem JEDNEJ wypowiedzi.
 *
 *  Cytat złożony z kilku fragmentów oznaczonych wielokropkiem byłby twierdzeniem zlepionym
 *  z odpowiedzi na różne pytania, konfrontowanym potem z jednym dowodem. Żaden dowód nie odnosi
 *  się do takiego zlepka. */

import { describe, expect, it } from 'vitest';
import { anchorInAnswers, anchorQuote, bestMatchingSentence } from './quoteAnchor';

const answer =
  'Wszedłem do biura około 21:30. Rozmawialiśmy o udziałach i podniosłem głos. Wyszedłem przed 22:00 i pojechałem do domu.';

describe('anchorQuote — tylko fragment ciągły', () => {
  it('cytat ciągły wraca w brzmieniu z protokołu', () => {
    expect(anchorQuote('rozmawialiśmy o udziałach', answer)).toEqual({
      text: 'Rozmawialiśmy o udziałach',
      exact: true,
    });
  });

  it('toleruje różnice interpunkcji i wielkości liter', () => {
    expect(anchorQuote('Wyszedłem, przed 22:00!', answer)?.exact).toBe(true);
  });

  it('zlepek dwóch odległych zdań NIE jest cytatem', () => {
    expect(anchorQuote('Wszedłem do biura około 21:30 pojechałem do domu', answer)).toBeNull();
  });

  it('cytat, którego w protokole nie ma, nie da się zakotwiczyć', () => {
    expect(anchorQuote('Przyznaję się do zabójstwa', answer)).toBeNull();
  });
});

describe('anchorInAnswers — kotwica w POJEDYNCZEJ odpowiedzi', () => {
  const answers = [
    'Nie zaglądałem wtedy do magazynu.',
    'Klucz oddałem na portiernię jeszcze przed dwudziestą.',
    'Nikogo obcego tam nie widziałem.',
  ];

  it('nie skleja fragmentów z trzech różnych odpowiedzi', () => {
    // Cytat zbudowany z trzech momentów przesłuchania.
    const out = anchorInAnswers('Nie zaglądałem do magazynu klucz oddałem nikogo nie widziałem', answers);
    expect(out?.text).not.toContain('[…]');
    expect(answers).toContain(out?.text);
  });

  it('cytat dosłowny z jednej odpowiedzi zostaje dosłowny', () => {
    const out = anchorInAnswers('klucz oddałem na portiernię', answers);
    expect(out).toEqual({ text: 'Klucz oddałem na portiernię', exact: true });
  });

  it('parafraza wraca jako JEDNO prawdziwe zdanie protokołu', () => {
    const out = anchorInAnswers('twierdzi, że nie zaglądał do magazynu', answers);
    expect(out).toEqual({ text: 'Nie zaglądałem wtedy do magazynu.', exact: false });
  });

  it('bez pokrycia w żadnej odpowiedzi — brak kotwicy', () => {
    expect(anchorInAnswers('Przyznaję się do zabójstwa ofiary', answers)).toBeNull();
  });
});

describe('bestMatchingSentence', () => {
  it('wybiera zdanie o największym pokryciu treści', () => {
    expect(bestMatchingSentence('udziały i podniesiony głos', answer)).toBe(
      'Rozmawialiśmy o udziałach i podniosłem głos.'
    );
  });
});
