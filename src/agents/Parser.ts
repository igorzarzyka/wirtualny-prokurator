import { ActCircumstance, AdmissionFinding, CaseData, MotiveKind, ParseResult, RetractionFinding, SuspectId } from '../types';
import { callLLMJson, MODEL_REASONING } from './llmClient';
import { asReading, readsAsOwnAct, type AdmissionReader } from './AdmissionCheck';
import { acceptEvasive } from '../lib/evasiveness';
import { EMPTY_REGISTRY, LOCATION_PREDICATES, type CaseRegistry, type Fact } from '../lib/facts';
import { normalizeRawFacts } from '../lib/factNormalize';
import { relationContext } from '../lib/factRelations';
import { admissionFromFact, describesAttack, fittingLabel } from '../lib/findings';
import { anchorQuote } from '../lib/quoteAnchor';
import { splitQuotes } from '../lib/quoteParts';
import { isNamedPlace } from '../lib/placeNames';
import { sentenceIndexOf, sentencesOf } from '../lib/sentences';
import { clockMentions } from '../lib/polishClock';
import { ownWords } from '../lib/reportedSpeech';

/** Parser zeznań — model CZYTA odpowiedź i zapisuje ją w zamkniętych kategoriach, kod sprawdza każdą
 *  z nich strukturalnie (cytat padł, godzina padła, kategoria jest ze słownika).
 *
 *  Z faktów powstają: relacje z dowodami, przyznania, oś czasu i graf. Parser nie zwraca już
 *  osobnych „encji" do grafu — graf jest rzutem faktów, więc jedna rzecz opisana dwoma słowami
 *  („przyjście" i „przyjazd" do galerii o 20:00) jest jednym węzłem, a kolor węzła wynika
 *  z ustaleń silnika, nie z oceny modelu w jednej turze. */

/** Najwięcej faktów z jednej odpowiedzi (z pierwszego odczytu). Przyznanie z przebiegiem zdarzenia
 *  ma ich kilkanaście; zdania, których pierwszy odczyt nie objął, czyta jeszcze raz `readUncovered`. */
const CLAIMS_PER_ANSWER = 14;
/** Ile surowych faktów czytamy, zanim wybierzemy najważniejsze — model bywa gadatliwy. */
const RAW_CLAIMS_READ = 20;

/** Pierwszeństwo faktu przy przycinaniu do limitu: sam czyn, potem jego elementy, potem reszta. Decyduje kategoria
 *  faktu, nie jego pozycja — przyznanie na końcu długiej odpowiedzi nie może wypaść za limitem. */
function claimPriority(c: Fact): number {
  if ((c.predicate === 'violence' && c.object === 'victim') || c.crimeLink === 'act') return 0;
  if (c.crimeLink === 'element') return 1;
  return 2;
}

const MOTIVE_KINDS: readonly MotiveKind[] = ['conflict', 'reason'];

/** Fakty z odpowiedzi — każdy slot sprawdzony kodem (`factNormalize.ts`). Fakty odrzucone przez
 *  drugie odczytanie przyznania (`ctx.rejectedClaimIds`) nie wracają. */
export function normalizeClaims(raw: unknown, ctx: ParseContext): Fact[] {
  if (!ctx.facts) return [];
  const { answerText, suspectId, caseData, lastQuestion } = ctx;
  const claims = normalizeRawFacts(
    raw,
    {
      origin: { kind: 'testimony', messageId: ctx.facts.messageId, speakerId: suspectId as SuspectId, seq: ctx.facts.seq },
      source: answerText,
      // Godziny także z pytania: „mnie tam wtedy nie było" dotyczy czasu, o który pytano.
      timeSource: `${answerText} ${lastQuestion ?? ''}`,
      placeSource: `${answerText} ${lastQuestion ?? ''}`,
      groundingText: `${answerText} ${lastQuestion ?? ''}`,
      question: lastQuestion,
      speakerId: suspectId as SuspectId,
      caseData,
      registry: ctx.facts.registry,
      idPrefix: `t:${ctx.facts.messageId}${ctx.part !== undefined ? `~${ctx.part}` : ''}`,
      posOffset: ctx.posOffset,
    },
    RAW_CLAIMS_READ
  );
  const rejected = new Set(ctx.rejectedClaimIds ?? []);
  const kept = claims
    .filter((c) => !rejected.has(c.id))
    .map((c, order) => ({ c, order }))
    .sort((a, b) => claimPriority(a.c) - claimPriority(b.c) || a.order - b.order)
    .slice(0, CLAIMS_PER_ANSWER)
    .sort((a, b) => a.order - b.order)
    .map((x) => x.c);
  const noManner = new Set(ctx.rejectedMannerIds ?? []);
  const notElement = new Set(ctx.notElementIds ?? []);
  const cleaned = kept.map((c) => {
    const withoutManner = noManner.has(c.id) ? { ...c, manner: undefined, mannerQuote: undefined } : c;
    if (!notElement.has(c.id)) return withoutManner;
    // Drugie odczytanie: ta czynność nie jest ani ukryciem, ani zabraniem (np. pomoc, ratowanie) — fakt zostaje
    // w protokole, ale z kategorią, która nie czyni go elementem czynu.
    const { crimeLink: _link, ...rest } = withoutManner;
    void _link;
    return { ...rest, actionType: 'other' as const };
  });
  return ownSentenceClock(cleaned, answerText);
}

/** Jedna godzina w zdaniu z kilkoma faktami należy do faktu, przy którym stoi — reguła na budowie zdania,
 *  bez słów. „Wyszłam około 20:10 i pojechałam do domu": godzina dotyczy wyjścia, a model daje ją też przyjazdowi
 *  do domu — i powstają „dwie wersje". „O 19:23 wyłączyłem czujnik, wybiłem szybę i zabrałem biżuterię":
 *  godzina dotyczy wyłączenia czujnika, a nie każdej czynności zdania. Cytat obejmujący cytaty innych faktów
 *  (całe zdanie przepisane jako cytat jednego faktu) nie wskazuje, przy czym godzina stoi, więc nie wygrywa.
 *  Fakt, który godziny nie dostał, zostaje bez niej (fakt jest, chwili nie znamy). */
export function ownSentenceClock(claims: Fact[], answerText: string): Fact[] {
  const sentences = sentencesOf(answerText);
  const groups = new Map<string, Fact[]>();
  for (const c of claims) {
    if (c.polarity !== 'affirmed') continue;
    const t = c.time;
    if (!t || t.from === undefined || t.from !== t.to) continue;
    const si = sentenceIndexOf(c.quote, answerText);
    if (si < 0) continue;
    const key = `${si}|${t.from}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  const untimed = new Set<string>();
  for (const [key, group] of groups) {
    if (group.length < 2) continue;
    // Dwa ruchy do tego samego miejsca (parafrazy jednego przyjścia) to nie dwa fakty jednego zdania.
    if (group.every((g) => LOCATION_PREDICATES.has(g.predicate)) && new Set(group.map((g) => g.place ?? '')).size < 2) continue;
    const [si, minutes] = key.split('|').map(Number);
    const sentence = sentences[si] ?? '';
    const hits = clockMentions(sentence).filter((m) => m.minutes % 720 === minutes % 720);
    if (hits.length !== 1) continue;
    const at = hits[0].index;
    const lower = sentence.toLowerCase();
    const spans = group.map((g) => {
      const lo = lower.indexOf(g.quote.toLowerCase());
      return { g, lo, hi: lo < 0 ? -1 : lo + g.quote.length };
    });
    const covering = (x: (typeof spans)[number]) =>
      spans.some((y) => y !== x && y.lo >= 0 && x.lo >= 0 && y.lo >= x.lo && y.hi <= x.hi && y.hi - y.lo < x.hi - x.lo);
    const scored = spans
      .map((x) => {
        if (x.lo < 0) return { g: x.g, d: Infinity };
        const d = at >= x.lo && at <= x.hi ? 0 : Math.min(Math.abs(at - x.lo), Math.abs(at - x.hi));
        return { g: x.g, d: covering(x) ? d + sentence.length : d };
      })
      .sort((x, y) => x.d - y.d);
    if (scored[0].d === Infinity || scored[1].d === scored[0].d) continue;
    for (const x of scored.slice(1)) untimed.add(x.g.id);
  }
  if (untimed.size === 0) return claims;
  return claims.map((c) => {
    if (!untimed.has(c.id)) return c;
    const { time: _time, ...rest } = c;
    void _time;
    return rest as Fact;
  });
}

/** Odwołana treść w przyznaniu się do kłamstwa: od spójnika „że"/„iż" w cytacie przyznania do jego końca (albo do
 *  myślnika, średnika, dwukropka — dalej osoba mówi już o tym, jak było). Bez spójnika — nic (nie zgadujemy). */
export function retractedSpan(lyingQuote: string | null, answerText: string): { from: number; to: number } | null {
  if (!lyingQuote) return null;
  const at = answerText.indexOf(lyingQuote);
  if (at < 0) return null;
  const m = /(?<![a-ząćęłńóśźż])(?:że|iż)(?![a-ząćęłńóśźż])/i.exec(lyingQuote);
  if (!m) return null;
  const start = m.index + m[0].length;
  const stop = lyingQuote.slice(start).search(/[—–;:.!?]/);
  return { from: at + start, to: at + (stop >= 0 ? start + stop : lyingQuote.length) };
}

/** Przyznania z faktów tej odpowiedzi: najwyżej jedno każdego zakresu, CZYN przed ELEMENTEM. */
function admissionsFromClaims(claims: Fact[], ctx: ParseContext): AdmissionFinding[] {
  if (!ctx.facts || claims.length === 0) return [];
  const rctx = relationContext(ctx.caseData, ctx.facts.registry);
  const actAdmitted = !!ctx.facts.priorAct || claims.some((c) => admissionFromFact(c, rctx)?.scope === 'act');
  const found = claims.map((c) => admissionFromFact(c, rctx, actAdmitted)).filter((a): a is NonNullable<typeof a> => !!a);
  const out: AdmissionFinding[] = [];
  for (const scope of ['act', 'element'] as const) {
    const a = found.find((x) => x.scope === scope);
    if (a) out.push({ quote: a.quote, scope, label: a.label.slice(0, 48) });
  }
  return out;
}

/** Cytat o okolicznościach ataku musi stać PRZY opisie ataku — reguła struktury zdań, bez słów:
 *  - w tym samym zdaniu albo najwyżej dwa zdania od niego,
 *  - i nie w zdaniu, które niesie inny fakt tej odpowiedzi (inną czynność).
 *  „W tamtym momencie, w panice, napisałem do niego" niesie fakt wysłania wiadomości — to opis tamtej
 *  czynności, a nie stanu w chwili uderzenia. */
export function mannerNearAct(violence: Fact, claims: Fact[], answerText: string): boolean {
  const vi = sentenceIndexOf(violence.quote, answerText);
  const mi = sentenceIndexOf(violence.mannerQuote ?? '', answerText);
  if (vi < 0 || mi < 0 || Math.abs(vi - mi) > 2) return false;
  if (mi === vi) return true;
  return !claims.some((c) => c !== violence && c.predicate !== 'violence' && sentenceIndexOf(c.quote, answerText) === mi);
}

/** Cytat „okoliczności" to tylko powtórzony opis samego ataku („Pchnęłam go mocno obiema rękami") —
 *  nie mówi nic o stanie ani zamiarze, a raport podawał go jako dowód, że sprawca „nie chciał skutku". */
export function restatesAct(mannerQuote: string, actQuote: string): boolean {
  const norm = (t: string) => t.toLowerCase().replace(/[^a-ząćęłńóśźż0-9]+/g, ' ').trim();
  const m = norm(mannerQuote);
  const a = norm(actQuote);
  if (!m || !a) return false;
  if (m === a || m.includes(a)) return m.length <= a.length * 1.3;
  return a.includes(m) && m.length >= a.length * 0.8;
}

/** Cytat pola odpowiedzi — obiekt `{quote}` albo sam tekst — zakotwiczony dosłownie w odpowiedzi. */
function anchoredField(raw: unknown, answerText: string): string | null {
  const text =
    typeof raw === 'string' ? raw.trim() : raw && typeof raw === 'object' ? String((raw as any).quote ?? '').trim() : '';
  if (!text) return null;
  return anchorQuote(text, answerText)?.text.slice(0, 220) ?? null;
}

function buildSystem(caseData: CaseData, suspectId: string, lastQuestion: string | undefined, registry: CaseRegistry): string {
  const placeList =
    registry.places
      .map((p) => `  ${p.key}: ${p.name}${p.within ? ` (w: ${p.within})` : ''}${(p.homeOf ?? []).length > 0 ? ` (dom: ${(p.homeOf ?? []).join(', ')})` : ''}`)
      .join('\n') || '  (brak)';
  const objectList = registry.objects.map((o) => `  ${o.key}: ${o.name}`).join('\n') || '  (brak)';
  // Rola z akt przy każdej osobie: odpowiedzi nazywają ludzi rolą („kierownik", „sąsiadka"), a bez niej model
  // przypisywał rolę ofiary innej osobie sprawy.
  const roleOf = (role: string | undefined) => (role?.trim() ? ` — ${role.trim()}` : '');
  const people = [
    ...caseData.suspects.map((s) => `  ${s.id}: ${s.fullName}${roleOf(s.role)}${s.id === suspectId ? ' (MÓWIĄCY)' : ''}`),
    `  victim: ${caseData.victim?.fullName ?? 'ofiara'}${roleOf(caseData.victim?.role)}`,
  ].join('\n');

  const questionBlock = lastQuestion?.trim()
    ? `
═══ PYTANIE PROKURATORA (kontekst odpowiedzi) ═══
"${lastQuestion.trim()}"
Świadek odpowiada NA TO pytanie i może używać odniesień ("tam", "wtedy", "z nim"). Rozwiązuj je na podstawie
pytania (np. "byłem tam od 20:00 do 23:30" po pytaniu o restaurację → pobyt w tej restauracji 20:00–23:30).
Z pytania bierz WYŁĄCZNIE nazwy do rozwiązania odniesień — fakty pochodzą tylko z odpowiedzi.
Jeśli pytanie WPROST prosiło o adres, a świadek go podał — adres trafia do "extractedLocations".
`
    : '';

  return `Jesteś parserem zeznań. Zamieniasz odpowiedź świadka na fakty i kategorie. NIE oceniasz, czy są prawdziwe ani czy przeczą dowodom — robi to system na podstawie Twoich faktów.
${questionBlock}
Odpowiadaj WYŁĄCZNIE surowym JSON:
{
  "claims": [
    {
      "subject": "self | ID osoby | victim | imię i nazwisko osoby spoza listy",
      "predicate": "presence | arrival | departure | contact | sighting | possession | action | violence | knowledge | relation",
      "object": "ID osoby / victim / klucz przedmiotu / nazwa / * albo pomiń",
      "actionType": "take | return | give | conceal | send | use | other (tylko przy action)",
      "channel": "talk | call | message | meet | any (tylko przy contact)",
      "relationKind": "romantic | business | family | friendship | conflict | other (tylko przy relation)",
      "owner": "self | ID osoby | victim (czyj przedmiot — przy action i possession, gdy wiadomo)",
      "crimeLink": "act | element | none",
      "manner": "sudden_emotion | no_intent | planned (tylko przy violence, gdy mówiący to opisał)",
      "mannerQuote": "DOSŁOWNE słowa opisujące sposób działania (tylko z manner)",
      "verb": "bezokolicznik, którym to opisano",
      "place": "klucz miejsca / dom:self / dom:ID / nazwa miejsca albo pomiń",
      "at": "HH:MM albo pomiń", "from": "HH:MM albo pomiń", "to": "HH:MM albo end albo pomiń",
      "habitual": "true, gdy to zwyczaj, stan ogólny albo przeszłość spoza badanego wieczoru — inaczej pomiń",
      "relativeToAct": "before | during | after (tylko gdy godziny brak, a mówiący umieścił fakt względem zdarzenia)",
      "polarity": "affirmed | denied",
      "quote": "DOSŁOWNY fragment odpowiedzi",
      "label": "fraza nominalna: CZEGO dotyczy fakt, bez przeczenia (przeczenie niesie polarity), max 45 znaków"
    }
  ],
  "extractedLocations": ["nazwa/adres miejsca dokładnie jak padł w zeznaniu"],
  "motive": [],
  "intent": null,
  "admitsLying": null,
  "questionAsks": "specifics | other",
  "answerSpecifics": "some | none | refusal"
}

POLE "claims" — FAKTY z odpowiedzi. Z nich system ustala, co potwierdza, a co obala materiał sprawy,
i z nich buduje oś czasu oraz graf. Każde twierdzenie osobno, każde z DOSŁOWNYM cytatem. Odpowiedź, która
podaje jakikolwiek konkret (miejsce, godzinę, osobę, czynność), MUSI dać co najmniej jeden fakt.

OSOBY SPRAWY (osobę nazwaną w odpowiedzi rolą przypisz osobie z tą rolą; gdy nikt z listy jej nie ma —
imię i nazwisko albo opis spoza listy):
${people}
MIEJSCA SPRAWY (klucz: nazwa):
${placeList}
PRZEDMIOTY SPRAWY (klucz: nazwa) — klucza użyj tylko dla TEGO SAMEGO przedmiotu; inny przedmiot o podobnej
nazwie zapisz jego własną nazwą:
${objectList}

PREDYKATY:
  presence — przebywanie w miejscu (from/to albo at); arrival — przyjście/przyjazd/wejście (at);
  departure — wyjście/wyjazd (at);
  contact — kontakt z osobą (object = osoba, channel = sposób; "any", gdy mowa o kontakcie w ogóle);
    "widzieć się z kimś", "spotkać się z kimś" (także zaprzeczone: "nie widziałam się z nim") → contact, channel "meet";
  sighting — samo zobaczenie osoby, bez spotkania (object = osoba albo "*" = nikt);
  possession — posiadanie przedmiotu / dostęp do niego (object = przedmiot);
  action — czynność na przedmiocie (object + actionType);
  violence — przemoc wobec osoby (object = osoba, ofiara = "victim");
  knowledge — wiedza o czymś (object = przedmiot/sprawa);
  relation — relacja z osobą, trwały stan (object = osoba, relationKind): romans/związek = romantic,
    współpraca = business, rodzina = family, przyjaźń = friendship, spór/wrogość = conflict.

RODZAJ CZYNNOŚCI (actionType) — po SENSIE, nie po słowie: take — zabranie/wyniesienie; return — zwrot;
  give — przekazanie komuś; conceal — ukrycie, zniszczenie, wytarcie, upozorowanie, pozbycie się;
  send — wysłanie/przelew; use — użycie/otwarcie; other — nic z powyższych.

ZWIĄZEK Z PRZESTĘPSTWEM (crimeLink) — czy ten fakt, GDYBY był prawdą, jest częścią zarzucanego czynu:
  act — sam atak na ofiarę; element — zabranie rzeczy ofiary, zacieranie śladów, pozbycie się narzędzia,
  upozorowanie; none — wszystko inne: zwykłe czynności, pomoc, praca, sprawy prywatne (np. romans),
  ukrywanie faktów niezwiązanych z czynem. W razie wątpliwości — none.

ZASADY FAKTÓW:
- subject: "self", gdy mówiący mówi o sobie; ID innej osoby, gdy mówi o niej.
- polarity: "affirmed", gdy mówiący TWIERDZI, że tak było; "denied", gdy ZAPRZECZA — oceniaj CAŁE zdanie.
- Jedno zdanie bywa kilkoma faktami o RÓŻNEJ polaryzacji — rozbij je:
  "Tak, zabrałem pieniądze z kasetki, ale nie ja go zabiłem"
    → {predicate:"action", actionType:"take", object:"pieniądze", owner:"victim", crimeLink:"element", polarity:"affirmed", quote:"zabrałem pieniądze z kasetki"}
    → {predicate:"violence", object:"victim", crimeLink:"act", polarity:"denied", quote:"nie ja go zabiłem"}
- KAŻDE zaprzeczenie mówiącego o sobie ("nigdzie nie wychodziłam z mieszkania", "nie widziałem się z nim", "nic mu nie
  zrobiłem") jest osobnym faktem z polarity "denied" — także w zdaniu, którego druga część mówi o czymś innym
  ("…, a sąsiadka już spała", "…, pisaliśmy tylko maile"). Nie zastępuj go faktem z tej drugiej części.
- Zaprzeczenie w zdaniu nadrzędnym obejmuje podrzędne: "to nie znaczy, że go zabiłem" → violence, denied.
- Zdanie, że mówiący NIE WYSZEDŁ z miejsca albo się z niego NIE ODDALIŁ ("nie wychodziłem z domu", "do rana nie
  ruszałam się z mieszkania", "nie oddaliłem się od stoiska do 22:05") → predicate "departure", place = to miejsce,
  polarity "denied" — NIGDY presence. "to" wpisz tylko wtedy, gdy koniec padł jako godzina ("do 22:05" → "to":
  "22:05"); koniec opisany słowami ("do rana", "do czyjegoś przyjazdu") — bez godziny. Początek system liczy od
  przyjścia, które mówiący podał w tej samej odpowiedzi.
- "Nie widziałam nikogo na korytarzu", "byliśmy tam sami", "nikogo poza nami nie było" → sighting,
  object "*", denied, z miejscem i czasem, jeśli padły. Ograniczone "nikogo obcego", "nikogo innego",
  "nikogo podejrzanego" to NIE "*" — takiego faktu nie zapisuj.
- Relacja: "łączył nas romans" → relation romantic affirmed; "nic nas nie łączyło poza pracą", "to było zwykłe,
  czysto pożegnalne spotkanie, nic szczególnego między nami" → relation romantic denied (i relation business affirmed).
- manner (tylko przy violence mówiącego o sobie): sudden_emotion — działał pod wpływem nagłych emocji W CHWILI
  ATAKU; no_intent — nie chciał skutku; planned — zaplanował albo przygotował atak (planował od dawna, wcześniej
  kupił narzędzie) — wtedy mannerQuote to DOSŁOWNE słowa o planowaniu, także z sąsiedniego zdania. Emocje przy innych czynnościach (np. po zdarzeniu)
  to NIE jest manner. Gdy padły i emocje, i słowa o zamiarze — manner opisuje emocje, a słowa o zamiarze idą
  do pola "intent".
- place: klucz z MIEJSC SPRAWY, gdy chodzi o to miejsce albo pomieszczenie w nim; dom mówiącego → "dom:self";
  dom osoby z listy → "dom:ID"; inne miejsce → nazwa dokładnie jak w odpowiedzi.
- object przy action/possession: klucz z PRZEDMIOTÓW SPRAWY albo nazwa przedmiotu z odpowiedzi.
- KAŻDA godzina z odpowiedzi trafia do jakiegoś faktu, znormalizowana do HH:MM ("o dwudziestej drugiej pięć" →
  "22:05"). "at" dla chwili, "from"/"to" dla pobytu ("do 19:30 byłem w biurze" → to "19:30"). Daty nie są godzinami.
  Godzin, które nie padły, nie dopisuj. "Zanim to się stało" → relativeToAct "before"; "wtedy, kiedy mnie złapał",
  "w trakcie kłótni", "w chwili zdarzenia" → "during"; "po tym, co się stało" → "after".
- Zaprzeczenie dotyczące KONKRETNEJ chwili ("wtedy go tam nie było", "w biurze byliśmy sami") MUSI mieć czas:
  godziny z odpowiedzi albo pytania, a gdy ich nie ma — relativeToAct. Zaprzeczenie bez czasu znaczy „w ogóle,
  przez cały badany czas".
- Pobyt do KOŃCA wieczoru ("resztę wieczoru spędziłem u siebie", "do rana", "już nigdzie nie wychodziłam") → "to": "end".
  Początku pobytu, który nie padł, nie wpisuj.
- Odpowiedź odnosząca się do czasu z PYTANIA ("wtedy", "w tym czasie", "mnie tam nie było") → przepisz godziny z pytania.
  Zaprzeczenie, które SAMO obejmuje więcej niż czas z pytania ("tego dnia w ogóle", "nigdy", "przez cały dzień") —
  BEZ godzin, także gdy pytanie podaje przedział: dotyczy całego badanego czasu, nie tylko tego przedziału.
- Zdarzenie z innej pory niż badany wieczór (rano, w ciągu dnia) albo z innego dnia ("dzień wcześniej", "w sobotę",
  data) → habitual: true.
- habitual: true dla zwyczaju i stanu ogólnego ("zwykle śpi o 21", "mieszkam sama", "czasem do mnie dzwonił",
  "znamy się od lat") — to NIE jest zdarzenie tego wieczoru. Zdarzenie tego wieczoru z dopiskiem „jak zawsze",
  „jak co dzień" ("o 17 wyszedłem z pracy, jak co dzień") to zdarzenie, nie zwyczaj — habitual pomiń.
- To, co mówiący PRZYTACZA ze swoich WCZEŚNIEJSZYCH słów ("wcześniej powiedziałem, że…", "mówiłam wtedy, że…"), NIE jest
  nowym faktem — nie zapisuj go. Gdy mówi, że tamto było nieprawdą — wpisz to w admitsLying.
- Gdy mówiący mówi, że coś WYMYŚLIŁ albo ZMYŚLIŁ ("napastnika wymyśliłem", "nie było żadnego włamywacza") — zapisz
  zaprzeczenie TEGO zmyślonego zdarzenia (np. violence ze zmyśloną osobą jako subject, denied). NIGDY zaprzeczenia
  czynności, które naprawdę wykonał, a które w zmyślonej opowieści miały inny cel (jazda samochodem, rozmowa, wyjście).
- "u niego", "u niej", "u nich", "u Kowalskich" → dom tej osoby (tych osób): "dom:ID".
- Mieszkanie mówiącego — jakkolwiek je nazwie ("u siebie", "w swoim mieszkaniu", nazwą swojej ulicy) — to "dom:self"
  albo klucz miejsca z dopiskiem (dom: ID mówiącego).
- Zaprzeczony POWRÓT ("już tam nie wróciłem", "nie wracałem tam") to ZAWSZE arrival denied — nigdy departure.
- "Wyszedłem stamtąd o 19:15 i już nie wróciłem" → departure at "19:15" ORAZ arrival denied z "from": "19:15"
  (zaprzeczenie dotyczy czasu PO wyjściu, nie chwili wyjścia).
- Położenie PRZEDMIOTU to nie pobyt jego właściciela: "jego auto stało pod domem", "mojego roweru tam nie było"
  → subject: nazwa przedmiotu (np. "auto sąsiada"), NIGDY ID właściciela. Pobyt osoby zapisuj tylko,
  gdy mowa o niej samej.
- Działania PO ataku, które go ukrywają, to element czynu (crimeLink "element"):
  "przeniosłem ciało do piwnicy" → {predicate:"action", actionType:"conceal", object:"victim", crimeLink:"element"};
  "wziąłem jego portfel" → {predicate:"action", actionType:"take", object:"portfel", owner:"victim", crimeLink:"element"};
  "wrzuciłem nóż do stawu", "skasowałem zdjęcia" → {predicate:"action", actionType:"conceal", crimeLink:"element"}.
- Osoba, o której mowa, musi wynikać z odpowiedzi albo pytania. "Żona", "szef", "sąsiad" mówiącego to osoby
  spoza listy (imię i nazwisko albo opis), chyba że wprost wskazano osobę z listy.
- Pomiń opinie, wrażenia i przypuszczenia ("chyba", "wydaje mi się", "może ktoś"). Nie twórz faktów z pytania.
- Najwyżej ${CLAIMS_PER_ANSWER} faktów. NAJPIERW wypisz fakty o samym zdarzeniu i jego elementach (przemoc, zabranie
  rzeczy, zacieranie śladów, ukrycie) — nawet gdy padły na końcu odpowiedzi — potem pozostałe.

POLE "motive" — POWODY podane przez mówiącego SAMEGO; lista (najwyżej 2), pusta, gdy ich nie podał:
  [{"quote": "DOSŁOWNY fragment", "kind": "conflict" albo "reason"}] — "conflict": o co był spór z ofiarą;
  "reason": dlaczego doszło do czynu albo co mówiący przez ten spór tracił lub zyskiwał. Cel UKRYCIA czynu to NIE
  motyw. Samo „pokłóciliśmy się" — nie.
  Powód KŁAMSTWA, zatajenia albo zmiany zeznań ("ze strachu", "bo wydawało mi się bezpieczniejsze") to NIE motyw.
  Stan emocjonalny ("byłem zły", "byłam przerażona", "w panice") to NIE motyw — to okoliczność czynu (manner).
  Motyw mówi, O CO chodziło (utrata pracy, dług, groźba ujawnienia).
  Słowa INNEJ osoby przytoczone przez mówiącego ("mówił, że to moja wina") to NIE motyw mówiącego.

POLE "intent" — gdy mówiący opisuje SWÓJ atak na ofiarę (w tej albo we wcześniejszej odpowiedzi) i mówi o swoim
  ZAMIARZE w tamtej chwili: że NIE chciał jej śmierci ani krzywdy albo że chciał czegoś innego niż ją skrzywdzić →
  {"quote": "DOSŁOWNY fragment"}; inaczej null. Emocje (złość, strach, panika) to nie zamiar — te idą do manner.
- mannerQuote to słowa o STANIE albo ZAMIARZE (np. "nie chciałem jej skrzywdzić", "w złości"), nie sam opis ruchu —
  zdanie "uderzyłem go ręką" nie jest mannerQuote.

POLE "admitsLying" — gdy mówiący SAM mówi, że wcześniej mówił nieprawdę albo coś zataił: {"quote": "DOSŁOWNY fragment"}, inaczej null.

POLE "questionAsks" — "specifics", gdy prokurator pytał o konkret (kto, kiedy, gdzie, o czym, ile); inaczej "other".
POLE "answerSpecifics" — "some", gdy odpowiedź podaje jakikolwiek konkret; "none", gdy to sam ogólnik omijający
  pytanie o fakt, który świadek zna; "unknown", gdy świadek szczerze mówi, że tego nie wie albo nie pamięta
  (także gdy pytanie zakładało coś, czego nie było); "refusal", gdy świadek odmawia odpowiedzi (jego prawo).

POLE "extractedLocations" — nazwa/adres KAŻDEGO konkretnego miejsca, które świadek wymienił z nazwy lub adresu,
  dokładnie tak, jak padło. Ogólników bez nazwy ("dom", "biuro", "praca") NIE wpisuj. Jeśli brak — [].`;
}

/** Limit odpowiedzi modelu dla jednej wypowiedzi. Długie zeznanie (przyznanie z przebiegiem
 *  zdarzenia, kilkanaście faktów z cytatami) przekracza 2000 tokenów — przy mniejszym limicie JSON
 *  urywałby się, a odpowiedź przepadałaby w całości, bez śladu. */
const PARSER_MAX_TOKENS = 3600;
/** Ile zdań na jedną część, gdy odpowiedź trzeba przeczytać w kawałkach. */
const PART_SENTENCES = 4;
/** Znacznik nieudanego odczytu — odróżnia „model nie zwrócił JSON-a" od „odpowiedź nie ma faktów". */
const FAILED = { __parseFailed: true, extractedLocations: [], claims: [] };

const COMPACT_NUDGE = `

UWAGA: poprzednia próba była za długa i się urwała. Wypisz NAJWYŻEJ 8 faktów — najpierw przemoc wobec
ofiary i elementy czynu (zabranie rzeczy, ukrycie, zacieranie śladów), potem położenie z godzinami.
Cytaty krótkie (do 12 słów). Pole "label" pomiń.`;

function failed(parsed: any): boolean {
  return !parsed || parsed.__parseFailed === true;
}

/** Odpowiedź, która ma treść do odczytania — nie samo „rozumiem". */
function substantive(answerText: string): boolean {
  return (answerText ?? '').trim().length >= 60;
}

/** Zamienia odpowiedź świadka na fakty i kategorie. `lastQuestion` (pytanie prokuratora) służy do
 *  rozwiązywania odniesień w odpowiedzi ("byłem tam" → konkretne miejsce z pytania). */
export async function runParser(
  answerText: string,
  suspectId: string,
  caseData: CaseData,
  lastQuestion?: string,
  facts?: ParseContext['facts'],
  reader: AdmissionReader = readsAsOwnAct
): Promise<ParseResult> {
  const system = buildSystem(caseData, suspectId, lastQuestion, facts?.registry ?? EMPTY_REGISTRY);
  const userContent = `PODEJRZANY: ${suspectId}\nZEZNANIE: ${answerText}`;
  const ctx: ParseContext = { answerText, suspectId, caseData, lastQuestion, facts };
  const call = (sys: string, user: string, temperature: number) =>
    callLLMJson<any>(sys, user, temperature, PARSER_MAX_TOKENS, MODEL_REASONING, FAILED).catch((e) => {
      console.warn('[Parser] odczyt nieudany:', e?.message ?? e);
      return FAILED;
    });

  let parsed = await call(system, userContent, 0.25);
  // Odczyt się nie udał (urwany JSON, przekroczony czas): najpierw krótsza wersja — najważniejsze fakty.
  if (failed(parsed) && facts && substantive(answerText)) {
    console.warn('[Parser] odczyt nieudany — ponawiam w trybie skróconym');
    parsed = await call(`${system}${COMPACT_NUDGE}`, userContent, 0.15);
  }
  // Nadal nic: odpowiedź czytana częściami (po kilka zdań), każda część osobno, wyniki scalone.
  if (failed(parsed) && facts && sentencesOf(answerText).length > PART_SENTENCES) {
    console.warn('[Parser] odczyt w trybie skróconym nieudany — czytam odpowiedź częściami');
    return parseInParts(answerText, ctx, system, reader, call);
  }
  if (failed(parsed)) {
    const empty = normalizeParseResult({}, ctx);
    return facts && substantive(answerText) ? { ...empty, factsMissing: true } : empty;
  }
  // Odpowiedź z konkretami, z której nie wyszedł ani jeden fakt, to luka w ekstrakcji — jedna
  // ponowna próba z wprost nazwanym brakiem. Tylko wtedy: zwykła tura kosztuje jedno wywołanie.
  if (facts && extractionGap(parsed, ctx)) {
    console.warn('[Parser] odpowiedź z konkretami bez żadnego faktu — ponawiam ekstrakcję');
    const retry = await call(
      `${system}\n\nPOPRZEDNIA PRÓBA NIE ZWRÓCIŁA ŻADNEGO FAKTU, choć odpowiedź zawiera konkrety. Wypisz fakty z tej odpowiedzi.`,
      userContent,
      0.15
    );
    if (!failed(retry) && normalizeClaims(retry?.claims, ctx).length > 0) parsed = retry;
  }
  const first = await confirmAdmissions(parsed, ctx, reader);
  const result = facts ? await readUncovered(first, ctx, system, reader, call) : first;
  return facts && extractionGap(parsed, ctx) ? { ...result, factsMissing: true } : result;
}

/** Zdania odpowiedzi, z których nie powstał żaden fakt (co najmniej trzy słowa). */
export function uncoveredSentences(answerText: string, claims: Fact[]): string[] {
  const covered = new Set(claims.map((c) => sentenceIndexOf(c.quote, answerText)).filter((i) => i >= 0));
  return sentencesOf(answerText).filter((s, i) => !covered.has(i) && s.trim().split(/\s+/).length >= 3);
}

/** Pierwszy odczyt doszedł do limitu faktów: zdania, z których nie powstał żaden fakt, czytamy jeszcze
 *  raz — tylko one, z całą odpowiedzią jako kontekstem. Długie przyznanie ma kilkanaście faktów, a limit
 *  odcinał to, co padło na końcu (przeniesienie ciała, powrót do domu). Jedno dodatkowe wywołanie i tylko
 *  wtedy, gdy limit został osiągnięty. */
async function readUncovered(
  result: ParseResult,
  ctx: ParseContext,
  system: string,
  reader: AdmissionReader,
  call: (sys: string, user: string, temperature: number) => Promise<any>
): Promise<ParseResult> {
  const claims = result.claims ?? [];
  if (claims.length < CLAIMS_PER_ANSWER) return result;
  const rest = uncoveredSentences(ctx.answerText, claims);
  if (rest.length === 0) return result;
  console.warn(`[Parser] limit faktów osiągnięty — czytam jeszcze ${rest.length} zdań bez faktów`);
  const user = `PODEJRZANY: ${ctx.suspectId}\nCAŁA ODPOWIEDŹ (kontekst): ${ctx.answerText}\nFAKTY WYPISZ WYŁĄCZNIE Z TEGO FRAGMENTU: ${rest.join(' ')}`;
  const raw = await call(`${system}${COMPACT_NUDGE}`, user, 0.15);
  if (failed(raw)) return result;
  const extra = await confirmAdmissions({ claims: raw?.claims }, { ...ctx, part: 'r' }, reader);
  const covered = new Set(claims.map((c) => sentenceIndexOf(c.quote, ctx.answerText)));
  const fresh = (extra.claims ?? []).filter((c) => !covered.has(sentenceIndexOf(c.quote, ctx.answerText)));
  if (fresh.length === 0) return result;
  const merged = [...claims, ...fresh];
  const admissions = admissionsFromClaims(merged, ctx);
  const circumstances = [...(result.circumstances ?? []), ...(extra.circumstances ?? [])].filter(
    (c, i, all) => all.findIndex((x) => x.quote === c.quote) === i
  );
  const motives = [...(result.motives ?? []), ...(extra.motives ?? [])].filter((m, i, all) => all.findIndex((x) => x.quote === m.quote) === i);
  return {
    ...result,
    claims: merged,
    ...(admissions.length > 0 ? { admissions } : {}),
    ...(circumstances.length > 0 ? { circumstances } : {}),
    ...(motives.length > 0 ? { motives: motives.slice(0, 3) } : {}),
  };
}

/** Odczyt długiej odpowiedzi częściami: każda część (kilka kolejnych zdań) osobno, z całą odpowiedzią
 *  jako kontekstem do zaimków; fakty dostają osobne identyfikatory części, a przyznania liczone są
 *  na nowo z połączonych faktów. Gdy i to nie da ani jednego faktu — odpowiedź jest oznaczona jako
 *  „nie wyodrębniono faktów", zamiast cicho zniknąć. */
async function parseInParts(
  answerText: string,
  ctx: ParseContext,
  system: string,
  reader: AdmissionReader,
  call: (sys: string, user: string, temperature: number) => Promise<any>
): Promise<ParseResult> {
  const sentences = sentencesOf(answerText);
  const parts: Array<{ text: string; offset: number }> = [];
  for (let i = 0; i < sentences.length; i += PART_SENTENCES) {
    parts.push({ text: sentences.slice(i, i + PART_SENTENCES).join(' '), offset: Math.max(0, answerText.indexOf(sentences[i])) });
  }
  const results = await Promise.all(
    parts.map(async (part, index) => {
      const user = `PODEJRZANY: ${ctx.suspectId}\nCAŁA ODPOWIEDŹ (kontekst): ${answerText}\nFAKTY WYPISZ WYŁĄCZNIE Z TEGO FRAGMENTU: ${part.text}`;
      const raw = await call(`${system}${COMPACT_NUDGE}`, user, 0.15);
      if (failed(raw)) return null;
      return confirmAdmissions(raw, { ...ctx, answerText: part.text, part: index, posOffset: part.offset }, reader);
    })
  );
  const ok = results.filter((r): r is ParseResult => !!r);
  const claims = ok.flatMap((r) => r.claims ?? []);
  const merged = normalizeParseResult({}, ctx);
  const admissions = admissionsFromClaims(claims, ctx);
  const motives = ok.flatMap((r) => r.motives ?? []).slice(0, 2);
  const circumstances = ok.flatMap((r) => r.circumstances ?? []);
  const retraction = ok.map((r) => r.retraction).find((v) => v !== undefined);
  return {
    ...merged,
    extractedLocations: Array.from(new Set(ok.flatMap((r) => r.extractedLocations ?? []))),
    ...(claims.length > 0 ? { claims } : {}),
    ...(admissions.length > 0 ? { admissions } : {}),
    ...(motives.length > 0 ? { motives } : {}),
    ...(circumstances.length > 0 ? { circumstances } : {}),
    ...(retraction ? { retraction } : {}),
    ...(claims.length === 0 && substantive(answerText) ? { factsMissing: true } : {}),
  };
}

/** Luka w ekstrakcji: model sam ocenił, że odpowiedź podaje konkret, a nie przyszedł ani jeden
 *  poprawny fakt. */
function extractionGap(parsed: any, ctx: ParseContext): boolean {
  return parsed?.answerSpecifics === 'some' && normalizeClaims(parsed?.claims, ctx).length === 0;
}

/** Każde przyznanie — do czynu i do elementu — przechodzi przez DRUGIE, niezależne odczytanie
 *  (`AdmissionCheck`). Fakt, któremu drugie odczytanie przeczy (zaprzeczenie, hipoteza, cudzy czyn), odpada
 *  — i razem z nim przyznanie. Brak odczytu (awaria) zostawia pierwsze odczytanie: przyznanie z cytatem nie
 *  może zniknąć przez chwilowy błąd sieci. W tym samym etapie: zamiar (brak zamiaru zabicia) i motyw. */
export async function confirmAdmissions(parsed: any, ctx: ParseContext, reader: AdmissionReader): Promise<ParseResult> {
  const first = normalizeParseResult(parsed, ctx);
  if (!ctx.facts) return first;
  const rctx = relationContext(ctx.caseData, ctx.facts.registry);
  const claims = first.claims ?? [];
  const actHere = claims.some((c) => admissionFromFact(c, rctx)?.scope === 'act');
  const actAdmitted = actHere || !!ctx.facts.priorAct;
  const candidates = claims
    .map((c) => ({ c, adm: admissionFromFact(c, rctx, actAdmitted) }))
    .filter((x): x is { c: Fact; adm: NonNullable<ReturnType<typeof admissionFromFact>> } => !!x.adm);
  // Parser wskazał zdanie o zamiarze: osobne pole „intent" albo cytat sposobu działania „no_intent".
  const intentHinted = !!anchoredField(parsed?.intent, ctx.answerText) || claims.some((c) => c.manner === 'no_intent' && !!c.mannerQuote);
  // O zamiar pytamy przy odpowiedzi z przyznaniem do ataku, a bez niego — gdy osoba przyznała się wcześniej
  // i Parser wskazał tu zdanie o zamiarze („nie, nie chciałem jej skrzywdzić").
  const askIntent = actHere || (actAdmitted && intentHinted);
  // Zabranie i ukrycie przez mówiącego — także takie, które elementem czynu staną się dopiero po jego przyznaniu do
  // ataku w późniejszej odpowiedzi (ukrycie zwykłej rzeczy liczy się wtedy jako element). Rodzaj czynności trzeba
  // sprawdzić od razu: „przetarłem sznur" (uwolnienie się) nie może wrócić po przyznaniu jako element czynu.
  const kindTargets = claims.filter(
    (c) => c.predicate === 'action' && (c.actionType === 'take' || c.actionType === 'conceal') && c.polarity === 'affirmed' && c.subject === ctx.suspectId
  );
  if (candidates.length === 0 && kindTargets.length === 0 && !askIntent) return first;
  const speakerName = ctx.caseData.suspects.find((s) => s.id === ctx.suspectId)?.fullName ?? ctx.suspectId;
  const victimName = ctx.caseData.victim?.fullName ?? 'ofiara';
  const question = ctx.lastQuestion ?? '';
  const sentences = sentencesOf(ctx.answerText);
  const readings = (
    await Promise.all(
      candidates.map(({ c, adm }) => {
        const at = sentenceIndexOf(c.quote, ctx.answerText);
        return reader({
          sentence: at >= 0 ? sentences[at] : c.quote,
          // Dwa poprzednie zdania — „Zabiłem go" bez nich nie mówi, kogo.
          context: at > 0 ? sentences.slice(Math.max(0, at - 2), at).join(' ') : undefined,
          question,
          speakerName,
          victimName,
          claim: adm.label,
          scope: adm.scope,
          ...(adm.scope === 'act' && c.mannerQuote ? { mannerQuote: c.mannerQuote } : {}),
        });
      })
    )
  ).map(asReading);
  // Przyznanie DO CZYNU odrzucone przy krótkim kontekście czytamy jeszcze raz z całą wcześniejszą
  // częścią odpowiedzi — zaimek („go") bywa rozwiązany dopiero kilka zdań wcześniej. Zgubione
  // prawdziwe przyznanie jest najgroźniejszym błędem raportu; kosztuje to jedno krótkie wywołanie
  // i tylko przy niezgodności dwóch odczytań.
  await Promise.all(
    candidates.map(async ({ c, adm }, i) => {
      if (adm.scope !== 'act' || readings[i].admits !== false) return;
      const at = sentenceIndexOf(c.quote, ctx.answerText);
      if (at <= 2) return;
      const again = asReading(
        await reader({
          sentence: sentences[at],
          context: sentences.slice(0, at).join(' ').slice(-900),
          question,
          speakerName,
          victimName,
          claim: adm.label,
          scope: adm.scope,
        })
      );
      if (again.admits === true) readings[i] = { ...readings[i], admits: true };
    })
  );
  const rejected = candidates.filter((_x, i) => readings[i].admits === false).map((x) => x.c.id);
  for (const x of candidates.filter((y) => rejected.includes(y.c.id))) {
    console.warn('[Parser] drugie odczytanie nie potwierdziło przyznania — fakt odrzucony:', x.c.quote);
  }
  // Element czynu stoi na kategorii czynności (ukrycie, zabranie), a tę model potrafił nadać pomocy czy ratowaniu
  // ofiary. Rodzaj czynności czyta więc osobne, krótkie pytanie — przy każdym zabraniu i ukryciu mówiącego, które nie
  // odpadło na wecie. Brak odczytu zostawia kategorię Parsera.
  const kinds = await Promise.all(
    kindTargets.map(async (c) => {
      if (rejected.includes(c.id)) return null;
      const adm = candidates.find((x) => x.c.id === c.id)?.adm;
      const at = sentenceIndexOf(c.quote, ctx.answerText);
      return asReading(
        await reader({
          sentence: at >= 0 ? sentences[at] : c.quote,
          context: at > 0 ? sentences.slice(Math.max(0, at - 2), at).join(' ') : undefined,
          question,
          speakerName,
          victimName,
          claim: adm?.label ?? (fittingLabel(c) || c.quote),
          scope: 'kind',
        })
      ).kind;
    })
  );
  const notElement = kindTargets.filter((_c, i) => kinds[i] === 'other').map((c) => c.id);
  for (const c of kindTargets.filter((y) => notElement.includes(y.id))) {
    console.warn('[Parser] drugie odczytanie: czynność nie jest ukryciem ani zabraniem — nie jest elementem czynu:', c.quote);
  }
  const noManner = candidates.filter((_x, i) => readings[i].mannerAtAct === false).map((x) => x.c.id);
  for (const x of candidates.filter((_x, i) => readings[i].mannerAtAct === false)) {
    console.warn('[Parser] cytat o okolicznościach nie opisuje chwili ataku — pominięty:', x.c.mannerQuote);
  }
  // Cytat o okolicznościach, który drugie odczytanie POTWIERDZIŁO jako opis chwili ataku, liczy się
  // także wtedy, gdy padł kilka zdań dalej („…Nie chciałam go zabić, byłam wściekła") — sama reguła
  // odległości zdań odrzuciłaby jedyną okoliczność, która decyduje o kwalifikacji.
  const confirmedManner = candidates.filter((_x, i) => readings[i].mannerAtAct === true).map((x) => x.c.id);
  // Przyznanie do ataku obalone drugim odczytaniem — pytanie o zamiar nie ma czego dotyczyć.
  const actStands = !actHere || candidates.some((x) => x.adm.scope === 'act' && !rejected.includes(x.c.id));
  const intentQuotes = askIntent && actStands ? await readIntent(ctx, reader, { speakerName, victimName, question }) : [];
  const changed = rejected.length + noManner.length + confirmedManner.length + intentQuotes.length + notElement.length > 0;
  return !changed
    ? first
    : normalizeParseResult(parsed, {
        ...ctx,
        rejectedClaimIds: rejected,
        rejectedMannerIds: noManner,
        confirmedMannerIds: confirmedManner,
        notElementIds: notElement,
        intentQuotes,
      });
}

interface Who {
  speakerName: string;
  victimName: string;
  question: string;
}

/** Brak zamiaru: fragment wskazany w CAŁEJ odpowiedzi osobnym, krótkim pytaniem (model 70B — patrz
 *  `AdmissionCheck`). Cytat musi paść dosłownie; wskazanie Parsera samo zamiaru nie ustala. */
async function readIntent(ctx: ParseContext, reader: AdmissionReader, who: Who): Promise<string[]> {
  const base = { question: who.question, speakerName: who.speakerName, victimName: who.victimName, claim: '', answer: ctx.answerText };
  const found = asReading(await reader({ ...base, sentence: '', scope: 'intent' })).noIntent;
  const anchored = found ? anchorQuote(found, ctx.answerText)?.text.slice(0, 220) : undefined;
  return anchored ? [anchored] : [];
}

export interface ParseContext {
  answerText: string;
  suspectId: string;
  caseData: CaseData;
  lastQuestion?: string;
  /** Rejestr sprawy i tożsamość odpowiedzi — bez nich fakty nie powstają. `priorAct` — ta osoba
   *  przyznała się do ataku we wcześniejszej odpowiedzi (wtedy liczy się też sam zamiar). */
  facts?: { registry: CaseRegistry; messageId: string; seq: number; priorAct?: boolean };
  /** Fakty odrzucone przez drugie odczytanie przyznania. */
  rejectedClaimIds?: string[];
  /** Fakty, których cytat o okolicznościach drugie odczytanie uznało za niedotyczący chwili ataku. */
  rejectedMannerIds?: string[];
  /** Fakty, których cytat o okolicznościach drugie odczytanie POTWIERDZIŁO jako opis chwili ataku. */
  confirmedMannerIds?: string[];
  /** Czynności, które drugie odczytanie uznało za coś innego niż ukrycie czy zabranie (np. pomoc) — nie
   *  elementy czynu. */
  notElementIds?: string[];
  /** Fragmenty, w których osoba mówi, że nie chciała śmierci ani krzywdy ofiary (potwierdzone). */
  intentQuotes?: string[];
  /** Część długiej odpowiedzi czytanej kawałkami (albo `r` — ponowny odczyt pominiętych zdań) —
   *  rozróżnia identyfikatory faktów. */
  part?: number | string;
  /** Przesunięcie czytanej części w całej odpowiedzi — do pozycji cytatów. */
  posOffset?: number;
}

/** Doprowadza surową odpowiedź modelu do bezpiecznego kształtu. Eksportowane do testów. Każda
 *  kategoria jest przyjmowana tylko ze słownika, każdy cytat — tylko gdy padł dosłownie. */
export function normalizeParseResult(parsed: any, ctx: ParseContext): ParseResult {
  const p = parsed && typeof parsed === 'object' ? parsed : {};
  const { answerText, suspectId, caseData, lastQuestion } = ctx;

  // To, co osoba sama nazywa swoim kłamstwem („skłamałem, że nie wychodziłem z domu"), nie jest jej obecnym
  // twierdzeniem: odwołana treść (zdanie po „że" w przyznaniu się do kłamstwa) nie daje faktu.
  const retracted = retractedSpan(anchoredField(p.admitsLying, answerText), answerText);
  const claims = normalizeClaims(p.claims, ctx).filter((c) => {
    if (!retracted) return true;
    const at = answerText.indexOf(c.quote);
    return at < retracted.from || at >= retracted.to;
  });
  const admissions = admissionsFromClaims(claims, ctx);

  // Motywy w słowach samej osoby: cytat musi paść, a kategoria musi być powodem. Zdanie, które opisuje
  // stan sprawcy przy ataku (cytat okoliczności czynu), nie jest motywem — „byłam wściekła
  // i przestraszona" to nie „ustalony motyw". Fragment w cudzysłowie to słowa
  // przytoczone (cudze), a cudze słowa przytoczone bez cudzysłowu („mówił, że…") odcina gramatyka
  // mowy zależnej (`ownWords`) — z cytatu zostaje własna część zdania albo nic.
  const mannerSentences = new Set(
    claims.filter((c) => c.mannerQuote).map((c) => sentenceIndexOf(c.mannerQuote!, answerText)).filter((i) => i >= 0)
  );
  const quotedParts = splitQuotes(answerText)
    .filter((part) => part.quoted)
    .map((part) => part.text);
  const motives: Array<{ quote: string; kind: MotiveKind }> = [];
  for (const raw of (Array.isArray(p.motive) ? p.motive : p.motive ? [p.motive] : []).slice(0, 4)) {
    const anchoredQuote = anchoredField(raw, answerText);
    const quote = anchoredQuote ? ownWords(anchoredQuote, answerText) : null;
    const kind = raw && typeof raw === 'object' ? (raw.kind as MotiveKind) : undefined;
    if (anchoredQuote && !quote) console.warn('[Parser] motyw to przytoczone słowa innej osoby — pominięty:', anchoredQuote);
    if (!quote || !kind || !MOTIVE_KINDS.includes(kind)) continue;
    if (mannerSentences.has(sentenceIndexOf(quote, answerText))) continue;
    if (quotedParts.some((q) => q.includes(quote))) continue;
    if (motives.some((m) => m.quote === quote)) continue;
    motives.push({ quote, kind });
    if (motives.length === 3) break;
  }

  // Okoliczności czynu biorą się WYŁĄCZNIE z faktu przemocy mówiącego o sobie — opisują chwilę
  // ataku z definicji. Emocje przy innej czynności („w panice napisałem do niego") nie są
  // okolicznością czynu i nie mogą uruchomić łagodniejszej kwalifikacji.
  const own = claims.find(
    (c) =>
      c.predicate === 'violence' &&
      c.polarity === 'affirmed' &&
      c.subject === suspectId &&
      c.object === 'victim' &&
      c.manner &&
      c.mannerQuote &&
      !restatesAct(c.mannerQuote, c.quote) &&
      (mannerNearAct(c, claims, answerText) || (ctx.confirmedMannerIds ?? []).includes(c.id))
  );
  const circumstances: ActCircumstance[] = own ? [{ quote: own.mannerQuote!, kind: own.manner! }] : [];
  // Zamiar potwierdzony drugim odczytaniem — osobna okoliczność obok emocji („nie chciałem jej skrzywdzić,
  // byłem roztrzęsiony": i brak zamiaru, i nagłe emocje). Powtórzony opis samego ataku zamiarem nie jest.
  const actQuotes = claims.filter((c) => c.subject === suspectId && c.polarity === 'affirmed' && describesAttack(c)).map((c) => c.quote);
  for (const quote of ctx.intentQuotes ?? []) {
    if (circumstances.some((c) => c.quote === quote) || actQuotes.some((a) => restatesAct(quote, a))) continue;
    circumstances.push({ quote, kind: 'no_intent' });
  }

  const lyingQuote = anchoredField(p.admitsLying, answerText);
  const retraction: RetractionFinding | undefined = lyingQuote ? { quote: lyingQuote } : undefined;

  // Sprawa może (opcjonalnie) mieć wpisane knownLocations — wtedy normalizujemy
  // do kanonicznej nazwy, żeby trafić w szybką ścieżkę mapy bez sieci.
  const knownNames = Object.keys(caseData.knownLocations ?? {});
  const normLoc = (s: string) => s.toLowerCase().replace(/[^a-ząćęłńóśźż0-9]+/g, '');
  const knownNorm = knownNames.map((name) => ({ name, n: normLoc(name) }));
  const extractedLocations: string[] = (Array.isArray(p.extractedLocations) ? p.extractedLocations : [])
    .slice(0, 6)
    .map((l: any) => String(l ?? '').trim())
    .filter((raw: string) => raw.length >= 4 && raw.length <= 60)
    // Do mapy trafia wyłącznie nazwa albo adres, który padł w odpowiedzi — ogólnik („dom", „biuro")
    // dostałby od geokodera pinezkę w przypadkowym punkcie miasta. Nazwy miejsc ze sprawy zostają.
    .filter((raw: string) => knownNorm.some((k) => k.n === normLoc(raw)) || isNamedPlace(raw, answerText))
    .map((raw: string): string => {
      const rawN = normLoc(raw);
      const exact = knownNorm.find((k) => k.n === rawN);
      if (exact) return exact.name;
      const partial = knownNorm.find((k) => k.n.includes(rawN) || rawN.includes(k.n));
      return partial ? partial.name : raw;
    })
    .filter((v: string, i: number, arr: string[]) => arr.indexOf(v) === i);

  return {
    extractedEntities: [],
    extractedLocations,
    detectedContradiction: null,
    evasive: acceptEvasive({ question: lastQuestion, answer: answerText, questionAsks: p.questionAsks, answerSpecifics: p.answerSpecifics }),
    ...(claims.length > 0 ? { claims } : {}),
    ...(admissions.length > 0 ? { admissions } : {}),
    ...(motives.length > 0 ? { motives } : {}),
    ...(circumstances.length > 0 ? { circumstances } : {}),
    ...(retraction ? { retraction } : {}),
  };
}
