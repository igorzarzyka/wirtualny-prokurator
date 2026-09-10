import { describe, expect, it } from 'vitest';
import { countLabel, plForm, pluralize } from './plural';

// Rzeczywiste trójki używane w UI — testy trzymają dokładny tekst, a nie samą nazwę formy,
// żeby regresja "1 miejsc" była widoczna wprost w komunikacie asercji.
const MIEJSCE = ['miejsce', 'miejsca', 'miejsc'] as const;
const DOWOD = ['dowód', 'dowody', 'dowodów'] as const;

describe('plForm', () => {
  it('zwraca formę "one" wyłącznie dla 1', () => {
    expect(plForm(1)).toBe('one');
  });

  it('zwraca formę "few" dla 2-4', () => {
    expect(plForm(2)).toBe('few');
    expect(plForm(3)).toBe('few');
    expect(plForm(4)).toBe('few');
  });

  it('zwraca formę "many" dla 0 i 5+', () => {
    expect(plForm(0)).toBe('many');
    expect(plForm(5)).toBe('many');
    expect(plForm(9)).toBe('many');
  });

  it('zwraca formę "many" dla nastolatek 11-14 mimo końcówki 2/3/4', () => {
    expect(plForm(11)).toBe('many');
    expect(plForm(12)).toBe('many');
    expect(plForm(13)).toBe('many');
    expect(plForm(14)).toBe('many');
  });

  it('zwraca formę "few" dla 22-24, ale "many" dla 21 i 25', () => {
    expect(plForm(21)).toBe('many');
    expect(plForm(22)).toBe('few');
    expect(plForm(24)).toBe('few');
    expect(plForm(25)).toBe('many');
  });

  it('powtarza regułę w kolejnych setkach (101, 102, 112)', () => {
    expect(plForm(101)).toBe('many');
    expect(plForm(102)).toBe('few');
    expect(plForm(112)).toBe('many');
    expect(plForm(114)).toBe('many');
    expect(plForm(122)).toBe('few');
  });

  it('decyduje o formie po wartości bezwzględnej', () => {
    expect(plForm(-1)).toBe('one');
    expect(plForm(-3)).toBe('few');
    expect(plForm(-12)).toBe('many');
  });

  it('daje formę "many" dla liczb niecałkowitych', () => {
    expect(plForm(0.5)).toBe('many');
    expect(plForm(1.5)).toBe('many');
    expect(plForm(2.5)).toBe('many');
    expect(plForm(NaN)).toBe('many');
    expect(plForm(Infinity)).toBe('many');
  });
});

describe('pluralize', () => {
  it('zwraca sam rzeczownik, bez liczby', () => {
    expect(pluralize(3, ...DOWOD)).toBe('dowody');
    expect(pluralize(1, ...MIEJSCE)).toBe('miejsce');
  });

  it('odmienia "miejsce" na całym zakresie kontrolnym', () => {
    const forms = [0, 1, 2, 4, 5, 11, 12, 14, 21, 22, 25, 101, 102, 112].map((n) =>
      pluralize(n, ...MIEJSCE)
    );
    expect(forms).toEqual([
      'miejsc', // 0
      'miejsce', // 1
      'miejsca', // 2
      'miejsca', // 4
      'miejsc', // 5
      'miejsc', // 11
      'miejsc', // 12
      'miejsc', // 14
      'miejsc', // 21
      'miejsca', // 22
      'miejsc', // 25
      'miejsc', // 101
      'miejsca', // 102
      'miejsc', // 112
    ]);
  });

  it('odmienia "dowód" na całym zakresie kontrolnym', () => {
    const forms = [0, 1, 2, 4, 5, 11, 12, 14, 21, 22, 25, 101, 102, 112].map((n) =>
      pluralize(n, ...DOWOD)
    );
    expect(forms).toEqual([
      'dowodów', // 0
      'dowód', // 1
      'dowody', // 2
      'dowody', // 4
      'dowodów', // 5
      'dowodów', // 11
      'dowodów', // 12
      'dowodów', // 14
      'dowodów', // 21
      'dowody', // 22
      'dowodów', // 25
      'dowodów', // 101
      'dowody', // 102
      'dowodów', // 112
    ]);
  });
});

describe('countLabel', () => {
  it('poprzedza rzeczownik liczbą, oddzieloną spacją', () => {
    expect(countLabel(3, ...DOWOD)).toBe('3 dowody');
    expect(countLabel(1, ...MIEJSCE)).toBe('1 miejsce');
  });

  it('naprawia regresje z hardkodowanego dopełniacza ("1 miejsc", "3 dowodów")', () => {
    expect(countLabel(1, ...MIEJSCE)).not.toBe('1 miejsc');
    expect(countLabel(3, ...DOWOD)).not.toBe('3 dowodów');
  });

  it('dla zera używa dopełniacza ("0 dowodów")', () => {
    expect(countLabel(0, ...DOWOD)).toBe('0 dowodów');
    expect(countLabel(0, ...MIEJSCE)).toBe('0 miejsc');
  });

  it('zachowuje pełne etykiety na zakresie kontrolnym', () => {
    expect(countLabel(2, ...MIEJSCE)).toBe('2 miejsca');
    expect(countLabel(4, ...MIEJSCE)).toBe('4 miejsca');
    expect(countLabel(5, ...MIEJSCE)).toBe('5 miejsc');
    expect(countLabel(11, ...DOWOD)).toBe('11 dowodów');
    expect(countLabel(12, ...DOWOD)).toBe('12 dowodów');
    expect(countLabel(14, ...DOWOD)).toBe('14 dowodów');
    expect(countLabel(21, ...DOWOD)).toBe('21 dowodów');
    expect(countLabel(22, ...DOWOD)).toBe('22 dowody');
    expect(countLabel(25, ...DOWOD)).toBe('25 dowodów');
    expect(countLabel(101, ...MIEJSCE)).toBe('101 miejsc');
    expect(countLabel(102, ...MIEJSCE)).toBe('102 miejsca');
    expect(countLabel(112, ...MIEJSCE)).toBe('112 miejsc');
  });

  it('nie gubi minusa z tekstu, choć formę bierze z wartości bezwzględnej', () => {
    expect(countLabel(-1, ...MIEJSCE)).toBe('-1 miejsce');
    expect(countLabel(-3, ...DOWOD)).toBe('-3 dowody');
  });
});
