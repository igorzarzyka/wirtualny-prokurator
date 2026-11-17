/** Mowa zależna: człon przytaczający kończy się czasownikiem w czasie przeszłym, 3. osobie. */

import { describe, expect, it } from 'vitest';
import { ownWords, reportedSpan, speaksOfSelf } from '../../../src/lib/reportedSpeech';

const own = (quote: string, text: string = quote) => ownWords(quote, text);

describe('ownWords — własne słowa mówiącego w cytacie motywu', () => {
  it('przytoczenie po czasowniku w 3. osobie odpada; własna część zostaje', () => {
    const text = 'Pokłóciliśmy się o premię, on mówił, że na nią nie zasługuję i że mam szukać innej pracy.';
    expect(own('Pokłóciliśmy się o premię, on mówił, że na nią nie zasługuję', text)).toBe('Pokłóciliśmy się o premię');
    expect(own('że na nią nie zasługuję', text)).toBeNull();
  });

  it('cytat złożony wyłącznie z cudzych słów — null', () => {
    expect(own('Powiedziała mi, że jestem leniwy i że mnie zwolni.')).toBeNull();
    expect(own('Kierownik zaśmiał się, że firma zrobi, co on każe.')).toBeNull();
    expect(own('Kazał mi, żebym odeszła z zespołu.')).toBeNull();
  });

  it('mówiący o sobie (końcówka osobowa) i formy bezosobowe nie przytaczają cudzych słów', () => {
    for (const q of [
      'Krzyczałem, że to niesprawiedliwe',
      'Okazało się, że zabrał mi udziały',
      'Chodziło o to, że sprzedał moje udziały',
      'Cała sprawa polegała na tym, że zabrał mi udziały',
    ]) {
      expect(own(q, `${q}.`)).toBe(q);
    }
  });

  it('po przytoczeniu mówiący wraca do siebie — ta część jest znów jego', () => {
    const text = 'Mówił, że mnie zwolni, więc pokłóciliśmy się o pracę.';
    expect(own(text)).toBe('pokłóciliśmy się o pracę');
    const opinion = 'Sąsiad twierdził, że płot stoi na jego działce, a ja uważam, że pomylił granice.';
    expect(own(opinion)).toBe('ja uważam, że pomylił granice');
  });

  it('cytat spoza odpowiedzi zostaje bez zmian (rozstrzyga kotwiczenie cytatów)', () => {
    expect(ownWords('spór o ziemię', 'Nie rozmawialiśmy od roku.')).toBe('spór o ziemię');
  });
});

describe('reportedSpan', () => {
  it('przytoczenie zaczyna się od członu z czasownikiem, a nie od spójnika', () => {
    const s = 'Pokłóciliśmy się o premię, on mówił, że na nią nie zasługuję.';
    const span = reportedSpan(s)!;
    expect(s.slice(span.from, span.to)).toBe('on mówił, że na nią nie zasługuję.');
    expect(reportedSpan('Bałam się, że stracę mieszkanie.')).toBeNull();
  });
});

describe('speaksOfSelf — fragment w 1. osobie', () => {
  it('czasownik z końcówką 1. osoby albo zaimek 1. osoby — tak; opowieść o kimś innym — nie', () => {
    expect(speaksOfSelf('kłóciliśmy się o udziały')).toBe(true);
    expect(speaksOfSelf('wyśmiał mnie przy wszystkich')).toBe(true);
    expect(speaksOfSelf('bez tej umowy straciłbym warsztat')).toBe(true);
    expect(speaksOfSelf('to była nasza wspólna działka')).toBe(true);
    expect(speaksOfSelf('chciała odejść z firmy i zabrać klientów')).toBe(false);
    expect(speaksOfSelf('bez tych klientów firma by upadła')).toBe(false);
  });
});
