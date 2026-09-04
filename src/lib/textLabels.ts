/** Czysta logika oceny/porównywania etykiet (bez zależności od Reacta/DOM) — wydzielona
 *  z App.tsx, żeby dało się ją testować jednostkowo bez ciągnięcia całego grafu modułów
 *  komponentu (leaflet/cytoscape/motion). */

/** Normalizacja etykiety do porównań semantycznych: bez ⚠, dat, godzin, interpunkcji. */
export function semanticLabel(s: string): string {
  return s
    .toLowerCase()
    .replace(/⚠/g, '')
    .replace(/\b\d{1,2}[./-]\d{1,2}(?:[./-]\d{2,4})?\b/g, '')
    .replace(/\b\d{1,2}:\d{2}\b/g, '')
    .replace(/\b\d{4}\b/g, '')
    .replace(/[^a-ząćęłńóśźż0-9]+/g, '')
    .trim();
}

/** Czy dwie etykiety opisują to samo (identyczne lub jedna zawiera drugą, min 8 znaków). */
export function isSimilarLabel(a: string, b: string): boolean {
  const na = semanticLabel(a);
  const nb = semanticLabel(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length >= 8 && nb.includes(na)) return true;
  if (nb.length >= 8 && na.includes(nb)) return true;
  return false;
}

/** Słowa znaczące etykiety (>3 znaki) do porównań treści. */
export function significantWords(label: string): string[] {
  return label
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length > 3);
}

export function sharedWordCount(a: string, bWords: string[]): number {
  const aWords = new Set(significantWords(a));
  return bWords.filter((w) => aWords.has(w)).length;
}

/** Czy fraza brzmi jak zdanie/klauzula (ma odmieniony czasownik gdziekolwiek w tekście,
 *  albo jest ucięta w pół zdania), a nie zwięzła fraza nominalna. Ogólny sygnał jakości —
 *  nie lista konkretnych przypadków, żeby łapać przyszłe warianty tego samego problemu.
 *  Wzorzec `\w+ł(em|am)` łapie DOWOLNY czasownik 1.os. cz. przeszłego (byłem, widziałam,
 *  mówiłem, słyszałam, zauważyłem...) niezależnie od tego, GDZIE w etykiecie się znajduje —
 *  w przeciwieństwie do `isWeakLabel`'s prefiksowej listy, która łapie tylko na początku frazy. */
export function looksLikeSentence(label: string): boolean {
  return (
    /\b\w{2,}ł(em|am)\b/i.test(label) ||
    /\b(było|są|jest|jestem|mam|mamy|mają|wiem|widzę|słyszę|została|zostały|potwierdza|potwierdzają|twierdzę|twierdzi)\b/i.test(
      label
    ) ||
    /…$|\.\.\.$/.test(label)
  );
}

/** Odfiltrowuje słabe etykiety Parsera (np. fragmenty narracji, identyfikatory typu "S3").
 *  Wcielony `looksLikeSentence` — jeden gate, żeby każde miejsce wywołujące `isWeakLabel`
 *  automatycznie łapało też wyciekłe surowe zdania świadka. */
export function isWeakLabel(label: string): boolean {
  const trimmed = label.trim();
  if (trimmed.length < 4 || trimmed.length > 50) return true;
  if (/^S\d+$/i.test(trimmed)) return true;
  if (/^Zeznanie\s+S\d+$/i.test(trimmed)) return true;
  if (/^[ZSP]\d+$/i.test(trimmed)) return true;
  // Meta-narracja: czasowniki w pierwszej osobie / trzeciej osobie opisowe
  if (
    /^(mówił|mówiłam|mówiłem|powiedział|powiedziałam|powiedziałem|wspomniał|wspomniała|widział|widziałam|widziałem|wracał|wracałam|wracałem|byłem|byłam|pamięt|twierdz|odczytał|usłyszał)/i.test(
      trimmed
    )
  )
    return true;
  // Prefiks czasu: "od 21:00", "do 23:00", "około 22"
  if (/^(od|do|około|przed|po)\s+\d/i.test(trimmed)) return true;
  // Zaczyna się od HH:MM — czas powinien być w polu `time`, nie w label
  if (/^\d{1,2}:\d{2}/.test(trimmed)) return true;
  if (looksLikeSentence(trimmed)) return true;
  return false;
}

/** Zapisuje etykietę wielką literą — spójnie w każdym miejscu, gdzie label trafia do stanu
 *  (oś czasu, graf). Bez tego jedne etykiety są z wielkiej, inne z małej, zależnie od źródła. */
export function cap(s: string): string {
  return s ? s.charAt(0).toLocaleUpperCase('pl-PL') + s.slice(1) : s;
}

/** Czy `candidate` powinien zastąpić `existing` jako etykieta: najpierw jakość
 *  (fraza nominalna bije surowe zdanie), dopiero przy remisie jakości — długość
 *  (bardziej opisowa wygrywa). Odwraca naiwne "dłuższa zawsze wygrywa", które
 *  pozwalało surowemu, długiemu zdaniu bić krótszą, ale czystą etykietę Parsera. */
export function labelCandidateWins(existingLabel: string, candidateLabel: string): boolean {
  const candBad = looksLikeSentence(candidateLabel);
  const existingBad = looksLikeSentence(existingLabel);
  if (existingBad && !candBad) return true;
  if (!existingBad && candBad) return false;
  return candidateLabel.length > existingLabel.length;
}
