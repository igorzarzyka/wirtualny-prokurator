/** Dopełniacz polskich imion i nazwisk — forma, której wymaga przyimek „wobec".
 *
 *  Powód istnienia: raport wklejał imię i nazwisko z formularza w mianowniku po przyimku
 *  („Wobec Alicja Sońska…"), co w formalnym dokumencie wygląda niedbale. Pełnej fleksji nie da
 *  się zrobić bez słownika (SGJP/Morfeusz to dziesiątki megabajtów), więc ten moduł stosuje
 *  reguły dla typowych polskich wzorców i UCZCIWIE zwraca `null`, gdy wzorzec jest niepewny
 *  (oboczności typu „Wróbel → Wróbla", „Mróz → Mroza", imiona obce). Wołający ma wtedy użyć
 *  konstrukcji, która w ogóle nie wymaga odmiany — błędna odmiana jest gorsza niż żadna. */

export type Gender = 'M' | 'F';

/** Tytuły i stopnie przed nazwiskiem zostają bez zmian („gen. Marka Papały"). */
const TITLE = /^(?:gen\.|dr\.?|prof\.|mgr\.?|inż\.|płk\.?|mjr\.?|kpt\.|kom\.|insp\.|nadkom\.|podkom\.|ks\.|mec\.|adw\.|red\.|hab\.)$/i;
const LETTERS = /^[A-Za-zĄĆĘŁŃÓŚŹŻąćęłńóśźż]+$/;

/** Rzeczowniki zakończone na -a: imiona żeńskie, nazwiska typu Duda, imiona typu Kuba. */
function declineNounA(word: string): string {
  const low = word.toLowerCase();
  const stem = word.slice(0, -1);
  if (/(?:si|zi|ci)a$/.test(low)) return stem; // Kasia → Kasi, Zuzia → Zuzi, Madzia → Madzi
  if (/nia$/.test(low)) return word.length <= 5 ? stem : `${stem}i`; // Ania → Ani, Antonia → Antonii
  if (/ia$/.test(low)) return `${stem}i`; // Maria → Marii, Julia → Julii
  if (/[aeiouyąęó]ja$/.test(low)) return `${word.slice(0, -2)}i`; // Maja → Mai
  if (/ja$/.test(low)) return `${stem}i`; // Alicja → Alicji
  if (/[kgl]a$/.test(low)) return `${stem}i`; // Olga → Olgi, Monika → Moniki, Ola → Oli
  return `${stem}y`; // Ewa → Ewy, Duda → Dudy, Papała → Papały, Kulesza → Kuleszy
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
  if (/(?:ski|cki|dzki)$/.test(low)) return `${word.slice(0, -1)}iego`; // Grabowski → Grabowskiego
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
  if (/(?:ska|cka|dzka)$/.test(low)) return `${word.slice(0, -1)}iej`; // Sońska → Sońskiej
  if (low.endsWith('a')) return declineNounA(word); // Duda → Dudy
  if (/[bcćdfghjklłmnńprsśtwzźż]$/.test(low)) return word; // Ewa Nowak → Ewy Nowak (nieodmienne)
  return null;
}

/** Dopełniacz pełnego imienia i nazwiska albo `null`, gdy którakolwiek część jest niepewna. */
export function genitiveOf(fullName: string, gender: Gender): string | null {
  const tokens = (fullName ?? '').trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return null;
  const titles: string[] = [];
  while (tokens.length > 1 && TITLE.test(tokens[0])) titles.push(tokens.shift() as string);

  const surname = tokens.pop() as string;
  const firstNames: string[] = [];
  for (const first of tokens) {
    if (!LETTERS.test(first)) return null;
    const declined = gender === 'F' ? femaleFirstName(first) : maleFirstName(first);
    if (!declined) return null;
    firstNames.push(declined);
  }

  // Nazwisko dwuczłonowe odmieniamy część po części („Nowak-Kowalska" → „Nowak-Kowalskiej").
  const parts: string[] = [];
  for (const part of surname.split('-')) {
    if (!LETTERS.test(part)) return null;
    const declined = gender === 'F' ? femaleSurname(part) : maleSurname(part);
    if (!declined) return null;
    parts.push(declined);
  }
  return [...titles, ...firstNames, parts.join('-')].join(' ');
}
