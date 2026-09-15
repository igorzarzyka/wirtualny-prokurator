/** Deterministyczne sygnały z treści odpowiedzi — niezależne od tego, czy model je zauważy.
 *
 *  Powód istnienia: przyznanie się do samego czynu („Chwyciłem tę statuetkę i… to było jedno
 *  uderzenie") ginęło, gdy model nie oznaczył go flagą albo gdy w tej samej odpowiedzi padło też
 *  przyznanie do rzeczy pobocznej (zabranie laptopa). A wzorzec „najpierw zaprzeczył, po okazaniu
 *  dowodu sam przyznał" nie był nigdzie liczony jako kłamstwo — osoby, które skłamały w sprawie
 *  ubocznej, figurowały w raporcie jako te, które „nigdy nie skłamały".
 *
 *  Wszystkie reguły są językowe (polska fleksja 1. osoby), a nie pod konkretną sprawę: działają
 *  dla dowolnego narzędzia, ofiary i przebiegu zdarzenia. Każda jest ostrożna — zaprzeczenie,
 *  pytanie i tryb przypuszczający wyłączają dopasowanie. */

import type { Message } from '../types';
import { sharedTokenCount } from './textLabels';

const L = 'a-ząćęłńóśźżA-ZĄĆĘŁŃÓŚŹŻ';
const START = `(?<![${L}])`;
const END = `(?![${L}])`;

/** Zdania tekstu. Kropka kończy zdanie tylko przed wielką literą, więc wielokropek w środku
 *  wypowiedzi („chwyciłem statuetkę i... to było") nie tnie jej na dwa urwane kawałki. */
export function sentencesOf(text: string): string[] {
  return (text ?? '')
    .split(/(?<=[.!?…])\s+(?=[A-ZĄĆĘŁŃÓŚŹŻ„"«])|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Czasowniki zabójstwa — dopełnienie (osoba) jest w nich domyślne. */
const KILL = new RegExp(`${START}(?:zabił|zamordował|zastrzelił|udusił|otruł|zadźgał|zatłukł|utopił|zakatował)(?:em|am)${END}`, 'i');
/** Czasowniki przemocy — przyznaniem są tylko z dopełnieniem osobowym („uderzyłem go", nie „w stół"). */
const HIT = new RegExp(
  `${START}(?:uderzył|pchnął|pchnęł|popchnął|popchnęł|zepchnął|zepchnęł|dźgnął|dźgnęł|walnął|walnęł|rąbnął|rąbnęł|trzasnął|trzasnęł|kopnął|kopnęł|ugodził|zdzielił|postrzelił|dusił|zaatakował|pobił)(?:em|am)${END}`,
  'i'
);
/** „Zadałem mu cios". */
const BLOW_DEALT = new RegExp(`${START}zadał(?:em|am)(?:\\s+\\S+){0,2}\\s+cios`, 'i');
/** Chwyt narzędzia i uderzenie w jednym zdaniu („chwyciłem statuetkę i… jedno uderzenie"). */
const GRAB = new RegExp(`${START}(?:chwycił|złapał|wziął|wzięł|podniósł|podniosł|sięgnął|sięgnęł|zamachnął|zamachnęł)(?:em|am)${END}`, 'i');
const BLOW_NOUN = new RegExp(`${START}(?:uderzeni|cios|pchnię|dźgnię|zamach)`, 'i');
const PERSON_OBJECT = [
  'go', 'ją', 'jego', 'jej', 'mu', 'niego', 'nią', 'ich', 'ojca', 'matkę', 'żonę', 'męża', 'brata', 'siostrę', 'syna',
  'córkę', 'szefa', 'wspólnika', 'ofiarę', 'pana', 'panią', 'prezesa', 'sąsiada', 'sąsiadkę', 'teścia', 'dziadka',
];
const HYPOTHETICAL = new RegExp(`${START}(?:gdybym|żebym|jakbym|czy ja)${END}`, 'i');

function negatedBefore(sentence: string, index: number): boolean {
  const before = sentence.slice(Math.max(0, index - 24), index).toLowerCase();
  return new RegExp(`${START}(?:nie|nigdy|wcale)\\s+$`).test(before);
}

function hasPersonObject(sentence: string, index: number, length: number, victimName?: string): boolean {
  const window = sentence.slice(Math.max(0, index - 20), index + length + 45).toLowerCase();
  const victimStems = (victimName ?? '')
    .toLowerCase()
    .split(/[^a-ząćęłńóśźż]+/)
    .filter((w) => w.length >= 4)
    .map((w) => w.slice(0, 5));
  const words = PERSON_OBJECT.join('|');
  if (new RegExp(`${START}(?:${words})${END}`).test(window)) return true;
  return victimStems.some((stem) => new RegExp(`${START}${stem}`).test(window));
}

/** Zdanie przycięte do rozsądnej długości na granicy słowa, z wielokropkiem przy cięciu. */
export function clipSentence(sentence: string, focus = 0, max = 240): string {
  const s = sentence.trim();
  if (s.length <= max) return s;
  let start = Math.max(0, Math.min(focus - 80, s.length - max));
  if (start > 0) {
    const space = s.indexOf(' ', start);
    start = space > 0 && space < focus ? space + 1 : start;
  }
  let end = Math.min(s.length, start + max);
  if (end < s.length) {
    const space = s.lastIndexOf(' ', end);
    end = space > start ? space : end;
  }
  return `${start > 0 ? '…' : ''}${s.slice(start, end).trim()}${end < s.length ? '…' : ''}`;
}

/** Zdanie, w którym mówiący przyznaje się do SAMEGO czynu (atak na osobę), albo `null`. */
export function detectActAdmission(answer: string, victimName?: string): string | null {
  for (const s of sentencesOf(answer)) {
    if (s.endsWith('?') || HYPOTHETICAL.test(s)) continue;
    const kill = KILL.exec(s);
    if (kill && !negatedBefore(s, kill.index)) return clipSentence(s, kill.index);
    const dealt = BLOW_DEALT.exec(s);
    if (dealt && !negatedBefore(s, dealt.index)) return clipSentence(s, dealt.index);
    const hit = HIT.exec(s);
    if (hit && !negatedBefore(s, hit.index) && hasPersonObject(s, hit.index, hit[0].length, victimName)) {
      return clipSentence(s, hit.index);
    }
    const grab = GRAB.exec(s);
    if (grab && !negatedBefore(s, grab.index) && BLOW_NOUN.test(s.slice(grab.index))) return clipSentence(s, grab.index);
  }
  return null;
}

/** Czy tekst w ogóle mówi o akcie przemocy. Warunek KONIECZNY dla zakresu „czyn": model potrafił
 *  oznaczyć jako przyznanie do czynu zdanie „zrobiłem to, żeby wyglądało na włamanie" — czyli
 *  przyznanie do zacierania śladów. Zakres bez pokrycia w słowach schodzi do „element". */
const VIOLENCE_WORDS = new RegExp(
  `${START}(?:uderz|cios|pchnię|pchną|popchną|dźgn|zadźga|ugodz|zabi|zabój|zamordowa|morderstw|udusi|dusi|zatłuk|otru|strzeli|strzał|postrzeli|zaatakowa|atak|napa|pobi|zakatowa|utopi|zepchną)`,
  'i'
);

export function mentionsViolence(text: string): boolean {
  return VIOLENCE_WORDS.test(text ?? '');
}

/** Elementy czynu: zacieranie śladów, zabranie rzeczy, upozorowanie, pozbycie się narzędzia.
 *  To NIE jest lista „rzeczy wstydliwych" — romans, kłótnia czy ukrywany kontakt nie są elementem
 *  zabójstwa i nie mogą stawiać gwiazdy przyznania ani blokować oczyszczenia osoby. */
const ACT_ELEMENT_WORDS = new RegExp(
  `${START}(?:zabrał|zabrała|wyniosł|ukry|schowa|upozorowa|włamani|zatar|zaciera|wytar|wyczyści|wyczyszcz|umy|zmył|zmyła|usuną|usunę|skasowa|wyrzuci|podrzuci|pozbył|pozbyła|sfałszowa|przestawi|posprząta|wytrz)`,
  'i'
);

/** Obecność na miejscu zdarzenia — elementem czynu jest tylko wtedy, gdy pada razem z nazwą albo
 *  adresem tego miejsca (przekazywanym przez wołającego), a nie przy dowolnym „wróciłem do hotelu". */
const RETURN_WORDS = new RegExp(`${START}(?:wróci|wraca|wszed|weszł|pojecha|podjecha|zjawi|byłem tam|byłam tam)`, 'i');

export function mentionsActElement(text: string, placeHints: string[] = []): boolean {
  const t = text ?? '';
  if (ACT_ELEMENT_WORDS.test(t)) return true;
  if (!RETURN_WORDS.test(t)) return false;
  // Rdzeń 4-literowy: „biura" i „Biuro" to to samo miejsce, przy 5 literach już się rozjeżdżają.
  return placeHints.filter(Boolean).some((hint) => sharedTokenCount(t, hint, 4) >= 1);
}

/** Czy przyznanie w ogóle dotyczy zarzucanego czynu (sam atak albo jego element). */
export function relatesToAct(text: string, placeHints: string[] = []): boolean {
  return mentionsViolence(text) || mentionsActElement(text, placeHints);
}

/** Zdanie o UKRYWANIU czynu: cel „żeby nikt nie pomyślał / żeby wyglądało na włamanie", obawa
 *  przed podejrzeniem albo sam opis zacierania śladów.
 *
 *  Powód istnienia: takie zdanie wyjaśnia, PO CO upozorowano włamanie — a nie DLACZEGO doszło do
 *  zabójstwa. Model podawał je jako cytat motywu, więc w raporcie przy motywie „spór o sukcesję"
 *  stało „Żeby nikt nie pomyślał, że to ja". Motyw nazywa powód; ukrywanie jest elementem czynu. */
const CONCEALMENT_PURPOSE = new RegExp(
  `${START}(?:żeby|aby|by)\\s+(?:[a-ząćęłńóśźż]+\\s+){0,3}(?:nie\\s+)?(?:pomyśla|podejrzewa|dowiedzia|wyglądał|skojarz|domyśl|obwini|posądz|zwrócił)` +
    `|${START}(?:bał|obawiał)(?:em|am)\\s+się[^.!?]{0,60}(?:mnie|podejrz|posądz|obwini|policj)`,
  'i'
);

export function mentionsConcealment(text: string): boolean {
  const t = text ?? '';
  return ACT_ELEMENT_WORDS.test(t) || CONCEALMENT_PURPOSE.test(t);
}

/** Zaprzeczenie okoliczności łagodzących: negacja stojąca PRZY słowie o wzburzeniu albo przy
 *  łagodniejszym przepisie („materiał nie opisuje nagłego wzburzenia", „brak podstaw do art. 148 §4").
 *  Negacja musi być oddalona najwyżej o kilka słów — „Nie ma wątpliwości, że działał w afekcie"
 *  to potwierdzenie, nie zaprzeczenie, i nie może wpaść w ten wzorzec. */
const AFFECT_DENIAL = new RegExp(
  `${START}(?:nie|nic|brak|żadn)[a-ząćęłńóśźż]*(?:\\s+[a-ząćęłńóśźż.]+){0,4}\\s+(?:nagł[a-ząćęłńóśźż]*\\s+)?` +
    `(?:wzburzeni|afekt|prowokacj|utrat[aęy]\\s+(?:panowania|kontroli)|148\\s*§\\s*4|156\\s*§\\s*3)`,
  'i'
);

/** Usuwa z prozy człony, które zaprzeczają okolicznościom łagodzącym.
 *
 *  Powód istnienia: gdy silnik deterministycznie wykryje w wyjaśnieniach nagłe wzburzenie,
 *  dokleja do kwalifikacji uwagę o art. 148 §4. Proza modelu potrafiła w tym samym akapicie
 *  twierdzić coś dokładnie przeciwnego („materiał nie opisuje nagłego wzburzenia, więc przyjęto
 *  zamiar") i dokument sam ze sobą się kłócił.
 *
 *  Cięcie idzie po CZŁONACH (kropka oraz średnik), bo sporne twierdzenie jest zwykle drugą częścią
 *  zdania złożonego — usunięcie całego zdania zabrałoby razem z nim merytoryczne uzasadnienie.
 *  Gdy nic nie pasuje, tekst wraca nietknięty. */
export function stripAffectDenials(text: string): string {
  const raw = text ?? '';
  if (!raw.trim()) return '';
  // Zdania tniemy tym samym `sentencesOf` co wszędzie (kropka rozdziela tylko przed wielką literą,
  // więc „art. 148 §4" i „k.k." zostają w całości), a każde zdanie dodatkowo po średniku.
  const clauses = sentencesOf(raw).flatMap((s) => s.split(';'));
  const kept = clauses.filter((c) => !AFFECT_DENIAL.test(c));
  if (kept.length === clauses.length) return raw;
  // Człon, po którym ucięto dalszy ciąg, kończył się średnikiem albo przecinkiem — każdy
  // zachowany człon musi zostać domknięty, inaczej raport urywa się w pół myśli.
  return kept
    .map((c) => c.trim().replace(/[;,]$/, ''))
    .filter(Boolean)
    .map((c) => (/[.!?…]$/.test(c) ? c : `${c}.`))
    .join(' ');
}

/** Jawne przyznanie, że wcześniejsza wersja była nieprawdziwa. Tylko sformułowania jednoznaczne —
 *  „przyznaję, że nie pamiętam" nie jest odwołaniem wersji. Przyznania dorozumiane („tak, wysłałem
 *  ten e-mail") rozpoznaje Parser, który widzi pytanie prokuratora. */
const RETRACTION = new RegExp(
  `${START}(?:skłamał(?:em|am)|okłamał(?:em|am)|nie mówił(?:em|am) (?:całej )?prawdy|nie powiedział(?:em|am) (?:wcześniej|całej prawdy|prawdy)|zatai(?:łem|łam)|to nie (?:była|jest) prawda|(?:muszę|chcę) (?:to )?sprostować|wcześniej (?:tego )?nie (?:mówił|powiedział)(?:em|am)|nie przyznał(?:em|am) się (?:do tego )?wcześniej)`,
  'i'
);

export function detectRetraction(answer: string): string | null {
  for (const s of sentencesOf(answer)) {
    const m = RETRACTION.exec(s);
    if (m) return clipSentence(s, m.index);
  }
  return null;
}

/** Okoliczności wskazujące na nagłe wzburzenie albo brak zamiaru — materiał do kwalifikacji
 *  (art. 148 §4 / 156 §3 KK), którego model potrafił nie zauważyć i przyjmował §1 z premedytacją. */
const AFFECT = new RegExp(
  `${START}(?:nie planował(?:em|am)|wymknęło się spod kontroli|wymknęło mi się|stracił(?:em|am) (?:nad sobą )?(?:panowanie|kontrolę)|puściły mi nerwy|poniosło mnie|w nerwach|w afekcie|w emocjach|pod wpływem emocji|nie pamiętam (?:dokładnie )?(?:tego |samego )?momentu|nie chciał(?:em|am) (?:go |jej )?(?:zabić|skrzywdzić)|stało się (?:to )?(?:tak )?nagle|nie wiem,? co mnie napadło)`,
  'i'
);

export function detectAffect(text: string): string[] {
  const out: string[] = [];
  for (const s of sentencesOf(text)) {
    const m = AFFECT.exec(s);
    if (m && !out.includes(s)) out.push(clipSentence(s, m.index, 200));
  }
  return out.slice(0, 3);
}

const NEGATION = new RegExp(`${START}(?:nie|nigdy|wcale|żadn)`, 'i');

/** Czy zdanie jest przeczące — całe słowa przeczenia, więc „niego" czy „niej" się nie liczą.
 *  Służy do porównania polaryzacji dwóch zdań o tym samym: „kontaktował się z Cezarym" nie powtarza
 *  kłamstwa „nie kontaktowałem się z Cezarym", tylko je prostuje. */
const WHOLE_NEGATION = new RegExp(`${START}(?:nie|nigdy|wcale|żadn[a-ząćęłńóśźż]*)${END}`, 'i');

export function hasNegation(text: string): boolean {
  return WHOLE_NEGATION.test(text ?? '');
}

/** Potwierdzenie faktu po okazaniu dowodu. */
const AFFIRMATION = new RegExp(
  `${START}(?:tak|owszem|rzeczywiście|faktycznie|to prawda|zgadza się|przyznaję|no dobrze|dobrze|ma pan rację|ma pani rację|nie zaprzeczam)`,
  'i'
);

export interface DenialAdmission {
  /** Zdanie, w którym osoba potwierdziła fakt. */
  quote: string;
  /** Jej wcześniejsze zaprzeczenie, które właśnie upadło. */
  earlierClaim: string;
}

/** Wzorzec „zaprzeczenie → okazanie dowodu → przyznanie", wykryty BEZ udziału modelu.
 *
 *  Powód istnienia: kłamstwa liczyły się tylko tym osobom, którym model sam wypisał je w werdykcie
 *  — w praktyce osobie oskarżonej. Świadek, który najpierw mówił „nie kontaktowałem się z nim
 *  wcale", a po okazaniu e-maila przyznawał „tak, wysłałem", figurował w raporcie jako ktoś, kto
 *  nigdy nie skłamał. Wzorzec jest strukturalny (zaprzeczenie o tym samym przedmiocie, potem
 *  potwierdzenie), więc działa w każdej sprawie i dla każdej osoby tak samo.
 *
 *  `evidenceText` to nazwa i opis okazanego dowodu — bez konfrontacji nie ma czego obalać. */
export function detectDenialThenAdmission(input: {
  messages: Message[];
  suspectId: string;
  answer: string;
  evidenceText: string;
}): DenialAdmission | null {
  const topic = (input.evidenceText ?? '').trim();
  if (!topic) return null;

  // 1. Wcześniejsze zaprzeczenie tej osoby dotyczące przedmiotu dowodu.
  const denial = findDenialAbout(input.messages, input.suspectId, topic, input.answer);
  if (!denial) return null;

  // 2. W bieżącej odpowiedzi zdanie, które ten sam przedmiot POTWIERDZA — bez zaprzeczenia.
  //    Musi dzielić z ODWOŁYWANYM twierdzeniem co najmniej dwa znaczące elementy: samo „tak" po
  //    okazaniu dowodu, który potwierdza czyjeś alibi, nie jest odwołaniem wersji.
  for (const s of sentencesOf(input.answer)) {
    if (NEGATION.test(s) || !AFFIRMATION.test(s)) continue;
    if (sharedTokenCount(s, denial) < 2) continue;
    return { quote: clipSentence(s, 0, 200), earlierClaim: clipSentence(denial, 0, 200) };
  }
  return null;
}

/** Negacja w TREŚCI DOWODU. Szersza niż negacja odpowiedzi o „bez", bo akta opisują brak czegoś
 *  rzeczownikiem odczasownikowym („bez oddalania się"), a świadek — czasownikiem z „nie". Całe słowa
 *  (granica z obu stron), żeby „bezpośrednio" czy „niebieski" nie udawały zaprzeczenia. */
const EVIDENCE_NEGATION_SOURCE = `${START}(?:nie|nigdy|wcale|bez|żadn[a-ząćęłńóśźż]*)${END}`;

/** Czy dowód MÓWI TO SAMO, co zaprzeczenie świadka: w treści dowodu stoi negacja przy tych samych
 *  elementach. „Nie oddalałem się z lokalu" wobec „zamykanie lokalu do 22:05, bez oddalania się
 *  Marka" to potwierdzenie alibi, a nie sprzeczność — a reguła liczyła je jako kłamstwo, które przez
 *  godzinę w oknie zgonu wychodziło do tego jako istotne dla zarzutu.
 *
 *  Słowa negacji są przed porównaniem wycinane z obu tekstów: „żadnego" i „żadnej" mają wspólny rdzeń
 *  i same dawałyby zgodność za darmo. Okno jest to samo co przy odpowiedzi (−60/+90 znaków).
 *
 *  Świadomy kompromis: negacja w dowodzie dotycząca czegoś innego, stojąca blisko tych samych słów,
 *  może przepuścić prawdziwe kłamstwo. To tańsza pomyłka niż kłamstwo przypisane osobie z potwierdzonym
 *  alibi — ta sama zasada, według której ważymy kłamstwa. */
function evidenceAgrees(topic: string, sentence: string): boolean {
  const strip = (t: string) => t.replace(new RegExp(EVIDENCE_NEGATION_SOURCE, 'gi'), ' ');
  const claim = strip(sentence);
  const text = topic ?? '';
  const re = new RegExp(EVIDENCE_NEGATION_SOURCE, 'gi');
  for (let m = re.exec(text); m !== null; m = re.exec(text)) {
    const window = text.slice(Math.max(0, m.index - 60), m.index + 90);
    if (sharedTokenCount(strip(window), claim) >= 2) return true;
  }
  return false;
}

/** Najmocniejsze zdanie zaprzeczające przedmiotowi dowodu w JEDNYM tekście: negacja musi stać PRZY
 *  wspólnych elementach (okno kilku słów), a nie gdziekolwiek w wypowiedzi. Wspólne dla wszystkich
 *  trzech detektorów — tego, który szuka zaprzeczenia we wcześniejszych odpowiedziach, i tego, który
 *  patrzy na bieżącą — więc bramka zgodności z dowodem obowiązuje w każdym z nich jednakowo. */
function bestDenialIn(text: string, topic: string): { sentence: string; score: number } | null {
  let best: { sentence: string; score: number } | null = null;
  for (const s of sentencesOf(text)) {
    const negation = NEGATION.exec(s);
    if (!negation) continue;
    const window = s.slice(Math.max(0, negation.index - 60), negation.index + 90);
    const score = sharedTokenCount(window, topic);
    if (score < 2 || evidenceAgrees(topic, s)) continue;
    if (best === null || score > best.score) best = { sentence: s, score };
  }
  return best;
}

/** Zaprzeczenie tej osoby dotyczące przedmiotu dowodu, szukane w jej WCZEŚNIEJSZYCH odpowiedziach
 *  (bieżąca jest wyłączona przez `exceptAnswer` — zajmuje się nią `detectDenialOfEvidence`). */
function findDenialAbout(messages: Message[], suspectId: string, topic: string, exceptAnswer?: string): string | null {
  const own = (messages ?? []).filter((m) => m.sender === 'suspect' && m.suspectId === suspectId);
  let best: { sentence: string; score: number } | null = null;
  for (const m of own) {
    if (exceptAnswer !== undefined && m.text === exceptAnswer) continue;
    const found = bestDenialIn(m.text, topic);
    if (found && (best === null || found.score > best.score)) best = found;
  }
  return best ? best.sentence : null;
}

/** Twierdzenie obalone OKAZANYM DOWODEM, choć osoba się nie przyznała.
 *
 *  Powód istnienia: kłamstwo liczyło się dopiero wtedy, gdy ktoś powiedział „tak, to prawda".
 *  Świadek, który po okazaniu e-maila dalej tłumaczył, zostawał z zerem — mimo że jego wcześniejsze
 *  zaprzeczenie właśnie upadło. Wołający MUSI wcześniej sprawdzić, że dowód tej osoby nie oczyszcza
 *  (alibi), bo wtedy nie ma czego obalać. */
export function detectDeniedByEvidence(input: {
  messages: Message[];
  suspectId: string;
  answer: string;
  evidenceText: string;
}): { earlierClaim: string } | null {
  const topic = (input.evidenceText ?? '').trim();
  if (!topic) return null;
  // Przyznanie obsługuje detectDenialThenAdmission — tutaj interesuje nas brak przyznania.
  if (sentencesOf(input.answer).some((s) => !NEGATION.test(s) && AFFIRMATION.test(s))) return null;
  const denial = findDenialAbout(input.messages, input.suspectId, topic, input.answer);
  return denial ? { earlierClaim: clipSentence(denial, 0, 200) } : null;
}

/** Zaprzeczenie wypowiedziane DOPIERO w reakcji na okazany dowód — bez żadnego wcześniejszego.
 *
 *  Powód istnienia: obie reguły powyżej modelują wzorzec „zaprzeczył WCZEŚNIEJ → okazano dowód →
 *  wersja upada" i obie pomijają bieżącą odpowiedź. Świadek, któremu okazano e-mail i który dopiero
 *  wtedy powiedział „nie pisałem", był dla silnika niewidzialny: węzeł dowodu zostawał szarym
 *  kółkiem, a licznik kłamstw zerem — mimo że zaprzeczenie wprost kłóci się z materiałem sprawy.
 *  Wzorzec łapał wyłącznie model, a gdy milczał, prawdziwe kłamstwo przepadało.
 *
 *  Zwraca zdanie zaprzeczenia — to ono jest twierdzeniem obalonym przez dowód. Wołający MUSI
 *  wcześniej sprawdzić, że dowód tej osoby nie oczyszcza (alibi), bo wtedy nie ma czego obalać. */
export function detectDenialOfEvidence(input: { answer: string; evidenceText: string }): { claim: string } | null {
  const topic = (input.evidenceText ?? '').trim();
  if (!topic) return null;
  // Potwierdzenie w tej samej odpowiedzi znaczy, że osoba fakt przyjęła — to odwołanie wersji,
  // obsługiwane przez detectDenialThenAdmission, a nie zaprzeczenie dowodowi.
  if (sentencesOf(input.answer).some((s) => !NEGATION.test(s) && AFFIRMATION.test(s))) return null;
  const found = bestDenialIn(input.answer, topic);
  return found ? { claim: clipSentence(found.sentence, 0, 200) } : null;
}

/** Wcześniejsze twierdzenie osoby, które właśnie odwołała: zdanie z jej WCZEŚNIEJSZYCH odpowiedzi
 *  najbardziej zbieżne z podpowiedziami (dowód, pytanie, treść odwołania). Zaprzeczenie w zdaniu
 *  podnosi wynik — odwołuje się zwykle właśnie zaprzeczenie. `null`, gdy nic nie pasuje wyraźnie. */
export function findEarlierClaim(messages: Message[], suspectId: string, hints: string[]): string | null {
  const own = (messages ?? []).filter((m) => m.sender === 'suspect' && m.suspectId === suspectId).slice(0, -1);
  const hintText = hints.filter(Boolean).join(' ');
  if (!hintText.trim()) return null;
  let best: string | null = null;
  let bestScore = 0;
  for (const m of own) {
    for (const s of sentencesOf(m.text)) {
      const score = sharedTokenCount(s, hintText) + (NEGATION.test(s) ? 1 : 0);
      if (score > bestScore) {
        best = s;
        bestScore = score;
      }
    }
  }
  return best && bestScore >= 2 ? clipSentence(best, 0, 200) : null;
}
