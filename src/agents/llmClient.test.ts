import { describe, expect, it, vi } from 'vitest';
import { LLM_MAX_TIMEOUT_MS, LLM_TIMEOUT_MS, degenerateOutput, repairTruncatedJSON, resolveTimeoutMs, tryParseJSON } from './llmClient';

describe('resolveTimeoutMs — czas per wywołanie', () => {
  it('bez opcji — domyślny limit', () => {
    expect(resolveTimeoutMs()).toBe(LLM_TIMEOUT_MS);
    expect(resolveTimeoutMs({ timeoutMs: 0 })).toBe(LLM_TIMEOUT_MS);
    expect(resolveTimeoutMs({ timeoutMs: Number.NaN })).toBe(LLM_TIMEOUT_MS);
  });

  it('werdykt może dostać więcej, ale nie ponad granicę serwera', () => {
    expect(resolveTimeoutMs({ timeoutMs: 120_000 })).toBe(120_000);
    expect(resolveTimeoutMs({ timeoutMs: 10_000_000 })).toBe(LLM_MAX_TIMEOUT_MS);
  });
});

// Testy są całkowicie offline — dotykają wyłącznie parsera odpowiedzi, nigdy fetcha.
// Każdy przypadek to realny kształt uszkodzenia obserwowany na Llamie 3.3 70B przy
// odpowiedzi uciętej limitem tokenów, nie sztuczna łamigłówka.

/** tryParseJSON celowo krzyczy do konsoli, gdy nic nie da się sparsować — tutaj tylko
 *  wyciszamy ten log, żeby nie zaśmiecał wyjścia testów. */
function parseQuietly<T>(raw: string): T | undefined {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    return tryParseJSON<T>(raw);
  } finally {
    warn.mockRestore();
  }
}

describe('repairTruncatedJSON — domykanie odpowiedzi uciętej limitem tokenów', () => {
  it('domyka urwany string i zachowuje treść, która zdążyła dojechać', () => {
    expect(repairTruncatedJSON('{"reasoning":"Podejrzany nie potrafił wyjaśnić')).toBe(
      '{"reasoning":"Podejrzany nie potrafił wyjaśnić"}'
    );
  });

  it('domyka zagnieżdżoną tablicę i obiekt w odwrotnej kolejności stosu', () => {
    expect(repairTruncatedJSON('{"dowody":[{"id":"D1","opis":"nóż kuchenny')).toBe(
      '{"dowody":[{"id":"D1","opis":"nóż kuchenny"}]}'
    );
  });

  it('domyka pustą tablicę i pusty obiekt urwane zaraz po nawiasie', () => {
    expect(repairTruncatedJSON('{"dowody":[')).toBe('{"dowody":[]}');
    expect(repairTruncatedJSON('{"meta":{')).toBe('{"meta":{}}');
  });

  it('wyrzuca wiszący `"klucz":` bez wartości razem z przecinkiem', () => {
    expect(repairTruncatedJSON('{"accusedId":"S2","reasoning":')).toBe('{"accusedId":"S2"}');
    expect(repairTruncatedJSON('{"accusedId":"S2","reasoning": ')).toBe('{"accusedId":"S2"}');
  });

  it('wyrzuca urwany KLUCZ, bo wartości nie wolno zmyślać', () => {
    expect(repairTruncatedJSON('{"accusedId":"S2","reaso')).toBe('{"accusedId":"S2"}');
    expect(repairTruncatedJSON('{"accusedId":"S2","reasoning"')).toBe('{"accusedId":"S2"}');
  });

  it('wyrzuca urwany literał ("tru", "-"), ale zostawia kompletną liczbę', () => {
    expect(repairTruncatedJSON('{"a":1,"pewny":tru')).toBe('{"a":1}');
    expect(repairTruncatedJSON('{"a":1,"delta":-')).toBe('{"a":1}');
    expect(repairTruncatedJSON('{"a":1,"confidence":0.85')).toBe('{"a":1,"confidence":0.85}');
    expect(repairTruncatedJSON('[1,2,tr')).toBe('[1,2]');
  });

  it('zdejmuje przecinek wiszący na samym końcu urwanego wejścia', () => {
    expect(repairTruncatedJSON('{"a":[1,2,')).toBe('{"a":[1,2]}');
    expect(repairTruncatedJSON('{"a":1,\n  ')).toBe('{"a":1}');
  });

  it('NIE traktuje nawiasów wewnątrz stringa jako struktury', () => {
    expect(repairTruncatedJSON('{"a":"}{"')).toBe('{"a":"}{"}');
    expect(repairTruncatedJSON('{"a":"tekst z [nawiasem" ,"b":2')).toBe(
      '{"a":"tekst z [nawiasem" ,"b":2}'
    );
    // Urwanie w środku stringa pełnego nawiasów: stos wciąż zna tylko jeden otwarty obiekt.
    expect(repairTruncatedJSON('{"a":"{{{ [[[')).toBe('{"a":"{{{ [[["}');
  });

  it('nie tnie w środku escape\'u — inaczej domknięcie dałoby niepoprawny string', () => {
    expect(repairTruncatedJSON('{"a":"on rzekł \\"stop')).toBe('{"a":"on rzekł \\"stop"}');
    expect(repairTruncatedJSON('{"a":"tekst\\')).toBe('{"a":"tekst"}');
    expect(repairTruncatedJSON('{"a":"tekst\\u00')).toBe('{"a":"tekst"}');
  });

  it('zwraca zbalansowany wycinek dla kompletnego JSON i ucina dopisaną prozę', () => {
    expect(repairTruncatedJSON('{"a":1}')).toBe('{"a":1}');
    expect(repairTruncatedJSON('{"a":1} Mam nadzieję, że to pomoże.')).toBe('{"a":1}');
  });

  it('zwraca undefined, gdy nie ma czego naprawiać (brak nawiasu)', () => {
    expect(repairTruncatedJSON('')).toBeUndefined();
    expect(repairTruncatedJSON('Przepraszam, nie mogę odpowiedzieć.')).toBeUndefined();
  });
});

describe('tryParseJSON — kolejność prób i odporność na obcięcie', () => {
  it('zwraca kompletny JSON bez zmian', () => {
    expect(tryParseJSON('{"accusedId":"S1","confidence":0.9}')).toEqual({
      accusedId: 'S1',
      confidence: 0.9,
    });
    expect(tryParseJSON('[{"id":"S1"},{"id":"S2"}]')).toEqual([{ id: 'S1' }, { id: 'S2' }]);
  });

  it('zdejmuje markdown, w który model owija odpowiedź', () => {
    expect(tryParseJSON('```json\n{"a":1}\n```')).toEqual({ a: 1 });
  });

  it('nie gubi oskarżenia, gdy uzasadnienie zostało ucięte w pół zdania', () => {
    // Taka odpowiedź nie może dać undefined: wołający wziąłby fallback z accusedId: null
    // i awaria techniczna udawałaby „sprawę nierozstrzygniętą”.
    const raw =
      '{"accusedId":"S2","confidence":0.78,"reasoning":"Podejrzany S2 nie potrafił wyjaśnić, skąd';
    expect(tryParseJSON<any>(raw).accusedId).toBe('S2');
    expect(tryParseJSON<any>(raw).confidence).toBe(0.78);
    expect(tryParseJSON<any>(raw).reasoning).toContain('nie potrafił wyjaśnić');
  });

  it('ratuje uciętą tablicę obiektów, zachowując elementy kompletne', () => {
    const raw = '[{"id":"S1","ocena":"spójne"},{"id":"S2","ocena":"sprzecz';
    expect(tryParseJSON<any[]>(raw)).toHaveLength(2);
    expect(tryParseJSON<any[]>(raw)[1].id).toBe('S2');
  });

  it('naprawia przecinek wiszący przed nawiasem zamykającym', () => {
    expect(tryParseJSON('{"a":1,"b":2,}')).toEqual({ a: 1, b: 2 });
    expect(tryParseJSON('{"lista":[1,2,3,],}')).toEqual({ lista: [1, 2, 3] });
  });

  it('nie rusza przecinka WEWNĄTRZ stringa (naiwny regex psuł treść uzasadnienia)', () => {
    expect(tryParseJSON('{"reasoning":"świadek milczał, ] a potem wyszedł"}')).toEqual({
      reasoning: 'świadek milczał, ] a potem wyszedł',
    });
  });

  it('rozpoznaje tablicę najwyższego poziomu, choć w środku są obiekty', () => {
    // Sztywne „najpierw klamra” zwróciłoby tu pojedynczy obiekt zamiast tablicy.
    expect(tryParseJSON('[{"a":1}]')).toEqual([{ a: 1 }]);
  });

  it('bierze pierwszą kompletną wartość, gdy model dopisał drugi obiekt', () => {
    expect(tryParseJSON('{"a":1} {"b":2}')).toEqual({ a: 1 });
  });

  it('zwraca undefined dla prawdziwych śmieci', () => {
    expect(parseQuietly('')).toBeUndefined();
    expect(parseQuietly('Przepraszam, nie mogę odpowiedzieć na to pytanie.')).toBeUndefined();
    expect(parseQuietly('{{{{')).toBeUndefined();
    expect(parseQuietly('{"a": <|start_header_id|>}')).toBeUndefined();
  });

  it('loguje początek odpowiedzi, gdy parsowanie ostatecznie padnie', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      tryParseJSON('kompletnie nie-JSON-owa odpowiedź modelu');
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toContain('kompletnie nie-JSON-owa odpowiedź modelu');
    } finally {
      warn.mockRestore();
    }
  });
});

describe('degenerateOutput — odpowiedź zapętlona to awaria formatu', () => {
  it('ten sam znak kilkadziesiąt razy z rzędu (np. wykrzyknik) — zapętlenie, choć naprawa obcięcia zrobiłaby z tego obiekt', () => {
    const looped = `{"places": [{"key": "brama"}], "objects": [{"key": "klucz${'!'.repeat(400)}`;
    expect(degenerateOutput(looped)).toBe(true);
    expect(tryParseJSON(looped)).toBeDefined();
  });

  it('zwykły JSON, także z wcięciami i długim tekstem — nie', () => {
    expect(degenerateOutput(`{\n${' '.repeat(60)}"a": "zdanie z wielokropkiem... i myślnikiem — dalej"}`)).toBe(false);
  });
});
