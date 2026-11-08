import { FileText, Pencil, Trash2, Users as UsersIcon } from 'lucide-react';
import type { CaseData } from '../../types';
import { cn } from '../../lib/cn';
import { countLabel } from '../../lib/plural';
import type { CaseEditorState } from './CaseSelectionScreen';

interface CaseCardProps {
  caseItem: CaseData;
  selectedCase: CaseData | null;
  expandedSplashCase: string | null;
  isCustomCase: (caseId: string) => boolean;
  setSelectedCase: (caseData: CaseData) => void;
  setExpandedSplashCase: (caseId: string | null) => void;
  setEditorState: (state: CaseEditorState) => void;
  setConfirmDeleteId: (caseId: string | null) => void;
}

export function CaseCard({
  caseItem: c,
  selectedCase,
  expandedSplashCase,
  isCustomCase,
  setSelectedCase,
  setExpandedSplashCase,
  setEditorState,
  setConfirmDeleteId,
}: CaseCardProps) {
  const isSelected = selectedCase?.id === c.id;
  const isExpanded = expandedSplashCase === c.id;
  const custom = isCustomCase(c.id);
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => setSelectedCase(c)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          setSelectedCase(c);
        }
      }}
      className={cn(
        'group text-left p-4 rounded-xl border transition-all cursor-pointer',
        isSelected
          ? 'border-brass-500/70 bg-brass-500/[0.07] ring-1 ring-brass-500/30'
          : 'border-slate-800 bg-slate-950/50 hover:border-slate-600 hover:bg-slate-950/80'
      )}
    >
      <div className="flex items-center gap-2 mb-2">
        <span className="text-[11.5px] font-mono text-slate-500">{c.caseCode}</span>
        {custom && (
          <span className="text-[11px] font-medium text-slate-300 bg-slate-800/70 border border-slate-700 rounded px-1.5 py-0.5">
            Własna
          </span>
        )}
        <span className="ml-auto flex items-center gap-1">
          {isSelected && <span className="text-[12px] font-medium text-brass-300 mr-1">✓ Wybrana</span>}
          <button
            type="button"
            title="Edytuj dane sprawy"
            aria-label="Edytuj dane sprawy"
            onClick={(e) => {
              e.stopPropagation();
              setEditorState({ open: true, initial: c });
            }}
            className={cn(
              'p-1.5 rounded-md text-slate-500 hover:text-brass-300 hover:bg-slate-800 transition-all',
              'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100',
              isSelected && 'opacity-100'
            )}
          >
            <Pencil className="w-3 h-3" />
          </button>
          {custom && (
            <button
              type="button"
              title="Usuń własną wersję"
              aria-label="Usuń własną wersję"
              onClick={(e) => {
                e.stopPropagation();
                setConfirmDeleteId(c.id);
              }}
              className={cn(
                'p-1.5 rounded-md text-slate-500 hover:text-blood-400 hover:bg-slate-800 transition-all',
                'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100',
                isSelected && 'opacity-100'
              )}
            >
              <Trash2 className="w-3 h-3" />
            </button>
          )}
        </span>
      </div>
      <h3 className="text-[20px] leading-snug font-medium text-slate-50 font-display mb-1">{c.caseTitle}</h3>
      <div
        onClick={(e) => {
          e.stopPropagation();
          setExpandedSplashCase(isExpanded ? null : c.id);
        }}
        className="cursor-pointer mb-2 group"
        title={isExpanded ? 'Kliknij aby zwinąć' : 'Kliknij aby rozwinąć'}
      >
        <p
          className={cn(
            'text-[12.5px] text-slate-400 leading-relaxed whitespace-pre-wrap group-hover:text-slate-300 transition-colors',
            !isExpanded && 'line-clamp-3'
          )}
        >
          {c.synopsis}
        </p>
        {!isExpanded && (
          <span className="text-[12px] text-slate-500 group-hover:text-brass-300 transition-colors">
            …kliknij aby rozwinąć
          </span>
        )}
      </div>
      <div className="flex items-center gap-4 text-[12px] text-slate-500 pt-1">
        <span className="flex items-center gap-1.5">
          <UsersIcon className="w-3.5 h-3.5" />{' '}
          {countLabel(c.suspects.length, 'osoba do przesłuchania', 'osoby do przesłuchania', 'osób do przesłuchania')}
        </span>
        <span className="flex items-center gap-1.5">
          <FileText className="w-3.5 h-3.5" /> {countLabel(c.keyEvidence.length, 'dowód', 'dowody', 'dowodów')}
        </span>
        <span className="ml-auto font-mono text-[11.5px] text-slate-500">{c.timelineConfig.displayDate}</span>
      </div>
    </div>
  );
}
