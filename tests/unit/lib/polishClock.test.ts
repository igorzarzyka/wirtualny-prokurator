/** Godzina słowami znaczy to samo co cyframi. */

import { describe, expect, it } from 'vitest';
import { allClockTimes, clockMentioned, clockMentions, spelledClockTimes } from '../../../src/lib/polishClock';

describe('spelledClockTimes', () => {
  it('czyta godzinę z minutami', () => {
    expect(spelledClockTimes('Przyszedłem o dziewiętnastej trzydzieści.')).toEqual(['19:30']);
    expect(spelledClockTimes('Nie oddaliłem się do dwudziestej drugiej pięć.')).toEqual(['22:05']);
  });

  it('czyta samą godzinę', () => {
    expect(spelledClockTimes('Wyszedłem koło dwudziestej pierwszej.')).toEqual(['21:00']);
    expect(spelledClockTimes('Byłem tam o ósmej.')).toEqual(['08:00']);
  });

  it('rozumie „wpół do"', () => {
    expect(spelledClockTimes('Wróciłem wpół do dwudziestej drugiej.')).toEqual(['21:30']);
  });

  it('rozumie kwadrans', () => {
    expect(spelledClockTimes('Zamknąłem lokal o dwudziestej drugiej piętnaście.')).toEqual(['22:15']);
  });

  it('nie wymyśla godzin tam, gdzie ich nie ma', () => {
    expect(spelledClockTimes('Rozmawialiśmy o wystawie i o obrazach.')).toEqual([]);
  });

  it('nie myli liczebnika w innej roli', () => {
    expect(spelledClockTimes('Mam dwie siostry.')).toEqual([]);
  });
});

describe('allClockTimes', () => {
  it('łączy zapis cyfrowy i słowny bez duplikatów', () => {
    expect(allClockTimes('Wejście o 21:35, a wyszedłem o dwudziestej drugiej pięć.')).toEqual(['21:35', '22:05']);
    expect(allClockTimes('O 22:05 i o dwudziestej drugiej pięć.')).toEqual(['22:05']);
  });
});

describe('konstrukcje zegarowe — „za kwadrans", „kwadrans po", „przed dziewiątą"', () => {
  it('„za X godzina" to tyle minut PRZED pełną godziną (mianownik)', () => {
    expect(spelledClockTimes('Za kwadrans siódma odebrałem paczkę.')).toEqual(['06:45']);
    expect(spelledClockTimes('Dojechałem mniej więcej za dziesięć jedenasta.')).toEqual(['10:50']);
    expect(spelledClockTimes('Było za dwadzieścia pięć dziewiąta.')).toEqual(['08:35']);
  });

  it('„X po godzinie" to minuty PO pełnej godzinie, a samo „po ósmej" — pełna godzina', () => {
    expect(spelledClockTimes('Próba chóru skończyła się kwadrans po siódmej.')).toEqual(['07:15']);
    expect(spelledClockTimes('Dzwonił pięć po dziesiątej.')).toEqual(['10:05']);
    expect(spelledClockTimes('Przyszedł po ósmej.')).toEqual(['08:00']);
  });

  it('narzędnik po „przed" i w „między … a …" jest godziną', () => {
    expect(spelledClockTimes('Czekaliśmy od przyjazdu tuż przed siódmą do odjazdu pociągu.')).toEqual(['07:00']);
    expect(spelledClockTimes('Było to między ósmą a dziewiątą.')).toEqual(['08:00', '09:00']);
    expect(spelledClockTimes('Wyszłam przed drugą w nocy.')).toEqual(['02:00']);
  });

  it('mianownik i narzędnik bez konstrukcji zegarowej to zwykły liczebnik', () => {
    expect(spelledClockTimes('Druga wersja była inna niż pierwsza.')).toEqual([]);
    expect(spelledClockTimes('Zrobiłem to przed drugą rozmową z policją.')).toEqual([]);
    expect(spelledClockTimes('Była już dziewiąta, kiedy wyszedłem.')).toEqual(['09:00']);
  });

  it('godzina słowna sprawdza godzinę z faktu (zgodność co do pory doby)', () => {
    expect(clockMentioned(21 * 60 + 45, 'Byłem na dworcu mniej więcej za kwadrans dziesiąta.')).toBe(true);
    expect(clockMentioned(19 * 60 + 15, 'Próba chóru skończyła się kwadrans po siódmej.')).toBe(true);
    expect(clockMentioned(19 * 60, 'Próba chóru skończyła się kwadrans po siódmej.')).toBe(false);
  });

  it('minuty słowami przy godzinie cyframi', () => {
    expect(allClockTimes('Wyszedłem kwadrans po 20, a wróciłem za kwadrans 22.')).toEqual(['20:15', '21:45']);
  });
});

describe('pełne liczebniki minut', () => {
  it('„N po godzinie" dla dowolnej liczby minut', () => {
    expect(spelledClockTimes('Wszedłem siedemnaście po ósmej.')).toEqual(['08:17']);
    expect(spelledClockTimes('Było dwadzieścia trzy po ósmej.')).toEqual(['08:23']);
    expect(spelledClockTimes('Zadzwonił około dwudziestu po dziewiątej.')).toEqual(['09:20']);
    expect(spelledClockTimes('Wyszedłem pięć minut po ósmej.')).toEqual(['08:05']);
  });

  it('„za N godzina" dla dowolnej liczby minut', () => {
    expect(spelledClockTimes('Przyjechałem za dwanaście ósma.')).toEqual(['07:48']);
    expect(spelledClockTimes('Skończyliśmy za dziesięć minut dziewiąta.')).toEqual(['08:50']);
  });

  it('minuty po godzinie słowami', () => {
    expect(spelledClockTimes('Wszedłem o dwudziestej siedemnaście.')).toEqual(['20:17']);
    expect(spelledClockTimes('Wyszedłem o dwudziestej trzydzieści osiem.')).toEqual(['20:38']);
  });

  it('sama jednostka po godzinie liczy się tylko na końcu frazy', () => {
    expect(spelledClockTimes('O ósmej dwie osoby weszły do sklepu.')).toEqual(['08:00']);
    expect(spelledClockTimes('Wyszedłem o ósmej siedem.')).toEqual(['08:07']);
  });
});

describe('clockMentions — miejsce wzmianki to początek całej konstrukcji', () => {
  it('„kwadrans po dziewiątej" zaczyna się od „kwadrans", więc „po" nie jest granicą czasu', () => {
    const text = 'Wróciłem ze spaceru kwadrans po dziewiątej.';
    expect(clockMentions(text)).toEqual([
      { minutes: 9 * 60 + 15, index: text.indexOf('kwadrans'), end: text.indexOf('.') },
    ]);
  });

  it('„wpół do" i „za kwadrans" — od pierwszego słowa konstrukcji', () => {
    const half = 'Byłem tam po wpół do ósmej.';
    expect(clockMentions(half)[0].index).toBe(half.indexOf('wpół'));
    const to = 'Przyszedł za kwadrans dziewiąta.';
    expect(clockMentions(to)[0].index).toBe(to.indexOf('za kwadrans'));
  });

  it('minuty słowami przy godzinie cyframi', () => {
    const text = 'Wyszedłem kwadrans po 20.';
    expect(clockMentions(text).find((m) => m.minutes === 20 * 60 + 15)?.index).toBe(text.indexOf('kwadrans'));
  });
});

describe('clockMentions — północ i południe z pozycją w zdaniu', () => {
  it('„od 23:00 do północy” daje dwie godziny po kolei', () => {
    const marks = clockMentions('Od 23:00 do północy oglądałem film.');
    expect(marks.map((m) => m.minutes)).toEqual([23 * 60, 0]);
    expect(marks[1].index).toBe('Od 23:00 do '.length);
  });

  it('„w południe” to 12:00', () => {
    expect(clockMentions('Wyszedłem w południe.').map((m) => m.minutes)).toEqual([12 * 60]);
  });
});
