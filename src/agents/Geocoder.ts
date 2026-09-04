import { GeoLocation } from '../types';

const cache = new Map<string, GeoLocation | null>();
let lastRequestAt = 0;

/** Odległość haversine w km — do odrzucania wildly-nietrafionych wyników geokodowania. */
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
  return q
    .replace(/\b(lok|m|apt|mieszk)\.?\s*\d+\b/gi, '')
    .replace(/\b\d{2}-\d{3}\b/g, '')
    .replace(/,\s*,/g, ',')
    .replace(/,\s*$/, '')
    .trim();
}

async function nominatimSearch(query: string, biasCenter?: { lat: number; lng: number }): Promise<GeoLocation | null> {
  const wait = Math.max(0, 1100 - (Date.now() - lastRequestAt));
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastRequestAt = Date.now();

  const params = new URLSearchParams({ q: query, format: 'json', limit: '1' });
  if (biasCenter) {
    const d = 0.15; // ~15-20km w stopniach — miękkie naprowadzenie na okolicę sprawy
    params.set('viewbox', `${biasCenter.lng - d},${biasCenter.lat + d},${biasCenter.lng + d},${biasCenter.lat - d}`);
    params.set('bounded', '0');
  }
  const res = await fetch(`https://nominatim.openstreetmap.org/search?${params}`);
  const results = res.ok ? await res.json() : [];
  const top = Array.isArray(results) ? results[0] : null;
  return top ? { lat: parseFloat(top.lat), lng: parseFloat(top.lon), address: top.display_name } : null;
}

/** Geokoduje nazwę/adres wspomniany w zeznaniu przez darmowe Nominatim (OpenStreetMap) —
 *  bez klucza API, zero kosztu. Cache w pamięci procesu + throttling ~1 zapytanie/s
 *  (limit Nominatim usage policy). `biasCenter` (środek mapy sprawy) naprowadza wyniki
 *  na właściwą okolicę bez sztywnego ograniczania — świadek nie musi podać pełnego adresu,
 *  wystarczy nazwa, żeby prokurator sam ustalił, gdzie to jest, na żywo, bez wcześniej
 *  wpisanej listy miejsc. */
export async function geocodeLocation(
  query: string,
  biasCenter?: { lat: number; lng: number }
): Promise<GeoLocation | null> {
  const trimmed = query.trim();
  const key = trimmed.toLowerCase();
  if (!key) return null;
  if (cache.has(key)) return cache.get(key)!;

  try {
    let loc = await nominatimSearch(trimmed, biasCenter);

    // Pełny adres (np. z numerem lokalu, kodem pocztowym) czasem nie daje wyniku —
    // druga próba na uproszczonej wersji, tylko gdy faktycznie się różni od oryginału.
    if (!loc) {
      const simplified = simplifyAddress(trimmed);
      if (simplified && simplified.toLowerCase() !== key && simplified.length >= 4) {
        loc = await nominatimSearch(simplified, biasCenter);
      }
    }

    // Odrzucamy wildly-nietrafiony wynik (inne miasto/kraj) zamiast mylić na mapie.
    if (loc && biasCenter && distanceKm(loc, biasCenter) > 150) {
      console.info('[Geocoder] wynik zbyt daleko od sprawy, odrzucam:', query, '→', loc.address);
      loc = null;
    }

    if (!loc) console.info('[Geocoder] brak wyniku dla:', query);
    cache.set(key, loc);
    return loc;
  } catch (e) {
    console.warn('[Geocoder] geokodowanie nieudane:', query, e);
    cache.set(key, null);
    return null;
  }
}
