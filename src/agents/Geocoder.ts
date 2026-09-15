import { GeoLocation } from '../types';

/** Wynik geokodowania. Rozróżnienie `far` / `not_found` / `error` jest celowe: wcześniej
 *  wszystkie trzy przypadki dawały to samo ciche `null`, więc UI kłamał („nie znaleziono"),
 *  gdy miejsce zostało znalezione i tylko odrzucone za odległość. */
export type GeocodeOutcome =
  | { status: 'ok'; location: GeoLocation; distanceKm: number | null }
  | { status: 'far'; location: GeoLocation; distanceKm: number }
  | { status: 'not_found' }
  | { status: 'error'; message: string };

interface NominatimResult {
  lat: string;
  lon: string;
  display_name: string;
  class?: string;
  type?: string;
  importance?: number;
  /** Rozbity adres (przy `addressdetails=1`) — z niego składamy czytelny zapis. */
  address?: Record<string, string | undefined>;
}

/** Powyżej tego dystansu wynik jest oznaczany jako `far` — NIE odrzucany. Alibi 300 km od
 *  miejsca zbrodni to materiał dowodowy, a nie błąd geokodera. Próg służy wyłącznie temu,
 *  żeby UI mogło zapytać autora „czy na pewno to miejsce?". */
export const FAR_DISTANCE_KM = 150;

const cache = new Map<string, GeocodeOutcome>();
/** Zapytania w toku. Mapa i edytor potrafią poprosić o ten sam adres, zanim pierwsza odpowiedź
 *  wróci — bez współdzielenia obietnicy każde takie wywołanie szło do Nominatim osobno,
 *  a limit usługi to jedno zapytanie na sekundę. */
const inflight = new Map<string, Promise<GeocodeOutcome>>();
let lastRequestAt = 0;

/** Odległość haversine w km. */
export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/** Usuwa numer lokalu/mieszkania i kod pocztowy — darmowe geokodery zwykle nie indeksują
 *  tej precyzji i zwracają zero wyników dla pełnego adresu, ale dobrze radzą sobie z samą
 *  ulicą + numerem + miastem. */
export function simplifyAddress(q: string): string {
  return normalizeAddress(q)
    .replace(/\b(lok|m|apt|mieszk)\.?\s*\d+\b/gi, '')
    .replace(/\b\d{2}-\d{3}\b/g, '')
    .replace(STREET_PREFIX_FALLBACK, '$1')
    .replace(/,\s*,/g, ',')
    .replace(/,\s*$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** „ul." i „ulica" przed nazwą ulicy. Nominatim NIE indeksuje tego skrótu: zapytanie
 *  „ul. Mokotowska 12, Warszawa" zwraca zero wyników, a „Mokotowska 12, Warszawa" trafia
 *  w budynek. Tak zapisuje adres praktycznie każdy polski użytkownik — i tak podpowiadał
 *  formularz — więc bez tej normalizacji geokoder zawodził niemal przy każdym adresie.
 *  Przedrostek nigdy nie pomaga w wyszukiwaniu, dlatego usuwamy go już przed PIERWSZĄ próbą. */
const STREET_PREFIX_ALWAYS = /(^|[\s,(])(?:ul\.\s*|ulica\s+)/gi;

/** Pozostałe przedrostki („al.", „pl.", „os."). Część z nich Nominatim rozumie („al.
 *  Jerozolimskie" działa), więc zdejmujemy je dopiero w próbie awaryjnej, gdy pierwsza
 *  nic nie dała — żeby nie psuć zapytań, które już trafiają. */
const STREET_PREFIX_FALLBACK = /(^|[\s,(])(?:al\.\s*|aleja\s+|aleje\s+|pl\.\s*|plac\s+|os\.\s*|osiedle\s+)/gi;

/** Adres w postaci, którą Nominatim rozumie: bez „ul.", z pojedynczymi spacjami. */
export function normalizeAddress(q: string): string {
  return q.replace(STREET_PREFIX_ALWAYS, '$1').replace(/\s{2,}/g, ' ').trim();
}

/** Typy obiektów OSM opisujące konkretny punkt adresowy — mają pierwszeństwo przed
 *  jednostkami administracyjnymi (miasto, województwo), bo zapytanie w tej aplikacji to
 *  prawie zawsze adres albo nazwa lokalu, nie region. */
const SPECIFIC_CLASSES = new Set(['place', 'building', 'amenity', 'shop', 'tourism', 'office', 'leisure']);
const SPECIFIC_TYPES = new Set(['house', 'building', 'residential', 'apartments', 'hotel', 'restaurant', 'bar', 'cafe']);
const ADMIN_TYPES = new Set(['administrative', 'state', 'region', 'county', 'province', 'country']);

/** Deterministyczny ranking kandydatów z Nominatim. Bliskość do środka mapy sprawy jest
 *  wyłącznie premią rozstrzygającą remis — NIGDY filtrem, inaczej odległe (ale poprawne)
 *  miejsce przegrywa z bliskim (ale błędnym). Eksportowane do testów. */
export function pickBestResult(
  results: NominatimResult[],
  biasCenter?: { lat: number; lng: number }
): NominatimResult | null {
  if (!Array.isArray(results) || results.length === 0) return null;

  const score = (r: NominatimResult): number => {
    let s = 0;
    if (r.type && ADMIN_TYPES.has(r.type)) s -= 40;
    if (r.type && SPECIFIC_TYPES.has(r.type)) s += 30;
    if (r.class && SPECIFIC_CLASSES.has(r.class)) s += 20;
    if (r.class === 'highway') s += 15; // ulica z numerem
    s += (typeof r.importance === 'number' ? r.importance : 0) * 10;
    if (biasCenter) {
      const d = distanceKm({ lat: parseFloat(r.lat), lng: parseFloat(r.lon) }, biasCenter);
      // Maksymalnie 8 pkt premii, malejąco — mniej niż różnica między typem konkretnym
      // a administracyjnym, więc nie potrafi samodzielnie przeważyć trafności typu.
      s += 8 / (1 + d / 25);
    }
    return s;
  };

  let best = results[0];
  let bestScore = score(results[0]);
  for (let i = 1; i < results.length; i++) {
    const sc = score(results[i]);
    if (sc > bestScore) {
      best = results[i];
      bestScore = sc;
    }
  }
  return best;
}

/** Czytelny adres: ulica z numerem, dzielnica, miasto.
 *
 *  Pełne `display_name` z Nominatim zaczyna się od nazwy lokalu stojącego pod adresem („Sucré,
 *  12, Mokotowska…"), a kończy województwem, kodem i krajem — i tak trafiało na mapę, ucięte w
 *  pół słowa. Składamy adres z pól `address`, pomijając nazwy lokali i poziomy administracyjne. */
export function formatAddress(r: Pick<NominatimResult, 'display_name' | 'address'>): string {
  const a = r.address ?? {};
  const street = [a.road ?? a.pedestrian ?? a.square ?? a.footway ?? a.path, a.house_number]
    .filter((x) => x && x.trim())
    .join(' ');
  const locality = a.city ?? a.town ?? a.village ?? a.municipality ?? a.hamlet;
  const district = a.suburb ?? a.city_district ?? a.quarter ?? a.neighbourhood;
  const parts = [street, district && district !== locality ? district : '', locality ?? ''].filter((p) => p && p.trim());
  if (parts.length > 0) return parts.join(', ');
  // Bez szczegółów adresu: pierwsze trzy człony pełnej nazwy, bez województwa, kodu i kraju.
  return (r.display_name ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 3)
    .join(', ');
}

export interface GeocodeOptions {
  /** Szukaj WYŁĄCZNIE w prostokącie wokół `biasCenter` (Nominatim `bounded=1`). Dla wolnych
   *  nazw z zeznań („Trattoria Nova", „dom") — bez tego trafiały do innych krajów. */
  bounded?: boolean;
  /** Promień prostokąta w km (domyślnie ok. 17 km — miękkie naprowadzenie). */
  radiusKm?: number;
}

/** Prostokąt `viewbox` wokół punktu: stopnie długości skalowane szerokością geograficzną. */
export function viewboxAround(center: { lat: number; lng: number }, radiusKm: number): string {
  const dLat = radiusKm / 111;
  const dLng = radiusKm / (111 * Math.max(0.2, Math.cos((center.lat * Math.PI) / 180)));
  return `${center.lng - dLng},${center.lat + dLat},${center.lng + dLng},${center.lat - dLat}`;
}

async function nominatimSearch(
  query: string,
  biasCenter?: { lat: number; lng: number },
  options: GeocodeOptions = {}
): Promise<GeoLocation | null> {
  const wait = Math.max(0, 1100 - (Date.now() - lastRequestAt));
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastRequestAt = Date.now();

  const params = new URLSearchParams({ q: query, format: 'json', limit: '5', addressdetails: '1' });
  if (biasCenter) {
    params.set('viewbox', viewboxAround(biasCenter, options.radiusKm ?? 17));
    params.set('bounded', options.bounded ? '1' : '0');
  }
  const res = await fetch(`https://nominatim.openstreetmap.org/search?${params}`);
  // Odpowiedź błędna (np. 429 przy przekroczonym limicie usługi) to AWARIA, a nie „nie
  // znaleziono". Wcześniej zamieniała się w pustą listę i edytor mówił autorowi, że adres jest
  // zły, choć adres był dobry, a usługa po prostu chwilowo odmówiła.
  if (!res.ok) throw new Error(`usługa geokodowania odpowiedziała błędem HTTP ${res.status}`);
  const results = await res.json();
  const top = pickBestResult(Array.isArray(results) ? results : [], biasCenter);
  return top ? { lat: parseFloat(top.lat), lng: parseFloat(top.lon), address: formatAddress(top) } : null;
}

/** Geokoduje nazwę/adres przez darmowe Nominatim (OpenStreetMap) — bez klucza API, zero kosztu.
 *  Cache w pamięci procesu + throttling ~1 zapytanie/s (limit Nominatim usage policy).
 *  Zwraca pełny wynik, żeby wołający mógł odróżnić „nie znaleziono" od „znaleziono daleko". */
export async function geocodeDetailed(
  query: string,
  biasCenter?: { lat: number; lng: number },
  options: GeocodeOptions = {}
): Promise<GeocodeOutcome> {
  // Klucz pamięci podręcznej liczony z adresu po normalizacji — „ul. Mokotowska 12" i
  // „Mokotowska 12" to ten sam adres i nie mogą iść do usługi dwa razy. Wyszukiwanie zawężone
  // do obszaru sprawy to inne pytanie niż swobodne, więc ma osobny klucz.
  const trimmed = normalizeAddress(query.trim());
  const plainKey = trimmed.toLowerCase();
  if (!plainKey) return { status: 'not_found' };
  const key = options.bounded && biasCenter ? `bounded:${options.radiusKm ?? 17}:${plainKey}` : plainKey;
  const cached = cache.get(key);
  if (cached) return cached;
  const pending = inflight.get(key);
  if (pending) return pending;

  const request = resolveOutcome(trimmed, key, query, biasCenter, options);
  inflight.set(key, request);
  try {
    return await request;
  } finally {
    inflight.delete(key);
  }
}

async function resolveOutcome(
  trimmed: string,
  key: string,
  query: string,
  biasCenter?: { lat: number; lng: number },
  options: GeocodeOptions = {}
): Promise<GeocodeOutcome> {
  try {
    let loc = await nominatimSearch(trimmed, biasCenter, options);

    // Pełny adres (np. z numerem lokalu, kodem pocztowym) czasem nie daje wyniku —
    // druga próba na uproszczonej wersji, tylko gdy faktycznie się różni od oryginału.
    if (!loc) {
      const simplified = simplifyAddress(trimmed);
      if (simplified && simplified.toLowerCase() !== trimmed.toLowerCase() && simplified.length >= 4) {
        loc = await nominatimSearch(simplified, biasCenter, options);
      }
    }

    let outcome: GeocodeOutcome;
    if (!loc) {
      console.info('[Geocoder] brak wyniku dla:', query);
      outcome = { status: 'not_found' };
    } else {
      const d = biasCenter ? distanceKm(loc, biasCenter) : null;
      outcome =
        d !== null && d > FAR_DISTANCE_KM
          ? { status: 'far', location: loc, distanceKm: d }
          : { status: 'ok', location: loc, distanceKm: d };
    }
    cache.set(key, outcome);
    return outcome;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.warn('[Geocoder] geokodowanie nieudane:', query, e);
    // Awarii sieci NIE zapisujemy w cache: chwilowy brak łączności trwale blokowałby
    // ten adres do końca sesji, a ponowna próba po powrocie sieci nic by nie dała.
    return { status: 'error', message };
  }
}

/** Obszar, w którym szukamy wolnych nazw miejsc z zeznań, i twarda granica odległości wyniku. */
export const MENTION_RADIUS_KM = 40;
export const MENTION_MAX_KM = 60;

/** Geokodowanie nazwy miejsca wymienionej przez świadka — ZAWSZE w obrębie sprawy.
 *
 *  W odróżnieniu od adresu wpisanego przez autora (który może legalnie leżeć 300 km dalej — alibi),
 *  wolna nazwa z zeznania nie niesie żadnej informacji o kraju ani mieście. Szukana po całym
 *  świecie trafiała w przypadkowe miejsca o tej samej nazwie (Kijów, Słowacja, Bułgaria). Dlatego:
 *  bez środka sprawy nie geokodujemy wcale, szukamy tylko w prostokącie wokół niego, a wynik
 *  dalszy niż MENTION_MAX_KM odrzucamy. */
export async function geocodeMention(
  name: string,
  centre: { lat: number; lng: number } | null
): Promise<GeoLocation | null> {
  if (!centre) return null;
  const outcome = await geocodeDetailed(name, centre, { bounded: true, radiusKm: MENTION_RADIUS_KM });
  if (outcome.status !== 'ok') return null;
  return outcome.distanceKm !== null && outcome.distanceKm > MENTION_MAX_KM ? null : outcome.location;
}

/** Wygodny wariant dla wołających, którym wystarcza „są współrzędne albo ich nie ma".
 *  Wynik `far` jest tu AKCEPTOWANY — odległe miejsce nadal jest miejscem. */
export async function geocodeLocation(
  query: string,
  biasCenter?: { lat: number; lng: number }
): Promise<GeoLocation | null> {
  const outcome = await geocodeDetailed(query, biasCenter);
  return outcome.status === 'ok' || outcome.status === 'far' ? outcome.location : null;
}
