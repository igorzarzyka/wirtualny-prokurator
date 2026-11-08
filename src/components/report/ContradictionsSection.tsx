import { AlertCircle } from 'lucide-react';
import type { CaseContradiction } from '../../lib/suspectAssessment';

interface ContradictionsSectionProps {
  contradictionList: CaseContradiction[];
  suspectName: (suspectId: string) => string;
}

export function ContradictionsSection({ contradictionList, suspectName }: ContradictionsSectionProps) {
  return (
    <div className="space-y-4">
      <h3 className="text-[19px] font-medium font-display text-slate-100 flex items-center gap-2">
        <AlertCircle className="w-4 h-4 text-blood-400" /> Wykryte sprzeczności
      </h3>
      <div className="space-y-3">
        {/* Wszystkie ustalone sprzeczności, nie tylko oskarżonego. */}
        {contradictionList.length === 0 ? (
          <div className="p-6 border border-dashed border-slate-800 rounded-xl text-center">
            <p className="text-slate-500 text-[12px]">Brak wykrytych sprzeczności</p>
          </div>
        ) : (
          contradictionList.map((c) => (
            <div key={c.id} className="p-4 bg-blood-500/10 border border-blood-500/20 rounded-xl">
              <p className="text-blood-400 font-semibold text-[12px] mb-1">
                {c.label} — {c.suspectIds.map(suspectName).join(', ')}
              </p>
              <p className="text-slate-300 text-xs italic">{c.said}</p>
              <p className="text-slate-400 text-xs">{c.basis}</p>
              {(c.more ?? []).length > 0 && (
                <p className="text-slate-500 text-xs">Także: {(c.more ?? []).map((q) => `„${q}"`).join(', ')}</p>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
