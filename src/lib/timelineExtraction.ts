import type { GeoLocation } from '../types';
import { looksLikeSentence } from './textLabels';

/** Czy znak na pozycji `i` kończy zdanie: nowa linia albo kropka/wykrzyknik/pytajnik, po których
 *  (za ewentualnym cudzysłowem) stoi wielka litera albo koniec tekstu. Wielokropek w środku
 *  wypowiedzi („i... to było") i skróty („ul. Puławska") NIE kończą zdania — wcześniej cięły
 *  cytat w pół myśli, a na mapie lądowały urywki typu „…organizacją przyjęcia. O". */
/** Skróty, po których kropka NIE kończy zdania. */
const ABBREVIATIONS = new Set([
  'ul', 'al', 'pl', 'os', 'nr', 'godz', 'ok', 'tj', 'np', 'dr', 'prof', 'mgr', 'inż', 'św', 'gen', 'tzw', 'im', 'lok',
  'm', 'r', 'ks', 'płk', 'mjr', 'kpt', 'mec', 'adw', 'tel', 'wg', 'pn', 'pt', 'sob', 'niedz',
]);

function isSentenceEnd(text: string, i: number): boolean {
  const ch = text[i];
  if (ch === '\n') return true;
  if (!/[.!?…]/.test(ch)) return false;
  if (ch === '.' && text[i - 1] !== '.') {
    const word = (text.slice(Math.max(0, i - 8), i).match(/([A-Za-ząćęłńóśźżĄĆĘŁŃÓŚŹŻ]+)$/)?.[1] ?? '').toLowerCase();
    if (ABBREVIATIONS.has(word)) return false;
  }
  let j = i + 1;
  while (j < text.length && /[.!?…"”»)]/.test(text[j])) j++;
  if (j >= text.length) return true;
  if (!/\s/.test(text[j])) return false;
  while (j < text.length && /\s/.test(text[j])) j++;
  return j >= text.length || /[A-ZĄĆĘŁŃÓŚŹŻ„"«]/.test(text[j]);
}

/** Znajduje granice zdania (start, end) zawierającego pozycję matchStart w tekście. */
export function sentenceBounds(text: string, matchStart: number, matchEnd: number) {
  let s = 0;
  for (let k = matchStart - 1; k >= 0; k--) {
    if (isSentenceEnd(text, k)) {
      s = k + 1;
      break;
    }
  }
  let e = text.length;
  for (let k = Math.max(matchEnd, matchStart); k < text.length; k++) {
    if (isSentenceEnd(text, k)) {
      e = k;
      break;
    }
  }
  return { start: s, end: e };
}

/** Tekst przycięty do `maxLen` na granicy słowa, z wielokropkiem — nigdy w pół wyrazu. */
export function truncateAtWord(text: string, maxLen: number): string {
  const s = (text ?? '').replace(/\s+/g, ' ').trim();
  if (s.length <= maxLen) return s;
  const cut = s.lastIndexOf(' ', maxLen - 1);
  return `${s.slice(0, cut > maxLen * 0.5 ? cut : maxLen - 1).replace(/[,;:\s]+$/, '')}…`;
}

/** Cytat do dymka: zdanie z wypowiedzi, w którym pada `needle` (np. nazwa miejsca); gdy nazwy
 *  nie da się znaleźć — początek wypowiedzi. Zawsze na granicy słowa. */
export function quoteAround(text: string, needle: string, maxLen = 160): string {
  const low = (text ?? '').toLowerCase();
  const n = (needle ?? '').toLowerCase().trim();
  let idx = n ? low.indexOf(n) : -1;
  if (idx < 0 && n) {
    const word = n.split(/[^a-ząćęłńóśźż0-9]+/).find((w) => w.length >= 5);
    if (word) idx = low.indexOf(word.slice(0, 5));
  }
  if (idx < 0) return truncateAtWord(text ?? '', maxLen);
  return sentenceContaining(text, idx, idx + Math.max(1, n.length), maxLen);
}

/** Wyciąga sensowną etykietę z kontekstu zdaniowego — usuwa fragmenty czasowe/datowe, kapitalizuje, obcina. */
export function contextLabel(text: string, matchStart: number, matchEnd: number, maxLen = 44): string {
  const { start, end } = sentenceBounds(text, matchStart, matchEnd);
  let s = text.slice(start, end);

  // Wywalamy preambuły datowe — oś czasu już mówi który dzień/godzina.
  // "W dniu 25 czerwca 1998 roku" / "Dnia 25 czerwca 1998 r."
  s = s.replace(
    /\bw?\s*(?:dniu|dnia)\s+\d{1,2}(?:\s+(?:stycznia|lutego|marca|kwietnia|maja|czerwca|lipca|sierpnia|września|października|listopada|grudnia)|[.\-/]\d{1,2})[^,.;]*?(?:\s+(?:roku|r\.))?[,.;]?\s*/gi,
    ' '
  );
  // Same daty numeryczne: 25.06.1998 / 25/06/1998 / 25-06-98
  s = s.replace(/\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}[,.;]?\s*/g, ' ');
  // Sam rok "1998 roku" / "1998 r." — gdzie zostanie po wcześniejszych stripach.
  s = s.replace(/\b\d{4}\s+r(?:oku|\.)\b[,.;]?\s*/gi, ' ');
  // Retorykę na początku: "Tego wieczoru", "Wczoraj wieczorem" itp.
  s = s.replace(
    /^\s*(?:wczoraj|dzisiaj|ostatniej\s+nocy|tego\s+wieczoru|tamtego\s+wieczoru|w\s+tamt[ąę]\s+noc|wieczorem)[,.;]?\s+/i,
    ' '
  );

  // Usuń przedziały "od X do Y" / "między X a Y" (z przysłówkami).
  s = s.replace(
    /(?:od|między|pomiędzy)\s+(?:około|koło|prawie|circa|przed|~)?\s*(?:godziny\s+|godz\.\s+)?\d{1,2}(?::\d{2})?(?:-(?:tej|giej|tą|mej|ej|cim|ciej))?\s+(?:do|a|aż\s+do|—|–|-)\s+(?:około|koło|prawie|circa|przed|~)?\s*(?:godziny\s+|godz\.\s+)?\d{1,2}(?::\d{2})?(?:-(?:tej|giej|tą|mej|ej|cim|ciej))?/gi,
    ''
  );
  // Usuń pojedyncze wzorce godzin z prefiksem.
  s = s.replace(/\b(?:o|koło|około|godzin[ay]?|godz\.?|po|przed|do)\s+\d{1,2}(?::\d{2})?(?:-(?:tej|giej|tą|mej|ej|cim|ciej))?\b/gi, '');
  // Usuń izolowane HH:MM.
  s = s.replace(/\b\d{1,2}:\d{2}\b/g, '');
  // Usuń przecinki/kropki resztkowe, wielokrotne spacje.
  s = s.replace(/\s*,\s*/g, ' ').replace(/\s+/g, ' ').replace(/[,.;:\-–—]+\s*$/, '').replace(/^[,.;:\-–—]+\s*/, '').trim();
  // Odetnij słowa spójnikowe na początku.
  s = s.replace(/^(?:i|a|oraz|potem|następnie|później|więc|no|ale|wtedy|zaś|gdzie|kiedy|kt[óo]r[ay]?)\s+/i, '').trim();
  if (s.length < 4) return '';
  // Po oczyszczeniu z dat/godzin to, co zostało, wciąż może brzmieć jak surowe zdanie
  // świadka ("było tam wiele osób i mam...") — takiego ucięcia NIE zwracamy jako etykietę,
  // wołający ma wtedy przejść do kolejnego ogniwa łańcucha fallbacków.
  if (looksLikeSentence(s)) return '';
  const capped = s.charAt(0).toLocaleUpperCase('pl-PL') + s.slice(1);
  return capped.length > maxLen ? capped.slice(0, maxLen - 1) + '…' : capped;
}

/** Wyciąga zdanie zawierające pozycję match — używane jako cytat w popup mapy. */
export function sentenceContaining(text: string, matchStart: number, matchEnd: number, maxLen = 160): string {
  const { start, end } = sentenceBounds(text, matchStart, matchEnd);
  return truncateAtWord(text.slice(start, end), maxLen);
}

/** Granica słowa świadoma polskich znaków diakrytycznych. Zwykłe `\b` w JS opiera się
 *  wyłącznie o ASCII `\w` ([A-Za-z0-9_]) — więc litery typu ą/ć/ę/ł/ń/ó/ś/ź/ż są dla niego
 *  "niesłowotwórcze" i błędnie WYZWALAJĄ granicę słowa tuż po nich. To właśnie pozwalało
 *  wzorcowi `\bprac` fałszywie dopasować się w środku "współpracy" (bo znak przed "p" to
 *  "ł", spoza ASCII \w) mimo pozornego zabezpieczenia `\b`. Ten lookbehind traktuje polskie
 *  litery jako część słowa, więc granica wyzwala się tylko na prawdziwym początku wyrazu. */
const PL_WORD_CHAR = 'a-zA-ząćęłńóśźżĄĆĘŁŃÓŚŹŻ0-9';
const WORD_START = `(?<![${PL_WORD_CHAR}])`;

/** Buduje wzorzec czynności: `alternation` to same alternatywy bez `\b` (np. "kolacj" albo
 *  "wróci|powr[óo]t") — WORD_START kotwiczy całą grupę na prawdziwym początku słowa. */
function activityPattern(alternation: string): RegExp {
  return new RegExp(`${WORD_START}(?:${alternation})`, 'i');
}

/** Słownik czynności: regex → krótka etykieta. Kolejność: od najbardziej specyficznych.
 *  Każdy wzorzec kotwiczony na początku słowa (patrz WORD_START) — bez tego polskie
 *  przedrostki fałszywie dopasowują się wewnątrz zupełnie innych słów, np. "ogląda"
 *  wewnątrz "doglądałem" (nadzorować ≠ oglądać telewizję), "prac" wewnątrz "współpracy",
 *  "żoną" wewnątrz "założona". */
export const ACTIVITY_MAP: Array<[RegExp, string]> = [
  [activityPattern('kolacj'), 'Kolacja'],
  [activityPattern('obiad'), 'Obiad'],
  [activityPattern('śniadan'), 'Śniadanie'],
  [activityPattern('golf'), 'Gra w golfa'],
  [activityPattern('restauracj'), 'Kolacja w restauracji'],
  [activityPattern('klub'), 'Pobyt w klubie'],
  [activityPattern('wróci|powr[óo]t'), 'Powrót'],
  [activityPattern('taks[óo]wk'), 'Przejazd taksówką'],
  [activityPattern('wyszed|wyjech|wyjaz'), 'Wyjazd'],
  [activityPattern('przyjecha|przyjazd|dotar'), 'Przyjazd'],
  [activityPattern('spotka'), 'Spotkanie'],
  [activityPattern('telefon|dzwoni|rozmawia|rozmow'), 'Rozmowa telefoniczna'],
  [activityPattern('telewizj|film|wiadomości|ogląda'), 'Oglądanie TV'],
  [activityPattern('spał|spać|łóżk|zasnę'), 'Sen'],
  [activityPattern('prac[aoyę]|pracow'), 'Praca'],
  [activityPattern('parkin|samoch|autem|jecha|kierow'), 'Przejazd autem'],
  [activityPattern('siostr'), 'Wizyta u siostry'],
  [activityPattern('żon[aąęy]'), 'Czas z żoną'],
  [activityPattern('zakup'), 'Zakupy'],
  [activityPattern('spacer'), 'Spacer'],
  [activityPattern('w\\s+domu|domu'), 'Pobyt w domu'],
];

/** Skraca nazwę lokalizacji do sedna ("Restauracja Belvedere" → "Belvedere"). */
export function shortLocationName(name: string): string {
  const stripped = name.replace(/^(?:restauracja|hotel|klub|bank|willa|mieszkanie|komenda)\s+/i, '').trim();
  return (stripped || name).slice(0, 16);
}

/** Rdzeń skanujący dowolny tekst: czynności z ACTIVITY_MAP + lokalizacja z knownLocations.
 *  Używany na zdaniu zeznania (activityLabel) oraz na pytaniu prokuratora, gdy odpowiedź
 *  jest deiktyczna ("byłem tam") i sama nie nazywa czynności/miejsca. `knownLocations`
 *  przekazywane jawnie (zamiast domykać się nad `caseData`) — jedyna zależność tej logiki
 *  od stanu sprawy, dzięki czemu reszta modułu jest w pełni czysta i testowalna. */
export function labelFromSentence(sentence: string, knownLocations: Record<string, GeoLocation>): string {
  // Zbieramy WSZYSTKIE czynności w jeden złożony label ("Kolacja, oglądanie TV, sen")
  // zamiast pierwszego trafienia — jedno zdarzenie na osi zamiast rozdrobnionych punktów.
  const acts: string[] = [];
  for (const [rx, label] of ACTIVITY_MAP) {
    if (acts.length >= 3) break;
    const m = rx.exec(sentence);
    if (!m) continue;
    // Przeczenie tuż przed trafieniem ("nie miałam czasu na kolację") — to NIE jest
    // potwierdzona czynność, pomijamy dopasowanie zamiast fałszywie je oznaczać.
    const precedingContext = sentence.slice(Math.max(0, m.index - 15), m.index);
    if (/\b(nie|bez|wcale)\b/i.test(precedingContext)) continue;
    const firstWord = label.split(' ')[0].toLowerCase();
    if (acts.some((a) => a.toLowerCase().startsWith(firstWord))) continue;
    acts.push(label);
  }
  const activity =
    acts.length > 1
      ? `${acts[0]}, ${acts.slice(1).map((a) => a.charAt(0).toLowerCase() + a.slice(1)).join(', ')}`
      : acts[0] ?? '';
  // Dopasowanie lokalizacji z knownLocations — dopisujemy do etykiety.
  const known = knownLocations ?? {};
  const normLoc = (s: string) => s.toLowerCase().replace(/[^a-ząćęłńóśźż0-9]+/g, '');
  const sentenceN = normLoc(sentence);
  let locName = '';
  for (const name of Object.keys(known)) {
    const n = normLoc(name);
    if (n.length < 4) continue;
    if (sentenceN.includes(n) || (n.length > 5 && sentenceN.includes(n.slice(0, 6)))) {
      locName = shortLocationName(name);
      break;
    }
  }
  let result = '';
  if (activity && locName) result = `${activity} — ${locName}`;
  else if (activity) result = activity;
  else if (locName) result = `Pobyt — ${locName}`;
  // isWeakLabel odrzuca >50 znaków — przycinamy, żeby label z pytania nie przepadł.
  return result.slice(0, 48);
}

/** Krótki opis czynności ze zdania wokół dopasowania — zamiast cytatu. '' gdy brak. */
export function activityLabel(
  text: string,
  matchStart: number,
  matchEnd: number,
  knownLocations: Record<string, GeoLocation>
): string {
  const { start, end } = sentenceBounds(text, matchStart, matchEnd);
  return labelFromSentence(text.slice(start, end), knownLocations);
}
