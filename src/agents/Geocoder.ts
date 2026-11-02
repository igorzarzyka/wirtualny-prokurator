import { GeoLocation } from '../types';

/** Wynik geokodowania. `far`, `not_found` i `error` są rozróżnione, żeby UI mówiło, co się stało. */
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
  /** Adres rozbity na części (przy `addressdetails=1`). */
  address?: Record<string, string | undefined>;
}

/** Powyżej tej odległości wynik jest oznaczany jako `far`, a nie odrzucany — UI pyta autora o potwierdzenie. */
export const FAR_DISTANCE_KM = 150;

const cache = new Map<string, GeocodeOutcome>();
/** Zapytania w toku — ten sam adres nie idzie do Nominatim dwa razy (limit: jedno zapytanie na sekundę). */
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

/** Usuwa numer lokalu i kod pocztowy — darmowe geokodery lepiej radzą sobie z samą ulicą, numerem i miastem. */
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

/** „ul.” i „ulica” przed nazwą. Nominatim nie zna tego skrótu, więc usuwamy go już przy pierwszej próbie. */
const STREET_PREFIX_ALWAYS = /(^|[\s,(])(?:ul\.\s*|ulica\s+)/gi;

/** Pozostałe skróty („al.”, „pl.”, „os.”) zdejmujemy dopiero w drugiej próbie, bo część z nich Nominatim rozumie. */
const STREET_PREFIX_FALLBACK = /(^|[\s,(])(?:al\.\s*|aleja\s+|aleje\s+|pl\.\s*|plac\s+|os\.\s*|osiedle\s+)/gi;

/** Adres w postaci dla Nominatim: bez „ul.”, z pojedynczymi spacjami. */
export function normalizeAddress(q: string): string {
  return q.replace(STREET_PREFIX_ALWAYS, '$1').replace(/\s{2,}/g, ' ').trim();
}

/** Typy obiektów OSM dla konkretnego adresu — mają pierwszeństwo przed jednostkami administracyjnymi. */
const SPECIFIC_CLASSES = new Set(['place', 'building', 'amenity', 'shop', 'tourism', 'office', 'leisure']);
const SPECIFIC_TYPES = new Set(['house', 'building', 'residential', 'apartments', 'hotel', 'restaurant', 'bar', 'cafe']);
const ADMIN_TYPES = new Set(['administrative', 'state', 'region', 'county', 'province', 'country']);

/**
 * Ranking kandydatów z Nominatim. Bliskość do środka mapy tylko rozstrzyga remis, nie filtruje. Eksportowane do
 * testów.
 */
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
    if (r.class === 'highway') s += 15;  // ulica z numerem
    s += (typeof r.importance === 'number' ? r.importance : 0) * 10;
    if (biasCenter) {
      const d = distanceKm({ lat: parseFloat(r.lat), lng: parseFloat(r.lon) }, biasCenter);
      // Premia za bliskość: najwyżej 8 pkt, mniej niż różnica między typami.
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

/** Czytelny adres: ulica z numerem, dzielnica, miasto — z pól `address`, bez nazw lokali i województwa. */
export function formatAddress(r: Pick<NominatimResult, 'display_name' | 'address'>): string {
  const a = r.address ?? {};
  const street = [a.road ?? a.pedestrian ?? a.square ?? a.footway ?? a.path, a.house_number]
    .filter((x) => x && x.trim())
    .join(' ');
  const locality = a.city ?? a.town ?? a.village ?? a.municipality ?? a.hamlet;
  const district = a.suburb ?? a.city_district ?? a.quarter ?? a.neighbourhood;
  const parts = [street, district && district !== locality ? district : '', locality ?? ''].filter((p) => p && p.trim());
  if (parts.length > 0) return parts.join(', ');
  // Bez szczegółów adresu: trzy pierwsze człony pełnej nazwy.
  return (r.display_name ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 3)
    .join(', ');
}

export interface GeocodeOptions {
  /** Szukaj tylko w prostokącie wokół `biasCenter` (`bounded=1`) — dla nazw z zeznań. */
  bounded?: boolean;
  /** Promień prostokąta w km (domyślnie ok. 17 km). */
  radiusKm?: number;
}

/** Prostokąt `viewbox` wokół punktu (długość skalowana szerokością geograficzną). */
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
  // Błąd odpowiedzi (np. 429) to awaria, a nie „nie znaleziono”.
  if (!res.ok) throw new Error(`usługa geokodowania odpowiedziała błędem HTTP ${res.status}`);
  const results = await res.json();
  const top = pickBestResult(Array.isArray(results) ? results : [], biasCenter);
  return top ? { lat: parseFloat(top.lat), lng: parseFloat(top.lon), address: formatAddress(top) } : null;
}

/**
 * Geokoduje adres przez Nominatim (OpenStreetMap), bez klucza API. Pamięć podręczna i ograniczenie do ~1
 * zapytania/s. Zwraca pełny wynik, żeby odróżnić „nie znaleziono” od „daleko”.
 */
export async function geocodeDetailed(
  query: string,
  biasCenter?: { lat: number; lng: number },
  options: GeocodeOptions = {}
): Promise<GeocodeOutcome> {
  // Klucz pamięci z adresu po normalizacji. Wyszukiwanie w obszarze sprawy ma osobny klucz.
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

    // Gdy pełny adres nic nie daje — druga próba na uproszczonym.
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
    // Błędów sieci nie zapisujemy w pamięci podręcznej.
    return { status: 'error', message };
  }
}

/** Obszar wyszukiwania nazw z zeznań i maksymalna odległość wyniku. */
export const MENTION_RADIUS_KM = 40;
export const MENTION_MAX_KM = 60;

/**
 * Wynik dla wołającego, który musi odróżnić brak wyniku od awarii. `retry` znaczy: spróbuj ponownie, nie
 * zapisuj braku.
 */
export type Resolution =
  | { kind: 'located'; location: GeoLocation }
  | { kind: 'absent' }
  | { kind: 'retry'; message: string };

/** Adres z akt — wynik odległy jest przyjmowany. */
export async function resolveLocation(
  query: string,
  biasCenter?: { lat: number; lng: number }
): Promise<Resolution> {
  const outcome = await geocodeDetailed(query, biasCenter);
  if (outcome.status === 'ok' || outcome.status === 'far') return { kind: 'located', location: outcome.location };
  return outcome.status === 'error' ? { kind: 'retry', message: outcome.message } : { kind: 'absent' };
}

/**
 * Nazwa miejsca z zeznania — tylko w obszarze sprawy i nie dalej niż MENTION_MAX_KM. Bez środka sprawy nie
 * geokodujemy.
 */
export async function resolveMention(
  name: string,
  centre: { lat: number; lng: number } | null
): Promise<Resolution> {
  if (!centre) return { kind: 'absent' };
  const outcome = await geocodeDetailed(name, centre, { bounded: true, radiusKm: MENTION_RADIUS_KM });
  if (outcome.status === 'error') return { kind: 'retry', message: outcome.message };
  if (outcome.status !== 'ok') return { kind: 'absent' };
  const tooFar = outcome.distanceKm !== null && outcome.distanceKm > MENTION_MAX_KM;
  return tooFar ? { kind: 'absent' } : { kind: 'located', location: outcome.location };
}
