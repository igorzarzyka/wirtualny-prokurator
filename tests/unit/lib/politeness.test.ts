import { describe, expect, it } from 'vitest';
import { checkFormalRegister } from '../../../src/lib/politeness';

describe('checkFormalRegister — zwrot grzecznościowy obecny', () => {
  it('akceptuje wołacz "Panie Kowalski"', () => {
    expect(checkFormalRegister('Panie Kowalski, proszę wyjaśnić, co robił Pan o 22:00')).toEqual({ ok: true });
  });

  it('akceptuje formy zależne: Pana, Panią, Panu, Panem', () => {
    expect(checkFormalRegister('Czy Pana zdaniem to się zgadza?').ok).toBe(true);
    expect(checkFormalRegister('Prosiłbym Panią o wyjaśnienie tej rozbieżności…').ok).toBe(true);
    expect(checkFormalRegister('Co Panu wiadomo o samochodzie pod domem?').ok).toBe(true);
    expect(checkFormalRegister('Rozmawiałem z Panem Nowakiem o tej godzinie').ok).toBe(true);
  });

  it('akceptuje liczbę mnogą: Państwo, Panowie', () => {
    expect(checkFormalRegister('Państwo potwierdzają, że wrócili razem?').ok).toBe(true);
    expect(checkFormalRegister('Panowie wyszli z lokalu przed 23:00?').ok).toBe(true);
  });

  it('akceptuje zwrot otwarty cudzysłowem, nawiasem lub myślnikiem', () => {
    expect(checkFormalRegister('„Panie Kowalski, gdzie był Pan o 22:00?"').ok).toBe(true);
    expect(checkFormalRegister('Zeznanie brzmiało — Pani wyszła przed 21:00, prawda?').ok).toBe(true);
  });

  it('nie zwraca listy trafień, gdy pytanie jest poprawne', () => {
    expect(checkFormalRegister('Czy Pana zdaniem to się zgadza?').hits).toBeUndefined();
  });
});

describe('checkFormalRegister — brak zwrotu grzecznościowego', () => {
  it('odrzuca pytanie bez żadnego zwrotu z powodem no_formal_address', () => {
    expect(checkFormalRegister('Gdzie byłeś o 22:00?')).toEqual({ ok: false, reason: 'no_formal_address' });
  });

  it('nie uznaje słów panika/panorama/pancerny/kompania za zwrot grzecznościowy', () => {
    const bezZwrotu = [
      'Wybuchła panika zaraz po godzinie 22:00',
      'Z okna rozciągała się panorama całego osiedla',
      'Pod bramą stał pojazd pancerny',
      'Cała kompania wróciła do bazy przed północą',
    ];
    for (const zdanie of bezZwrotu) {
      expect(checkFormalRegister(zdanie).reason).toBe('no_formal_address');
    }
  });

  it('nie uznaje słowa "panel" za zwrot grzecznościowy', () => {
    expect(checkFormalRegister('Panel drzwiowy był uszkodzony o 22:00').reason).toBe('no_formal_address');
  });

  it('odrzuca pusty tekst zamiast się wywalić', () => {
    expect(checkFormalRegister('').reason).toBe('no_formal_address');
  });
});

describe('checkFormalRegister — zwracanie się per "ty"', () => {
  it('odrzuca "Twoją" mimo obecnego "Panie" — nieformalność ma pierwszeństwo', () => {
    const res = checkFormalRegister('Panie Kowalski, proszę wyjaśnić Twoją obecność');
    expect(res.ok).toBe(false);
    expect(res.reason).toBe('informal');
    expect(res.hits).toEqual(['Twoją']);
  });

  it('odrzuca tryb rozkazujący "Powiedz mi"', () => {
    const res = checkFormalRegister('Powiedz mi, gdzie byłeś');
    expect(res.ok).toBe(false);
    expect(res.reason).toBe('informal');
    expect(res.hits).toEqual(['Powiedz mi']);
  });

  it('odrzuca pozostałe zaimki nieformalne w liczbie poj. i mn.', () => {
    for (const zaimek of ['ty', 'ciebie', 'cię', 'tobie', 'tobą', 'twój', 'wy', 'was', 'wam', 'wami', 'wasze']) {
      const res = checkFormalRegister(`Panie Kowalski, czy ${zaimek} to potwierdza?`);
      expect(res.reason).toBe('informal');
      expect(res.hits).toEqual([zaimek]);
    }
  });

  it('nie duplikuje tego samego słowa w hits, ignorując wielkość liter', () => {
    expect(checkFormalRegister('Twoje alibi i twoje zeznanie się rozjeżdżają').hits).toEqual(['Twoje']);
  });

  it('zbiera wszystkie różne trafienia do ostrzeżenia przy retry', () => {
    expect(checkFormalRegister('Powiedz mi, gdzie jest twój samochód').hits).toEqual(['twój', 'Powiedz mi']);
  });
});

describe('checkFormalRegister — brak fałszywych trafień nieformalnych', () => {
  it('nie myli "wy" w "wyjaśnić" ani "ty" w "tylko" z zaimkiem', () => {
    expect(checkFormalRegister('Czy Pan może wyjaśnić, dlaczego tylko wyszedł i nic nie powiedział?')).toEqual({
      ok: true,
    });
  });

  it('nie myli "cię" w "ciężko" ani "wy" w "wypadek" z zaimkiem', () => {
    expect(checkFormalRegister('Czy Panu ciężko uwierzyć, że ten wypadek zdarzył się o 22:00?')).toEqual({ ok: true });
  });

  it('nie traktuje bezokolicznika "wyjaśnić" jak trybu rozkazującego', () => {
    expect(checkFormalRegister('Proszę wyjaśnić Panu prokuratorowi tę rozbieżność').ok).toBe(true);
  });
});
