import { FileText, User } from 'lucide-react';
import type { CaseData } from '../../types';
import { cn } from '../../lib/cn';
import { suspectDotBg, suspectTextColor } from '../../lib/suspectStyles';

interface CasePreviewProps {
  selectedCase: CaseData;
}

export function CasePreview({ selectedCase }: CasePreviewProps) {
  return (
    <section aria-label="Podgląd sprawy" className="flex-1 min-h-0 flex flex-col overflow-hidden">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-0 border-b border-slate-800 min-h-0">
        <div className="p-4 border-b md:border-b-0 md:border-r border-slate-800 overflow-y-auto custom-scrollbar max-h-[220px]">
          <div className="flex items-center gap-2 mb-2">
            <FileText className="w-3.5 h-3.5 text-slate-500" />
            <h2 className="text-[12.5px] font-medium text-slate-400">Opis zdarzenia</h2>
          </div>
          <p className="text-[13px] text-slate-300 leading-relaxed">{selectedCase.synopsis}</p>
        </div>
        <div className="p-4 overflow-y-auto custom-scrollbar max-h-[220px]">
          <div className="flex items-center gap-2 mb-2">
            <User className="w-3.5 h-3.5 text-slate-500" />
            <h2 className="text-[12.5px] font-medium text-slate-400">
              Osoby do przesłuchania ({selectedCase.suspects.length})
            </h2>
          </div>
          <div className="space-y-2">
            {selectedCase.suspects.map((s) => {
              const dotColor = suspectDotBg(s.color);
              const textColor = suspectTextColor(s.color);
              return (
                <div key={s.id} className="bg-slate-950/60 border border-slate-800 rounded-lg p-2.5">
                  <div className="flex items-center gap-2">
                    <div className={cn('w-2 h-2 rounded-full shrink-0', dotColor)} />
                    <span className={cn('text-[11.5px] font-mono', textColor)}>{s.id}</span>
                    <span className="text-[13px] font-medium text-slate-100">{s.fullName}</span>
                    <span className="text-[12px] text-slate-500 ml-auto truncate">{s.role}</span>
                  </div>
                  <p className="text-[12px] text-slate-400 mt-1.5 leading-snug line-clamp-2">{s.publicProfile}</p>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
