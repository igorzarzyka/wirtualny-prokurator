import { AnimatePresence, motion } from 'motion/react';
import { Gavel, Loader2, Printer } from 'lucide-react';
import { getSessionUsage } from '../../agents/pipeline';
import type { CaseData, VerdictReasoning } from '../../types';
import { VerdictSections } from './VerdictSections';

interface VerdictModalProps {
  open: boolean;
  verdict: string | null;
  verdictReasoning: VerdictReasoning | null;
  isGeneratingReasoning: boolean;
  caseData: CaseData;
  isDebug: boolean;
  onOpenReport: () => void;
  onPrint: () => void;
}

export function VerdictModal({
  open,
  verdict,
  verdictReasoning,
  isGeneratingReasoning,
  caseData,
  isDebug,
  onOpenReport,
  onPrint,
}: VerdictModalProps) {
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[200] bg-slate-950/95 backdrop-blur-xl flex items-center justify-center p-3 sm:p-6"
        >
          <motion.div
            initial={{ scale: 0.9, y: 20 }}
            animate={{ scale: 1, y: 0 }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="verdict-title"
            className="max-w-2xl w-full bg-slate-900 border border-blood-500/30 rounded-2xl overflow-hidden shadow-2xl shadow-black/30 max-h-[90vh] flex flex-col"
          >
            {/* Nagłówek zarzutu */}
            <div className="bg-blood-950/40 border-b border-blood-500/30 p-6 text-center shrink-0">
              <div className="border border-blood-500/40 bg-blood-500/10 w-14 h-14 rounded-full flex items-center justify-center mx-auto mb-4">
                <Gavel className="w-6 h-6 text-blood-300" />
              </div>
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.18em] text-blood-300/90 mb-2">
                {verdictReasoning && verdictReasoning.accusedId === null
                  ? 'Sprawa nierozstrzygnięta'
                  : 'Akt oskarżenia'}
              </p>
              <h2 id="verdict-title" className="text-[34px] leading-tight font-medium text-slate-50 font-display">
                {verdictReasoning?.accusedName || (isGeneratingReasoning ? 'Analiza w toku…' : 'Analiza niedostępna')}
              </h2>
              <p className="text-blood-200/90 text-[14px] mt-2">{verdictReasoning?.charge ?? ''}</p>
            </div>

            {/* Uzasadnienie werdyktu z faktami i kłamstwami. */}
            <div className="p-6 overflow-y-auto custom-scrollbar flex-1 min-h-0 space-y-5">
              {isGeneratingReasoning && (
                <div className="flex items-center gap-3 text-brass-400">
                  <Loader2 className="w-5 h-5 animate-spin" />
                  <span className="text-[13px]">Prokurator buduje ślad rozumowania…</span>
                </div>
              )}

              {verdictReasoning ? (
                // Te same sekcje co w pełnym raporcie.
                <VerdictSections reasoning={verdictReasoning} caseData={caseData} />
              ) : (
                !isGeneratingReasoning && (
                  <p className="text-[12.5px] text-slate-500 italic">
                    Ślad rozumowania niedostępny — pełny tekst werdyktu poniżej.
                  </p>
                )
              )}

              {/* Surowy tekst werdyktu, gdy brak uzasadnienia */}
              {!verdictReasoning && !isGeneratingReasoning && verdict && (
                <div className="border-t border-slate-800 pt-4 mt-4">
                  <p className="text-[12px] text-slate-500 mb-3">Uzasadnienie</p>
                  <ul className="space-y-2.5">
                    {(() => {
                      const text = verdict ?? '';
                      const afterColon = text.includes(':') ? text.split(':').slice(1).join(':') : text;
                      return afterColon
                        .split(/[;.]/)
                        .map((s) => s.trim())
                        .filter((s) => s.length > 10)
                        .slice(0, 8)
                        .map((bullet, i) => (
                          <li key={i} className="flex gap-2.5 text-sm text-slate-300 leading-relaxed">
                            <span className="text-blood-500 font-bold shrink-0">▸</span>
                            <span>{bullet.charAt(0).toUpperCase() + bullet.slice(1)}.</span>
                          </li>
                        ));
                    })()}
                  </ul>
                </div>
              )}
            </div>

            {/* Przyciski */}
            <div className="p-6 border-t border-slate-800 bg-slate-950/50 shrink-0">
              {isDebug && getSessionUsage().calls > 0 && (
                <p className="text-[12px] text-slate-500 text-center mb-3">
                  Zużycie LLM: {getSessionUsage().promptTokens.toLocaleString('pl-PL')} wej. /{' '}
                  {getSessionUsage().completionTokens.toLocaleString('pl-PL')} wyj. tok • {getSessionUsage().calls}{' '}
                  wywołań
                </p>
              )}
              <div className="flex gap-2">
                <button
                  onClick={onOpenReport}
                  className="flex-1 bg-blood-600 hover:bg-blood-500 text-slate-50 font-semibold py-3 rounded-xl text-[12.5px] transition-all"
                >
                  Pełny raport
                </button>
                <button
                  onClick={onPrint}
                  disabled={isGeneratingReasoning}
                  title="Eksportuj protokół przesłuchania do druku/PDF"
                  className="shrink-0 bg-slate-800 hover:bg-slate-700 disabled:opacity-30 disabled:cursor-not-allowed text-slate-50 font-semibold py-3 px-4 rounded-xl text-[12.5px] transition-all flex items-center gap-2"
                >
                  <Printer className="w-3.5 h-3.5" /> Protokół
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
