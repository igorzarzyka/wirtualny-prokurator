/** Pinezki mapy: romb to miejsce znalezienia ciała, kolor osoby albo szary dla kilku osób. */

import type { CaseData, GeoLocation, LocationMention, Message } from '../types';
import { addressKey, addressesCompatible } from './addressKey';
import { crimeSceneEvidence } from './caseAccess';
import { mentionsStreet, streetPart } from './facts';
import { NEUTRAL_HEX, SUSPECT_HEX } from './palette';

export { SUSPECT_HEX };
export const CRIME_HEX = '#ba524d';
export const SHARED_HEX = NEUTRAL_HEX;
export const CRIME_SCENE_LABEL = 'Miejsce znalezienia ciała';

export type Prominence = 'mentioned' | 'cited' | 'crime';

export interface MentionEntry {
  suspectId: string;
  suspectName: string;
  suspectColorHex: string;
  quote: string;
  /** Nazwa miejsca, jak padła w zeznaniu. */
  place: string;
}

/** Dowód w tym miejscu (na jednym pinie może być kilka). */
export interface EvidenceContribution {
  evidenceId: string;
  label: string;
  description: string;
  time?: string;
  kind: Prominence;
  /** Osoba, której przedstawiono dowód (albo jedyna, której dotyczy). */
  personId?: string;
}

export interface MapMarker {
  id: string;
  /** Numer na pinezce i na liście miejsc. */
  index: number;
  location: GeoLocation;
  label: string;
  color: string;
  prominence: Prominence;
  time?: string;
  /** Osoby z wkładami w tym punkcie. */
  people: string[];
  mentions: MentionEntry[];
  contributions: EvidenceContribution[];
  /** Adres: wpisany przez autora, a gdy go brak — z geokodera. */
  displayAddress: string;
  /** Klucz adresu autora (ulica i numer). Pinezki o różnych kluczach się nie scalają. */
  addressKey?: string | null;
}

export interface MarkerInputs {
  caseData: CaseData;
  /** Dowód → osoba, której go przedstawiono. */
  citedTargets: Record<string, string>;
  locationMentions: LocationMention[];
  /** Współrzędne ustalone w tej sesji. */
  evidenceGeo?: Record<string, GeoLocation | null>;
  /** Współrzędne miejsc wymienionych przez świadków. */
  mentionGeo?: Record<string, GeoLocation | null>;
}

type Evidence = CaseData['keyEvidence'][number];

function plain(s: string): string {
  return (s ?? '')
    .toLowerCase()
    .replace(/[^a-ząćęłńóśźż0-9]+/g, ' ')
    .trim();
}

function words(s: string): string[] {
  return plain(s)
    .split(' ')
    .filter((w) => w.length >= 4);
}

/** Czy tekst dowodu opisuje nazwę miejsca: zawiera ją albo każde znaczące słowo nazwy w innej odmianie. */
function textNamesPlace(text: string, name: string): boolean {
  const t = plain(text);
  const n = plain(name);
  if (n.length >= 4 && t.includes(n)) return true;
  const nameWords = words(name);
  if (nameWords.length === 0) return false;
  const textStems = new Set(words(text).map((w) => w.slice(0, 5)));
  return nameWords.every((w) => textStems.has(w.slice(0, 5)));
}

/** Dowód z akt, który opisuje miejsce wymienione przez świadka i ma współrzędne albo adres. */
export function matchMentionToEvidence(name: string, caseData: CaseData): Evidence | null {
  const candidates = (caseData.keyEvidence ?? []).filter((e) => e.location || (e.address ?? '').trim() !== '');
  // Przy kilku równych dopasowaniach wybieramy miejsce zdarzenia, jeśli jest wśród nich.
  const pick = (hits: Evidence[]) => (hits.length === 1 ? hits[0] : (hits.find((e) => e.kind === 'scene') ?? null));
  for (const field of ['label', 'address'] as const) {
    const hits = candidates.filter((e) => textNamesPlace(String(e[field] ?? ''), name));
    if (hits.length > 0) return pick(hits);
  }
  // Sama ulica w nazwie — najpierw dopasowanie po adresie dowodu, potem po opisie.
  const byStreet = candidates.filter((e) => {
    const street = streetPart(e.address ?? e.location?.address ?? '')
      .replace(/(?:\s+\d+[a-z]?)+$/, '')
      .trim();
    return street.length >= 4 && mentionsStreet(plain(name), street);
  });
  if (byStreet.length > 0) return pick(byStreet);
  const hits = candidates.filter((e) => textNamesPlace(String(e.description ?? ''), name));
  return hits.length > 0 ? pick(hits) : null;
}

/** Środek sprawy — punkt odniesienia przy geokodowaniu nazw z zeznań. */
export function caseCentre(
  caseData: CaseData,
  evidenceGeo: Record<string, GeoLocation | null> = {}
): { lat: number; lng: number } | null {
  if (caseData.mapConfig?.center) return caseData.mapConfig.center;
  const scene = crimeSceneEvidence(caseData);
  const loc = scene ? (scene.location ?? evidenceGeo[scene.id] ?? undefined) : undefined;
  return loc ? { lat: loc.lat, lng: loc.lng } : null;
}

/** Komu przedstawiono dowód — pierwsze pytanie, które go cytuje. */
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
    return s ? (SUSPECT_HEX[s.color] ?? SHARED_HEX) : SHARED_HEX;
  };
  const locationOf = (e: Evidence): GeoLocation | undefined => e.location ?? evidenceGeo[e.id] ?? undefined;

  // Wkłady w tym samym punkcie łączą się w jeden pin.
  const keyOf = (loc: GeoLocation) => `${loc.lat.toFixed(4)},${loc.lng.toFixed(4)}`;
  const rank: Record<Prominence, number> = { crime: 2, cited: 1, mentioned: 0 };
  const byCoord = new Map<string, MapMarker>();
  // Punkty w promieniu 60 m scalamy tylko przy zgodnym adresie autora (sąsiednie numery to różne miejsca).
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
        index: 0,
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

  // 1. Miejsce znalezienia ciała — tylko zadeklarowane.
  const crimeEv = crimeSceneEvidence(caseData);
  const crimeLoc = crimeEv ? locationOf(crimeEv) : undefined;
  if (crimeEv && crimeLoc) {
    const m = ensure(crimeLoc, crimeEv.id, crimeEv.address);
    promote(m, 'crime', CRIME_SCENE_LABEL, crimeEv.time);
    m.contributions.push({
      evidenceId: crimeEv.id,
      label: crimeEv.label,
      description: crimeEv.description,
      time: crimeEv.time,
      kind: 'crime',
    });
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
    m.contributions.push({
      evidenceId: e.id,
      label: e.label,
      description: e.description,
      time: e.time,
      kind: 'cited',
      personId,
    });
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
      place: mention.name,
    });
    mentionsByName.set(mention.name, list);
  }
  for (const [name, entries] of mentionsByName) {
    // Źródła: lista miejsc sprawy → dowód z akt → geokoder.
    const matched = known[name] ? null : matchMentionToEvidence(name, caseData);
    const loc = known[name] ?? (matched ? locationOf(matched) : undefined) ?? (matched ? undefined : mentionGeo[name]);
    if (!loc) continue;
    const m = ensure(loc, `loc-${name}`, matched?.address);
    promote(m, 'mentioned', name, undefined);
    m.mentions.push(...entries);
    if (!m.displayAddress && matched?.address?.trim()) m.displayAddress = matched.address.trim();
  }

  // 4. Kolor według jednej reguły.
  const markers = Array.from(byCoord.values());
  for (const m of markers) {
    m.people = Array.from(
      new Set([
        ...m.contributions.map((c) => c.personId).filter((p): p is string => !!p),
        ...m.mentions.map((mn) => mn.suspectId),
      ])
    );
    m.color = m.prominence === 'crime' ? CRIME_HEX : m.people.length === 1 ? colorOf(m.people[0]) : SHARED_HEX;
    if (!m.displayAddress) m.displayAddress = m.location.address;
  }

  // 5. Numery: miejsce znalezienia ciała, dowody według godziny na osi sprawy, potem same wzmianki.
  const onAxis = axisMinutes(caseData.timelineConfig?.startHour ?? 0);
  const earliest = (m: MapMarker) => Math.min(onAxis(m.time), ...m.contributions.map((c) => onAxis(c.time)));
  for (const m of markers) m.contributions.sort((a, b) => onAxis(a.time) - onAxis(b.time));
  markers.sort(
    (a, b) =>
      rank[b.prominence] - rank[a.prominence] || earliest(a) - earliest(b) || a.label.localeCompare(b.label, 'pl')
  );
  markers.forEach((m, i) => (m.index = i + 1));
  return markers;
}

/** Godzina „HH:MM” jako minuty od początku osi sprawy; bez godziny — na końcu. */
function axisMinutes(startHour: number): (time?: string) => number {
  const NO_TIME = 99_999;
  return (time) => {
    const m = /(\d{1,2}):(\d{2})/.exec(time ?? '');
    return m ? (Number(m[1]) * 60 + Number(m[2]) - startHour * 60 + 1440) % 1440 : NO_TIME;
  };
}

/** Liczby w nagłówku mapy — wzmianki liczone jako nazwy miejsc, tak jak w protokole. */
export interface MapSummary {
  places: number;
  fromRecords: number;
  mentionOnly: number;
  locatedEvidence: number;
  presentedEvidence: number;
  mentions: number;
  mentionsOnMap: number;
  unresolvedAddresses: number;
}

export function mapSummary(
  markers: MapMarker[],
  input: { mentionNames: string[]; presentedEvidence: number; unresolvedAddresses: number }
): MapSummary {
  const onMap = new Set(markers.flatMap((m) => m.mentions.map((mn) => mn.place)));
  return {
    places: markers.length,
    fromRecords: markers.filter((m) => m.contributions.length > 0).length,
    mentionOnly: markers.filter((m) => m.contributions.length === 0).length,
    locatedEvidence: markers.reduce((sum, m) => sum + m.contributions.filter((c) => c.kind === 'cited').length, 0),
    presentedEvidence: input.presentedEvidence,
    mentions: input.mentionNames.length,
    mentionsOnMap: input.mentionNames.filter((name) => onMap.has(name)).length,
    unresolvedAddresses: input.unresolvedAddresses,
  };
}

/** Ikona na ekranie: środek i promień w pikselach. Przeliczenie kotwicy robi wołający. */
export interface ScreenIcon {
  id: string;
  x: number;
  y: number;
  radius: number;
  prominence: Prominence;
}

/** Odstęp i krok rozsuwania ikon. */
const SPREAD_GAP_PX = 2;
const SPREAD_STEP_PX = 14;
const SPREAD_MAX_RINGS = 4;
/** Osiem kierunków, od góry. */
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

/** Przesunięcia dla ikon, które zachodzą na siebie na ekranie (różne adresy przy oddaleniu). */
export function spreadOverlapping(icons: ScreenIcon[]): Map<string, { dx: number; dy: number }> {
  const rank: Record<Prominence, number> = { crime: 2, cited: 1, mentioned: 0 };
  const order = [...(icons ?? [])].sort((a, b) => rank[b.prominence] - rank[a.prominence] || a.id.localeCompare(b.id));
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
