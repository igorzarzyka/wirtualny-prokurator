import { InsultCheckResult } from '../types';
import { callLLMJson, MODEL_FAST } from './llmClient';

/** Klasyfikuje odpowiedź świadka jako rzeczową, obraźliwą, bełkot lub nie na temat. */
export async function checkAnswerRelevance(
  answerText: string,
  lastProsecutorQuestion: string
): Promise<InsultCheckResult> {
  const trimmed = answerText.trim();
  if (trimmed.length < 2) {
    return { category: 'gibberish', reason: 'odpowiedź pusta lub jednoznakowa' };
  }

  const system = `Klasyfikuj odpowiedź świadka w polskim procesie karnym.

Pytanie prokuratora: "${lastProsecutorQuestion}"
Odpowiedź świadka: "${trimmed}"

Kategorie:
- "serious": rzeczowa odpowiedź — w tym KRÓTKIE zaprzeczenia, "tak", "nie", "nie pamiętam", "nie próbowałam", "nie wiem". JEŚLI odpowiedź MERYTORYCZNIE odnosi się do pytania (nawet negatywnie) → SERIOUS.
- "insult": obraża prokuratora/sąd/innych (np. "rucham ci matkę", "spierdalaj", "jesteś debilem")
- "gibberish": ciąg losowych liter bez sensu (np. "asdfgh", "qwerty 123 hahaha")
- "irrelevant": całkowita zmiana tematu na coś niesprawiającego sensu (np. pytanie o wieczór → odpowiedź o najlepszych pizzeriach w mieście)
- "refusal": świadek korzysta z prawa do odmowy składania wyjaśnień albo odpowiedzi na pytanie — w jakiejkolwiek formie.
  To jego PRAWO, nie obraza i nie odpowiedź nie na temat.

KRYTYCZNE ZASADY (chronią przed false positives):
- "nie próbowałam się kontaktować z mężem" → SERIOUS (zaprzeczenie jest rzeczową odpowiedzią)
- "nie widziałem żadnego Audi" → SERIOUS (zaprzeczenie istnieniu obiektu o który pytano)
- "nie widziałam nikogo na klatce" → SERIOUS
- "nie słyszałam żadnej rozmowy" → SERIOUS
- "nie było nikogo poza personelem" → SERIOUS
- "nie pamiętam" / "nie wiem" → SERIOUS
- "tak" / "nie" / "owszem" → SERIOUS
- "Krakowska 17" / "23:41" / liczby i adresy → SERIOUS
- Każda odpowiedź zawierająca rzeczownik/czasownik związany z pytaniem → SERIOUS
- Wulgaryzm w opisie zdarzenia ("wkurwiłem się", "wkurwiony klient") → SERIOUS (opis stanu, nie obrazy)
- Tylko WULGARYZM SKIEROWANY do prokuratora/sądu/przesłuchującego → INSULT
- Klasyfikacja "irrelevant" TYLKO gdy świadek odpowiada o totalnie innym temacie — nie gdy zaprzecza ani gdy mówi "nie wiem"

Odpowiadaj WYŁĄCZNIE surowym JSON:
{ "category": "serious|insult|gibberish|irrelevant|refusal", "reason": "krótkie uzasadnienie max 60 znaków" }`;

  try {
    const parsed = await callLLMJson<{ category?: string; reason?: string }>(
      system,
      'Oceń odpowiedź.',
      0.1,
      150,
      MODEL_FAST,
      {}
    );
    const cat = parsed.category;
    if (cat === 'insult' || cat === 'gibberish' || cat === 'irrelevant' || cat === 'serious' || cat === 'refusal') {
      return { category: cat, reason: String(parsed.reason ?? '').slice(0, 120) };
    }
    return { category: 'serious', reason: 'klasyfikacja nieokreślona — domyślnie serious' };
  } catch (e) {
    console.warn('[InsultCheck] LLM call failed, default to serious:', e);
    return { category: 'serious', reason: 'fallback po błędzie LLM' };
  }
}
