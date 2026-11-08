import { MessageSquare, Send } from 'lucide-react';

interface AnswerBoxProps {
  targetName: string;
  inputText: string;
  setInputText: (text: string) => void;
  submitManualAnswer: () => void;
}

export function AnswerBox({ targetName, inputText, setInputText, submitManualAnswer }: AnswerBoxProps) {
  return (
    <div className="border-t border-slate-800 bg-slate-950/80 p-3.5 space-y-2.5 shrink-0">
      <div className="flex items-center gap-2 text-[12px] text-amber-300/90">
        <MessageSquare className="w-3.5 h-3.5" />
        Odpowiada: <span className="text-amber-100 font-semibold">{targetName}</span>
      </div>
      <textarea
        value={inputText}
        onChange={(e) => setInputText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            submitManualAnswer();
          }
        }}
        placeholder={`Wpisz odpowiedź ${targetName.split(' ')[0]}…  (Ctrl+Enter wysyła)`}
        rows={3}
        className="w-full bg-slate-900 border border-slate-700 focus:border-brass-500/70 focus:ring-1 focus:ring-brass-500/30 focus:outline-none rounded-lg px-3 py-2 text-[13px] leading-relaxed text-slate-100 placeholder:text-slate-600 resize-none custom-scrollbar"
      />
      <button
        type="button"
        onClick={submitManualAnswer}
        disabled={!inputText.trim()}
        className="w-full bg-brass-600 hover:bg-brass-500 disabled:bg-slate-800 disabled:text-slate-600 text-slate-950 font-semibold py-2.5 rounded-lg text-[13px] flex items-center justify-center gap-2 transition-all"
      >
        <Send className="w-3.5 h-3.5" /> Wyślij odpowiedź
      </button>
    </div>
  );
}
