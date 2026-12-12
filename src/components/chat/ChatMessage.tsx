import { motion } from 'motion/react';
import { AlertCircle, FileText, Shield, User } from 'lucide-react';
import type { CaseData, CharacterBrief, Message } from '../../types';
import { cn } from '../../lib/cn';
import { lastName } from '../../lib/personNames';
import { quoteSpeaker, splitQuotes } from '../../lib/quoteParts';
import { quoteAppearsInText } from '../../lib/textLabels';
import type { EvidenceView } from '../session/EvidencePanel';
import { FlaggedCard } from './FlaggedCard';

interface ChatMessageProps {
  message: Message;
  messages: Message[];
  suspects: CharacterBrief[];
  caseData: CaseData;
  setActiveView: (view: EvidenceView) => void;
  setFocusedNodeId: (nodeId: string | null) => void;
}

export function ChatMessage({
  message: m,
  messages,
  suspects,
  caseData,
  setActiveView,
  setFocusedNodeId,
}: ChatMessageProps) {
  const suspect = suspects.find((s) => s.id === m.suspectId);
  const isProsecutor = m.sender === 'prosecutor';
  const citedEv = m.citedEvidenceId ? caseData.keyEvidence.find((e) => e.id === m.citedEvidenceId) : undefined;
  const textParts = isProsecutor ? splitQuotes(m.text) : null;

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className={cn('flex flex-col gap-1.5 w-full', isProsecutor ? 'items-start' : 'items-end text-right')}
    >
      <div className="flex items-center gap-2 px-1">
        <span className="text-[11px] text-slate-500 font-semibold flex items-center gap-1.5">
          {isProsecutor ? (
            <>
              <Shield className="w-3 h-3 text-brass-400" /> Prokurator
            </>
          ) : (
            <>
              <User className="w-2.5 h-2.5 text-slate-400" /> {lastName(suspect?.fullName ?? '')}
            </>
          )}
        </span>
      </div>

      {/* Karta dowodu przy pytaniu prokuratora */}
      {isProsecutor && citedEv && (
        <FlaggedCard
          variant="evidence"
          icon={<FileText className="w-3 h-3 text-blood-400" />}
          label={`Dowód konfrontacji [${citedEv.id}]`}
          // Kliknięcie dowodu przełącza na graf i ustawia fokus.
          onActivate={() => {
            setActiveView('graph');
            setFocusedNodeId(citedEv.id);
          }}
        >
          <p className="font-bold leading-snug">
            {citedEv.label}
            {citedEv.time && <span className="text-blood-300/70 font-mono ml-1.5">• godz. {citedEv.time}</span>}
          </p>
          <p className="text-blood-200/80 leading-snug mt-0.5">{citedEv.description}</p>
        </FlaggedCard>
      )}

      {/* Nota o sprzeczności bez konkretnego dowodu */}
      {isProsecutor && !citedEv && m.contradictionNote && (
        <FlaggedCard
          variant="contradiction"
          icon={<AlertCircle className="w-3 h-3 text-amber-400" />}
          label="Wykryta sprzeczność"
        >
          {m.contradictionNote}
        </FlaggedCard>
      )}

      <div
        className={cn(
          'max-w-[95%] px-3.5 py-2.5 rounded-xl leading-relaxed text-left',
          isProsecutor
            ? m.isContradiction
              ? 'text-[13px] bg-blood-950/50 text-blood-100 border border-blood-500/30 rounded-tl-sm'
              : 'text-[13px] bg-slate-800/70 text-slate-100 border border-slate-700/60 rounded-tl-sm'
            : 'font-display text-[15px] bg-slate-950/70 border border-slate-800 text-slate-200 rounded-tr-sm'
        )}
      >
        {isProsecutor && textParts
          ? textParts.map((part, i, all) => {
              // Godzina w nawiasie i interpunkcja za cytatem zostają w ramce.
              const tail = (k: number) =>
                all[k] && !all[k].quoted ? (/^\s*(?:\([^)]*\))?[.,;:!?]*/.exec(all[k].text)?.[0] ?? '') : '';
              const prevBlock =
                i > 0 &&
                all[i - 1].quoted &&
                messages.some((x) => x.sender === 'suspect' && quoteAppearsInText(all[i - 1].text, x.text)) &&
                !caseData.keyEvidence.some(
                  (e) =>
                    quoteAppearsInText(all[i - 1].text, e.label ?? '') ||
                    quoteAppearsInText(all[i - 1].text, e.description ?? '')
                );
              if (part.quoted) {
                const quoted = part.text;
                // Nazwa albo opis dowodu to nie zeznanie.
                const fromEvidence = caseData.keyEvidence.some(
                  (e) => quoteAppearsInText(quoted, e.label ?? '') || quoteAppearsInText(quoted, e.description ?? '')
                );
                if (fromEvidence) {
                  return (
                    <span key={i} className="text-blood-200 font-semibold">
                      „{quoted}”
                    </span>
                  );
                }
                // Podpis, czyje to słowa — szukamy w wypowiedziach sprzed pytania, najpierw dosłownie.
                const sourceId = quoteSpeaker(quoted, messages.slice(0, messages.indexOf(m)), m.suspectId);
                const source = caseData.suspects.find((s) => s.id === sourceId);
                // Cytat spoza zeznań zostaje w tekście bez ramki.
                if (!source) return <span key={i}>„{quoted}”</span>;
                return (
                  <blockquote
                    key={i}
                    className="border-l-2 border-amber-500/60 bg-amber-500/[0.08] px-2.5 py-1.5 my-1.5 rounded-r font-display text-[14.5px] text-amber-100 italic block"
                  >
                    {source && (
                      <span className="block not-italic select-none font-sans text-[11px] text-amber-300/80 mb-0.5">
                        {source.id === m.suspectId ? 'Z zeznań tej osoby' : `Z zeznań: ${source.fullName}`}
                      </span>
                    )}
                    {quoted}
                    {tail(i + 1).trim() && <span className="not-italic text-amber-200/80">{tail(i + 1)}</span>}
                  </blockquote>
                );
              }
              const rest = prevBlock ? part.text.slice(tail(i).length) : part.text;
              return rest ? <span key={i}>{rest}</span> : null;
            })
          : m.text}
      </div>
      {/* Stan odpowiedzi: wymijająca albo bez wyodrębnionych faktów. */}
      {!isProsecutor && (m.isEvasive || m.factsMissing) && (
        <div className="flex flex-wrap justify-end gap-1.5 px-1">
          {m.isEvasive && (
            <span className="text-[11px] px-1.5 py-0.5 rounded border border-amber-500/40 text-amber-400 bg-amber-500/10">
              Odpowiedź wymijająca
            </span>
          )}
          {m.factsMissing && (
            <span
              className="text-[11px] px-1.5 py-0.5 rounded border border-slate-600 text-slate-400 bg-slate-800/60"
              title="Odpowiedź zawierała konkrety, ale nie udało się z niej wyodrębnić faktów — nie ma jej w grafie ani na osi czasu."
            >
              Nie wyodrębniono faktów
            </span>
          )}
        </div>
      )}
    </motion.div>
  );
}
