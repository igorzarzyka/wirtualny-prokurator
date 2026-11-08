import { Gavel, Loader2 } from 'lucide-react';
import type { AgentStep } from '../../agents/pipeline';
import type { CaseData, InterrogationPhase } from '../../types';
import { cn } from '../../lib/cn';

interface SessionHeaderProps {
  caseData: CaseData;
  currentPhase: InterrogationPhase;
  questionCount: number;
  isLLMThinking: boolean;
  agentStep: AgentStep | null;
  isDebug: boolean;
  onExportDiagnostics: () => void;
  onOpenReport: () => void;
}

export function SessionHeader({
  caseData,
  currentPhase,
  questionCount,
  isLLMThinking,
  agentStep,
  isDebug,
  onExportDiagnostics,
  onOpenReport,
}: SessionHeaderProps) {
  return (
    <header className="h-16 border-b border-slate-800 bg-slate-950/70 backdrop-blur-md flex items-center justify-between gap-6 px-6 z-50 shrink-0">
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-9 h-9 rounded-full border border-brass-500/40 bg-brass-500/10 flex items-center justify-center shrink-0">
          <Gavel className="w-4 h-4 text-brass-400" />
        </div>
        <div className="min-w-0">
          <h1 className="text-[17px] leading-tight font-medium text-slate-50 font-display">Wirtualny Prokurator</h1>
          <p className="text-[12px] text-slate-500 truncate">
            <span className="font-mono text-slate-400">{caseData.caseCode}</span> · {caseData.caseTitle}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-5 shrink-0">
        {/* Faza przesłuchania z paskiem postępu. */}
        {(() => {
          const phases: [InterrogationPhase, string][] = [
            ['pouczenie', 'Pouczenie'],
            ['swobodna_wypowiedz', 'Swobodna wypowiedź'],
            ['pytania_szczegolowe', 'Pytania szczegółowe'],
            ['konfrontacja', 'Konfrontacja'],
            ['doprecyzowanie', 'Doprecyzowanie'],
            ['werdykt', 'Werdykt'],
          ];
          const idx = Math.max(
            0,
            phases.findIndex(([p]) => p === currentPhase)
          );
          return (
            <div className="hidden md:flex flex-col items-end gap-1.5">
              <div className="flex items-baseline gap-2 text-[12px] leading-none">
                <span className="text-slate-500">
                  Faza {idx + 1} z {phases.length}
                </span>
                <span className="text-brass-200 font-medium">{phases[idx][1]}</span>
              </div>
              <div className="flex gap-1">
                {phases.map(([p], i) => (
                  <span
                    key={p}
                    className={cn(
                      'h-1 w-6 rounded-full',
                      i < idx ? 'bg-brass-500/50' : i === idx ? 'bg-brass-400' : 'bg-slate-800'
                    )}
                  />
                ))}
              </div>
            </div>
          );
        })()}
        <div className="hidden md:block w-px h-8 bg-slate-800" />
        <div className="hidden sm:flex flex-col items-end gap-1 text-[12px] leading-none min-w-[9.5rem]">
          <span className="text-slate-500">
            Pytania: <span className="text-slate-100 font-medium tabular-nums">{questionCount}</span>
          </span>
          {isLLMThinking ? (
            <span className="text-amber-300 flex items-center gap-1.5">
              <Loader2 className="w-3 h-3 animate-spin" />
              {agentStep === 'analyst'
                ? 'Analityk pracuje…'
                : agentStep === 'strategist'
                  ? 'Strateg planuje…'
                  : agentStep === 'questioner'
                    ? 'Formułowanie pytania…'
                    : agentStep === 'parser'
                      ? 'Parser wyodrębnia fakty…'
                      : 'Analiza…'}
            </span>
          ) : (
            <span className="text-slate-600">w gotowości</span>
          )}
        </div>
        {/* Tryb diagnostyczny (?debug=1): zapis faktów, rejestru, ustaleń i protokołu do pliku. */}
        {isDebug && (
          <button
            onClick={onExportDiagnostics}
            className="hover:bg-slate-800 text-slate-300 px-3 py-1.5 rounded-lg border border-slate-700 text-[12.5px] font-medium transition-all"
            title="Zapisz fakty, ustalenia i protokół do pliku (diagnostyka)"
          >
            Eksport faktów
          </button>
        )}
        <button
          onClick={onOpenReport}
          className="hover:bg-brass-500/10 text-brass-200 px-4 py-1.5 rounded-lg border border-brass-500/40 text-[12.5px] font-medium flex items-center gap-2 transition-all"
        >
          <Gavel className="w-3.5 h-3.5" /> Raport
        </button>
      </div>
    </header>
  );
}
