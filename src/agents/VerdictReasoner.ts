import { Message, CaseData, CrossWitnessContradiction, VerdictReasoning, SuspectId } from '../types';
import { callLLMJson, MODEL_PROSECUTOR } from './llmClient';

function buildFullTranscript(messages: Message[], caseData: CaseData): string {
  return messages
    .filter((m) => !m.isAdmonition)
    .map((m) => {
      if (m.sender === 'prosecutor') return `PROKURATOR: ${m.text}`;
      const name = caseData.suspects.find((s) => s.id === m.suspectId)?.fullName ?? m.suspectId;
      return `${name} [${m.suspectId}]: ${m.text}`;
    })
    .join('\n');
}

function buildEvidenceCatalog(caseData: CaseData): string {
  return caseData.keyEvidence
    .map((e) => `  ${e.id} (${e.label}): ${e.description}${e.time ? ` [${e.time}]` : ''}`)
    .join('\n');
}

function buildCrossWitnessBlock(contradictions: CrossWitnessContradiction[], caseData: CaseData): string {
  if (contradictions.length === 0) return '(brak wykrytych krzyżowych sprzeczności)';
  return contradictions
    .map((c) => {
      const nameA = caseData.suspects.find((s) => s.id === c.statementA.suspectId)?.fullName ?? c.statementA.suspectId;
      const nameB = caseData.suspects.find((s) => s.id === c.statementB.suspectId)?.fullName ?? c.statementB.suspectId;
      return `  • ${c.topic} [${c.severity}]:\n      ${nameA}: "${c.statementA.text}"\n      ${nameB}: "${c.statementB.text}"\n      Konflikt: ${c.reasoning}`;
    })
    .join('\n');
}

export async function generateVerdictReasoning(
  messages: Message[],
  crossWitness: CrossWitnessContradiction[],
  caseData: CaseData
): Promise<VerdictReasoning | null> {
  const transcript = buildFullTranscript(messages, caseData);
  const evidenceCatalog = buildEvidenceCatalog(caseData);
  const crossBlock = buildCrossWitnessBlock(crossWitness, caseData);
  const validIds = new Set(caseData.suspects.map((s) => s.id));
  const suspectsBlock = caseData.suspects.map((s) => `  ${s.id}: ${s.fullName} (${s.role})`).join('\n');

  const system = `Jesteś prokuratorem składającym akt oskarżenia w polskim procesie karnym. Sprawa: ${caseData.caseTitle}.

═══ KONTEKST SPRAWY ═══
Ofiara: ${caseData.victim.fullName} (${caseData.victim.role}).
Okno zgonu: ${caseData.victim.deathTime}, data: ${caseData.crimeDate}.
ZAWSZE używaj imienia i nazwiska "${caseData.victim.fullName}" mówiąc o ofierze. NIGDY nie wymyślaj innych imion.

PRZESŁUCHIWANI:
${suspectsBlock}

PEŁNE PRZESŁUCHANIE:
${transcript}

DOWODY ZGROMADZONE PRZEZ POLICJĘ:
${evidenceCatalog}

WYKRYTE KRZYŻOWE SPRZECZNOŚCI MIĘDZY ŚWIADKAMI:
${crossBlock}

ZADANIE: Na podstawie WYŁĄCZNIE powyższego przesłuchania, dowodów i sprzeczności krzyżowych —
NIE ma z góry narzuconego wyniku — sam określ, czy materiał dowodowy jednoznacznie wskazuje
sprawcę spośród PRZESŁUCHIWANYCH. Jeśli tak, wybierz jego id. Jeśli dowody są niewystarczające,
sprzeczne albo wskazują na więcej niż jedną osobę bez rozstrzygnięcia — zwróć accusedId: null
i wyjaśnij dlaczego w logicalChain. Niejednoznaczny wynik jest w pełni poprawną odpowiedzią.

Wygeneruj JSON output:
{
  "charge": "Art. 148 §1 KK — Zabójstwo" (główny zarzut karny; jeśli accusedId=null, opisz brak podstaw do oskarżenia),
  "accusedId": "S1" (jedno z id z listy PRZESŁUCHIWANI) lub null (brak jednoznacznego wskazania),
  "accusedName": "pełne imię i nazwisko wybranej osoby" lub "" gdy accusedId=null,
  "establishedFacts": [
    { "fact": "krótki opis ustalonego faktu (max 100 znaków)", "sourceEvidenceIds": ["ev-xxx"] },
    ... (5-8 najważniejszych faktów potwierdzonych przez dowody)
  ],
  "detectedLies": [
    { "statement": "co podejrzany twierdził (max 100 znaków)", "evidenceContradicting": "krótki opis dowodu obalającego (max 80 znaków)", "evidenceId": "ev-xxx" },
    ... (0-6 konkretnych kłamstw — puste jeśli żadnych nie wykryto)
  ],
  "crossWitnessSupport": [
    { "fact": "fakt potwierdzony przez innych świadków (max 100 znaków)", "confirmedBy": ["S1", "S2"] },
    ... (0-4 krzyżowe potwierdzenia, lub pusta lista)
  ],
  "logicalChain": [
    "krok 1 rozumowania (max 100 znaków)",
    "krok 2",
    ... (5-8 kroków, chronologicznych i logicznych — przy accusedId=null wyjaśnij co brakuje)
  ],
  "legalBasis": [
    "Art. 148 §1 KK — Zabójstwo",
    "Art. 9 §1 KK — Wina umyślna",
    ... (3-5 odpowiednich przepisów KK i KPK)
  ]
}

ZASADY:
- Używaj WYŁĄCZNIE faktów z transcript + evidence catalog. NIE wymyślaj.
- accusedId MUSI być jednym z id z listy PRZESŁUCHIWANI, albo null. Nigdy nic innego.
- Każdy "fact" w establishedFacts musi mieć source w evidence catalog.
- Każde "lie" w detectedLies musi mieć evidenceId z katalogu.
- "logicalChain" — chronologiczna, jasna sekwencja od materiału dowodowego do wniosku.
- "legalBasis" — autentyczne polskie artykuły KK i KPK.
- NIE dodawaj pól spoza schematu. NIE opakowuj odpowiedzi w markdown ani \`\`\`.
- Odpowiadaj WYŁĄCZNIE surowym JSON. Bez prefiksu, bez komentarza.`;

  try {
    const parsed = await callLLMJson<VerdictReasoning>(system, 'Zbuduj ślad rozumowania.', 0.3, 3000, MODEL_PROSECUTOR, {
      charge: 'Brak jednoznacznych podstaw do postawienia zarzutu.',
      accusedId: null,
      accusedName: '',
      establishedFacts: [],
      detectedLies: [],
      crossWitnessSupport: [],
      logicalChain: [],
      legalBasis: [],
    } as VerdictReasoning);

    // Walidacja accusedId wobec realnych id — halucynacja LLM-a traktowana jak "nierozstrzygnięte",
    // NIGDY podstawiana domyślnie na konkretną osobę (nie ma tu "poprawnej" odpowiedzi z góry).
    const rawAccusedId = typeof parsed.accusedId === 'string' ? parsed.accusedId : null;
    const validatedAccusedId = rawAccusedId && validIds.has(rawAccusedId as SuspectId) ? (rawAccusedId as SuspectId) : null;
    const validatedAccusedName = validatedAccusedId
      ? caseData.suspects.find((s) => s.id === validatedAccusedId)?.fullName ?? String(parsed.accusedName ?? '').slice(0, 80)
      : '(brak jednoznacznego wskazania)';

    return {
      charge: String(parsed.charge ?? 'Brak jednoznacznych podstaw do postawienia zarzutu.').slice(0, 150),
      accusedId: validatedAccusedId,
      accusedName: validatedAccusedName,
      establishedFacts: Array.isArray(parsed.establishedFacts)
        ? parsed.establishedFacts
            .slice(0, 10)
            .map((f: any) => ({
              fact: String(f?.fact ?? '').slice(0, 150),
              sourceEvidenceIds: Array.isArray(f?.sourceEvidenceIds) ? f.sourceEvidenceIds : [],
            }))
            .filter((f) => f.fact.length > 0)
        : [],
      detectedLies: Array.isArray(parsed.detectedLies)
        ? parsed.detectedLies
            .slice(0, 8)
            .map((l: any) => ({
              statement: String(l?.statement ?? '').slice(0, 150),
              evidenceContradicting: String(l?.evidenceContradicting ?? '').slice(0, 120),
              evidenceId: String(l?.evidenceId ?? ''),
            }))
            .filter((l) => l.statement.length > 0)
        : [],
      crossWitnessSupport: Array.isArray(parsed.crossWitnessSupport)
        ? parsed.crossWitnessSupport
            .slice(0, 6)
            .map((c: any) => ({
              fact: String(c?.fact ?? '').slice(0, 150),
              confirmedBy: Array.isArray(c?.confirmedBy) ? c.confirmedBy : [],
            }))
            .filter((c) => c.fact.length > 0)
        : [],
      logicalChain: Array.isArray(parsed.logicalChain)
        ? parsed.logicalChain
            .slice(0, 10)
            .map((s: any) => String(s ?? '').slice(0, 200))
            .filter((s) => s.length > 0)
        : [],
      legalBasis: Array.isArray(parsed.legalBasis)
        ? parsed.legalBasis
            .slice(0, 6)
            .map((s: any) => String(s ?? '').slice(0, 100))
            .filter((s) => s.length > 0)
        : ['Art. 148 §1 KK — Zabójstwo'],
    };
  } catch (e) {
    console.warn('[VerdictReasoner] failed:', e);
    return null;
  }
}
