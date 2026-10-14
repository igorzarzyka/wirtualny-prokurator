/** Cytat gotowy do dokumentu formalnego — bez didaskaliów i znaczników formatowania.
 *
 *  Powód istnienia: odpowiedzi bywają zapisane z adnotacjami („(głos się łamie)", „*wzdycha*")
 *  i z markdownowymi gwiazdkami. W protokole przesłuchania to część zapisu wypowiedzi, ale
 *  w uzasadnieniu i akcie oskarżenia cytat ma brzmieć tak, jak brzmiało zdanie — bez reżyserii.
 *  Czyszczenie jest deterministyczne i nie zna żadnej sprawy.
 *
 *  Nawias ZOSTAJE, gdy niesie treść: godzinę, liczbę albo nazwę własną („(około 21:00)",
 *  „(z Markiem Dudą)"). Wycinamy wyłącznie krótkie, opisowe wtrącenia bez takiej treści. */

const EMPHASIS = /[*_`]/g;

/** Czy zawartość wtrącenia to didaskalia: krótkie, bez liczb i bez nazw własnych.
 *
 *  `minWords` różni nawias od kursywy. W nawiasie wystarczy jedno słowo („(cisza)"), bo nawias
 *  sam w sobie oznacza wtrącenie. Gwiazdki służą też zwykłemu wyróżnieniu słowa w zdaniu
 *  („To **nie** ja"), więc tam wymagamy co najmniej dwóch słów — usunięcie pojedynczego słowa
 *  ZMIENIŁOBY treść cytatu, a to błąd cięższy niż zostawiona w nim reżyseria. */
function looksLikeStageDirection(inner: string, minWords = 1): boolean {
  const text = inner.trim();
  if (!text || text.length > 60) return false;
  // Nawias bez ani jednej litery to nie didaskalia, tylko znak redakcyjny — na przykład znak
  // pominięcia w cytacie złożonym z dwóch fragmentów. Usunięcie go skasowałoby informację
  // o luce, którą raport ma pokazywać.
  if (!/[a-ząćęłńóśźż]/i.test(text)) return false;
  if (/\d/.test(text)) return false;
  if (/[A-ZĄĆĘŁŃÓŚŹŻ]/.test(text)) return false;
  const words = text.split(/\s+/).length;
  return words >= minWords && words <= 6;
}

export function cleanQuote(text: string): string {
  // Didaskalia bywają zapisane jako wtrącenie w nawiasie albo jako kursywa („*wzdycha*").
  // W obu wypadkach znika CAŁE wtrącenie, a nie same znaczniki — inaczej reżyseria zostałaby
  // w cytacie jako zwykłe słowo.
  let out = (text ?? '').replace(/\*+([^*]+)\*+/g, (_match, inner: string) =>
    looksLikeStageDirection(inner, 2) ? ' ' : inner
  );
  out = out.replace(/[([{]([^)\]}]*)[)\]}]/g, (whole, inner: string) =>
    looksLikeStageDirection(inner.replace(EMPHASIS, '')) ? ' ' : whole
  );
  out = out.replace(EMPHASIS, '');
  return out
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s,;:–—-]+/, '')
    .replace(/[\s,;:–—-]+$/, '')
    .trim();
}
