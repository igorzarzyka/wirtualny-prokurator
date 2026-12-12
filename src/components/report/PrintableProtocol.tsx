import { useCallback, useMemo } from 'react';
import { Printer, X } from 'lucide-react';
import { getCrossWitnessCache } from '../../agents/pipeline';
import { sessionFindings } from '../../agents/sessionFacts';
import { assessSuspects, caseContradictions, closingStatement, contradictionTally } from '../../lib/suspectAssessment';
import { CHARGE_UNSETTLED, namesLegalArticle } from '../../lib/chargeText';
import { computeEvidenceCoverage } from '../../lib/evidenceCoverage';
import { evidenceLabel } from '../../lib/evidenceRefs';
import { countLabel } from '../../lib/plural';
import { keyRelations } from '../../lib/protocolRelations';
import type { CaseData, LocationMention, Message, TestimonyLink, TestimonyNode, VerdictReasoning } from '../../types';

interface PrintableProtocolProps {
  caseData: CaseData;
  messages: Message[];
  nodes: TestimonyNode[];
  links: TestimonyLink[];
  locationMentions: LocationMention[];
  verdict: string | null;
  verdictReasoning: VerdictReasoning | null;
  questionCount: number;
  onClose: () => void;
}

/** Jasny widok do druku i PDF. */
export function PrintableProtocol({
  caseData,
  messages,
  nodes,
  links,
  locationMentions,
  verdict,
  verdictReasoning,
  questionCount,
  onClose,
}: PrintableProtocolProps) {
  const suspectName = useCallback(
    (id: string) => caseData.suspects.find((s) => s.id === id)?.fullName ?? id,
    [caseData]
  );

  const transcript = useMemo(
    () =>
      messages
        .filter((m) => !m.isAdmonition)
        .map((m) => ({
          ...m,
          speakerName: m.sender === 'prosecutor' ? 'Prokurator' : suspectName(m.suspectId),
        })),
    [messages, suspectName]
  );

  const citedEvidence = useMemo(() => {
    const citedIds = new Set(messages.filter((m) => m.citedEvidenceId).map((m) => m.citedEvidenceId!));
    return caseData.keyEvidence.filter((e) => citedIds.has(e.id));
  }, [messages, caseData]);

  const contradictions = getCrossWitnessCache();
  // Ta sama lista ustaleń co w oknie werdyktu, zawsze z bieżących ustaleń sesji.
  const contradictionList = caseContradictions(sessionFindings(), caseData);
  // Liczniki z tej samej listy co karty w oknie werdyktu.
  const tally = contradictionTally(
    contradictionList,
    caseData.suspects.map((s) => s.id)
  );

  const coverage = useMemo(() => computeEvidenceCoverage(caseData, messages), [caseData, messages]);
  const assessments = useMemo(
    () =>
      assessSuspects({
        caseData,
        messages,
        nodes,
        crossWitness: contradictions,
        reasoning: verdictReasoning,
        findings: sessionFindings(),
      }),
    [caseData, messages, nodes, contradictions, verdictReasoning]
  );

  const places = useMemo(() => {
    const fromEvidence = caseData.keyEvidence
      .filter((e) => e.location)
      .map((e) => `${e.label}: ${e.location!.address} (${e.location!.lat.toFixed(4)}, ${e.location!.lng.toFixed(4)})`);
    // Jedno miejsce to jedna pozycja, tak jak na mapie.
    const speakers = new Map<string, string[]>();
    for (const m of locationMentions) {
      const who = speakers.get(m.name) ?? [];
      if (!who.includes(suspectName(m.suspectId))) who.push(suspectName(m.suspectId));
      speakers.set(m.name, who);
    }
    const fromMentions = [...speakers].map(([name, who]) => `${name} — wspomniane przez: ${who.join(', ')}`);
    return [...fromEvidence, ...fromMentions];
  }, [caseData, locationMentions, suspectName]);

  const relations = useMemo(() => keyRelations(links, nodes), [links, nodes]);

  return (
    // Na ekranie nakładka z przewijaniem, przy druku zwykły blok (inaczej PDF miałby jedną stronę).
    <div className="fixed inset-0 z-[400] bg-white text-slate-900 overflow-y-auto print:static print:inset-auto print:z-auto print:overflow-visible print:h-auto">
      {/* Pasek narzędzi (ukryty przy druku) */}
      <div className="print:hidden sticky top-0 z-10 bg-slate-900 text-white px-6 py-3 flex items-center justify-between shadow-md">
        <p className="text-xs font-bold uppercase tracking-[0.12em]">Podgląd protokołu przesłuchania</p>
        <div className="flex items-center gap-2">
          <button
            onClick={() => window.print()}
            className="flex items-center gap-2 bg-brass-500 hover:bg-brass-400 text-slate-950 px-4 py-2 rounded-lg text-xs font-bold uppercase tracking-[0.12em] transition-all"
          >
            <Printer className="w-3.5 h-3.5" /> Drukuj / Zapisz jako PDF
          </button>
          <button
            onClick={onClose}
            className="flex items-center gap-2 bg-slate-700 hover:bg-slate-600 px-4 py-2 rounded-lg text-xs font-bold uppercase tracking-[0.12em] transition-all"
          >
            <X className="w-3.5 h-3.5" /> Zamknij
          </button>
        </div>
      </div>

      <div className="max-w-3xl mx-auto p-10 print:p-0">
        {/* Nagłówek sprawy */}
        <header className="border-b-2 border-slate-900 pb-4 mb-6">
          <p className="text-[10px] font-mono uppercase tracking-[0.12em] text-slate-500">
            Protokół przesłuchania — {caseData.caseCode}
          </p>
          <h1 className="text-2xl font-bold mt-1">{caseData.caseTitle}</h1>
          <p className="text-sm text-slate-600 mt-2">{caseData.synopsis}</p>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-1 mt-4 text-xs">
            <div>
              <dt className="font-bold uppercase tracking-[0.12em] text-slate-500">Data zdarzenia</dt>
              <dd>{caseData.crimeDate}</dd>
            </div>
            <div>
              <dt className="font-bold uppercase tracking-[0.12em] text-slate-500">Ofiara</dt>
              <dd>
                {caseData.victim.fullName} ({caseData.victim.role}), zgon: {caseData.victim.deathTime}
              </dd>
            </div>
            <div>
              <dt className="font-bold uppercase tracking-[0.12em] text-slate-500">Przesłuchani</dt>
              <dd>{caseData.suspects.map((s) => `${s.fullName} (${s.role})`).join('; ')}</dd>
            </div>
            <div>
              <dt className="font-bold uppercase tracking-[0.12em] text-slate-500">Liczba pytań</dt>
              <dd>{questionCount}</dd>
            </div>
          </dl>
        </header>

        {/* Transkrypt */}
        <section className="mb-8 break-inside-avoid-page">
          <h2 className="text-sm font-bold uppercase tracking-[0.12em] border-b border-slate-300 pb-1 mb-3">
            Transkrypt przesłuchania
          </h2>
          {transcript.length === 0 ? (
            <p className="text-xs text-slate-500 italic">Przesłuchanie jeszcze się nie rozpoczęło.</p>
          ) : (
            <ol className="space-y-2.5">
              {transcript.map((m, i) => (
                <li key={m.id} className="text-xs leading-relaxed break-inside-avoid">
                  <span className="font-bold uppercase tracking-[0.12em] text-[10px] text-slate-500 mr-1.5">
                    {i + 1}. {m.speakerName}:
                  </span>
                  {m.text}
                </li>
              ))}
            </ol>
          )}
        </section>

        {/* Ocena każdej przesłuchiwanej osoby. */}
        <section className="mb-8 break-inside-avoid-page">
          <h2 className="text-sm font-bold uppercase tracking-[0.12em] border-b border-slate-300 pb-1 mb-3">
            Ocena przesłuchiwanych
          </h2>
          <ul className="space-y-2.5">
            {assessments.map((a) => (
              <li key={a.suspectId} className="text-xs leading-relaxed">
                <span className="font-bold">{suspectName(a.suspectId)}</span> —{' '}
                {closingStatement(a, caseData, verdictReasoning)}
                <span className="block text-[11px] text-slate-600 mt-0.5">
                  {countLabel(a.questionsAsked, 'pytanie', 'pytania', 'pytań')},{' '}
                  {countLabel(a.answersGiven, 'odpowiedź', 'odpowiedzi', 'odpowiedzi')},{' '}
                  {countLabel(tally.perSuspect[a.suspectId] ?? 0, 'sprzeczność', 'sprzeczności', 'sprzeczności')}
                  {(tally.crossPerSuspect[a.suspectId] ?? 0) > 0 &&
                    `, ${countLabel(tally.crossPerSuspect[a.suspectId], 'rozbieżność', 'rozbieżności', 'rozbieżności')} z innymi świadkami`}
                  .
                  {a.unconfrontedEvidence.length > 0 &&
                    ` Nieprzedstawione dowody: ${a.unconfrontedEvidence.map((e) => e.label).join(', ')}.`}
                </span>
              </li>
            ))}
          </ul>
        </section>

        {/* Przywołane dowody z liczbą wszystkich. */}
        {(citedEvidence.length > 0 || coverage.planned.length > 0) && (
          <section className="mb-8 break-inside-avoid-page">
            <h2 className="text-sm font-bold uppercase tracking-[0.12em] border-b border-slate-300 pb-1 mb-3">
              Materiał dowodowy — przedstawiono {coverage.confronted.length} z {coverage.planned.length}
            </h2>
            <ul className="space-y-2">
              {citedEvidence.map((e) => (
                <li key={e.id} className="text-xs">
                  <span className="font-bold">
                    [{e.id}] {e.label}
                    {e.time && ` (godz. ${e.time})`}:
                  </span>{' '}
                  {e.description}
                </li>
              ))}
            </ul>
            {coverage.skipped.length > 0 && (
              <p className="text-xs text-slate-600 mt-2 leading-relaxed">
                <span className="font-bold">Nieprzedstawione w przesłuchaniu:</span>{' '}
                {coverage.skipped.map((id) => caseData.keyEvidence.find((e) => e.id === id)?.label ?? id).join(', ')}.
              </p>
            )}
          </section>
        )}

        {/* Wykryte sprzeczności */}
        {contradictionList.length > 0 && (
          <section className="mb-8 break-inside-avoid-page">
            <h2 className="text-sm font-bold uppercase tracking-[0.12em] border-b border-slate-300 pb-1 mb-3">
              Wykryte sprzeczności
            </h2>
            <ul className="space-y-2.5">
              {contradictionList.map((c) => (
                <li key={c.id} className="text-xs">
                  <span className="font-bold">{c.label}</span> — {c.suspectIds.map(suspectName).join(', ')}: {c.said}.{' '}
                  <span className="text-slate-600">{c.basis}</span>
                  {(c.more ?? []).length > 0 && (
                    <span className="text-slate-500"> Także: {(c.more ?? []).map((q) => `„${q}”`).join(', ')}.</span>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Miejsca i powiązania w formie tekstu */}
        {(places.length > 0 || relations.length > 0) && (
          <section className="mb-8 break-inside-avoid-page">
            <h2 className="text-sm font-bold uppercase tracking-[0.12em] border-b border-slate-300 pb-1 mb-3">
              Miejsca i powiązania
            </h2>
            {places.length > 0 && (
              <ul className="space-y-1 mb-3">
                {places.map((p, i) => (
                  <li key={i} className="text-xs">
                    {p}
                  </li>
                ))}
              </ul>
            )}
            {relations.length > 0 && (
              <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-slate-600 leading-relaxed">
                {relations.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            )}
          </section>
        )}

        {/* Werdykt */}
        <section className="break-before-page">
          <h2 className="text-sm font-bold uppercase tracking-[0.12em] border-b border-slate-300 pb-1 mb-3">Werdykt</h2>
          {!verdict ? (
            <p className="text-xs text-slate-500 italic">Przesłuchanie w toku — brak jeszcze werdyktu.</p>
          ) : verdictReasoning ? (
            <div className="space-y-4 text-xs">
              <p>
                <span className="font-bold uppercase tracking-[0.12em] text-[10px] text-slate-500">
                  {verdictReasoning.accusedId === null ? 'Sprawa nierozstrzygnięta' : 'Akt oskarżenia'}
                </span>
                <br />
                <span className="font-bold text-base">{verdictReasoning.accusedName}</span>
                {namesLegalArticle(verdictReasoning.charge)
                  ? ` — ${verdictReasoning.charge}`
                  : ` — ${CHARGE_UNSETTLED}`}
              </p>
              {verdictReasoning.chargeReview && (
                <p className="text-xs font-bold mb-1">[KWALIFIKACJA WYMAGA PRZEGLĄDU]</p>
              )}
              {verdictReasoning.chargeRationale && (
                <p className="text-slate-600 leading-relaxed">
                  <span className="font-bold">Kwalifikacja: </span>
                  {verdictReasoning.chargeRationale}
                </p>
              )}
              {verdictReasoning.relationAnalysis === 'unavailable' && (
                <p className="text-slate-600 leading-relaxed italic">
                  Nie ustalono faktów z akt sprawy — zeznań nie porównano z dowodami, więc protokół nie zawiera kłamstw
                  obalonych dowodami.
                </p>
              )}
              {/* Uzasadnienie i motyw. */}
              {verdictReasoning.justification && (
                <div>
                  <p className="font-bold uppercase tracking-[0.12em] text-[10px] text-slate-500 mb-1">Uzasadnienie</p>
                  {verdictReasoning.justificationBasis && verdictReasoning.justificationBasis.length > 0 ? (
                    <>
                      <p className="text-[10px] text-slate-500 mb-0.5">Podstawa wskazania — ustalenia z protokołu:</p>
                      <ul className="list-disc pl-5 space-y-0.5 mb-1.5">
                        {verdictReasoning.justificationBasis.map((b, i) => (
                          <li key={i} className="leading-relaxed">
                            {b}
                          </li>
                        ))}
                      </ul>
                      {verdictReasoning.justificationAssessment && (
                        <p className="leading-relaxed">
                          <span className="text-[10px] text-slate-500">Ocena prokuratora: </span>
                          {verdictReasoning.justificationAssessment}
                        </p>
                      )}
                    </>
                  ) : (
                    <p className="leading-relaxed whitespace-pre-wrap">{verdictReasoning.justification}</p>
                  )}
                </div>
              )}
              <div>
                <p className="font-bold uppercase tracking-[0.12em] text-[10px] text-slate-500 mb-1">
                  {verdictReasoning.motive && verdictReasoning.motiveSource === 'inferred'
                    ? 'Motyw — wniosek z materiału'
                    : 'Ustalony motyw'}
                </p>
                <p className={verdictReasoning.motive ? '' : 'italic text-slate-500'}>
                  {verdictReasoning.motive ?? 'Przesłuchanie nie ujawniło motywu.'}
                </p>
                {verdictReasoning.motive && verdictReasoning.motiveSource === 'inferred' && (
                  <p className="italic text-slate-500 mt-0.5">
                    Powód nie padł wprost w zeznaniach — to wniosek z zebranego materiału.
                  </p>
                )}
              </div>
              {(verdictReasoning.admissions ?? []).length > 0 && (
                <div>
                  <p className="font-bold uppercase tracking-[0.12em] text-[10px] text-slate-500 mb-1">
                    Przyznanie się
                  </p>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {(verdictReasoning.admissions ?? []).map((a, i) => (
                      <li key={i}>
                        {/* Przyznanie do czynu i do elementu są oznaczone inaczej. */}
                        <span className="font-bold">{suspectName(a.suspectId)}</span>
                        <span className="uppercase tracking-[0.12em] text-[9px] text-slate-600">
                          {' '}
                          ({a.scope === 'element' ? 'element czynu' : 'do czynu'})
                        </span>
                        {a.scope === 'element' && a.label ? ` — ${a.label}` : ''}: „{a.statement}”
                      </li>
                    ))}
                  </ul>
                  {/* Przyznanie potwierdzone dowodami. */}
                  {(verdictReasoning.corroborations ?? []).length > 0 && (
                    <>
                      <p className="text-[10px] text-slate-500 mt-1.5 mb-0.5">Przyznanie potwierdzają dowody:</p>
                      <ul className="list-disc pl-4 space-y-0.5">
                        {(verdictReasoning.corroborations ?? []).map((c, i) => (
                          <li key={i}>
                            „{c.said}” — {evidenceLabel(caseData, c.evidenceId)}: {c.basis}
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>
              )}
              {verdictReasoning.establishedFacts.length > 0 && (
                <div>
                  <p className="font-bold uppercase tracking-[0.12em] text-[10px] text-slate-500 mb-1">
                    Ustalone fakty
                  </p>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {verdictReasoning.establishedFacts.map((f, i) => (
                      <li key={i}>
                        {f.fact}
                        {f.sourceEvidenceIds.length > 0 &&
                          ` (źródło: ${f.sourceEvidenceIds.map((id) => evidenceLabel(caseData, id)).join(', ')})`}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {/* Kłamstwa każdej osoby, także zerowe. */}
              <div>
                <p className="font-bold uppercase tracking-[0.12em] text-[10px] text-slate-500 mb-1">
                  Wykryte kłamstwa
                </p>
                <ul className="list-disc pl-4 space-y-1">
                  {caseData.suspects.map((s) => {
                    const lies = verdictReasoning.detectedLies.filter((l) => l.suspectId === s.id);
                    return (
                      <li key={s.id}>
                        <span className="font-bold">{s.fullName}</span> —{' '}
                        {countLabel(lies.length, 'kłamstwo', 'kłamstwa', 'kłamstw')}
                        {lies.map((l, i) => (
                          <span key={i} className="block pl-2 text-slate-700">
                            „{l.statement}” — obala: {l.evidenceContradicting}
                            {l.relevance === 'charge'
                              ? ' (istotne dla zarzutu)'
                              : l.relevance === 'side'
                                ? ' (sprawa uboczna)'
                                : ''}
                            {l.source === 'engine'
                              ? ' [reguła silnika]'
                              : l.source === 'model'
                                ? ' [analiza, zweryfikowane]'
                                : ''}
                          </span>
                        ))}
                      </li>
                    );
                  })}
                </ul>
              </div>
              {verdictReasoning.logicalChain.length > 0 && (
                <div>
                  <p className="font-bold uppercase tracking-[0.12em] text-[10px] text-slate-500 mb-1">
                    Łańcuch rozumowania
                  </p>
                  <ol className="list-decimal pl-4 space-y-0.5">
                    {verdictReasoning.logicalChain.map((step, i) => (
                      <li key={i}>{step}</li>
                    ))}
                  </ol>
                </div>
              )}
              {verdictReasoning.legalBasis.length > 0 && (
                <p className="text-slate-600">Podstawa prawna: {verdictReasoning.legalBasis.join('; ')}</p>
              )}
            </div>
          ) : (
            <p className="text-xs leading-relaxed">{verdict}</p>
          )}
        </section>

        <footer className="mt-10 pt-4 border-t border-slate-300 text-[10px] text-slate-400 font-mono">
          Wygenerowano przez Wirtualny Prokurator • {new Date().toLocaleString('pl-PL')}
        </footer>
      </div>
    </div>
  );
}
