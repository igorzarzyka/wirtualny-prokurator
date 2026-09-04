import { useMemo } from 'react';
import { Printer, X } from 'lucide-react';
import { getCrossWitnessCache } from '../../agents/pipeline';
import type { CaseData, Message, TestimonyLink, TestimonyNode, VerdictReasoning } from '../../types';
import type { LocationMention } from '../../App';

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

/** Pełnoekranowy, jasny widok do druku/PDF — appka nie ma trybu jasnego nigdzie indziej,
 *  więc to jedyny komponent pisany od zera w jasnej palecie (druk ciemnego UI marnowałby
 *  tusz i wyglądałby źle). Dane pochodzą wyłącznie z tego, co App.tsx już trzyma w stanie —
 *  zero nowej logiki domenowej, tylko nowa prezentacja tego, co już zebrane.
 *
 *  Świadomie NIE renderujemy tu grafu Cytoscape ani mapy Leaflet: canvas grafu i asynchronicznie
 *  ładowane kafle mapy są notorycznie niestabilne w silnikach druku przeglądarek — miejsca i
 *  powiązania pokazujemy więc jako zwykły tekst. */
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
  const suspectName = (id: string) => caseData.suspects.find((s) => s.id === id)?.fullName ?? id;

  const transcript = useMemo(
    () =>
      messages
        .filter((m) => !m.isAdmonition)
        .map((m) => ({
          ...m,
          speakerName: m.sender === 'prosecutor' ? 'Prokurator' : suspectName(m.suspectId),
        })),
    [messages, caseData]
  );

  const citedEvidence = useMemo(() => {
    const citedIds = new Set(messages.filter((m) => m.citedEvidenceId).map((m) => m.citedEvidenceId!));
    return caseData.keyEvidence.filter((e) => citedIds.has(e.id));
  }, [messages, caseData]);

  const contradictions = getCrossWitnessCache();
  const contradictionNodes = useMemo(() => nodes.filter((n) => n.status === 'contradiction'), [nodes]);

  const places = useMemo(() => {
    const fromEvidence = caseData.keyEvidence
      .filter((e) => e.location)
      .map((e) => `${e.label}: ${e.location!.address} (${e.location!.lat.toFixed(4)}, ${e.location!.lng.toFixed(4)})`);
    const fromMentions = locationMentions.map((m) => `${m.name} — wspomniane przez ${suspectName(m.suspectId)}`);
    return [...fromEvidence, ...fromMentions];
  }, [caseData, locationMentions]);

  const relations = useMemo(
    () =>
      links
        .map((l) => {
          const from = nodes.find((n) => n.id === l.source)?.label ?? l.source;
          const to = nodes.find((n) => n.id === l.target)?.label ?? l.target;
          return `${from} → ${to}`;
        })
        .slice(0, 60),
    [links, nodes]
  );

  return (
    <div className="fixed inset-0 z-[400] bg-white text-slate-900 overflow-y-auto">
      {/* Pasek narzędzi — ukryty przy druku via print:hidden */}
      <div className="print:hidden sticky top-0 z-10 bg-slate-900 text-white px-6 py-3 flex items-center justify-between shadow-md">
        <p className="text-xs font-bold uppercase tracking-widest">Podgląd protokołu przesłuchania</p>
        <div className="flex items-center gap-2">
          <button
            onClick={() => window.print()}
            className="flex items-center gap-2 bg-cyan-600 hover:bg-cyan-500 px-4 py-2 rounded-lg text-xs font-bold uppercase tracking-widest transition-all"
          >
            <Printer className="w-3.5 h-3.5" /> Drukuj / Zapisz jako PDF
          </button>
          <button
            onClick={onClose}
            className="flex items-center gap-2 bg-slate-700 hover:bg-slate-600 px-4 py-2 rounded-lg text-xs font-bold uppercase tracking-widest transition-all"
          >
            <X className="w-3.5 h-3.5" /> Zamknij
          </button>
        </div>
      </div>

      <div className="max-w-3xl mx-auto p-10 print:p-0">
        {/* Nagłówek sprawy */}
        <header className="border-b-2 border-slate-900 pb-4 mb-6">
          <p className="text-[10px] font-mono uppercase tracking-widest text-slate-500">
            Protokół przesłuchania — {caseData.caseCode}
          </p>
          <h1 className="text-2xl font-bold mt-1">{caseData.caseTitle}</h1>
          <p className="text-sm text-slate-600 mt-2">{caseData.synopsis}</p>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-1 mt-4 text-xs">
            <div>
              <dt className="font-bold uppercase tracking-widest text-slate-500">Data zdarzenia</dt>
              <dd>{caseData.crimeDate}</dd>
            </div>
            <div>
              <dt className="font-bold uppercase tracking-widest text-slate-500">Ofiara</dt>
              <dd>
                {caseData.victim.fullName} ({caseData.victim.role}), zgon: {caseData.victim.deathTime}
              </dd>
            </div>
            <div>
              <dt className="font-bold uppercase tracking-widest text-slate-500">Podejrzani</dt>
              <dd>{caseData.suspects.map((s) => `${s.fullName} (${s.role})`).join('; ')}</dd>
            </div>
            <div>
              <dt className="font-bold uppercase tracking-widest text-slate-500">Liczba pytań</dt>
              <dd>{questionCount}</dd>
            </div>
          </dl>
        </header>

        {/* Transkrypt */}
        <section className="mb-8 break-inside-avoid-page">
          <h2 className="text-sm font-bold uppercase tracking-widest border-b border-slate-300 pb-1 mb-3">
            Transkrypt przesłuchania
          </h2>
          {transcript.length === 0 ? (
            <p className="text-xs text-slate-500 italic">Przesłuchanie jeszcze się nie rozpoczęło.</p>
          ) : (
            <ol className="space-y-2.5">
              {transcript.map((m, i) => (
                <li key={m.id} className="text-xs leading-relaxed break-inside-avoid">
                  <span className="font-bold uppercase tracking-widest text-[10px] text-slate-500 mr-1.5">
                    {i + 1}. {m.speakerName}:
                  </span>
                  {m.text}
                </li>
              ))}
            </ol>
          )}
        </section>

        {/* Przywołane dowody */}
        {citedEvidence.length > 0 && (
          <section className="mb-8 break-inside-avoid-page">
            <h2 className="text-sm font-bold uppercase tracking-widest border-b border-slate-300 pb-1 mb-3">
              Przywołane dowody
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
          </section>
        )}

        {/* Wykryte sprzeczności */}
        {(contradictions.length > 0 || contradictionNodes.length > 0) && (
          <section className="mb-8 break-inside-avoid-page">
            <h2 className="text-sm font-bold uppercase tracking-widest border-b border-slate-300 pb-1 mb-3">
              Wykryte sprzeczności
            </h2>
            <ul className="space-y-2.5">
              {contradictions.map((c) => (
                <li key={c.id} className="text-xs">
                  <span className="font-bold">{c.topic}</span> — {suspectName(c.statementA.suspectId)}: „
                  {c.statementA.text}” vs. {suspectName(c.statementB.suspectId)}: „{c.statementB.text}”.{' '}
                  <span className="italic text-slate-600">{c.reasoning}</span>
                </li>
              ))}
              {contradictions.length === 0 &&
                contradictionNodes.map((n) => (
                  <li key={n.id} className="text-xs">
                    {n.label}
                  </li>
                ))}
            </ul>
          </section>
        )}

        {/* Miejsca i powiązania — tekstowo zamiast mapy/grafu (patrz komentarz nad komponentem) */}
        {(places.length > 0 || relations.length > 0) && (
          <section className="mb-8 break-inside-avoid-page">
            <h2 className="text-sm font-bold uppercase tracking-widest border-b border-slate-300 pb-1 mb-3">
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
              <p className="text-[11px] text-slate-600 leading-relaxed">{relations.join('; ')}</p>
            )}
          </section>
        )}

        {/* Werdykt */}
        <section className="break-before-page">
          <h2 className="text-sm font-bold uppercase tracking-widest border-b border-slate-300 pb-1 mb-3">
            Werdykt
          </h2>
          {!verdict ? (
            <p className="text-xs text-slate-500 italic">Przesłuchanie w toku — brak jeszcze werdyktu.</p>
          ) : verdictReasoning ? (
            <div className="space-y-4 text-xs">
              <p>
                <span className="font-bold uppercase tracking-widest text-[10px] text-slate-500">
                  {verdictReasoning.accusedId === null ? 'Sprawa nierozstrzygnięta' : 'Akt oskarżenia'}
                </span>
                <br />
                <span className="font-bold text-base">{verdictReasoning.accusedName}</span> — {verdictReasoning.charge}
              </p>
              {verdictReasoning.establishedFacts.length > 0 && (
                <div>
                  <p className="font-bold uppercase tracking-widest text-[10px] text-slate-500 mb-1">
                    Ustalone fakty
                  </p>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {verdictReasoning.establishedFacts.map((f, i) => (
                      <li key={i}>{f.fact}</li>
                    ))}
                  </ul>
                </div>
              )}
              {verdictReasoning.detectedLies.length > 0 && (
                <div>
                  <p className="font-bold uppercase tracking-widest text-[10px] text-slate-500 mb-1">
                    Wykryte kłamstwa
                  </p>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {verdictReasoning.detectedLies.map((l, i) => (
                      <li key={i}>
                        Twierdzi: „{l.statement}” — obala: {l.evidenceContradicting}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {verdictReasoning.logicalChain.length > 0 && (
                <div>
                  <p className="font-bold uppercase tracking-widest text-[10px] text-slate-500 mb-1">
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
