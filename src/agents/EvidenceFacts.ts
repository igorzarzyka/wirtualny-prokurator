/** Fakty z akt sprawy — odczytane raz na sprawę, wynik zapamiętany.
 *
 *  Model czyta opisy dowodów i zapisuje je jako fakty atomowe (kto, co, gdzie, kiedy, twierdzi czy
 *  przeczy — z dosłownym cytatem opisu) oraz rejestr miejsc i przedmiotów sprawy. Od tej chwili
 *  relację „dowód obala / potwierdza zeznanie" liczy kod (`factRelations.ts`) — nie model w jednej
 *  turze i nie dopasowanie słów. Każdy slot sprawdza `factNormalize.ts`.
 *
 *  Najpierw rejestr (jedno krótkie wywołanie), potem fakty — po kilka dowodów na wywołanie, równolegle.
 *  Całe akta w jednym wywołaniu (dziesięć dowodów po kilka faktów) nie mieściły się w limicie odpowiedzi:
 *  urwany JSON dawał rejestr bez ani jednego faktu, taki wynik zapisywał się jako poprawny i przez całą
 *  sprawę żadne kłamstwo nie mogło zostać obalone dowodem. Na stałe zapamiętywany jest tylko PEŁNY odczyt;
 *  niepełny służy bieżącej sesji, a następna spróbuje jeszcze raz. */

import type { CaseData } from '../types';
import { callLLMJson, MODEL_REASONING } from './llmClient';
import { normalizeRawFacts, uncoveredEvidenceClocks, withEvidenceMeetings } from '../lib/factNormalize';
import { minutesToTime } from '../lib/timelineMerge';
import { EMPTY_REGISTRY, normKey, sameWordForm, withPlaceSites, type CaseRegistry, type Fact, type RegistryObject, type RegistryPlace } from '../lib/facts';
import { evidenceFactsKey, readEvidenceFacts, writeEvidenceFacts, type EvidenceFactsData } from '../lib/evidenceFactsCache';

type Evidence = CaseData['keyEvidence'][number];

export interface EvidenceFactsResult extends EvidenceFactsData {
  /** `unavailable` — ekstrakcja się nie powiodła; relacji dowód–zeznanie nie da się ustalić. */
  status: 'ok' | 'unavailable';
}

const EXTRACTION_TIMEOUT_MS = 90_000;
const FACTS_PER_EVIDENCE = 8;
/** Dowody na jedno wywołanie faktów — odpowiedź mieści się wtedy w limicie z dużym zapasem. */
const EVIDENCE_PER_CALL = 3;
const REGISTRY_MAX_TOKENS = 1500;
const FACTS_MAX_TOKENS = 2200;

/** Klucz rejestru: małe litery, cyfry i podkreślenia. */
function slug(text: string): string {
  return normKey(text).replace(/ /g, '_').slice(0, 30);
}

const PERSON_ID = /^(S[1-4]|victim)$/;

/** Rejestr miejsc i przedmiotów — klucze unikalne, `within` wskazuje istniejące miejsce. */
export function normalizeRegistry(raw: any, caseData: CaseData): CaseRegistry {
  const places: RegistryPlace[] = [];
  for (const p of Array.isArray(raw?.places) ? raw.places.slice(0, 30) : []) {
    const key = slug(String(p?.key ?? p?.name ?? ''));
    const name = String(p?.name ?? p?.key ?? '').trim().slice(0, 80);
    if (!key || !name || places.some((x) => x.key === key)) continue;
    const homeRaw: unknown[] = Array.isArray(p?.homeOf) ? p.homeOf : [p?.homeOf];
    const homeOf = homeRaw
      .filter((h): h is string => typeof h === 'string' && PERSON_ID.test(h.trim()))
      .map((h) => h.trim());
    places.push({
      key,
      name,
      ...(typeof p?.within === 'string' && p.within.trim() ? { within: p.within.trim() } : {}),
      ...(homeOf.length > 0 ? { homeOf } : {}),
    });
  }
  // Miejsce nadrzędne wskazane kluczem, nazwą albo nazwą w innej odmianie („zaplecze" w „hali" przy
  // miejscu „hala") — inaczej odmiana gubiłaby zawieranie i część terenu stawałaby się osobnym miejscem.
  for (const p of places) {
    const parent = p.within ? parentPlace(p.within, places) : undefined;
    if (parent && parent !== p.key) p.within = parent;
    else delete p.within;
  }

  const objects: RegistryObject[] = [];
  for (const o of Array.isArray(raw?.objects) ? raw.objects.slice(0, 30) : []) {
    const key = slug(String(o?.key ?? o?.name ?? ''));
    const name = String(o?.name ?? o?.key ?? '').trim().slice(0, 80);
    if (!key || !name || objects.some((x) => x.key === key)) continue;
    const role = o?.role === 'weapon' || o?.role === 'victim_property' ? o.role : undefined;
    objects.push({ key, name, ...(role ? { role } : {}) });
  }

  const sceneRaw: unknown[] = Array.isArray(raw?.scenePlaces) ? raw.scenePlaces : [raw?.scenePlace];
  const scenePlaces = sceneRaw
    .filter((s): s is string => typeof s === 'string')
    .map((s) => slug(s))
    .filter((k, i, all) => places.some((p) => p.key === k) && all.indexOf(k) === i);
  // Autor sprawy mógł nie mieć dowodu `scene` — wtedy miejsca zdarzenia nie zgadujemy.
  const hasScene = (caseData?.keyEvidence ?? []).some((e) => e.kind === 'scene');
  return { places, objects, scenePlaces: hasScene ? scenePlaces : [] };
}

/** Klucz miejsca nadrzędnego: ten sam klucz albo nazwa — także w innej odmianie, wyraz po wyrazie. */
function parentPlace(raw: string, places: RegistryPlace[]): string | undefined {
  const key = slug(raw);
  const exact = places.find((x) => x.key === key || slug(x.name) === key);
  if (exact) return exact.key;
  const want = normKey(raw).split(' ').filter(Boolean);
  if (want.length === 0) return undefined;
  const forms = (text: string) => normKey(text).split(' ').filter(Boolean);
  return places.find((x) =>
    [forms(x.name), forms(x.key.replace(/_/g, ' '))].some((have) => have.length === want.length && want.every((w, i) => sameWordForm(w, have[i])))
  )?.key;
}

/** Fakty z surowej odpowiedzi modelu — każdy przypisany do istniejącego dowodu i sprawdzony
 *  w jego własnym opisie. */
export function normalizeEvidenceFacts(raw: any, caseData: CaseData): EvidenceFactsData {
  const registry = normalizeRegistry(raw, caseData);
  const byEvidence = new Map<string, any[]>();
  for (const f of Array.isArray(raw?.facts) ? raw.facts : []) {
    const id = typeof f?.evidenceId === 'string' ? f.evidenceId.trim() : '';
    if (!id) continue;
    byEvidence.set(id, [...(byEvidence.get(id) ?? []), f]);
  }
  const facts: Fact[] = [];
  for (const e of caseData?.keyEvidence ?? []) {
    const list = byEvidence.get(e.id);
    if (!list) continue;
    const text = `${e.label ?? ''}. ${e.description ?? ''}`;
    facts.push(
      ...normalizeRawFacts(
        list,
        {
          origin: { kind: 'evidence', evidenceId: e.id },
          source: text,
          timeSource: `${e.time ?? ''} ${text}`,
          placeSource: `${text} ${e.address ?? ''}`,
          // Osoba sprawy w fakcie z akt — tylko gdy ten dowód ją wymienia.
          personSource: text,
          caseData,
          registry,
          idPrefix: `ev:${e.id}`,
        },
        FACTS_PER_EVIDENCE
      )
    );
  }
  // Miejsce zdarzenia bywa tylko w faktach dowodu `scene` — gdy model nie wskazał go w rejestrze,
  // bierzemy miejsca z faktów tego dowodu.
  if (registry.scenePlaces.length === 0) {
    const sceneIds = new Set((caseData?.keyEvidence ?? []).filter((e) => e.kind === 'scene').map((e) => e.id));
    for (const f of facts) {
      if (f.origin.kind === 'evidence' && sceneIds.has(f.origin.evidenceId) && f.place && registry.places.some((p) => p.key === f.place)) {
        if (!registry.scenePlaces.includes(f.place)) registry.scenePlaces.push(f.place);
      }
    }
  }
  // Teren z adresów dowodów: części jednego budynku („zaplecze", „wejście służbowe") to jedno
  // miejsce, choćby model nie zaznaczył zawierania.
  const sited = withPlaceSites(registry, facts, caseData?.keyEvidence ?? []);
  return { registry: sited, facts: withEvidenceMeetings(facts, sited) };
}

function peopleOf(caseData: CaseData): string {
  return [
    ...(caseData.suspects ?? []).map((s) => `  ${s.id}: ${s.fullName}`),
    `  victim: ${caseData.victim?.fullName ?? 'ofiara'}`,
  ].join('\n');
}

function evidenceLine(e: Evidence): string {
  return (
    `  ${e.id}${e.kind === 'scene' ? ' [MIEJSCE ZDARZENIA]' : ''}: ${e.label} — ${e.description}` +
    `${e.time ? ` [godzina: ${e.time}]` : ''}${e.address ? ` [adres: ${e.address}]` : ''}`
  );
}

/** Rejestr miejsc i przedmiotów — z CAŁYCH akt, żeby klucze były wspólne dla wszystkich porcji faktów. */
function buildRegistryPrompt(caseData: CaseData): { system: string; user: string } {
  const system = `Jesteś analitykiem akt sprawy karnej. Z OPISÓW DOWODÓW spisujesz rejestr miejsc i przedmiotów sprawy.
Nie oceniasz winy, nie wnioskujesz ponad to, co stoi w opisie.

OSOBY SPRAWY:
${peopleOf(caseData)}

Odpowiadasz WYŁĄCZNIE surowym JSON:
{
  "places": [{"key": "krótki_klucz", "name": "nazwa z akt", "within": "klucz miejsca nadrzędnego albo null", "homeOf": ["ID osób, które tu mieszkają — np. małżonkowie"] albo null}],
  "objects": [{"key": "krótki_klucz", "name": "nazwa z akt", "role": "weapon" | "victim_property" | null}],
  "scenePlace": "klucz miejsca zdarzenia"
}

REJESTR:
- places: każde miejsce z opisów (budynek, lokal, pomieszczenie, ulica). KAŻDA część budynku lub terenu
  (pomieszczenie, zaplecze, magazyn, wejście, korytarz, parking obiektu) → "within": klucz tego budynku. Dom lub mieszkanie osób z listy → "homeOf": lista ich ID (wspólny dom małżonków
  to JEDNO miejsce z obiema osobami; dom ofiary → "victim").
- objects: przedmioty, o które chodzi w dowodach (klucz, laptop, telefon, narzędzie). role "weapon" —
  narzędzie czynu; "victim_property" — rzecz należąca do ofiary.
- scenePlace: miejsce, gdzie doszło do zdarzenia (dowód oznaczony [MIEJSCE ZDARZENIA]).
- Bez markdown, bez komentarzy, bez tekstu przed i po JSON.`;
  return { system, user: `DOWODY:\n${(caseData.keyEvidence ?? []).map(evidenceLine).join('\n')}` };
}

/** Fakty z kilku dowodów — z kluczami rejestru całej sprawy. */
function buildFactsPrompt(caseData: CaseData, registry: CaseRegistry, batch: Evidence[]): { system: string; user: string } {
  const places =
    registry.places
      .map((p) => `  ${p.key}: ${p.name}${p.within ? ` (w: ${p.within})` : ''}${(p.homeOf ?? []).length > 0 ? ` (dom: ${(p.homeOf ?? []).join(', ')})` : ''}`)
      .join('\n') || '  (brak)';
  const objects = registry.objects.map((o) => `  ${o.key}: ${o.name}`).join('\n') || '  (brak)';
  const system = `Jesteś analitykiem akt sprawy karnej. Zamieniasz OPISY DOWODÓW na fakty atomowe. Nie oceniasz winy,
nie wnioskujesz ponad to, co stoi w opisie.

OSOBY SPRAWY:
${peopleOf(caseData)}
MIEJSCA SPRAWY (klucz: nazwa):
${places}
PRZEDMIOTY SPRAWY (klucz: nazwa):
${objects}

Odpowiadasz WYŁĄCZNIE surowym JSON:
{
  "facts": [{
    "evidenceId": "id dowodu",
    "subject": "ID osoby, 'victim' albo imię i nazwisko osoby spoza listy",
    "predicate": "presence | arrival | departure | contact | sighting | possession | action | violence | knowledge | relation",
    "relationKind": "romantic | business | family | friendship | conflict | other (tylko przy relation)",
    "object": "ID osoby / 'victim' / klucz przedmiotu z listy / nazwa przedmiotu spoza listy / '*' (nikt, nic) / null",
    "actionType": "take | return | give | conceal | send | use | other (tylko przy action)",
    "channel": "talk | call | message | meet | any (tylko przy contact)",
    "owner": "ID osoby / 'victim' — czyj przedmiot (przy action i possession, gdy wiadomo) albo null",
    "verb": "bezokolicznik, którym opis nazywa czynność, albo null",
    "place": "klucz miejsca z listy / 'dom:ID' / nazwa miejsca spoza listy / null",
    "at": "HH:MM (chwila) albo null", "from": "HH:MM albo null", "to": "HH:MM albo null",
    "polarity": "affirmed" | "denied",
    "quote": "DOSŁOWNY, ciągły fragment opisu dowodu, na którym opierasz fakt",
    "label": "fraza nominalna, max 45 znaków"
  }]
}

PREDYKATY:
- presence — osoba przebywała w miejscu (from/to albo at); arrival — weszła/przyjechała (at);
  departure — wyszła/odjechała (at).
- contact — kontakt z osobą (object = osoba; channel: talk = rozmowa, call = telefon, message = wiadomość
  tekstowa/e-mail, meet = spotkanie).
- sighting — osoba widziała osobę (object = ta osoba).
- Spotkanie dwóch osób opisane w dowodzie (powitanie, rozmowa twarzą w twarz, wpuszczenie kogoś do domu) → także
  contact z channel "meet" między nimi, obok przyjścia i wyjścia.
- possession — osoba miała przedmiot / dostęp do niego / jej ślady są na nim (object = przedmiot).
- action — czynność na przedmiocie (object + actionType wybrany po SENSIE, nie po słowie):
  take — zabranie/wyniesienie; return — zwrot/odłożenie; give — przekazanie komuś; conceal — ukrycie, zniszczenie,
  wytarcie, upozorowanie, pozbycie się; send — wysłanie/przelew; use — użycie/otwarcie; other — nic z powyższych.
- violence — przemoc wobec osoby (object = osoba).
- Dowód POŚREDNIO wskazujący obecność osoby (światło i telewizor w jej domu, podpis odbioru, transakcja jej kartą,
  rozmowa z nią w danym miejscu) → presence tej osoby w tym miejscu i czasie (z cytatem tego fragmentu).
- Odnotowane wejście / wyjście osoby (ochrona, kamera, oddanie klucza przy wyjściu) → arrival / departure tej osoby
  z tego miejsca o tej godzinie.
- knowledge — osoba wiedziała o czymś (object = klucz przedmiotu/sprawy).
- relation — relacja między osobami (object = druga osoba, relationKind: romantic = romans/związek,
  business = zawodowa, family = rodzinna, friendship = przyjaźń, conflict = spór/wrogość). Np. wiadomości
  o czułym charakterze → relation romantic, affirmed.

ZASADY:
- Tylko to, co STOI w opisie. Nagranie z kamery pokazujące wejście o 21:35 → arrival at "21:35".
- Osoba, której opis dowodu NIE wymienia z imienia i nazwiska (osoba nieznana, opisana wyglądem), to NIE jest
  osoba z listy — subject to jej opis z akt. Nie łącz jej z nikim na podstawie innych dowodów.
  Rachunek z lokalu wystawiony o 21:40 na daną osobę → presence at "21:40" w tym lokalu.
  Rejestr zwrotu klucza o 20:00 → action, actionType "return", object klucz, at "20:00".
  Odciski palców osoby na przedmiocie → possession tego przedmiotu.
- Godzina tylko wtedy, gdy stoi w opisie albo w polu [godzina] tego dowodu. KAŻDA godzina z opisu trafia do
  co najmniej jednego faktu: wejście i wyjście to osobne fakty (arrival, departure), pobyt „od … do …" to presence
  z from i to — także wtedy, gdy wejście i wyjście zapisano już osobno.
- "denied" tylko wtedy, gdy opis mówi, że czegoś NIE było ("karta nie była użyta", "brak połączeń").
- Każdy fakt ma "quote" skopiowany z opisu tego dowodu słowo w słowo.
- Najwyżej ${FACTS_PER_EVIDENCE} faktów na dowód. Dowód bez faktów o osobach (np. opinia biegłego o przyczynie
  zgonu) może nie mieć żadnego faktu.
- Miejsce albo przedmiot z list powyżej zapisz jego KLUCZEM — tylko wtedy, gdy to TO SAMO miejsce lub TEN SAM
  przedmiot, a nie tylko podobna nazwa. Czego na listach nie ma, zapisz krótką nazwą z opisu dowodu.
- Bez markdown, bez komentarzy, bez tekstu przed i po JSON.`;
  return { system, user: `DOWODY:\n${batch.map(evidenceLine).join('\n')}` };
}

function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** Odczyt akt: rejestr, potem fakty porcjami (równolegle). Brak rejestru — fakty z akt niedostępne. */
async function extractEvidenceFacts(caseData: CaseData): Promise<EvidenceFactsResult> {
  const unavailable: EvidenceFactsResult = { registry: EMPTY_REGISTRY, facts: [], status: 'unavailable' };
  const reg = buildRegistryPrompt(caseData);
  const registryRaw = await callLLMJson<any>(reg.system, reg.user, 0, REGISTRY_MAX_TOKENS, MODEL_REASONING, null, {
    timeoutMs: EXTRACTION_TIMEOUT_MS,
  }).catch((e) => {
    console.warn('[EvidenceFacts] rejestr nieudany:', e);
    return null;
  });
  if (!registryRaw || !Array.isArray(registryRaw.places)) return unavailable;
  const registry = normalizeRegistry(registryRaw, caseData);
  const batches = chunks(caseData.keyEvidence ?? [], EVIDENCE_PER_CALL);
  const parts = await Promise.all(
    batches.map(async (batch) => {
      const p = buildFactsPrompt(caseData, registry, batch);
      const raw = await callLLMJson<any>(p.system, p.user, 0, FACTS_MAX_TOKENS, MODEL_REASONING, null, {
        timeoutMs: EXTRACTION_TIMEOUT_MS,
      }).catch((e) => {
        console.warn(`[EvidenceFacts] fakty dowodów ${batch.map((e2) => e2.id).join(', ')} nieudane:`, e);
        return null;
      });
      return raw && Array.isArray(raw.facts) ? (raw.facts as unknown[]) : null;
    })
  );
  const complete = parts.every((part) => part !== null);
  let rawFacts = parts.flatMap((part) => part ?? []);
  // Kompletność: godzina z opisu dowodu, której nie podaje żaden fakt, to pominięty fakt (wyjście, pobyt). Jedno
  // dodatkowe wywołanie — tylko dla dowodów z lukami i tylko raz na sprawę (wynik jest zapamiętywany).
  const gaps = uncoveredEvidenceClocks(caseData.keyEvidence ?? [], normalizeEvidenceFacts({ ...registryRaw, facts: rawFacts }, caseData).facts);
  if (complete && gaps.size > 0) {
    const batch = (caseData.keyEvidence ?? []).filter((e) => gaps.has(e.id));
    const p = buildFactsPrompt(caseData, registry, batch);
    const note = batch.map((e) => `  ${e.id}: ${gaps.get(e.id)!.map((m) => minutesToTime(m)).join(', ')}`).join('\n');
    const extra = await callLLMJson<any>(
      `${p.system}\n\nUZUPEŁNIENIE: poprzedni odczyt pominął fakty z tymi godzinami — wypisz WYŁĄCZNIE fakty, które je podają:\n${note}`,
      p.user,
      0,
      FACTS_MAX_TOKENS,
      MODEL_REASONING,
      null,
      { timeoutMs: EXTRACTION_TIMEOUT_MS }
    ).catch(() => null);
    if (extra && Array.isArray(extra.facts)) {
      const seen = new Set(rawFacts.map((f: any) => `${f?.evidenceId}|${f?.predicate}|${f?.subject}|${f?.quote}|${f?.at ?? f?.from ?? ''}`));
      rawFacts = [...rawFacts, ...extra.facts.filter((f: any) => !seen.has(`${f?.evidenceId}|${f?.predicate}|${f?.subject}|${f?.quote}|${f?.at ?? f?.from ?? ''}`))];
    }
  }
  const data = normalizeEvidenceFacts({ ...registryRaw, facts: rawFacts }, caseData);
  writeEvidenceFacts(caseData, data, complete);
  console.info(
    `[EvidenceFacts] ${data.facts.length} faktów, ${data.registry.places.length} miejsc, ${data.registry.objects.length} przedmiotów` +
      (complete ? '' : ' — odczyt NIEPEŁNY (część dowodów bez faktów), nie zapisany na stałe')
  );
  return { ...data, status: 'ok' };
}

const inFlight = new Map<string, Promise<EvidenceFactsResult>>();

/** Fakty z akt dostępne TERAZ — bez czekania na model.
 *
 *  Ekstrakcja faktów z akt to jedno duże wywołanie (cały katalog dowodów), które przy wolnym dostawcy —
 *  z ponowieniem po przekroczeniu czasu — trwa minuty. Przesłuchanie nie może na nie czekać: gdy faktów
 *  jeszcze nie ma, ekstrakcja rusza (albo trwa) w tle, a ta tura liczy się bez nich. Kolejne tury
 *  i werdykt przeliczają ustalenia z pełnym materiałem. */
export function evidenceFactsNow(caseData: CaseData): EvidenceFactsResult {
  if ((caseData?.keyEvidence ?? []).length === 0) return { registry: EMPTY_REGISTRY, facts: [], status: 'ok' };
  const known = readEvidenceFacts(caseData);
  if (known) return { ...known, status: 'ok' };
  void ensureEvidenceFacts(caseData);
  return { registry: EMPTY_REGISTRY, facts: [], status: 'unavailable' };
}

/** Fakty dowodów: z pamięci, a gdy ich tam nie ma — odczyt akt modelem. Awaria nie jest
 *  zapamiętywana: kolejne wywołanie (np. przy werdykcie) spróbuje jeszcze raz. */
export function ensureEvidenceFacts(caseData: CaseData): Promise<EvidenceFactsResult> {
  const cached = readEvidenceFacts(caseData);
  if (cached) return Promise.resolve({ ...cached, status: 'ok' });
  if ((caseData?.keyEvidence ?? []).length === 0) {
    const empty = { registry: EMPTY_REGISTRY, facts: [] };
    writeEvidenceFacts(caseData, empty);
    return Promise.resolve({ ...empty, status: 'ok' });
  }
  const key = evidenceFactsKey(caseData);
  const pending = inFlight.get(key);
  if (pending) return pending;

  const run = extractEvidenceFacts(caseData)
    .catch((e): EvidenceFactsResult => {
      console.warn('[EvidenceFacts] ekstrakcja nieudana:', e);
      return { registry: EMPTY_REGISTRY, facts: [], status: 'unavailable' };
    })
    .finally(() => inFlight.delete(key));
  inFlight.set(key, run);
  return run;
}
