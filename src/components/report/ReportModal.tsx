import { AnimatePresence, motion } from 'motion/react';
import { Gavel, Printer, User } from 'lucide-react';
import { getSessionUsage } from '../../agents/pipeline';
import type { CaseData, VerdictReasoning } from '../../types';
import { CHARGE_UNSETTLED, namesLegalArticle } from '../../lib/chargeText';
import type { ChronologyRow } from '../../lib/chronology';
import { cn } from '../../lib/cn';
import type { EvidenceCoverage } from '../../lib/evidenceCoverage';
import { pluralize } from '../../lib/plural';
import {
  closingStatement,
  type CaseContradiction,
  type ContradictionTally,
  type SuspectAssessment,
} from '../../lib/suspectAssessment';
import { VerdictSections } from './VerdictSections';
import { ChronologySection } from './ChronologySection';
import { ContradictionsSection } from './ContradictionsSection';
import { EvidenceCoverageSection } from './EvidenceCoverageSection';
import { SuspectStatusCard } from './SuspectStatusCard';

interface ReportModalProps {
  open: boolean;
  caseData: CaseData;
  verdict: string | null;
  verdictReasoning: VerdictReasoning | null;
  questionCount: number;
  coverage: EvidenceCoverage;
  tally: ContradictionTally;
  assessments: SuspectAssessment[];
  contradictionList: CaseContradiction[];
  chronology: ChronologyRow[];
  suspectName: (suspectId: string) => string;
  isDebug: boolean;
  onPrint: () => void;
  onReset: () => void;
  onBack: () => void;
}

export function ReportModal({
  open,
  caseData,
  verdict,
  verdictReasoning,
  questionCount,
  coverage,
  tally,
  assessments,
  contradictionList,
  chronology,
  suspectName,
  isDebug,
  onPrint,
  onReset,
  onBack,
}: ReportModalProps) {
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[100] bg-slate-950/90 backdrop-blur-xl flex items-center justify-center p-3 sm:p-6"
        >
          <motion.div
            initial={{ scale: 0.9, y: 20 }}
            animate={{ scale: 1, y: 0 }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="report-title"
            className="max-w-7xl w-full bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-2xl flex flex-col max-h-[90vh]"
          >
            <div className="p-6 border-b border-slate-800 bg-blood-950/30 flex flex-wrap items-center justify-between gap-4 shrink-0">
              <div className="flex items-center gap-4">
                <div className="border border-blood-500/40 bg-blood-500/10 p-3 rounded-full">
                  <Gavel className="w-5 h-5 text-blood-300" />
                </div>
                <div>
                  <p className="text-[10.5px] font-semibold uppercase tracking-[0.18em] text-blood-300/90 mb-0.5">
                    {verdictReasoning && verdictReasoning.accusedId === null
                      ? 'Sprawa nierozstrzygnięta'
                      : 'Akt oskarżenia'}{' '}
                    • {caseData.caseCode}
                  </p>
                  <h2 id="report-title" className="text-[28px] leading-tight font-medium text-slate-50 font-display">
                    {verdictReasoning?.accusedName || 'Raport końcowy'}
                    {/* Kwalifikacja z werdyktu — bez oskarżenia nie ma zarzutu w nagłówku. */}
                    {verdictReasoning?.charge && (
                      <span className="text-blood-300 text-[19px]">
                        {/* Komunikat stanu nie udaje nazwy przepisu. */}
                        {namesLegalArticle(verdictReasoning.charge)
                          ? ` — ${verdictReasoning.charge}`
                          : ` — ${CHARGE_UNSETTLED}`}
                      </span>
                    )}
                  </h2>
                </div>
              </div>
              {/* Statystyki sesji */}
              <div className="text-right text-[12.5px] text-slate-400 space-y-1">
                <div>
                  <span className="text-brass-300 font-display font-medium text-[24px] leading-none">
                    {questionCount}
                  </span>{' '}
                  {pluralize(questionCount, 'pytanie', 'pytania', 'pytań')}
                </div>
                <div>
                  {/* Liczba przedstawionych dowodów razem z liczbą wszystkich. */}
                  <span className={cn('font-bold', coverage.skipped.length > 0 ? 'text-amber-400' : 'text-blood-400')}>
                    {coverage.confronted.length}/{coverage.planned.length}
                  </span>{' '}
                  {pluralize(coverage.planned.length, 'dowód', 'dowody', 'dowodów')} •{' '}
                  <span className="text-blood-400 font-bold">{tally.total}</span>{' '}
                  {pluralize(tally.total, 'sprzeczność', 'sprzeczności', 'sprzeczności')}
                  {tally.crossTotal > 0 && (
                    <>
                      {' '}
                      • <span className="text-amber-400 font-bold">{tally.crossTotal}</span>{' '}
                      {pluralize(tally.crossTotal, 'rozbieżność', 'rozbieżności', 'rozbieżności')} między świadkami
                    </>
                  )}
                </div>
              </div>
            </div>

            {verdict && (
              <div className="px-6 py-3 bg-blood-950/30 border-b border-blood-500/20 shrink-0">
                <p className="text-blood-300 font-bold text-sm text-center">{verdict}</p>
              </div>
            )}

            <div className="flex-1 overflow-y-auto lg:overflow-hidden grid grid-cols-1 lg:grid-cols-12 min-h-0">
              {/* Karty podejrzanych */}
              <div className="lg:col-span-6 border-b lg:border-b-0 lg:border-r border-slate-800 bg-slate-950/20 lg:overflow-y-auto custom-scrollbar p-6">
                <h3 className="text-[19px] font-medium font-display text-slate-100 flex items-center gap-2 mb-4">
                  <User className="w-4 h-4 text-brass-400" /> Przesłuchani — status
                </h3>
                {/* Każda karta liczona z materiału tej osoby. */}
                <div className="space-y-3">
                  {assessments.map((a) => {
                    return (
                      <SuspectStatusCard
                        key={a.suspectId}
                        assessment={a}
                        caseData={caseData}
                        tally={tally}
                        suspectName={suspectName}
                      />
                    );
                  })}
                </div>
              </div>

              {/* Prawy panel — dowody konfrontacji */}
              <div className="lg:col-span-6 flex flex-col min-h-0">
                <div className="flex-1 overflow-y-auto p-6 space-y-8 custom-scrollbar">
                  {/* Te same sekcje co w oknie werdyktu. */}
                  {verdictReasoning && <VerdictSections reasoning={verdictReasoning} caseData={caseData} />}

                  <EvidenceCoverageSection coverage={coverage} caseData={caseData} />

                  <ContradictionsSection contradictionList={contradictionList} suspectName={suspectName} />

                  {/* Zdania zamykające, odmienione według płci. */}
                  <div className="space-y-3">
                    <h3 className="text-[19px] font-medium font-display text-slate-100 flex items-center gap-2">
                      <User className="w-4 h-4 text-slate-400" /> Wnioski wobec przesłuchiwanych
                    </h3>
                    {assessments.map((a) => (
                      <p key={a.suspectId} className="text-[12.5px] text-slate-300 leading-snug">
                        {closingStatement(a, caseData, verdictReasoning)}
                      </p>
                    ))}
                  </div>

                  <ChronologySection chronology={chronology} suspectName={suspectName} />
                </div>
              </div>
            </div>

            <div className="p-6 bg-slate-950/80 border-t border-slate-800 flex flex-wrap justify-end gap-3 shrink-0">
              {isDebug && getSessionUsage().calls > 0 && (
                <p className="mr-auto self-center text-[12px] text-slate-600">
                  Diagnostyka: {getSessionUsage().promptTokens.toLocaleString('pl-PL')} wej. /{' '}
                  {getSessionUsage().completionTokens.toLocaleString('pl-PL')} wyj. tok • {getSessionUsage().calls}{' '}
                  wywołań
                </p>
              )}
              <button
                onClick={onPrint}
                title="Eksportuj protokół przesłuchania do druku/PDF"
                className="px-6 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-50 rounded-xl text-[13px] font-medium transition-all flex items-center gap-2"
              >
                <Printer className="w-3.5 h-3.5" /> Protokół
              </button>
              <button
                onClick={onReset}
                className="px-6 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-50 rounded-xl text-[13px] font-medium transition-all"
              >
                Nowe śledztwo
              </button>
              <button
                onClick={onBack}
                className="px-6 py-2.5 bg-brass-600 hover:bg-brass-500 text-slate-950 rounded-xl text-[13px] font-medium transition-all"
              >
                Wróć do przesłuchania
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
