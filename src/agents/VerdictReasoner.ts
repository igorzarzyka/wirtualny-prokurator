import { Message, CaseData, CrossWitnessContradiction, VerdictReasoning } from '../types';
import { callLLM, extractJSON, MODEL_PROSECUTOR } from './llmClient';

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
  const accused = caseData.suspects.find((s) => !s.truthful);
  if (!accused) return null;

  const transcript = buildFullTranscript(messages, caseData);
  const evidenceCatalog = buildEvidenceCatalog(caseData);
  const crossBlock = buildCrossWitnessBlock(crossWitness, caseData);

  const system = `Jesteś prokuratorem składającym akt oskarżenia w polskim procesie karnym. Sprawa: ${caseData.caseTitle}.

PEŁNE PRZESŁUCHANIE:
${transcript}

DOWODY ZGROMADZONE PRZEZ POLICJĘ:
${evidenceCatalog}

WYKRYTE KRZYŻOWE SPRZECZNOŚCI MIĘDZY ŚWIADKAMI:
${crossBlock}

ZADANIE: zbuduj strukturalny ślad rozumowania prowadzący do aktu oskarżenia ${accused.fullName} (${accused.id}).

Wygeneruj JSON output:
{
  "charge": "Art. 148 §1 KK — Zabójstwo" (główny zarzut karny),
  "accusedId": "${accused.id}",
  "accusedName": "${accused.fullName}",
  "establishedFacts": [
    { "fact": "krótki opis ustalonego faktu (max 100 znaków)", "sourceEvidenceIds": ["ev-xxx"] },
    ... (5-8 najważniejszych faktów potwierdzonych przez dowody)
  ],
  "detectedLies": [
    { "statement": "co oskarżony twierdził (max 100 znaków)", "evidenceContradicting": "krótki opis dowodu obalającego (max 80 znaków)", "evidenceId": "ev-xxx" },
    ... (3-6 konkretnych kłamstw)
  ],
  "crossWitnessSupport": [
    { "fact": "fakt potwierdzony przez innych świadków (max 100 znaków)", "confirmedBy": ["S1", "S2"] },
    ... (2-4 krzyżowe potwierdzenia, lub pusta lista)
  ],
  "logicalChain": [
    "krok 1 rozumowania (max 100 znaków)",
    "krok 2",
    ... (5-8 kroków, chronologicznych i logicznych)
  ],
  "legalBasis": [
    "Art. 148 §1 KK — Zabójstwo",
    "Art. 9 §1 KK — Wina umyślna",
    ... (3-5 odpowiednich przepisów KK i KPK)
  ]
}

ZASADY:
- Używaj WYŁĄCZNIE faktów z transcript + evidence catalog. NIE wymyślaj.
- Każdy "fact" w establishedFacts musi mieć source w evidence catalog.
- Każde "lie" w detectedLies musi mieć evidenceId z katalogu.
- "logicalChain" — chronologiczna, jasna sekwencja od motywu do zbrodni.
- "legalBasis" — autentyczne polskie artykuły KK i KPK.
- Odpowiadaj WYŁĄCZNIE surowym JSON. Bez prefiksu, bez komentarza.`;

  try {
    const raw = await callLLM(system, 'Zbuduj ślad rozumowania.', 0.3, 2000, MODEL_PROSECUTOR);
    const parsed = extractJSON<VerdictReasoning>(raw, {
      charge: 'Art. 148 §1 KK — Zabójstwo',
      accusedId: accused.id,
      accusedName: accused.fullName,
      establishedFacts: [],
      detectedLies: [],
      crossWitnessSupport: [],
      logicalChain: [],
      legalBasis: ['Art. 148 §1 KK — Zabójstwo'],
    });

    return {
      charge: String(parsed.charge ?? 'Art. 148 §1 KK — Zabójstwo').slice(0, 100),
      accusedId: (parsed.accusedId as 'S1' | 'S2' | 'S3') ?? accused.id,
      accusedName: String(parsed.accusedName ?? accused.fullName).slice(0, 80),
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
