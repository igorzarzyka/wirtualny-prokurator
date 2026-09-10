/** Pinezki mapy sprawy — czysta logika, wyjęta z komponentu Leaflet, żeby dało się ją testować.
 *
 *  Reguła koloru jest JEDNA i ta sama w legendzie, liście i na pinezce:
 *  - czerwony — miejsce ujawnienia ofiary (dowód zadeklarowany jako `kind: 'scene'`),
 *  - kolor osoby — osoba, której PRZEDSTAWIONO dowód (z transkryptu) albo która wspomniała
 *    miejsce,
 *  - szary — w tym miejscu zbiegają się wkłady kilku różnych osób.
 *  Wcześniej kolor brał pierwszą osobę z listy sprawy spośród tych, których dowód dotyczy —
 *  pinezka dowodu o Ewie wychodziła w kolorze Alicji tylko dlatego, że Alicja była wyżej na
 *  liście. A legenda twierdziła jednocześnie „kolor = kto wspomniał" i „bursztynowy = dowód". */

import type { CaseData, GeoLocation, LocationMention, Message } from '../types';
import { crimeSceneEvidence } from './caseAccess';

export const SUSPECT_HEX: Record<string, string> = {
  amber: '#f59e0b',
  cyan: '#06b6d4',
  rose: '#f43f5e',
  violet: '#8b5cf6',
  emerald: '#10b981',
};
export const CRIME_HEX = '#dc2626';
export const SHARED_HEX = '#94a3b8';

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
  const locationOf = (e: CaseData['keyEvidence'][number]): GeoLocation | undefined =>
    e.location ?? evidenceGeo[e.id] ?? undefined;

  // Wkłady przy tej samej współrzędnej SCALAJĄ SIĘ w jeden pin zamiast znikać.
  const keyOf = (loc: GeoLocation) => `${loc.lat.toFixed(4)},${loc.lng.toFixed(4)}`;
  const rank: Record<Prominence, number> = { crime: 2, cited: 1, mentioned: 0 };
  const byCoord = new Map<string, MapMarker>();
  const ensure = (loc: GeoLocation, id: string): MapMarker => {
    const key = keyOf(loc);
    let m = byCoord.get(key);
    if (!m) {
      m = { id, location: loc, label: '', color: SHARED_HEX, prominence: 'mentioned', people: [], mentions: [], contributions: [], displayAddress: '' };
      byCoord.set(key, m);
    }
    return m;
  };
  const promote = (m: MapMarker, prominence: Prominence, label: string, time: string | undefined) => {
    if (m.label === '' || rank[prominence] > rank[m.prominence]) {
      m.prominence = prominence;
      m.label = label;
      m.time = time;
    }
  };

  // 1. Miejsce ujawnienia ofiary — wyłącznie zadeklarowane, nigdy zgadywane.
  const crimeEv = crimeSceneEvidence(caseData);
  const crimeLoc = crimeEv ? locationOf(crimeEv) : undefined;
  if (crimeEv && crimeLoc) {
    const m = ensure(crimeLoc, crimeEv.id);
    promote(m, 'crime', 'Miejsce odnalezienia ciała', crimeEv.time);
    m.contributions.push({ evidenceId: crimeEv.id, label: crimeEv.label, description: crimeEv.description, time: crimeEv.time, kind: 'crime' });
    if (!m.displayAddress && crimeEv.address?.trim()) m.displayAddress = crimeEv.address.trim();
  }

  // 2. Dowody przedstawione w przesłuchaniu.
  for (const e of caseData.keyEvidence ?? []) {
    if (e.id === crimeEv?.id || !(e.id in citedTargets)) continue;
    const loc = locationOf(e);
    if (!loc) continue;
    const personId = citedTargets[e.id] || (e.suspectIds.length === 1 ? e.suspectIds[0] : undefined);
    const m = ensure(loc, e.id);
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
    const loc = known[name] ?? mentionGeo[name];
    if (!loc) continue;
    const m = ensure(loc, `loc-${name}`);
    promote(m, 'mentioned', name, undefined);
    m.mentions.push(...entries);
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
