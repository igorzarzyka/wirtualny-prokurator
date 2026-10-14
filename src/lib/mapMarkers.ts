/** Pinezki mapy sprawy — czysta logika, wyjęta z komponentu Leaflet, żeby dało się ją testować.
 *
 *  Reguła koloru jest JEDNA i ta sama w legendzie, liście i na pinezce:
 *  - ciemny romb z czerwoną obwódką — miejsce znalezienia ciała (dowód `kind: 'scene'`),
 *  - kolor osoby — osoba, której PRZEDSTAWIONO dowód (z transkryptu) albo która wspomniała
 *    miejsce,
 *  - szary — w tym miejscu zbiegają się wkłady kilku różnych osób. */

import type { CaseData, GeoLocation, LocationMention, Message } from '../types';
import { addressKey, addressesCompatible } from './addressKey';
import { crimeSceneEvidence } from './caseAccess';
import { mentionsStreet, streetPart } from './facts';

export const SUSPECT_HEX: Record<string, string> = {
  amber: '#f59e0b',
  cyan: '#06b6d4',
  rose: '#f43f5e',
  violet: '#8b5cf6',
  emerald: '#10b981',
};
export const CRIME_HEX = '#dc2626';
/** Wypełnienie znacznika miejsca zbrodni — ciemne, żeby różnił się od KAŻDEJ osoby nie tylko
 *  odcieniem (czerwień zbrodni i róż osoby „rose" są trudne do odróżnienia), ale i kształtem. */
export const CRIME_FILL_HEX = '#111827';
export const SHARED_HEX = '#94a3b8';
export const CRIME_SCENE_LABEL = 'Miejsce znalezienia ciała';

export type Prominence = 'mentioned' | 'cited' | 'crime';

export interface MentionEntry {
  suspectId: string;
  suspectName: string;
  suspectColorHex: string;
  quote: string;
}

/** Jeden dowód znaleziony w tym miejscu — kilka może współistnieć na jednym pinie. */
export interface EvidenceContribution {
  evidenceId: string;
  label: string;
  description: string;
  time?: string;
  kind: Prominence;
  /** Osoba, której dowód przedstawiono (albo jedyna, której dotyczy). */
  personId?: string;
}

export interface MapMarker {
  id: string;
  location: GeoLocation;
  label: string;
  color: string;
  prominence: Prominence;
  time?: string;
  /** Wszystkie osoby, których wkłady są w tym punkcie — do kropek na liście. */
  people: string[];
  mentions: MentionEntry[];
  contributions: EvidenceContribution[];
  /** Adres do wyświetlenia: wpisany przez autora sprawy, a gdy go brak — z geokodera. */
  displayAddress: string;
  /** Klucz adresu wpisanego przez autora (ulica + numer). Pinezki o różnych kluczach nigdy się nie
   *  scalają, choćby leżały kilka metrów od siebie. */
  addressKey?: string | null;
}

export interface MarkerInputs {
  caseData: CaseData;
  /** Dowód → osoba, której go przedstawiono. Dowody spoza tej mapy nie są jeszcze na mapie. */
  citedTargets: Record<string, string>;
  locationMentions: LocationMention[];
  /** Współrzędne ustalone w tej sesji dla dowodów bez zapisanego `location`. */
  evidenceGeo?: Record<string, GeoLocation | null>;
  /** Współrzędne nazw miejsc wymienionych przez świadków. */
  mentionGeo?: Record<string, GeoLocation | null>;
}

type Evidence = CaseData['keyEvidence'][number];

function plain(s: string): string {
  return (s ?? '').toLowerCase().replace(/[^a-ząćęłńóśźż0-9]+/g, ' ').trim();
}

function words(s: string): string[] {
  return plain(s).split(' ').filter((w) => w.length >= 4);
}

/** Czy tekst dowodu opisuje nazwę miejsca: zawiera ją w całości albo KAŻDE znaczące słowo nazwy
 *  ma w tym tekście słowo o wspólnym rdzeniu (odmiana: „Trattorii Nova" ↔ „Trattoria Nova"). */
function textNamesPlace(text: string, name: string): boolean {
  const t = plain(text);
  const n = plain(name);
  if (n.length >= 4 && t.includes(n)) return true;
  const nameWords = words(name);
  if (nameWords.length === 0) return false;
  const textStems = new Set(words(text).map((w) => w.slice(0, 5)));
  return nameWords.every((w) => textStems.has(w.slice(0, 5)));
}

/** Dowód z akt, który opisuje miejsce wymienione przez świadka — tylko dowód, który MA gdzie
 *  stanąć (współrzędne albo adres). Najpierw po etykiecie, potem po adresie, na końcu po opisie;
 *  kilka równie dobrych dopasowań = niejednoznaczność, więc `null` zamiast zgadywania.
 *
 *  Nazwa ze zeznania wysłana do geokodera jako wolny tekst może wylądować w innym kraju, choć autor
 *  sprawy wpisał już adres tego miejsca przy dowodzie. Ręcznie wpisana lokalizacja z akt ma zawsze
 *  pierwszeństwo przed zgadywaniem geokodera. */
export function matchMentionToEvidence(name: string, caseData: CaseData): Evidence | null {
  const candidates = (caseData.keyEvidence ?? []).filter((e) => e.location || (e.address ?? '').trim() !== '');
  // Kilka równie dobrych dopasowań: gdy jest wśród nich miejsce zdarzenia, to o nim mówi świadek
  // („hala przy Długiej" — na tej ulicy stoją i miejsce zdarzenia, i koniec przejazdu taksówką).
  const pick = (hits: Evidence[]) => (hits.length === 1 ? hits[0] : hits.find((e) => e.kind === 'scene') ?? null);
  for (const field of ['label', 'address'] as const) {
    const hits = candidates.filter((e) => textNamesPlace(String(e[field] ?? ''), name));
    if (hits.length > 0) return pick(hits);
  }
  // Sama ulica (bez numeru) w nazwie ze zeznania — dopasowanie po adresie dowodu, ZANIM po opisie:
  // opis innego dowodu wymieniający tę ulicę mimochodem nie może przejąć wzmianki.
  const byStreet = candidates.filter((e) => {
    const street = streetPart(e.address ?? e.location?.address ?? '').replace(/(?:\s+\d+[a-z]?)+$/, '').trim();
    return street.length >= 4 && mentionsStreet(plain(name), street);
  });
  if (byStreet.length > 0) return pick(byStreet);
  const hits = candidates.filter((e) => textNamesPlace(String(e.description ?? ''), name));
  return hits.length > 0 ? pick(hits) : null;
}

/** Środek sprawy — punkt odniesienia dla geokodowania wolnych nazw z zeznań. Bez niego nie wiemy,
 *  gdzie szukać, a szukanie po całym świecie daje Kijów i Bułgarię. */
export function caseCentre(
  caseData: CaseData,
  evidenceGeo: Record<string, GeoLocation | null> = {}
): { lat: number; lng: number } | null {
  if (caseData.mapConfig?.center) return caseData.mapConfig.center;
  const scene = crimeSceneEvidence(caseData);
  const loc = scene ? scene.location ?? evidenceGeo[scene.id] ?? undefined : undefined;
  return loc ? { lat: loc.lat, lng: loc.lng } : null;
}

/** Komu przedstawiono dany dowód — pierwsze pytanie prokuratora, które go cytuje. */
export function evidenceTargets(messages: Message[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of messages ?? []) {
    if (m.sender !== 'prosecutor' || m.isAdmonition || !m.citedEvidenceId || !m.suspectId) continue;
    if (!(m.citedEvidenceId in out)) out[m.citedEvidenceId] = m.suspectId;
  }
  return out;
}

export function buildMapMarkers(input: MarkerInputs): MapMarker[] {
  const { caseData, citedTargets, locationMentions } = input;
  const evidenceGeo = input.evidenceGeo ?? {};
  const mentionGeo = input.mentionGeo ?? {};
  const known: Record<string, GeoLocation> = caseData.knownLocations ?? {};
  const suspectById = new Map(caseData.suspects.map((s) => [s.id as string, s]));
  const colorOf = (id: string): string => {
    const s = suspectById.get(id);
    return s ? SUSPECT_HEX[s.color] ?? SHARED_HEX : SHARED_HEX;
  };
  const locationOf = (e: Evidence): GeoLocation | undefined => e.location ?? evidenceGeo[e.id] ?? undefined;

  // Wkłady przy tej samej współrzędnej SCALAJĄ SIĘ w jeden pin zamiast znikać.
  const keyOf = (loc: GeoLocation) => `${loc.lat.toFixed(4)},${loc.lng.toFixed(4)}`;
  const rank: Record<Prominence, number> = { crime: 2, cited: 1, mentioned: 0 };
  const byCoord = new Map<string, MapMarker>();
  // Ten sam budynek geokodowany dwa razy (adres dowodu i adres miejsca zdarzenia) potrafi dać
  // punkty oddalone o kilka metrów — dwie pinezki leżałyby jedna na drugiej, a znacznik miejsca
  // znalezienia ciała chowałby się pod zwykłą pinezką. Wszystko w promieniu 60 m to JEDNO miejsce,
  // ALE tylko przy zgodnych adresach: numery 44 i 46 tej samej ulicy leżą 34 m od siebie, a kawiarnia
  // spod 46 nie może trafić pod pinezkę i nagłówek miejsca zbrodni spod 44. Klucz bierzemy wyłącznie
  // z adresu wpisanego przez autora — zapis z geokodera ma inny układ i rozdzieliłby ten sam budynek.
  const NEAR_M = 60;
  const near = (a: GeoLocation, b: GeoLocation): boolean => {
    const dLat = (a.lat - b.lat) * 111_320;
    const dLng = (a.lng - b.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180);
    return Math.hypot(dLat, dLng) <= NEAR_M;
  };
  const ensure = (loc: GeoLocation, id: string, authorAddress?: string): MapMarker => {
    const key = addressKey(authorAddress);
    let m = Array.from(byCoord.values()).find(
      (x) => (keyOf(x.location) === keyOf(loc) || near(x.location, loc)) && addressesCompatible(x.addressKey, key)
    );
    if (!m) {
      m = {
        id,
        location: loc,
        label: '',
        color: SHARED_HEX,
        prominence: 'mentioned',
        people: [],
        mentions: [],
        contributions: [],
        displayAddress: '',
        addressKey: key,
      };
      byCoord.set(`${keyOf(loc)}|${id}`, m);
    }
    if (!m.addressKey && key) m.addressKey = key;
    return m;
  };
  const promote = (m: MapMarker, prominence: Prominence, label: string, time: string | undefined) => {
    if (m.label === '' || rank[prominence] > rank[m.prominence]) {
      m.prominence = prominence;
      m.label = label;
      m.time = time;
    }
  };

  // 1. Miejsce znalezienia ciała — wyłącznie zadeklarowane, nigdy zgadywane.
  const crimeEv = crimeSceneEvidence(caseData);
  const crimeLoc = crimeEv ? locationOf(crimeEv) : undefined;
  if (crimeEv && crimeLoc) {
    const m = ensure(crimeLoc, crimeEv.id, crimeEv.address);
    promote(m, 'crime', CRIME_SCENE_LABEL, crimeEv.time);
    m.contributions.push({ evidenceId: crimeEv.id, label: crimeEv.label, description: crimeEv.description, time: crimeEv.time, kind: 'crime' });
    if (!m.displayAddress && crimeEv.address?.trim()) m.displayAddress = crimeEv.address.trim();
  }

  // 2. Dowody przedstawione w przesłuchaniu.
  for (const e of caseData.keyEvidence ?? []) {
    if (e.id === crimeEv?.id || !(e.id in citedTargets)) continue;
    const loc = locationOf(e);
    if (!loc) continue;
    const personId = citedTargets[e.id] || (e.suspectIds.length === 1 ? e.suspectIds[0] : undefined);
    const m = ensure(loc, e.id, e.address);
    promote(m, 'cited', e.label, e.time);
    m.contributions.push({ evidenceId: e.id, label: e.label, description: e.description, time: e.time, kind: 'cited', personId });
    if (!m.displayAddress && e.address?.trim()) m.displayAddress = e.address.trim();
  }

  // 3. Miejsca wymienione przez świadków.
  const mentionsByName = new Map<string, MentionEntry[]>();
  for (const mention of locationMentions ?? []) {
    const s = suspectById.get(mention.suspectId);
    if (!s) continue;
    const list = mentionsByName.get(mention.name) ?? [];
    list.push({
      suspectId: mention.suspectId,
      suspectName: s.fullName.split(' ')[0],
      suspectColorHex: colorOf(mention.suspectId),
      quote: mention.quote,
    });
    mentionsByName.set(mention.name, list);
  }
  for (const [name, entries] of mentionsByName) {
    // Kolejność źródeł: lista miejsc sprawy → dowód z akt opisujący to miejsce → geokoder.
    const matched = known[name] ? null : matchMentionToEvidence(name, caseData);
    const loc = known[name] ?? (matched ? locationOf(matched) : undefined) ?? (matched ? undefined : mentionGeo[name]);
    if (!loc) continue;
    const m = ensure(loc, `loc-${name}`, matched?.address);
    promote(m, 'mentioned', name, undefined);
    m.mentions.push(...entries);
    if (!m.displayAddress && matched?.address?.trim()) m.displayAddress = matched.address.trim();
  }

  // 4. Kolor z JEDNEJ reguły — ta sama w legendzie, na liście i na pinezce.
  const markers = Array.from(byCoord.values());
  for (const m of markers) {
    m.people = Array.from(
      new Set([...m.contributions.map((c) => c.personId).filter((p): p is string => !!p), ...m.mentions.map((mn) => mn.suspectId)])
    );
    m.color = m.prominence === 'crime' ? CRIME_HEX : m.people.length === 1 ? colorOf(m.people[0]) : SHARED_HEX;
    if (!m.displayAddress) m.displayAddress = m.location.address;
  }
  return markers;
}

/** Ikona w układzie ekranu: środek jej korpusu w pikselach i promień. Kotwice są różne (romb
 *  miejsca zbrodni siedzi środkiem na punkcie, pinezka szpicem, więc jej korpus jest NAD punktem),
 *  więc przeliczenie na środek korpusu robi wołający. */
export interface ScreenIcon {
  id: string;
  x: number;
  y: number;
  radius: number;
  prominence: Prominence;
}

/** Odstęp między rozsuniętymi ikonami i długość jednego kroku — na tyle duże, żeby biały pierścień
 *  obu ikon pozostał widoczny. */
const SPREAD_GAP_PX = 2;
const SPREAD_STEP_PX = 14;
const SPREAD_MAX_RINGS = 4;
/** Osiem kierunków, zaczynając od góry: ikona odsunięta w górę najrzadziej zasłania sąsiednie. */
const SPREAD_DIRECTIONS: Array<[number, number]> = [
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
];

/** Przesunięcia dla ikon, które na EKRANIE zachodzą na siebie.
 *
 *  Scalanie geograficzne (60 m w `buildMapMarkers`) rozwiązuje inny problem: ten sam budynek
 *  geokodowany dwa razy. Tutaj chodzi o dwa RÓŻNE adresy — oddalone o setki metrów, więc słusznie
 *  nie scalone — które przy oddaleniu mapy zajmują praktycznie ten sam punkt ekranu. Znacznik
 *  miejsca znalezienia ciała ląduje wtedy na korpusie sąsiedniej pinezki i wygląda jak jedna
 *  popsuta ikona; `zIndexOffset` gwarantuje tylko to, że zawsze jest na wierzchu.
 *
 *  Kolejność jest w pełni deterministyczna (prominencja, potem id), więc ten sam zestaw pinezek
 *  daje ten sam układ przy każdym renderze, niezależnie od kolejności wejścia. Znacznik zbrodni
 *  jest kotwicą — zostaje w swoim punkcie, odsuwają się pozostałe. */
export function spreadOverlapping(icons: ScreenIcon[]): Map<string, { dx: number; dy: number }> {
  const rank: Record<Prominence, number> = { crime: 2, cited: 1, mentioned: 0 };
  const order = [...(icons ?? [])].sort(
    (a, b) => rank[b.prominence] - rank[a.prominence] || a.id.localeCompare(b.id)
  );
  const placed: Array<{ x: number; y: number; radius: number }> = [];
  const hits = (x: number, y: number, r: number): boolean =>
    placed.some((p) => Math.hypot(p.x - x, p.y - y) < p.radius + r + SPREAD_GAP_PX);

  const out = new Map<string, { dx: number; dy: number }>();
  for (const icon of order) {
    let shift = { dx: 0, dy: 0 };
    if (hits(icon.x, icon.y, icon.radius)) {
      search: for (let ring = 1; ring <= SPREAD_MAX_RINGS; ring++) {
        for (const [ux, uy] of SPREAD_DIRECTIONS) {
          const dx = ux * ring * SPREAD_STEP_PX;
          const dy = uy * ring * SPREAD_STEP_PX;
          if (!hits(icon.x + dx, icon.y + dy, icon.radius)) {
            shift = { dx, dy };
            break search;
          }
        }
      }
    }
    out.set(icon.id, shift);
    placed.push({ x: icon.x + shift.dx, y: icon.y + shift.dy, radius: icon.radius });
  }
  return out;
}
