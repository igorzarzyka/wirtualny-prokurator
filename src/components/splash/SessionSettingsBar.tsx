import { Bot, MessageSquare, Play } from 'lucide-react';
import type { CaseData } from '../../types';
import { cn } from '../../lib/cn';
import type { InterrogationMode } from './CaseSelectionScreen';

interface SessionSettingsBarProps {
  interrogationMode: InterrogationMode;
  setInterrogationMode: (mode: InterrogationMode) => void;
  hasTestScenario: boolean;
  autoDelayMs: number;
  setAutoDelayMs: (ms: number) => void;
  selectedCase: CaseData | null;
  startSession: () => void;
}

export function SessionSettingsBar({
  interrogationMode,
  setInterrogationMode,
  hasTestScenario,
  autoDelayMs,
  setAutoDelayMs,
  selectedCase,
  startSession,
}: SessionSettingsBarProps) {
  return (
    <section
      aria-label="Ustawienia przesłuchania"
      className="p-4 bg-slate-950/30 flex flex-wrap items-center gap-3 shrink-0 border-t border-slate-800"
    >
      <div className="flex items-center gap-2 bg-slate-900/40 border border-slate-800 rounded-lg px-3 py-2">
        <span className="text-[12.5px] font-medium text-slate-400">Tryb</span>
        <div className="flex bg-slate-950/80 rounded-lg border border-slate-800 overflow-hidden">
          <button
            type="button"
            onClick={() => hasTestScenario && setInterrogationMode('auto')}
            disabled={!hasTestScenario}
            title={hasTestScenario ? undefined : 'Ta sprawa nie ma scenariusza testowego — dostępny tylko tryb ręczny'}
            className={cn(
              'px-3 py-1.5 text-[12.5px] font-medium transition-all flex items-center gap-1.5',
              !hasTestScenario
                ? 'opacity-30 cursor-not-allowed text-slate-500'
                : interrogationMode === 'auto'
                  ? 'bg-brass-500/15 text-brass-100'
                  : 'text-slate-400 hover:text-slate-200'
            )}
          >
            <Bot className="w-3.5 h-3.5" /> Auto
          </button>
          <button
            type="button"
            onClick={() => setInterrogationMode('manual')}
            className={cn(
              'px-3 py-1.5 text-[12.5px] font-medium transition-all flex items-center gap-1.5',
              interrogationMode === 'manual' ? 'bg-brass-500/15 text-brass-100' : 'text-slate-400 hover:text-slate-200'
            )}
          >
            <MessageSquare className="w-3.5 h-3.5" /> Ręczny
          </button>
        </div>
      </div>
      {interrogationMode === 'auto' && (
        <div className="flex items-center gap-2 bg-slate-900/40 border border-slate-800 rounded-lg px-3 py-2">
          <span className="text-[12.5px] font-medium text-slate-400">Prędkość</span>
          <input
            type="range"
            min={500}
            max={5000}
            step={500}
            value={autoDelayMs}
            onChange={(e) => setAutoDelayMs(Number(e.target.value))}
            className="w-32 accent-brass-500"
          />
          <span className="text-[12px] font-mono text-slate-300 tabular-nums">{(autoDelayMs / 1000).toFixed(1)} s</span>
        </div>
      )}
      <div className="hidden md:block w-px h-8 bg-slate-800 shrink-0" />
      <div className="ml-auto flex items-center gap-3">
        {!selectedCase && <span className="text-[12.5px] text-slate-500">← wybierz sprawę</span>}
        <button
          onClick={startSession}
          disabled={!selectedCase}
          className={cn(
            'text-[14px] font-semibold py-3 px-6 rounded-xl transition-all flex items-center justify-center gap-2 shrink-0',
            selectedCase
              ? 'bg-brass-500 hover:bg-brass-400 text-slate-950 shadow-lg shadow-black/30'
              : 'bg-slate-800 text-slate-600 cursor-not-allowed'
          )}
        >
          <Play className="w-4 h-4 fill-current" /> Rozpocznij przesłuchanie
        </button>
      </div>
    </section>
  );
}
