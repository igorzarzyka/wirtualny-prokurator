/** Odpowiedź wymijająca: pytanie żądało konkretu, a odpowiedź go nie zawiera (czysta logika).
 *
 *  Powód istnienia: wykrywanie kłamstw działało wyłącznie na zasadzie „dowód kontra zeznanie".
 *  Świadek, którego nie obciążał żaden dokument, mógł na każde pytanie o treść rozmowy odpowiadać
 *  ogólnikiem („rozmawialiśmy o różnych sprawach") i nigdy nie był dopytany. Prawdziwy
 *  prokurator wychwytuje to z samej odpowiedzi.
 *
 *  Reguła: pytanie o konkret ∧ brak NOWEGO konkretu w odpowiedzi ∧ (flaga modelu ∨ ogólnik).
 *  Wcześniej wymagaliśmy flagi modelu ORAZ braku jakiejkolwiek wielkiej litery — a świadek
 *  odpowiadający „Z Markiem Dudą rozmawialiśmy o różnych sprawach" powtarzał nazwisko z pytania,
 *  które liczyło się jako konkret. W całej sesji wychodziło przez to zero odpowiedzi wymijających.
 *  Nadal chroni to prawdomównego świadka: odpowiedź z nową godziną, kwotą, nazwą czy cytatem
 *  nigdy nie jest wymijająca. Wymijająca odpowiedź to SŁABY sygnał — powód do dopytania,
 *  nigdy samodzielna podstawa zarzutu. */

/** Pytania o konkret: osobę, czas, miejsce, treść, kwotę. Polska granica słowa w lookbehind,
 *  bo `\b` nie zna polskich liter. */
const SPECIFIC_QUESTION =
  /(?<![a-ząćęłńóśźż])(?:kto|kogo|komu|z kim|kiedy|o której|gdzie|dokąd|skąd|o czym|czego dotyczy|ile|jak[aąiey]\w* (?:kwot|sum|godzin|treś)|co dokładnie|dokładnie|konkretn|w jakiej sprawie|jaka była treść|jaką treść|treść)/i;

/** Ogólniki — odpowiedź, która brzmi jak odpowiedź, ale nic nie mówi. */
const VAGUE_ANSWER =
  /(?<![a-ząćęłńóśźż])(?:różn\w* (?:spraw|rzecz|temat|kwesti)\w*|takie tam|ogólnie|ogólnikowo|nic szczególnego|nic ważnego|nic istotnego|nic konkretnego|spraw(?:y|ach) (?:służbow|prywatn|zawodow|firmow|rodzinn|bieżąc)\w*|spraw(?:y|ach) (?:projektu|firmy)|(?:jakieś|jakichś|zwykłe|zwykłych|codzienne|codziennych|bieżące|bieżących) (?:spraw|kwesti|temat)\w*|kwesti(?:e|ach|ami)|termin(?:y|ach|ów|ami)|trudno powiedzieć|nie pamiętam dokładnie|nie przypominam sobie szczegółów|coś tam|to i owo|o tym i owym)/i;

/** Słowa pisane wielką literą, które NIE są konkretem (forma grzecznościowa). */
const COURTESY = /^(?:Pan|Pani|Panie|Panu|Pana|Panią|Panem|Państwo|Państwa|Bóg|Boga)$/;

export function questionAsksForSpecifics(question: string): boolean {
  return SPECIFIC_QUESTION.test(question ?? '');
}

export function isVagueAnswer(answer: string): boolean {
  return VAGUE_ANSWER.test(answer ?? '');
}

const stem = (word: string) => word.toLowerCase().slice(0, 5);

/** Czy odpowiedź zawiera cokolwiek NOWEGO i sprawdzalnego: liczbę (godzinę, datę, kwotę), cytat
 *  albo nazwę własną (wielka litera poza początkiem zdania). Nazwy i liczby, które padły już
 *  w pytaniu, nie są konkretem — powtórzenie pytania nie jest odpowiedzią na nie. */
export function hasConcreteDetail(answer: string, question = ''): boolean {
  const text = answer ?? '';
  const q = question ?? '';
  const questionNumbers = new Set(q.match(/\d+(?:[:.,]\d+)?/g) ?? []);
  if ((text.match(/\d+(?:[:.,]\d+)?/g) ?? []).some((n) => !questionNumbers.has(n))) return true;
  if (/[„"«]/.test(text)) return true;
  const questionStems = new Set(
    q
      .split(/[^A-Za-ząćęłńóśźżĄĆĘŁŃÓŚŹŻ]+/)
      .filter((w) => w.length >= 2)
      .map(stem)
  );
  for (const sentence of text.split(/(?<=[.!?…])\s+/)) {
    const words = sentence.trim().split(/\s+/).slice(1); // pierwsze słowo zdania ma wielką literę zawsze
    for (const raw of words) {
      const word = raw.replace(/^[^A-Za-ząćęłńóśźżĄĆĘŁŃÓŚŹŻ]+|[^A-Za-ząćęłńóśźżĄĆĘŁŃÓŚŹŻ]+$/g, '');
      if (word.length < 2 || COURTESY.test(word)) continue;
      if (/^[A-ZĄĆĘŁŃÓŚŹŻ]/.test(word) && !questionStems.has(stem(word))) return true;
    }
  }
  return false;
}

/** Ostateczna decyzja: pytanie o konkret ∧ brak nowego konkretu ∧ (flaga modelu ∨ ogólnik). */
export function acceptEvasive(question: string | undefined, answer: string, flaggedByModel: boolean): boolean {
  if (!question) return false;
  if ((answer ?? '').trim().length < 3) return false;
  if (!questionAsksForSpecifics(question)) return false;
  if (hasConcreteDetail(answer, question)) return false;
  return flaggedByModel || isVagueAnswer(answer);
}
