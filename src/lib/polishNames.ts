/**
 * Dopełniacz polskich imion i nazwisk (np. po „wobec”). Bez słownika fleksyjnego stosujemy reguły dla typowych
 * wzorców i zwracamy `null`, gdy wzorzec jest niepewny (oboczności, imiona obce).
 */

export type Gender = 'M' | 'F';

/** Tytuły przed nazwiskiem bez zmian („gen. Jana Nowaka”). */
const TITLE = /^(?:gen\.|dr\.?|prof\.|mgr\.?|inż\.|płk\.?|mjr\.?|kpt\.|kom\.|insp\.|nadkom\.|podkom\.|ks\.|mec\.|adw\.|red\.|hab\.)$/i;
const LETTERS = /^[A-Za-zĄĆĘŁŃÓŚŹŻąćęłńóśźż]+$/;

/** Rzeczowniki na -a: imiona żeńskie, nazwiska typu Duda, imiona typu Kuba. */
function declineNounA(word: string): string {
  const low = word.toLowerCase();
  const stem = word.slice(0, -1);
  if (/(?:si|zi|ci)a$/.test(low)) return stem; // Kasia → Kasi, Zuzia → Zuzi, Madzia → Madzi
  if (/nia$/.test(low)) return word.length <= 5 ? stem : `${stem}i`; // Ania → Ani, Antonia → Antonii
  if (/ia$/.test(low)) return `${stem}i`; // Maria → Marii, Julia → Julii
  if (/[aeiouyąęó]ja$/.test(low)) return `${word.slice(0, -2)}i`; // Maja → Mai
  if (/ja$/.test(low)) return `${stem}i`; // Alicja → Alicji
  if (/[kgl]a$/.test(low)) return `${stem}i`; // Olga → Olgi, Monika → Moniki, Ola → Oli
  return `${stem}y`;  // Ewa → Ewy, Duda → Dudy, Kulesza → Kuleszy
}

/** Miękkie zakończenia: Łoś → Łosia, Staś → Stasia. */
function softEnding(word: string): string | null {
  const low = word.toLowerCase();
  if (low.endsWith('dź')) return `${word.slice(0, -2)}dzia`;
  const map: Record<string, string> = { ś: 'si', ć: 'ci', ź: 'zi', ń: 'ni' };
  const repl = map[low.slice(-1)];
  return repl ? `${word.slice(0, -1)}${repl}a` : null;
}

function maleFirstName(word: string): string | null {
  const low = word.toLowerCase();
  if (low.endsWith('a')) return declineNounA(word); // Kuba → Kuby
  if (low.endsWith('y')) return `${word.slice(0, -1)}ego`; // Jerzy → Jerzego
  if (low.endsWith('i')) return `${word}ego`; // Antoni → Antoniego
  if (/[eouąęó]$/.test(low)) return null; // Bruno → Brunona — nieregularne
  if (/ek$/.test(low) && word.length >= 4) return `${word.slice(0, -2)}ka`; // Marek → Marka
  if (low.endsWith('eł')) return `${word.slice(0, -2)}ła`; // Paweł → Pawła
  if (/(?:nd|p)er$/.test(low)) return `${word.slice(0, -2)}ra`; // Aleksander → Aleksandra, Kacper → Kacpra
  if (low.endsWith('ec')) return null; // Wawrzyniec → Wawrzyńca — oboczność
  return softEnding(word) ?? `${word}a`; // Kamil → Kamila
}

function femaleFirstName(word: string): string | null {
  return word.toLowerCase().endsWith('a') ? declineNounA(word) : null; // Beatrycze, Ines — niepewne
}

/** Nazwisko jednosylabowe z „ą"/„ó" zwykle ma oboczność (Dąb → Dęba, Mróz → Mroza). */
function monosyllabicWithAlternation(low: string): boolean {
  const vowelGroups = low.match(/[aeiouyąęó]+/g) ?? [];
  return vowelGroups.length === 1 && /[ąó]/.test(low);
}

function maleSurname(word: string): string | null {
  const low = word.toLowerCase();
  if (/(?:ski|cki|dzki)$/.test(low)) return `${word.slice(0, -1)}iego`;  // Kowalski → Kowalskiego
  if (low.endsWith('y')) return `${word.slice(0, -1)}ego`; // Wolny → Wolnego
  if (low.endsWith('i')) return null; // Rossi — obce
  if (low.endsWith('a')) return declineNounA(word); // Duda → Dudy
  if (/[eouąęó]$/.test(low)) return null; // Fredro → Fredry — nieregularne
  if (/ek$/.test(low) && word.length >= 4) return `${word.slice(0, -2)}ka`; // Kaczmarek → Kaczmarka
  if (/(?:el|eł|ec)$/.test(low)) return null; // Wróbel → Wróbla, Kozieł → Kozła, Niemiec → Niemca
  if (monosyllabicWithAlternation(low)) return null;
  return softEnding(word) ?? `${word}a`; // Nowak → Nowaka, Zając → Zająca
}

function femaleSurname(word: string): string | null {
  const low = word.toLowerCase();
  if (/(?:ska|cka|dzka)$/.test(low)) return `${word.slice(0, -1)}iej`;  // Kowalska → Kowalskiej
  if (low.endsWith('a')) return declineNounA(word); // Duda → Dudy
  if (/[bcćdfghjklłmnńprsśtwzźż]$/.test(low)) return word; // Ewa Nowak → Ewy Nowak (nieodmienne)
  return null;
}

/** Imiona męskie zakończone na -a — wyjątki od reguły „imię na -a to imię żeńskie". */
const MALE_NAMES_IN_A = new Set([
  'kuba', 'barnaba', 'kosma', 'bonawentura', 'jarema', 'dyzma', 'zawisza', 'żegota', 'sasza', 'sasha',
  'misza', 'grisza', 'nikita', 'ilja', 'luka', 'luca', 'andrea', 'nicola', 'joshua', 'dima', 'kostia',
]);

export interface GenderSignal {
  gender: Gender;
  /** `strong` — forma przesądza (nazwisko przymiotnikowe, imię żeńskie na -a); `weak` — tylko domysł. */
  strength: 'strong' | 'weak';
}

/** Płeć według formy imienia i nazwiska: najpierw nazwisko przymiotnikowe, potem końcówka imienia. */
export function genderSignal(fullName: string): GenderSignal | null {
  const tokens = (fullName ?? '').trim().split(/\s+/).filter(Boolean);
  while (tokens.length > 1 && TITLE.test(tokens[0])) tokens.shift();
  if (tokens.length === 0) return null;
  if (tokens.length >= 2) {
    for (const part of tokens[tokens.length - 1].toLowerCase().split('-')) {
      if (/(?:ski|cki|dzki)$/.test(part)) return { gender: 'M', strength: 'strong' };
      if (/(?:ska|cka|dzka)$/.test(part)) return { gender: 'F', strength: 'strong' };
    }
  }
  if (!LETTERS.test(tokens[0])) return null;
  const first = tokens[0].toLowerCase();
  if (first.endsWith('a')) {
    return MALE_NAMES_IN_A.has(first) ? { gender: 'M', strength: 'weak' } : { gender: 'F', strength: 'strong' };
  }
  return { gender: 'M', strength: 'weak' };
}

/** Podpowiedź płci dla formularza; `null`, gdy nic nie wynika. */
export function suggestGender(fullName: string): Gender | null {
  return genderSignal(fullName)?.gender ?? null;
}

/** Czy zapisana płeć przeczy formie imienia lub nazwiska. */
export function genderConflict(fullName: string, gender: string | undefined): boolean {
  const signal = genderSignal(fullName);
  return !!signal && signal.strength === 'strong' && signal.gender !== gender;
}

type WordDecliner = (word: string) => string | null;

/**
 * Odmiana imienia i nazwiska część po części; `null`, gdy któraś część jest niepewna albo płeć przeczy formie
 * nazwiska.
 */
function declineFullName(fullName: string, gender: Gender, first: WordDecliner, surnamePart: WordDecliner): string | null {
  const tokens = (fullName ?? '').trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return null;
  if (genderConflict(fullName, gender)) return null;
  const titles: string[] = [];
  while (tokens.length > 1 && TITLE.test(tokens[0])) titles.push(tokens.shift() as string);

  const surname = tokens.pop() as string;
  const firstNames: string[] = [];
  for (const name of tokens) {
    if (!LETTERS.test(name)) return null;
    const declined = first(name);
    if (!declined) return null;
    firstNames.push(declined);
  }

  // Nazwisko dwuczłonowe odmieniamy część po części.
  const parts: string[] = [];
  for (const part of surname.split('-')) {
    if (!LETTERS.test(part)) return null;
    const declined = surnamePart(part);
    if (!declined) return null;
    parts.push(declined);
  }
  return [...titles, ...firstNames, parts.join('-')].join(' ');
}

/** Dopełniacz imienia i nazwiska albo `null`. */
export function genitiveOf(fullName: string, gender: Gender): string | null {
  return gender === 'F'
    ? declineFullName(fullName, gender, femaleFirstName, femaleSurname)
    : declineFullName(fullName, gender, maleFirstName, maleSurname);
}

/** Rzeczownik na -a w bierniku: Ewa → Ewę, Alicja → Alicję, Kasia → Kasię, Kuba → Kubę, Duda → Dudę. */
function accusativeNounA(word: string): string {
  return `${word.slice(0, -1)}ę`;
}

/** Biernik męski: na -a jak żeńskie, reszta jak dopełniacz (Jana Kowalskiego). */
function maleAccusativeFirst(word: string): string | null {
  return word.toLowerCase().endsWith('a') ? accusativeNounA(word) : maleFirstName(word);
}
function maleAccusativeSurname(word: string): string | null {
  return word.toLowerCase().endsWith('a') ? accusativeNounA(word) : maleSurname(word);
}
function femaleAccusativeFirst(word: string): string | null {
  return word.toLowerCase().endsWith('a') ? accusativeNounA(word) : null;
}
function femaleAccusativeSurname(word: string): string | null {
  const low = word.toLowerCase();
  if (/(?:ska|cka|dzka)$/.test(low)) return `${word.slice(0, -1)}ą`; // Nowicka → Nowicką
  if (low.endsWith('a')) return accusativeNounA(word); // Duda → Dudę
  if (/[bcćdfghjklłmnńprsśtwzźż]$/.test(low)) return word; // Ewa Nowak → Ewę Nowak
  return null;
}

/** Biernik imienia i nazwiska („widziała Jana Kowalskiego”) albo `null`. */
export function accusativeOf(fullName: string, gender: Gender): string | null {
  return gender === 'F'
    ? declineFullName(fullName, gender, femaleAccusativeFirst, femaleAccusativeSurname)
    : declineFullName(fullName, gender, maleAccusativeFirst, maleAccusativeSurname);
}
