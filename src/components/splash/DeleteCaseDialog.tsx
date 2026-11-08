import { AnimatePresence, motion } from 'motion/react';
import { Trash2 } from 'lucide-react';

interface DeleteCaseDialogProps {
  confirmDeleteId: string | null;
  setConfirmDeleteId: (caseId: string | null) => void;
  deleteCustomCase: (caseId: string) => void;
}

export function DeleteCaseDialog({ confirmDeleteId, setConfirmDeleteId, deleteCustomCase }: DeleteCaseDialogProps) {
  return (
    <AnimatePresence>
      {confirmDeleteId && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[250] bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-6"
          onClick={() => setConfirmDeleteId(null)}
        >
          <motion.div
            initial={{ scale: 0.9, y: 10 }}
            animate={{ scale: 1, y: 0 }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-case-title"
            className="pulse-danger max-w-sm w-full bg-slate-900 border border-blood-500/30 rounded-2xl p-6 text-center shadow-2xl shadow-black/30"
          >
            <div className="bg-blood-500/20 w-12 h-12 rounded-full flex items-center justify-center mx-auto mb-4">
              <Trash2 className="w-5 h-5 text-blood-400" />
            </div>
            <h2 id="delete-case-title" className="text-[19px] text-slate-50 font-medium font-display mb-2">
              Usunąć własną wersję sprawy?
            </h2>
            <p className="text-slate-400 text-[13px] leading-relaxed mb-6">
              Wbudowana wersja zostanie przywrócona, jeśli istnieje. Tej operacji nie można cofnąć.
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => setConfirmDeleteId(null)}
                className="flex-1 px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-50 rounded-xl text-[12.5px] font-semibold transition-all"
              >
                Anuluj
              </button>
              <button
                onClick={() => {
                  deleteCustomCase(confirmDeleteId);
                  setConfirmDeleteId(null);
                }}
                className="flex-1 px-4 py-2.5 bg-blood-500/20 hover:bg-blood-500/30 text-blood-300 border border-blood-500/30 rounded-xl text-[12.5px] font-semibold transition-all"
              >
                Usuń
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
