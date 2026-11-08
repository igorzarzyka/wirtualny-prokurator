import { FileText } from 'lucide-react';
import type { CaseData } from '../../types';
import { cn } from '../../lib/cn';
import type { EvidenceCoverage } from '../../lib/evidenceCoverage';

interface EvidenceCoverageSectionProps {
  coverage: EvidenceCoverage;
  caseData: CaseData;
}

export function EvidenceCoverageSection({ coverage, caseData }: EvidenceCoverageSectionProps) {
  return (
    <div className="space-y-3">
      <h3 className="text-[19px] font-medium font-display text-slate-100 flex items-center gap-2">
        <FileText className="w-4 h-4 text-amber-400" /> Dowody konfrontacji
        <span className="ml-auto font-sans text-[12.5px] text-slate-400">
          przedstawiono {coverage.confronted.length} z {coverage.planned.length}
        </span>
      </h3>
      {coverage.planned.length === 0 && (
        <div className="p-6 border border-dashed border-slate-800 rounded-xl text-center">
          <p className="text-slate-500 text-[12px]">Sprawa nie zawiera dowodów do konfrontacji</p>
        </div>
      )}
      {coverage.planned.map((evId) => {
        const ev = caseData.keyEvidence.find((e) => e.id === evId);
        if (!ev) return null;
        const used = coverage.confronted.includes(evId);
        return (
          <div
            key={evId}
            className={cn(
              'rounded-lg p-3 border transition-all',
              used ? 'border-blood-500/40 bg-blood-500/5' : 'border-amber-500/30 bg-amber-500/5'
            )}
          >
            <div className="flex items-center gap-2 mb-1">
              <span className={cn('text-[12px] font-semibold', used ? 'text-blood-400' : 'text-amber-400')}>
                {used ? '✓ Przedstawiony' : '○ Nieprzedstawiony'}
              </span>
              {ev.time && <span className="text-[12px] font-mono text-slate-500 ml-auto">{ev.time}</span>}
            </div>
            <p className="text-[12.5px] text-slate-200 font-bold leading-snug">{ev.label}</p>
          </div>
        );
      })}
      {coverage.sceneEvidence.length > 0 && (
        <p className="text-[12px] text-slate-600 pt-1">
          Dowody nieprzeznaczone do konfrontacji (miejsce znalezienia ciała): {coverage.sceneEvidence.length}
        </p>
      )}
    </div>
  );
}
