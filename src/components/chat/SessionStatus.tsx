import { CheckCircle2, Gavel, Loader2 } from 'lucide-react';

interface SessionStatusProps {
  isSuspectThinking: boolean;
  autoDelayMs: number;
  currentSpeaker: 'prosecutor' | 'suspect' | null;
  verdict: string | null;
  isPlaying: boolean;
  hasMessages: boolean;
  /** Maszyna stanów doszła do werdyktu. */
  finished: boolean;
}

export function SessionStatus({
  isSuspectThinking,
  autoDelayMs,
  currentSpeaker,
  verdict,
  isPlaying,
  hasMessages,
  finished,
}: SessionStatusProps) {
  return (
    <div className="p-3 border-t border-slate-800 bg-slate-950/70 shrink-0">
      <div className="flex items-center justify-center gap-2 text-[12.5px]">
        {isSuspectThinking ? (
          <span className="text-amber-300 flex items-center gap-1.5">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            Świadek zbiera myśli… ({(autoDelayMs / 1000).toFixed(1)} s + generowanie odpowiedzi)
          </span>
        ) : currentSpeaker === 'prosecutor' ? (
          <span className="text-brass-300 flex items-center gap-1.5">
            <Loader2 className="w-3.5 h-3.5 animate-spin" /> Prokurator formułuje pytanie…
          </span>
        ) : verdict ? (
          <span className="text-blood-300 flex items-center gap-1.5">
            <Gavel className="w-3.5 h-3.5" /> Werdykt wydany — zobacz raport
          </span>
        ) : finished ? (
          <span className="text-slate-400 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5" /> Przesłuchanie zakończone
          </span>
        ) : !isPlaying && !hasMessages ? (
          <span className="text-slate-500">Gotowy do startu</span>
        ) : (
          <span className="text-slate-500">Sesja aktywna</span>
        )}
      </div>
    </div>
  );
}
