import type { Dispatch, SetStateAction } from 'react';
import { Loader2, MessageSquare } from 'lucide-react';
import type { AgentStep } from '../../agents/pipeline';
import type { CharacterBrief, SuspectId } from '../../types';
import { cn } from '../../lib/cn';
import { suspectAccent } from '../../lib/suspectStyles';

interface SuspectProfileProps {
  suspects: CharacterBrief[];
  activeSuspectTab: string;
  activeSuspectTarget: SuspectId;
  profileExpanded: boolean;
  setProfileExpanded: Dispatch<SetStateAction<boolean>>;
  isLLMThinking: boolean;
  agentStep: AgentStep | null;
}

export function SuspectProfile({
  suspects,
  activeSuspectTab,
  activeSuspectTarget,
  profileExpanded,
  setProfileExpanded,
  isLLMThinking,
  agentStep,
}: SuspectProfileProps) {
  // Profil wybranego podejrzanego
  const currentSuspect = suspects.find((s) => s.id === activeSuspectTab);
  if (!currentSuspect) return null;
  const accent = suspectAccent(currentSuspect.color);
  return (
    <button
      onClick={() => setProfileExpanded((v) => !v)}
      className={cn(
        'border-b border-slate-800 px-4 py-2.5 text-left transition-all flex flex-col gap-1 shrink-0',
        accent
      )}
    >
      <div className="flex items-center gap-2 min-w-0">
        <MessageSquare className="w-3.5 h-3.5 shrink-0" />
        <span className="text-[12.5px] font-medium truncate">
          {activeSuspectTab === activeSuspectTarget && <span className="opacity-70">Pytany: </span>}
          {currentSuspect.fullName} <span className="opacity-60">— {currentSuspect.role}</span>
        </span>
        <span className="ml-auto text-[11px] opacity-60">{profileExpanded ? '▴' : '▾'}</span>
        {isLLMThinking && (
          <span className="text-[11.5px] text-amber-300 flex items-center gap-1 shrink-0">
            <Loader2 className="w-3 h-3 animate-spin" />
            {agentStep === 'analyst'
              ? 'analityk…'
              : agentStep === 'strategist'
                ? 'strateg…'
                : agentStep === 'questioner'
                  ? 'formułuje…'
                  : 'analiza…'}
          </span>
        )}
      </div>
      {profileExpanded && (
        <p className="text-[12px] text-slate-300 leading-relaxed pt-1.5 border-t border-slate-700/50">
          {currentSuspect.publicProfile}
        </p>
      )}
    </button>
  );
}
