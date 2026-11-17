import { describe, expect, it } from 'vitest';
import { cap as capLabel } from '../../../src/lib/textLabels';

describe('cap — etykiety brzmiące naturalnie', () => {
  it('zamienia niezgrabne rzeczowniki odczasownikowe', () => {
    expect(capLabel('wrócenie do biura ojca')).toBe('Powrót do biura ojca');
    expect(capLabel('przyjście do restauracji')).toBe('Przybycie do restauracji');
  });

  it('nie rusza etykiet, które brzmią dobrze', () => {
    expect(capLabel('opuszczenie biura')).toBe('Opuszczenie biura');
    expect(capLabel('kolacja w restauracji')).toBe('Kolacja w restauracji');
  });
});
import { cap, isSimilarLabel, isWeakLabel, semanticLabel } from '../../../src/lib/textLabels';

describe('cap', () => {
  it('kapitalizuje pierwszą literę', () => {
    expect(cap('kolacja')).toBe('Kolacja');
  });

  it('poprawnie kapitalizuje polskie znaki', () => {
    expect(cap('śniadanie')).toBe('Śniadanie');
    expect(cap('żona')).toBe('Żona');
  });

  it('nie wywala się na pustym stringu', () => {
    expect(cap('')).toBe('');
  });
});

describe('isSimilarLabel / semanticLabel', () => {
  it('traktuje etykiety różniące się tylko datą/godziną jako te same', () => {
    expect(isSimilarLabel('Kolacja o 21:00', 'Kolacja o 22:30')).toBe(true);
  });

  it('traktuje jedną etykietę zawierającą drugą jako podobną (min. 8 znaków)', () => {
    expect(isSimilarLabel('Kolacja w restauracji', 'Kolacja w restauracji Belvedere')).toBe(true);
  });

  it('nie myli zupełnie różnych etykiet', () => {
    expect(isSimilarLabel('Kolacja', 'Przejazd autem')).toBe(false);
  });

  it('semanticLabel usuwa daty/godziny/interpunkcję', () => {
    expect(semanticLabel('Kolacja, 21:00')).toBe(semanticLabel('Kolacja'));
  });
});

describe('isWeakLabel — struktura etykiety, nie lista słów', () => {
  it('odrzuca identyfikatory, godziny i urwane etykiety', () => {
    expect(isWeakLabel('S3')).toBe(true);
    expect(isWeakLabel('ev-kamera')).toBe(true);
    expect(isWeakLabel('21:00 kolacja')).toBe(true);
    expect(isWeakLabel('i wtedy poszłam…')).toBe(true);
  });

  it('odrzuca dosłowny fragment odpowiedzi — przepisane zdanie świadka, w dowolnej formie', () => {
    const answer = 'Wróciliśmy razem do domu i nikt nigdzie już nie wychodził.';
    expect(isWeakLabel('nikt nigdzie już nie wychodził', answer)).toBe(true);
    expect(isWeakLabel('Powrót do domu', answer)).toBe(false);
  });

  it('krótka dosłowna fraza (do czterech słów) jest nadal dobrą nazwą faktu', () => {
    const answer = 'Byłem wtedy na kolacji w restauracji z żoną.';
    expect(isWeakLabel('kolacji w restauracji', answer)).toBe(false);
    expect(isWeakLabel('na kolacji w restauracji z żoną', answer)).toBe(true);
  });

  it('akceptuje zwięzłą frazę i odrzuca zbyt krótkie albo zbyt długie', () => {
    expect(isWeakLabel('Kolacja w restauracji')).toBe(false);
    expect(isWeakLabel('ab')).toBe(true);
    expect(isWeakLabel('x'.repeat(51))).toBe(true);
  });
});
