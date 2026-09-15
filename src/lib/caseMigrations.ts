/** Naprawa POJEDYNCZEGO zapisu sprawy wczytanego z pamięci przeglądarki. Biblioteka
 *  użytkownika zawiera rekordy z różnych wersji aplikacji: sprzed rozdzielenia `id`
 *  od `caseCode`, sprzed pola `kind`, sprzed przemianowania pól scenariusza i z czasów,
 *  gdy edytor sam dosypywał współrzędne do każdego wpisanego adresu. Ten moduł doprowadza
 *  taki rekord do kształtu, jakiego oczekuje dzisiejszy silnik — albo uczciwie go odrzuca.
 *
 *  Moduł jest CZYSTY (bez Reacta, bez localStorage) i IDEMPOTENTNY: przepuszczenie już
 *  zmigrowanej sprawy nie zmienia żadnego pola. Idempotencja nie jest kosmetyką — migracja
 *  biegnie przy KAŻDYM odczycie biblioteki, więc krok, który przy drugim przebiegu nadałby
 *  nowe `id`, przenosiłby klucz zapisu sprawy w kółko i rozmnażał ją w bibliotece.
 *
 *  Zasada nadrzędna: nic nie jest zgadywane z tekstu autora — ani z etykiety dowodu, ani
 *  z adresu, ani z tytułu. Sprawy są dowolne, pisane po polsku przez użytkownika, i migracja
 *  ma działać tak samo dla sprawy o czterech podejrzanych, jak dla sprawy o jednym.
 *  Jedyny wyjątek to płeć sprzeczna z GRAMATYCZNĄ formą imienia lub nazwiska (krok 6): tam
 *  forma przesądza („Nowicka" jest kobietą), a zapisana wartość pochodzi z cichej wartości
 *  domyślnej dawnego formularza. Płci potwierdzonej przez autora migracja nie rusza nigdy,
 *  a każdą poprawkę zgłasza w notatce.
 */

import type { CaseData } from '../types';
import { newCaseId } from './caseIdentity';
import { countLabel } from './plural';
import { genderSignal } from './polishNames';

type Evidence = CaseData['keyEvidence'][number];

/** Wynik migracji. `notes` opisuje wyłącznie WIDOCZNE dla użytkownika skutki naprawy
 *  (np. zniknięcie pinezki z mapy) — cicha zmiana nazwy pola nie jest informacją dla nikogo. */
export interface CaseMigrationResult {
  case: CaseData;
  notes: string[];
}

/** Identyfikator dowodu opisującego miejsce znalezienia ciała w dwóch sprawach wbudowanych.
 *
 *  JEDYNE miejsce w całym projekcie, w którym wolno spojrzeć na id dowodu — i tylko dlatego,
 *  że to jednorazowa naprawa REKORDÓW zapisanych, zanim istniało pole `kind` (sprawy wbudowane
 *  oraz ich kopie zrobione w edytorze). To nie jest zachowanie czasu działania: po migracji
 *  rolę dowodu niesie wyłącznie zadeklarowane `kind`, a `crimeSceneEvidence` nadal patrzy
 *  tylko na nie. Tej reguły NIGDY nie wolno rozszerzyć na `label` — „Telefon ofiary" czy
 *  „Rana ofiary" to zwykłe dowody do konfrontacji i tak muszą zostać. */
const LEGACY_SCENE_EVIDENCE_ID = 'ev-ofiara';

/** Tolerancja porównania współrzędnych ze środkiem mapy. Współrzędne przechodzą przez JSON
 *  i `parseFloat`, więc równość bit w bit jest zbyt mocnym wymaganiem; 1e-6 stopnia to ~10 cm,
 *  czyli mniej niż jakakolwiek realna różnica między dwoma osobno wskazanymi miejscami. */
const CENTRE_EPSILON = 1e-6;

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim() !== '';
}

/** Liczba z pola, które przeszło przez JSON — akceptuje też zapis tekstowy ("52.23"),
 *  bo starsze zapisy i ręczne edycje pliku potrafią oddać współrzędną jako string.
 *  NaN/Infinity są odrzucane: taka „lokalizacja" nie postawi się na mapie. */
function toFiniteNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function readPoint(v: unknown): { lat: number; lng: number } | null {
  if (!isPlainRecord(v)) return null;
  const lat = toFiniteNumber(v.lat);
  const lng = toFiniteNumber(v.lng);
  if (lat === null || lng === null) return null;
  return { lat, lng };
}

/** Minimalny test kształtu. Ma odrzucić śmieci (null, liczbę, tablicę, obcy JSON), a NIE
 *  dziurawą sprawę — brakujące tablice migracja uzupełni. Rekord musi dać się użytkownikowi
 *  pokazać na liście spraw, więc wymagamy tytułu ALBO sygnatury; jeśli `suspects`/`keyEvidence`
 *  istnieją, ale nie są tablicami, rekord jest niespójny i nie da się go bezpiecznie naprawić. */
function isCaseShaped(raw: unknown): raw is Record<string, unknown> {
  if (!isPlainRecord(raw)) return false;
  if (!isNonEmptyString(raw.caseTitle) && !isNonEmptyString(raw.caseCode)) return false;
  if (raw.suspects !== undefined && raw.suspects !== null && !Array.isArray(raw.suspects)) return false;
  if (raw.keyEvidence !== undefined && raw.keyEvidence !== null && !Array.isArray(raw.keyEvidence)) return false;
  return true;
}

/** Krok 1 — zapisy sprzed przemianowania pól CharacterBrief: truthful/privateNotes →
 *  scenarioTruthful/scenarioNotes. Bez tego sprawy zapisane przed tą zmianą tracą scenariusz
 *  testowy i tryb Auto się blokuje, mimo że dane realnie tam są — tylko pod starą nazwą.
 *  Zachowanie przeniesione z App.tsx bez zmian; dołożona jest wyłącznie odporność na wpis,
 *  który nie jest obiektem (dawniej rzucał i zabierał ze sobą CAŁĄ sprawę). */
function migrateLegacySuspectFields(c: CaseData): CaseData {
  const suspects = (c.suspects ?? []).map((s: any) => {
    if (!s || typeof s !== 'object') return s;
    if (s.scenarioNotes !== undefined || s.scenarioTruthful !== undefined) return s;
    if (s.truthful === undefined && s.privateNotes === undefined) return s;
    const { truthful, privateNotes, ...rest } = s;
    return { ...rest, scenarioTruthful: truthful, scenarioNotes: privateNotes };
  });
  return { ...c, suspects };
}

/** Kroki 3–5 dla jednego dowodu. Zwraca dowód i informację, czy odebrano mu współrzędne. */
function migrateEvidence(raw: any, centre: { lat: number; lng: number } | null): { evidence: Evidence; coordsStripped: boolean } {
  const kind: Evidence['kind'] =
    raw.kind === 'scene' || raw.kind === 'exhibit'
      ? raw.kind
      : raw.id === LEGACY_SCENE_EVIDENCE_ID
        ? 'scene'
        : 'exhibit';

  const hasLocation = raw.location !== undefined && raw.location !== null;
  const point = readPoint(raw.location);
  const locationAddress = isPlainRecord(raw.location) && isNonEmptyString(raw.location.address) ? raw.location.address.trim() : null;

  // Współrzędne są zmyślone, gdy siedzą dokładnie w środku mapy: edytor podstawiał centrum
  // w chwili wpisania PIERWSZEGO znaku adresu, więc taki punkt nie mówi nic o miejscu dowodu —
  // to zapis samego faktu „autor coś tu wpisywał". Lokalizację, której w ogóle nie da się
  // odczytać, traktujemy identycznie: na mapie i tak nie stanie, a udaje potwierdzony fakt.
  const fabricated = hasLocation && (point === null || (centre !== null && Math.abs(point.lat - centre.lat) <= CENTRE_EPSILON && Math.abs(point.lng - centre.lng) <= CENTRE_EPSILON));

  const { location, ...rest } = raw;
  const out: any = { ...rest, kind };
  // Krok 4/5 — adres przeżywa niezależnie od losu współrzędnych: wpisany wprost przez autora
  // ma pierwszeństwo, w drugiej kolejności bierzemy ten schowany w lokalizacji.
  const address = isNonEmptyString(raw.address) ? raw.address : locationAddress;
  if (address !== null) out.address = address;
  else delete out.address;
  if (hasLocation && !fabricated) out.location = location;

  return { evidence: out as Evidence, coordsStripped: fabricated };
}

/** Doprowadza zapis sprawy do bieżącego kształtu. Zwraca `null`, gdy rekord nie jest sprawą —
 *  wtedy warstwa zapisu odrzuca TEN JEDEN wpis, nigdy całą bibliotekę. */
export function migrateCase(raw: unknown): CaseMigrationResult | null {
  if (!isCaseShaped(raw)) return null;

  const notes: string[] = [];
  const base = migrateLegacySuspectFields(raw as unknown as CaseData);

  // Krok 2 — brak stabilnego id znaczy „zapis sprzed rozdzielenia id od caseCode".
  // Warunek patrzy tylko na brak, więc drugi przebieg migracji zostawia id nietknięte.
  const id = isNonEmptyString((base as any).id) ? (base as any).id : newCaseId();

  const centre = readPoint((base.mapConfig as any)?.center);

  const rawEvidence = Array.isArray(base.keyEvidence) ? base.keyEvidence : [];
  const usable = rawEvidence.filter((e: any) => isPlainRecord(e));
  const emptyEntries = rawEvidence.length - usable.length;

  let coordsStripped = 0;
  const keyEvidence = usable.map((e: any) => {
    const { evidence, coordsStripped: stripped } = migrateEvidence(e, centre);
    if (stripped) coordsStripped += 1;
    return evidence;
  });

  if (emptyEntries > 0) {
    notes.push(`Usunięto ${countLabel(emptyEntries, 'pusty wpis dowodowy', 'puste wpisy dowodowe', 'pustych wpisów dowodowych')}.`);
  }
  if (coordsStripped > 0) {
    notes.push(`${countLabel(coordsStripped, 'dowód', 'dowody', 'dowodów')}: adres bez potwierdzonych współrzędnych.`);
  }

  const suspects = Array.isArray(base.suspects) ? base.suspects.map((s) => migrateGender(s, notes)) : base.suspects;

  return { case: { ...base, id, keyEvidence, suspects }, notes };
}

/** Krok 6 — płeć sprzeczna z polską formą imienia lub nazwiska. Dawny formularz po cichu
 *  wstawiał „mężczyzna" każdej nowej osobie, więc zapisy mają „Ewę Nowicką" jako mężczyznę:
 *  raport pisał „Wobec Ewy Nowicki", prokurator mówił „Panie Nowicka", a symulacja odpowiadała
 *  w rodzaju męskim. Poprawiamy wyłącznie płeć, której autor nie potwierdził świadomie w edytorze,
 *  i zawsze zostawiamy notatkę. */
function migrateGender(s: CaseData['suspects'][number], notes: string[]): CaseData['suspects'][number] {
  if (!isPlainRecord(s) || s.genderConfirmed === true || typeof s.fullName !== 'string') return s;
  const signal = genderSignal(s.fullName);
  if (!signal || signal.strength !== 'strong' || signal.gender === s.gender) return s;
  const label = signal.gender === 'F' ? 'kobieta' : 'mężczyzna';
  notes.push(`${s.id} ${s.fullName}: płeć poprawiona na „${label}" — zapisana nie pasowała do imienia i nazwiska. Sprawdź w edytorze.`);
  return { ...s, gender: signal.gender };
}
