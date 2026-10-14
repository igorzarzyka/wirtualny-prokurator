import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  distanceKm,
  formatAddress,
  geocodeDetailed,
  resolveLocation,
  resolveMention,
  normalizeAddress,
  pickBestResult,
  simplifyAddress,
  viewboxAround,
} from './Geocoder';

describe('distanceKm', () => {
  it('zwraca 0 dla identycznych punktów', () => {
    expect(distanceKm({ lat: 52.2297, lng: 21.0122 }, { lat: 52.2297, lng: 21.0122 })).toBeCloseTo(0, 5);
  });

  it('poprawnie liczy odległość Warszawa–Kraków (ok. 250-260 km w linii prostej)', () => {
    const warszawa = { lat: 52.2297, lng: 21.0122 };
    const krakow = { lat: 50.0647, lng: 19.945 };
    const d = distanceKm(warszawa, krakow);
    expect(d).toBeGreaterThan(240);
    expect(d).toBeLessThan(270);
  });
});

describe('simplifyAddress', () => {
  it('usuwa numer lokalu/mieszkania', () => {
    expect(simplifyAddress('ul. Testowa 5 lok. 27')).not.toMatch(/lok\.?\s*27/i);
    expect(simplifyAddress('ul. Testowa 5 m. 12')).not.toMatch(/m\.?\s*12/i);
  });

  it('usuwa kod pocztowy', () => {
    expect(simplifyAddress('ul. Testowa 5, 00-001 Warszawa')).not.toMatch(/00-001/);
  });

  it('sprząta podwójne przecinki i końcowy przecinek po usunięciach', () => {
    const result = simplifyAddress('ul. Testowa 5, lok. 27, 00-001 Warszawa');
    expect(result).not.toMatch(/,\s*,/);
    expect(result.endsWith(',')).toBe(false);
  });

  it('zostawia ulicę, numer i miasto — usuwa tylko to, czego geokoder nie rozumie', () => {
    expect(simplifyAddress('ul. Testowa 5, Warszawa')).toBe('Testowa 5, Warszawa');
  });

  it('w próbie awaryjnej zdejmuje też „al.", „pl." i „os."', () => {
    expect(simplifyAddress('pl. Defilad 1, Warszawa')).toBe('Defilad 1, Warszawa');
    expect(simplifyAddress('os. Tysiąclecia 10, Katowice')).toBe('Tysiąclecia 10, Katowice');
    expect(simplifyAddress('al. Jerozolimskie 65, Warszawa')).toBe('Jerozolimskie 65, Warszawa');
  });
});

describe('normalizeAddress — przedrostek „ul." nigdy nie trafia do geokodera', () => {
  // Nominatim zwraca ZERO wyników dla „ul. Mokotowska 12, Warszawa", a znajduje budynek dla
  // „Mokotowska 12, Warszawa". Tak pisze adres każdy polski użytkownik.
  it('usuwa „ul." ze spacją i bez, w dowolnej wielkości liter', () => {
    expect(normalizeAddress('ul. Mokotowska 12, Warszawa')).toBe('Mokotowska 12, Warszawa');
    expect(normalizeAddress('ul.Mokotowska 12, Warszawa')).toBe('Mokotowska 12, Warszawa');
    expect(normalizeAddress('UL. Mokotowska 12, Warszawa')).toBe('Mokotowska 12, Warszawa');
  });

  it('usuwa pełne słowo „ulica" i przedrostek w środku zapisu', () => {
    expect(normalizeAddress('ulica Grójecka 88, Warszawa')).toBe('Grójecka 88, Warszawa');
    expect(normalizeAddress('Warszawa, ul. Grójecka 88')).toBe('Warszawa, Grójecka 88');
  });

  it('nie rusza ulic, których nazwa tylko zaczyna się tak samo', () => {
    expect(normalizeAddress('Ułańska 5, Warszawa')).toBe('Ułańska 5, Warszawa');
    expect(normalizeAddress('Ulicowa 7, Kraków')).toBe('Ulicowa 7, Kraków');
  });

  it('nie rusza „al." — Nominatim ten przedrostek rozumie', () => {
    expect(normalizeAddress('al. Jerozolimskie 65, Warszawa')).toBe('al. Jerozolimskie 65, Warszawa');
  });
});

describe('geocodeDetailed — co naprawdę idzie do usługi i jak czytamy odpowiedź', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const hit = [
    { lat: '52.2238', lon: '21.0194', display_name: '12, Mokotowska, Warszawa', class: 'building', type: 'yes', importance: 0.3 },
  ];

  it('wysyła adres bez „ul." i znajduje miejsce', async () => {
    const fetchMock = vi.fn(async (_url: string) => ({ ok: true, status: 200, json: async () => hit }));
    vi.stubGlobal('fetch', fetchMock);
    const out = await geocodeDetailed('ul. Testowa-Normalizacja 12, Warszawa');
    expect(out.status).toBe('ok');
    const sentQuery = new URL(String(fetchMock.mock.calls[0][0])).searchParams.get('q');
    expect(sentQuery).toBe('Testowa-Normalizacja 12, Warszawa');
  });

  it('odmowa usługi (HTTP 429) to błąd połączenia, a NIE „nie znaleziono adresu"', async () => {
    const fetchMock = vi.fn(async (_url: string) => ({ ok: false, status: 429, json: async () => [] }));
    vi.stubGlobal('fetch', fetchMock);
    const out = await geocodeDetailed('Testowa-Limit 1, Warszawa');
    expect(out.status).toBe('error');
    if (out.status === 'error') expect(out.message).toContain('429');
  });

  it('błędu połączenia nie zapamiętuje — ponowna próba naprawdę pyta usługę', async () => {
    const fetchMock = vi.fn(async (_url: string) => ({ ok: false, status: 503, json: async () => [] }));
    vi.stubGlobal('fetch', fetchMock);
    await geocodeDetailed('Testowa-Ponowienie 2, Warszawa');
    await geocodeDetailed('Testowa-Ponowienie 2, Warszawa');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('resolveMention — wolne nazwy z zeznań tylko w obszarze sprawy', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  const warszawa = { lat: 52.23, lng: 21.01 };
  const result = (lat: string, lon: string) => [
    { lat, lon, display_name: 'Trattoria', class: 'amenity', type: 'restaurant', importance: 0.2 },
  ];

  it('bez środka sprawy nie pyta usługi wcale', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(await resolveMention('Trattoria Testowa-Bez-Srodka', null)).toEqual({ kind: 'absent' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('pyta z bounded=1 i odrzuca wynik spoza obszaru (Kijów dla restauracji z Warszawy)', async () => {
    const fetchMock = vi.fn(async (_url: string) => ({ ok: true, status: 200, json: async () => result('50.45', '30.52') }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await resolveMention('Trattoria Testowa-Kijow', warszawa)).toEqual({ kind: 'absent' });
    expect(new URL(String(fetchMock.mock.calls[0][0])).searchParams.get('bounded')).toBe('1');
  });

  it('przyjmuje wynik w obszarze sprawy', async () => {
    const fetchMock = vi.fn(async (_url: string) => ({ ok: true, status: 200, json: async () => result('52.21', '21.02') }));
    vi.stubGlobal('fetch', fetchMock);
    const out = await resolveMention('Trattoria Testowa-Warszawa', warszawa);
    expect(out.kind === 'located' ? out.location.lat : null).toBeCloseTo(52.21);
  });

  it('prostokąt wyszukiwania ma zadany promień w obie strony', () => {
    const [west, north, east, south] = viewboxAround(warszawa, 40).split(',').map(Number);
    expect(north - south).toBeCloseTo(80 / 111, 2);
    expect(distanceKm({ lat: warszawa.lat, lng: west }, { lat: warszawa.lat, lng: east })).toBeCloseTo(80, 0);
  });
});

describe('formatAddress — czytelny adres zamiast surowego zapisu geokodera', () => {
  it('pomija nazwę lokalu, województwo, kod i kraj', () => {
    const result = formatAddress({
      display_name: 'Sucré, 12, Mokotowska, Krucza, Śródmieście Południowe, Śródmieście, Warszawa, województwo mazowieckie, 00-561, Polska',
      address: {
        amenity: 'Sucré',
        house_number: '12',
        road: 'Mokotowska',
        quarter: 'Krucza',
        suburb: 'Śródmieście',
        city: 'Warszawa',
        state: 'województwo mazowieckie',
        postcode: '00-561',
        country: 'Polska',
      },
    });
    expect(result).toBe('Mokotowska 12, Śródmieście, Warszawa');
  });

  it('miejscowość bez ulicy zostaje samą miejscowością', () => {
    expect(formatAddress({ display_name: 'Katowice, województwo śląskie, Polska', address: { city: 'Katowice', state: 'województwo śląskie' } })).toBe(
      'Katowice'
    );
  });

  it('bez rozbitego adresu bierze pierwsze trzy człony pełnej nazwy', () => {
    expect(formatAddress({ display_name: 'A, B, C, D, E' })).toBe('A, B, C');
  });
});

describe('pickBestResult', () => {
  const warszawa = { lat: 52.2297, lng: 21.0122 };
  const konkretnyAdresWKatowicach = {
    lat: '50.2649',
    lon: '19.0238',
    display_name: 'ul. Testowa 5, Katowice',
    class: 'building',
    type: 'house',
    importance: 0.3,
  };
  const wojewodztwoMazowieckie = {
    lat: '52.3000',
    lon: '21.0000',
    display_name: 'województwo mazowieckie',
    class: 'boundary',
    type: 'administrative',
    importance: 0.7,
  };

  it('zwraca null dla pustej listy', () => {
    expect(pickBestResult([], warszawa)).toBeNull();
  });

  it('woli konkretny adres od jednostki administracyjnej, nawet gdy ta druga jest bliżej', () => {
    // Bliskość do środka sprawy nie rozstrzyga samodzielnie — inaczej "Katowice" przegrywałyby
    // z byle czym pod Warszawą.
    const best = pickBestResult([wojewodztwoMazowieckie, konkretnyAdresWKatowicach], warszawa);
    expect(best?.display_name).toBe('ul. Testowa 5, Katowice');
  });

  it('NIE odrzuca wyniku odległego o setki kilometrów — alibi 300 km stąd to dowód', () => {
    const best = pickBestResult([konkretnyAdresWKatowicach], warszawa);
    expect(best).not.toBeNull();
    expect(distanceKm({ lat: 50.2649, lng: 19.0238 }, warszawa)).toBeGreaterThan(150);
  });

  it('przy równym typie rozstrzyga bliskość do środka sprawy', () => {
    const blisko = { lat: '52.2400', lon: '21.0200', display_name: 'Testowa, Warszawa', class: 'building', type: 'house', importance: 0.3 };
    const best = pickBestResult([konkretnyAdresWKatowicach, blisko], warszawa);
    expect(best?.display_name).toBe('Testowa, Warszawa');
  });

  it('jest deterministyczny — ten sam wynik przy powtórzeniu', () => {
    const input = [wojewodztwoMazowieckie, konkretnyAdresWKatowicach];
    expect(pickBestResult(input, warszawa)).toBe(pickBestResult(input, warszawa));
  });

  it('działa bez podanego środka mapy', () => {
    expect(pickBestResult([wojewodztwoMazowieckie, konkretnyAdresWKatowicach])?.display_name).toBe(
      'ul. Testowa 5, Katowice'
    );
  });
});

describe('resolveLocation / resolveMention — awaria usługi to nie brak miejsca', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const hit = [
    { lat: '52.2238', lon: '21.0194', display_name: '12, Mokotowska, Warszawa', class: 'building', type: 'yes', importance: 0.3 },
  ];

  it('odmowa usługi prosi o ponowienie, zamiast trwale kasować pinezkę', async () => {
    // Chwilowy błąd usługi nie może wrócić jako „nie znaleziono" — wołający zapisałby ten brak na stałe
    // i liczba pinezek różniłaby się między uruchomieniami tej samej sprawy.
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 429, json: async () => [] })));
    const out = await resolveLocation('Testowa-Odmowa 9, Warszawa');
    expect(out.kind).toBe('retry');
  });

  it('brak wyniku to brak miejsca — bez ponawiania w kółko', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => [] })));
    expect((await resolveLocation('Testowa-Pustka 9, Warszawa')).kind).toBe('absent');
  });

  it('znaleziony adres wraca jako miejsce', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => hit })));
    const out = await resolveLocation('Testowa-Trafiona 12, Warszawa');
    expect(out.kind).toBe('located');
  });

  it('ta sama zasada obowiązuje wolne nazwy z zeznań', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503, json: async () => [] })));
    const out = await resolveMention('Trattoria Testowa-Awaria', { lat: 52.23, lng: 21.01 });
    expect(out.kind).toBe('retry');
  });
});
