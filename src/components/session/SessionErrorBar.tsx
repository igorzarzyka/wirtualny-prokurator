import { AlertCircle, Play } from 'lucide-react';

interface SessionErrorBarProps {
  message: string;
  onResume: () => void;
  onDismiss: () => void;
}

export function SessionErrorBar({ message, onResume, onDismiss }: SessionErrorBarProps) {
  return (
    <div className="bg-blood-950/40 border-b border-blood-500/30 px-6 py-2 flex items-center justify-between shrink-0">
      <div className="flex items-center gap-3 text-blood-300 text-xs">
        <AlertCircle className="w-4 h-4 shrink-0" />
        <span className="font-mono">{message}</span>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <button
          onClick={onResume}
          className="bg-blood-500/10 hover:bg-blood-500/20 text-blood-300 px-3 py-1 rounded border border-blood-500/30 text-[11.5px] font-semibold flex items-center gap-1.5 transition-all"
        >
          <Play className="w-3 h-3" /> Wznów przesłuchanie
        </button>
        <button onClick={onDismiss} className="text-blood-400 hover:text-slate-50 text-[11.5px] font-semibold px-2">
          Zamknij
        </button>
      </div>
    </div>
  );
}
