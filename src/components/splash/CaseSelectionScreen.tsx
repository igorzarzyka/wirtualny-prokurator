import { AnimatePresence, motion } from 'motion/react';
import { AlertCircle, FileText, Gavel, Plus } from 'lucide-react';
import type { CaseData } from '../../types';
import { CaseEditor } from '../editor/CaseEditor';
import { CaseCard } from './CaseCard';
import { CasePreview } from './CasePreview';
import { DeleteCaseDialog } from './DeleteCaseDialog';
import { SessionSettingsBar } from './SessionSettingsBar';

export interface CaseEditorState {
  open: boolean;
  initial: CaseData | null;
}

export type InterrogationMode = 'auto' | 'manual';

interface CaseSelectionScreenProps {
  allCases: CaseData[];
  selectedCase: CaseData | null;
  setSelectedCase: (caseData: CaseData) => void;
  expandedSplashCase: string | null;
  setExpandedSplashCase: (caseId: string | null) => void;
  isCustomCase: (caseId: string) => boolean;
  storageNotice: string | null;
  setStorageNotice: (notice: string | null) => void;
  editorState: CaseEditorState;
  setEditorState: (state: CaseEditorState) => void;
  saveCustomCase: (caseData: CaseData) => void;
  confirmDeleteId: string | null;
  setConfirmDeleteId: (caseId: string | null) => void;
  deleteCustomCase: (caseId: string) => void;
  interrogationMode: InterrogationMode;
  setInterrogationMode: (mode: InterrogationMode) => void;
  hasTestScenario: boolean;
  autoDelayMs: number;
  setAutoDelayMs: (ms: number) => void;
  startSession: () => void;
}

export function CaseSelectionScreen({
  allCases,
  selectedCase,
  setSelectedCase,
  expandedSplashCase,
  setExpandedSplashCase,
  isCustomCase,
  storageNotice,
  setStorageNotice,
  editorState,
  setEditorState,
  saveCustomCase,
  confirmDeleteId,
  setConfirmDeleteId,
  deleteCustomCase,
  interrogationMode,
  setInterrogationMode,
  hasTestScenario,
  autoDelayMs,
  setAutoDelayMs,
  startSession,
}: CaseSelectionScreenProps) {
  return (
    <main className="print:hidden min-h-screen lg:h-screen lg:overflow-hidden app-bg flex items-center justify-center p-4">
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="max-w-7xl w-full max-h-full"
      >
        <div className="bg-slate-900/60 border border-slate-800 rounded-2xl overflow-hidden flex flex-col lg:max-h-[96vh] shadow-2xl shadow-black/40">
          <header className="px-6 py-5 border-b border-slate-800 flex items-center gap-4 shrink-0">
            <div className="w-11 h-11 rounded-full border border-brass-500/40 bg-brass-500/10 flex items-center justify-center shrink-0">
              <Gavel className="w-5 h-5 text-brass-400" />
            </div>
            <div className="flex-1">
              <p className="text-[10px] font-semibold text-brass-400/80 uppercase tracking-[0.18em]">
                Wirtualny Prokurator
              </p>
              <h1 className="text-[26px] leading-tight font-medium text-slate-50 font-display">
                Wybierz sprawę do przesłuchania
              </h1>
            </div>
          </header>

          {/* Błąd pamięci przeglądarki albo uwagi z migracji. */}
          {storageNotice && (
            <div className="mx-4 mt-4 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 shrink-0">
              <AlertCircle className="w-3.5 h-3.5 text-amber-400 mt-0.5 shrink-0" />
              <p className="text-[12px] leading-snug text-amber-100 flex-1">{storageNotice}</p>
              <button
                type="button"
                onClick={() => setStorageNotice(null)}
                className="text-[11.5px] font-semibold text-amber-400 hover:text-amber-200"
              >
                Zamknij
              </button>
            </div>
          )}

          {/* Lista spraw przewija się we własnym obszarze. */}
          <section
            aria-labelledby="case-list-heading"
            className="px-6 py-4 border-b border-slate-800 min-h-0 flex flex-col"
          >
            <div className="flex flex-wrap items-center gap-2 mb-3 shrink-0">
              <FileText className="w-3.5 h-3.5 text-slate-500" />
              <h2 id="case-list-heading" className="text-[12.5px] font-medium text-slate-400">
                Dostępne sprawy ({allCases.length})
              </h2>
              <button
                type="button"
                onClick={() => setEditorState({ open: true, initial: null })}
                className="ml-auto flex items-center gap-1.5 px-3 py-1.5 hover:bg-brass-500/10 border border-brass-500/40 rounded-lg text-[12px] font-medium text-brass-300 transition-all"
              >
                <Plus className="w-3.5 h-3.5" /> Dodaj własną sprawę
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 min-h-0 max-h-[46vh] overflow-y-auto custom-scrollbar pr-1">
              {allCases.map((c) => (
                <CaseCard
                  key={c.id}
                  caseItem={c}
                  selectedCase={selectedCase}
                  expandedSplashCase={expandedSplashCase}
                  isCustomCase={isCustomCase}
                  setSelectedCase={setSelectedCase}
                  setExpandedSplashCase={setExpandedSplashCase}
                  setEditorState={setEditorState}
                  setConfirmDeleteId={setConfirmDeleteId}
                />
              ))}
            </div>
          </section>

          {selectedCase && <CasePreview selectedCase={selectedCase} />}

          <SessionSettingsBar
            interrogationMode={interrogationMode}
            setInterrogationMode={setInterrogationMode}
            hasTestScenario={hasTestScenario}
            autoDelayMs={autoDelayMs}
            setAutoDelayMs={setAutoDelayMs}
            selectedCase={selectedCase}
            startSession={startSession}
          />
        </div>
      </motion.div>

      {/* Edytor spraw (JSON) */}
      <AnimatePresence>
        {editorState.open && (
          <CaseEditor
            initialCase={editorState.initial}
            // Zajęte kody spraw, żeby edytor nie zaproponował powtórzonego.
            existingCodes={allCases.filter((c) => c.id !== editorState.initial?.id).map((c) => c.caseCode)}
            onSave={saveCustomCase}
            onClose={() => setEditorState({ open: false, initial: null })}
          />
        )}
      </AnimatePresence>

      <DeleteCaseDialog
        confirmDeleteId={confirmDeleteId}
        setConfirmDeleteId={setConfirmDeleteId}
        deleteCustomCase={deleteCustomCase}
      />
    </main>
  );
}
