/** Imię i nazwisko w przypadku, którego wymaga zdanie — w KAŻDYM tekście generowanym przez
 *  system, a nie tylko w jednym szablonie („Wobec …").
 *
 *  Bez tego werdykt pisze „Alibi Kamil Grabowski nie jest potwierdzone", „Odcisk palca Kamil
 *  Grabowski", „Ewa Nowicka widziała Kamil Grabowski". Źródła są dwa: (1) model wstawia
 *  identyfikator osoby („Alibi S1"), a zamiana na nazwisko zawsze daje mianownik; (2) model sam
 *  wpisuje nazwisko w mianowniku po słowie, które wymaga dopełniacza lub biernika.
 *
 *  Pełnej składni polskiej nie da się rozebrać bez parsera, więc moduł decyduje po najbliższym
 *  kontekście i jest konserwatywny: gdy przypadek nie jest pewny albo odmiana nazwiska jest
 *  niepewna, zostaje forma zapisana w sprawie. Obsługiwane przypadki to dopełniacz i biernik —
 *  dokładnie te, które pojawiają się w tekstach werdyktu. */

import { accusativeOf, genitiveOf, suggestGender, type Gender } from './polishNames';

export type NameCase = 'nom' | 'gen' | 'acc';

export interface NamedPerson {
  id?: string;
  fullName: string;
  gender?: string;
}

const LETTER = 'A-Za-ząćęłńóśźżĄĆĘŁŃÓŚŹŻ';

/** Spójniki łączące — kolejna osoba w wyliczeniu dziedziczy przypadek poprzedniej
 *  („zeznania Alicji Sońskiej i Kamila Grabowskiego"). */
const CONJUNCTIONS = new Set(['i', 'oraz', 'ani', 'lub', 'albo']);

/** Po tych słowach stoi PODMIOT (mianownik): spójniki zdań podrzędnych i czasowniki mówienia
 *  w szyku przestawnym („jak twierdzi Alicja Sońska"). */
const NOM_AFTER = new Set([
  'że', 'żeby', 'by', 'gdy', 'kiedy', 'bo', 'ponieważ', 'gdyż', 'choć', 'chociaż', 'jak', 'jako', 'który',
  'która', 'które', 'którzy', 'zanim', 'gdzie', 'więc', 'ale', 'lecz', 'jednak', 'natomiast', 'zaś', 'potem',
  'następnie', 'wtedy', 'również', 'także', 'też', 'nawet', 'tylko', 'jedynie', 'a', 'czy', 'jeśli', 'jeżeli',
  'twierdzi', 'twierdził', 'twierdziła', 'zeznał', 'zeznała', 'zeznaje', 'zeznawał', 'zeznawała', 'mówi',
  'mówił', 'mówiła', 'powiedział', 'powiedziała', 'podaje', 'podał', 'podała', 'przyznał', 'przyznała',
  'przyznaje', 'wyjaśnił', 'wyjaśniła', 'wyjaśnia', 'utrzymuje', 'utrzymywał', 'utrzymywała', 'zaprzecza',
  'zaprzeczył', 'zaprzeczyła', 'oświadczył', 'oświadczyła', 'dodał', 'dodała',
]);

/** Po tych słowach stoi DOPEŁNIENIE w bierniku: czasowniki przechodnie i przyimki z biernikiem. */
const ACC_AFTER = new Set([
  'widział', 'widziała', 'widzieli', 'widziały', 'widziano', 'zobaczył', 'zobaczyła', 'spotkał', 'spotkała',
  'rozpoznał', 'rozpoznała', 'minął', 'minęła', 'mijał', 'mijała', 'obciąża', 'obciążają', 'obciążył',
  'obciążyła', 'oskarża', 'oskarżają', 'oskarżył', 'oskarżyła', 'oczyszcza', 'oczyszczają', 'zabił', 'zabiła',
  'uderzył', 'uderzyła', 'zaatakował', 'zaatakowała', 'okłamał', 'okłamała', 'odwiedził', 'odwiedziła',
  'wpuścił', 'wpuściła', 'zna', 'znał', 'znała', 'znają', 'podejrzewa', 'podejrzewają', 'podejrzewano',
  'obwinia', 'obwiniał', 'obwiniała', 'kryje', 'krył', 'kryła', 'chroni', 'chronił', 'chroniła', 'osłania',
  'osłaniał', 'osłaniała', 'zawiadomił', 'zawiadomiła', 'poinformował', 'poinformowała', 'szantażował',
  'szantażowała', 'wyśmiał', 'wyśmiała', 'upokorzył', 'upokorzyła', 'przez', 'na',
]);

/** Przyimki z dopełniaczem. */
const GEN_PREP = new Set(['wobec', 'dla', 'od', 'do', 'u', 'bez', 'według', 'obok', 'koło', 'wokół', 'spośród', 'zamiast']);

/** Rzeczowniki, po których osoba stoi w dopełniaczu („alibi Kamila", „odcisk palca Ewy",
 *  „zeznania Marka", „ze strony Alicji"). */
const GEN_NOUNS = new Set([
  'alibi', 'wersja', 'wersji', 'wersję', 'zeznanie', 'zeznania', 'zeznaniu', 'zeznań', 'zeznaniach',
  'wyjaśnienia', 'wyjaśnień', 'wyjaśnieniach', 'słowa', 'słów', 'twierdzenie', 'twierdzenia', 'obecność',
  'obecności', 'odcisk', 'odciski', 'odcisków', 'palca', 'palców', 'ślad', 'ślady', 'śladów', 'dna', 'samochód',
  'samochodu', 'auto', 'telefon', 'telefonu', 'karta', 'karty', 'laptop', 'laptopa', 'mieszkanie', 'mieszkania',
  'dom', 'domu', 'biuro', 'biura', 'żona', 'żony', 'mąż', 'męża', 'syn', 'syna', 'córka', 'córki', 'ojciec',
  'ojca', 'matka', 'matki', 'brat', 'brata', 'siostra', 'siostry', 'partnerka', 'partnerki', 'rola', 'roli',
  'udział', 'udziału', 'motyw', 'motywu', 'kłamstwo', 'kłamstwa', 'kłamstw', 'wina', 'winy', 'sprawstwo',
  'sprawstwa', 'konto', 'konta', 'podpis', 'relacja', 'relacji', 'zachowanie', 'zachowania', 'przyznanie',
  'przyznania', 'czyn', 'czynu', 'wizyta', 'wizyty', 'wyjście', 'wyjścia', 'powrót', 'powrotu', 'strony',
  'działania', 'działanie', 'stanowisko', 'sytuacja', 'sytuacji', 'e-mail', 'e-maila', 'wiadomość', 'wiadomości',
]);

/** Przyimki z celownikiem, narzędnikiem i miejscownikiem — tych przypadków nie odmieniamy, więc
 *  zostaje forma zapisana w sprawie (lepsza niż zgadnięta błędnie). */
const OTHER_PREP = new Set(['z', 'ze', 'o', 'przy', 'po', 'nad', 'pod', 'przed', 'między', 'przeciwko', 'ku', 'dzięki', 'wraz', 'w', 'we']);

/** Następne słowo wygląda na orzeczenie — wtedy osoba jest podmiotem („Wieczorem Kamil Grabowski wrócił"). */
const VERB_LIKE =
  /^(?:[a-ząćęłńóśźż]+(?:ł|ła|ło|li|ły)|jest|są|ma|twierdzi|zaprzecza|mówi|przyznaje|utrzymuje|wie|zna|pracuje|mieszka|nie|potwierdza|zeznaje|wyjaśnia|kłamie)$/;

function genderOf(person: NamedPerson): Gender {
  if (person.gender === 'M' || person.gender === 'F') return person.gender;
  return suggestGender(person.fullName) ?? 'M';
}

/** Forma imienia i nazwiska w danym przypadku; przy niepewnej odmianie — forma zapisana. */
export function nameInCase(person: NamedPerson, nameCase: NameCase): string {
  if (nameCase === 'gen') return genitiveOf(person.fullName, genderOf(person)) ?? person.fullName;
  if (nameCase === 'acc') return accusativeOf(person.fullName, genderOf(person)) ?? person.fullName;
  return person.fullName;
}

const lastWord = (before: string): string =>
  (before.match(new RegExp(`([${LETTER}-]+)\\s*$`))?.[1] ?? '').toLowerCase();

/** Przypadek, którego wymaga miejsce w tekście, gdzie stoi identyfikator osoby. */
export function caseAt(
  text: string,
  start: number,
  end: number,
  previous?: { nameCase: NameCase; end: number }
): NameCase {
  const before = text.slice(0, start);
  if (/^\s*$/.test(before) || /[.!?:;—–(\n"„,]\s*$/.test(before)) return 'nom';
  const word = lastWord(before);
  if (CONJUNCTIONS.has(word)) {
    const between = text.slice(previous?.end ?? 0, start);
    return previous && /^\s*[A-Za-ząćęłńóśźż]+\s*$/.test(between) ? previous.nameCase : 'nom';
  }
  if (NOM_AFTER.has(word)) return 'nom';
  if (ACC_AFTER.has(word)) return 'acc';
  if (GEN_PREP.has(word) || GEN_NOUNS.has(word)) return 'gen';
  if (OTHER_PREP.has(word)) return 'nom';
  const next = (text.slice(end).match(new RegExp(`^\\s+([${LETTER}]+)`))?.[1] ?? '').toLowerCase();
  if (VERB_LIKE.test(next)) return 'nom';
  // Rzeczownik przed osobą to najczęściej przynależność: „laptop Kamila Grabowskiego".
  return 'gen';
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Zamienia identyfikatory osób (S1, S2…) na imię i nazwisko w przypadku wymaganym przez zdanie. */
export function replaceIdsWithNames(text: string, people: NamedPerson[]): string {
  const withIds = people.filter((p) => p.id);
  if (!text || withIds.length === 0) return text;
  const byId = new Map(withIds.map((p) => [p.id as string, p]));
  const re = new RegExp(`(?<![\\w-])(${withIds.map((p) => escapeRe(p.id as string)).join('|')})(?![\\w-])`, 'g');
  let previous: { nameCase: NameCase; end: number } | undefined;
  return text.replace(re, (id: string, _g: string, offset: number, whole: string) => {
    const nameCase = caseAt(whole, offset, offset + id.length, previous);
    previous = { nameCase, end: offset + id.length };
    return nameInCase(byId.get(id) as NamedPerson, nameCase);
  });
}

/** Imię i nazwisko w RÓŻNYCH przypadkach obok siebie („Jana Nowak", „Anny Kowalska") — wyrównane
 *  do przypadku tej części, która jest odmieniona (mianownik to zwykle część, której model nie odmienił).
 *  Działa na formach z modułu odmiany, dla każdego imienia i nazwiska — bez listy osób ani słów. */
export function alignNameForms(text: string, people: NamedPerson[]): string {
  if (!text) return text;
  let out = text;
  const cases: NameCase[] = ['nom', 'gen', 'acc'];
  for (const person of people) {
    const forms = cases.map((c) => nameInCase(person, c).trim().split(/\s+/));
    const size = forms[0].length;
    if (size < 2 || forms.some((f) => f.length !== size)) continue;
    const first = (i: number) => forms[i].slice(0, -1).join(' ');
    const last = (i: number) => forms[i][size - 1];
    for (let fi = 0; fi < cases.length; fi++) {
      for (let li = 0; li < cases.length; li++) {
        if (fi === li) continue;
        const wrong = `${first(fi)} ${last(li)}`;
        const target = cases[fi] !== 'nom' ? fi : li;
        const right = `${first(target)} ${last(target)}`;
        if (wrong === right || forms.some((f) => f.join(' ') === wrong)) continue;
        out = out.replace(new RegExp(`(?<![${LETTER}])${escapeRe(wrong)}(?![${LETTER}])`, 'g'), right);
      }
    }
  }
  return out;
}

/** Poprawia imię i nazwisko wpisane w mianowniku tam, gdzie zdanie jednoznacznie wymaga
 *  dopełniacza albo biernika („widziała Kamil Grabowski" → „widziała Kamila Grabowskiego").
 *  Konserwatywnie: tylko po wyraźnym wyzwalaczu — przyimku, rzeczowniku albo czasowniku z listy. */
export function declineNamesInText(text: string, people: NamedPerson[]): string {
  if (!text) return text;
  let out = text;
  for (const person of people) {
    const name = person.fullName?.trim();
    if (!name || !name.includes(' ')) continue;
    const re = new RegExp(`(?<=(?:^|[^${LETTER}])([${LETTER}-]+)\\s+)${escapeRe(name)}(?![${LETTER}])`, 'g');
    out = out.replace(re, (match: string, trigger: string) => {
      const word = trigger.toLowerCase();
      if (GEN_PREP.has(word) || GEN_NOUNS.has(word)) return nameInCase(person, 'gen');
      if (ACC_AFTER.has(word)) return nameInCase(person, 'acc');
      return match;
    });
  }
  return out;
}
