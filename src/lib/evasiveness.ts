/** Odpowiedź wymijająca: pytanie żądało konkretu, a odpowiedź go nie zawiera (czysta logika).
 *
 *  Powód istnienia: wykrywanie kłamstw działało wyłącznie na zasadzie „dowód kontra zeznanie".
 *  Świadek, którego nie obciążał żaden dokument, mógł na każde pytanie o treść rozmowy odpowiadać
 *  ogólnikiem („rozmawialiśmy o różnych sprawach") i nigdy nie był dopytany. Prawdziwy
 *  prokurator wychwytuje to z samej odpowiedzi.
 *
 *  Flaga modelu (Parser) jest KONIECZNA, ale niewystarczająca: kod przyjmuje ją tylko wtedy,
 *  gdy pytanie naprawdę żądało konkretu i odpowiedź naprawdę nie ma żadnego konkretu. To chroni
 *  prawdomównego świadka przed nękaniem z powodu fałszywego alarmu modelu. Wymijająca odpowiedź
 *  jest SŁABYM sygnałem — powodem do dopytania, nigdy samodzielną podstawą zarzutu. */

/** Pytania o konkret: osobę, czas, miejsce, treść, kwotę. Polska granica słowa w lookbehind,
 *  bo `\b` nie zna polskich liter. */
const SPECIFIC_QUESTION =
  /(?<![a-ząćęłńóśźż])(?:kto|kogo|komu|z kim|kiedy|o której|gdzie|dokąd|skąd|o czym|czego dotyczy|ile|jak[aąiey]\w* (?:kwot|sum|godzin|treś)|co dokładnie|dokładnie|konkretn|w jakiej sprawie|jaka była treść|jaką treść|treść)/i;

/** Słowa pisane wielką literą, które NIE są konkretem (forma grzecznościowa). */
const COURTESY = /^(?:Pan|Pani|Panie|Panu|Pana|Panią|Panem|Państwo|Państwa|Bóg|Boga)$/;

export function questionAsksForSpecifics(question: string): boolean {
  return SPECIFIC_QUESTION.test(question ?? '');
}

/** Czy odpowiedź zawiera cokolwiek sprawdzalnego: liczbę (godzinę, datę, kwotę), cytat albo
 *  nazwę własną (wielka litera poza początkiem zdania). */
export function hasConcreteDetail(answer: string): boolean {
  const text = answer ?? '';
  if (/\d/.test(text)) return true;
  if (/[„"«]/.test(text)) return true;
  for (const sentence of text.split(/(?<=[.!?…])\s+/)) {
    const words = sentence.trim().split(/\s+/).slice(1); // pierwsze słowo zdania ma wielką literę zawsze
    for (const raw of words) {
      const word = raw.replace(/^[^A-Za-ząćęłńóśźżĄĆĘŁŃÓŚŹŻ]+|[^A-Za-ząćęłńóśźżĄĆĘŁŃÓŚŹŻ]+$/g, '');
      if (word.length < 2 || COURTESY.test(word)) continue;
      if (/^[A-ZĄĆĘŁŃÓŚŹŻ]/.test(word)) return true;
    }
  }
  return false;
}

/** Ostateczna decyzja: flaga modelu + pytanie o konkret + brak konkretu w odpowiedzi. */
export function acceptEvasive(question: string | undefined, answer: string, flaggedByModel: boolean): boolean {
  if (!flaggedByModel || !question) return false;
  if ((answer ?? '').trim().length < 3) return false;
  return questionAsksForSpecifics(question) && !hasConcreteDetail(answer);
}
