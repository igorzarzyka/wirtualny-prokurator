import { describe, expect, it } from 'vitest';
import type { GeoLocation } from '../types';
import { activityLabel, contextLabel, labelFromSentence, sentenceBounds, sentenceContaining, shortLocationName } from './timelineExtraction';

const NO_LOCATIONS: Record<string, GeoLocation> = {};

describe('labelFromSentence — regresja na historyczne kolizje prefiksów', () => {
  // Te testy zabezpieczają dokładnie te błędy, które kiedyś realnie wystąpiły w aplikacji
  // i zostały naprawione dodaniem kotwiczenia \b na początku każdego wzorca ACTIVITY_MAP.

  it('"doglądałem" NIE ma dawać "Oglądanie TV" (nadzorować ≠ oglądać)', () => {
    const label = labelFromSentence('Od 19:00 do 21:00 doglądałem dostaw dla cateringu.', NO_LOCATIONS);
    expect(label).not.toContain('Oglądanie TV');
  });

  it('"współpracy" NIE ma dawać "Praca"', () => {
    const label = labelFromSentence('Zależało mi na dobrej współpracy z zarządem.', NO_LOCATIONS);
    expect(label).not.toContain('Praca');
  });

  it('"założona" NIE ma dawać "Czas z żoną"', () => {
    const label = labelFromSentence('Firma została założona przez Dariusza dziesięć lat temu.', NO_LOCATIONS);
    expect(label).not.toContain('Czas z żoną');
  });

  it('"zawrócić" NIE ma dawać "Powrót"', () => {
    const label = labelFromSentence('Musiałem zawrócić z połowy drogi, bo zapomniałem dokumentów.', NO_LOCATIONS);
    expect(label).not.toContain('Powrót');
  });

  it('poprawnie wykrywa prawdziwe "oglądanie TV" bez prefiksu', () => {
    expect(labelFromSentence('Siedziałem w domu i oglądałem telewizję.', NO_LOCATIONS)).toContain('Oglądanie TV');
  });

  it('poprawnie wykrywa prawdziwą "pracę" bez prefiksu', () => {
    expect(labelFromSentence('Byłem w pracy do późna.', NO_LOCATIONS)).toContain('Praca');
  });

  it('poprawnie wykrywa prawdziwy "powrót"', () => {
    expect(labelFromSentence('Wróciłem do domu około 22:00.', NO_LOCATIONS)).toContain('Powrót');
  });
});

describe('labelFromSentence — przeczenie', () => {
  it('nie oznacza czynności jako potwierdzonej, gdy jest zaprzeczona tuż przed dopasowaniem', () => {
    const label = labelFromSentence('Nie miałam kolacji tego wieczoru.', NO_LOCATIONS);
    expect(label).not.toContain('Kolacja');
  });

  it('bez przeczenia w pobliżu — czynność jest wykrywana normalnie', () => {
    expect(labelFromSentence('Zjadłam kolację o 20:00.', NO_LOCATIONS)).toContain('Kolacja');
  });
});

describe('labelFromSentence — złożone etykiety', () => {
  it('łączy maksymalnie 3 czynności w jedną etykietę', () => {
    const label = labelFromSentence(
      'Zjadłam kolację, potem oglądałam telewizję, zadzwoniłam do siostry i poszłam spać.',
      NO_LOCATIONS
    );
    const parts = label.split(', ');
    expect(parts.length).toBeLessThanOrEqual(3);
  });

  it('nie dubluje tej samej czynności (np. dwa dopasowania "praca")', () => {
    const label = labelFromSentence('Byłam w pracy, bo miałam dużo pracy do zrobienia.', NO_LOCATIONS);
    const occurrences = (label.match(/praca/gi) ?? []).length;
    expect(occurrences).toBeLessThanOrEqual(1);
  });

  it('zwraca pusty string, gdy nic nie pasuje', () => {
    expect(labelFromSentence('Xyzzy foobar.', NO_LOCATIONS)).toBe('');
  });
});

describe('labelFromSentence — lokalizacje', () => {
  const locations: Record<string, GeoLocation> = {
    'Restauracja Belvedere': { lat: 52.2, lng: 21.0, address: 'ul. Testowa 1' },
  };

  it('dopisuje rozpoznaną lokalizację do etykiety czynności', () => {
    const label = labelFromSentence('Zjadłam kolację w Restauracji Belvedere.', locations);
    expect(label).toContain('Kolacja');
    expect(label).toContain('Belvedere');
  });

  it('zwraca samo miejsce, gdy nie wykryto żadnej czynności z ACTIVITY_MAP', () => {
    const wieza: Record<string, GeoLocation> = {
      Kompas: { lat: 52.23, lng: 21.01, address: 'ul. Testowa 2' },
    };
    const label = labelFromSentence('Widziałem to niedaleko budynku Kompas.', wieza);
    expect(label).toContain('Kompas');
    expect(label.startsWith('Pobyt')).toBe(true);
  });
});

describe('activityLabel', () => {
  it('wyciąga etykietę czynności ze zdania wokół dopasowania', () => {
    const text = 'Rano zjadłam śniadanie. Wieczorem byłam na kolacji o 20:00. Potem wróciłam do domu.';
    const matchIdx = text.indexOf('20:00');
    const label = activityLabel(text, matchIdx, matchIdx + 5, NO_LOCATIONS);
    expect(label).toContain('Kolacja');
  });
});

describe('contextLabel', () => {
  it('usuwa daty w formacie słownym ("25 czerwca 1998 roku")', () => {
    const text = 'W dniu 25 czerwca 1998 roku spotkałem się z prawnikiem w kancelarii.';
    const label = contextLabel(text, 0, text.length);
    expect(label).not.toMatch(/1998/);
    expect(label).not.toMatch(/czerwca/);
  });

  it('usuwa daty numeryczne', () => {
    const text = 'Dnia 25.06.1998 spotkałem się z prawnikiem w kancelarii.';
    const label = contextLabel(text, 0, text.length);
    expect(label).not.toMatch(/25\.06\.1998/);
  });

  it('usuwa przedziały godzinowe ("od 20:00 do 23:00")', () => {
    const text = 'Byliśmy razem od 20:00 do 23:00 w restauracji na kolacji.';
    const label = contextLabel(text, 0, text.length);
    expect(label).not.toMatch(/20:00/);
    expect(label).not.toMatch(/23:00/);
  });

  it('zwraca pusty string, gdy po oczyszczeniu tekst nadal brzmi jak zdanie świadka', () => {
    const text = 'Wtedy byłem bardzo zdenerwowany i nie wiedziałem co robić.';
    expect(contextLabel(text, 0, text.length)).toBe('');
  });

  it('przycina etykietę do maxLen z wielokropkiem', () => {
    const text = 'Spotkanie biznesowe dotyczące fuzji dwóch dużych korporacji technologicznych w centrum miasta.';
    const label = contextLabel(text, 0, text.length, 20);
    expect(label.length).toBeLessThanOrEqual(20);
    expect(label.endsWith('…')).toBe(true);
  });
});

describe('sentenceContaining', () => {
  it('zwraca całe zdanie zawierające pozycję dopasowania', () => {
    const text = 'Pierwsze zdanie. Drugie zdanie z ważnym faktem. Trzecie zdanie.';
    const idx = text.indexOf('ważnym');
    const sentence = sentenceContaining(text, idx, idx + 6);
    expect(sentence).toContain('Drugie zdanie z ważnym faktem');
    expect(sentence).not.toContain('Pierwsze');
    expect(sentence).not.toContain('Trzecie');
  });

  it('przycina długi cytat do maxLen', () => {
    const text = 'X'.repeat(200) + '.';
    const quote = sentenceContaining(text, 0, 1, 50);
    expect(quote.length).toBeLessThanOrEqual(50);
  });
});

describe('sentenceBounds', () => {
  it('poprawnie wyznacza granice pojedynczego zdania', () => {
    const text = 'Ala ma kota. Kot ma Alę. Koniec.';
    const idx = text.indexOf('Kot ma');
    const { start, end } = sentenceBounds(text, idx, idx + 6);
    // sentenceBounds zatrzymuje się DOKŁADNIE na znaku interpunkcyjnym (wyklucza go z zakresu).
    expect(text.slice(start, end).trim()).toBe('Kot ma Alę');
  });
});

describe('shortLocationName', () => {
  it('usuwa typowy prefiks rodzajowy', () => {
    expect(shortLocationName('Restauracja Belvedere')).toBe('Belvedere');
    expect(shortLocationName('Hotel Bristol')).toBe('Bristol');
  });

  it('przycina do 16 znaków', () => {
    expect(shortLocationName('Willa Bardzo Długa Nazwa Posiadłości').length).toBeLessThanOrEqual(16);
  });
});
