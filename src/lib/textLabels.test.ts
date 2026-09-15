import { describe, expect, it } from 'vitest';
import { cap as capLabel } from './textLabels';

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
import { cap, isSimilarLabel, isWeakLabel, labelCandidateWins, looksLikeSentence, semanticLabel, sharedWordCount, significantWords } from './textLabels';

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

describe('looksLikeSentence', () => {
  it('wykrywa czasowniki 1. os. cz. przeszłego gdziekolwiek we frazie', () => {
    expect(looksLikeSentence('byłem w domu')).toBe(true);
    expect(looksLikeSentence('widziałam go tam')).toBe(true);
    expect(looksLikeSentence('kolacja, bo wróciłam późno')).toBe(true);
  });

  it('nie oznacza zwięzłej frazy nominalnej jako zdania', () => {
    expect(looksLikeSentence('Kolacja w restauracji')).toBe(false);
    expect(looksLikeSentence('Przejazd taksówką')).toBe(false);
  });

  it('wykrywa ucięcie wielokropkiem', () => {
    expect(looksLikeSentence('i wtedy poszłam...')).toBe(true);
    expect(looksLikeSentence('i wtedy poszłam…')).toBe(true);
  });
});

describe('isWeakLabel', () => {
  it('odrzuca identyfikatory typu S3/Z1', () => {
    expect(isWeakLabel('S3')).toBe(true);
    expect(isWeakLabel('Zeznanie S2')).toBe(true);
  });

  it('odrzuca etykiety zaczynające się od czasu', () => {
    expect(isWeakLabel('21:00 kolacja')).toBe(true);
    expect(isWeakLabel('od 21:00 do 23:00')).toBe(true);
  });

  it('odrzuca surowe zdania świadka (przez looksLikeSentence)', () => {
    expect(isWeakLabel('Byłem tam sam i nikogo nie widziałem')).toBe(true);
  });

  it('akceptuje sensowną, zwięzłą etykietę', () => {
    expect(isWeakLabel('Kolacja w restauracji')).toBe(false);
  });

  it('odrzuca zbyt krótkie i zbyt długie etykiety', () => {
    expect(isWeakLabel('ab')).toBe(true);
    expect(isWeakLabel('x'.repeat(51))).toBe(true);
  });
});

describe('labelCandidateWins', () => {
  it('preferuje frazę nominalną nad surowym zdaniem, niezależnie od długości', () => {
    expect(labelCandidateWins('byłem tam całą noc i nic nie widziałem', 'Sen')).toBe(true);
  });

  it('nie podmienia dobrej etykiety na gorszą (zdaniową)', () => {
    expect(labelCandidateWins('Kolacja', 'byłem na kolacji i rozmawiałem długo')).toBe(false);
  });

  it('przy remisie jakości wygrywa dłuższa (bardziej opisowa)', () => {
    expect(labelCandidateWins('Kolacja', 'Kolacja w restauracji')).toBe(true);
    expect(labelCandidateWins('Kolacja w restauracji', 'Kolacja')).toBe(false);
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

describe('significantWords / sharedWordCount', () => {
  it('pomija krótkie słowa (<=3 znaki)', () => {
    expect(significantWords('był w domu i spał')).toEqual(['domu', 'spał']);
  });

  it('liczy wspólne znaczące słowa', () => {
    const words = significantWords('kolacja w restauracji Belvedere');
    expect(sharedWordCount('byliśmy w Restauracji Belvedere na chwilę', words)).toBeGreaterThanOrEqual(2);
  });
});
