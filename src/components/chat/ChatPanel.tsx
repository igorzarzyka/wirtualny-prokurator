import type { Dispatch, RefObject, SetStateAction } from 'react';
import { AnimatePresence } from 'motion/react';
import { Activity, Loader2 } from 'lucide-react';
import type { AgentStep } from '../../agents/pipeline';
import type { CaseData, CharacterBrief, InterrogationPhase, Message, SuspectId, VerdictReasoning } from '../../types';
import { closingStatement, type SuspectAssessment } from '../../lib/suspectAssessment';
import { cn } from '../../lib/cn';
import { lastName } from '../../lib/personNames';
import { STANDING_STYLES, suspectActiveTab, suspectDotBg } from '../../lib/suspectStyles';
import type { EvidenceView } from '../session/EvidencePanel';
import { AnswerBox } from './AnswerBox';
import { ChatMessage } from './ChatMessage';
import { SessionStatus } from './SessionStatus';
import { SuspectProfile } from './SuspectProfile';

export interface AwaitedAnswer {
  targetId: SuspectId;
  questionIndex: number;
}

interface ChatPanelProps {
  suspects: CharacterBrief[];
  messages: Message[];
  activeSuspectTab: string;
  setActiveSuspectTab: (suspectId: string) => void;
  activeSuspectTarget: SuspectId;
  profileExpanded: boolean;
  setProfileExpanded: Dispatch<SetStateAction<boolean>>;
  isLLMThinking: boolean;
  agentStep: AgentStep | null;
  chatContainerRef: RefObject<HTMLDivElement | null>;
  caseData: CaseData;
  setActiveView: (view: EvidenceView) => void;
  setFocusedNodeId: (nodeId: string | null) => void;
  currentPhase: InterrogationPhase;
  isGeneratingReasoning: boolean;
  assessments: SuspectAssessment[];
  verdictReasoning: VerdictReasoning | null;
  awaitingAnswer: AwaitedAnswer | null;
  inputText: string;
  setInputText: (text: string) => void;
  submitManualAnswer: () => void;
  isSuspectThinking: boolean;
  autoDelayMs: number;
  currentSpeaker: 'prosecutor' | 'suspect' | null;
  verdict: string | null;
  isPlaying: boolean;
}

export function ChatPanel({
  suspects,
  messages,
  activeSuspectTab,
  setActiveSuspectTab,
  activeSuspectTarget,
  profileExpanded,
  setProfileExpanded,
  isLLMThinking,
  agentStep,
  chatContainerRef,
  caseData,
  setActiveView,
  setFocusedNodeId,
  currentPhase,
  isGeneratingReasoning,
  assessments,
  verdictReasoning,
  awaitingAnswer,
  inputText,
  setInputText,
  submitManualAnswer,
  isSuspectThinking,
  autoDelayMs,
  currentSpeaker,
  verdict,
  isPlaying,
}: ChatPanelProps) {
  return (
    <section
      aria-label="Przesłuchanie"
      className="lg:col-span-4 bg-slate-900/30 flex flex-col min-h-[70vh] lg:min-h-0 min-w-0"
    >
      {/* Zakładki podejrzanych */}
      <nav
        aria-label="Przesłuchiwani"
        className="p-2 bg-slate-950/50 border-b border-slate-800 flex gap-1 shrink-0 overflow-x-auto no-scrollbar"
      >
        {suspects.map((s) => {
          const hasMessages = messages.filter((m) => m.suspectId === s.id).length > 0;
          const dotColor = suspectDotBg(s.color);
          return (
            <button
              key={s.id}
              onClick={() => setActiveSuspectTab(s.id)}
              className={cn(
                'px-3 py-1.5 rounded-lg text-[13px] font-medium transition-all flex items-center gap-2 whitespace-nowrap border relative',
                activeSuspectTab === s.id
                  ? suspectActiveTab(s.color)
                  : 'text-slate-400 border-transparent hover:text-slate-200 hover:bg-slate-800/50'
              )}
            >
              <div className={cn('w-2 h-2 rounded-full', dotColor)} />
              {lastName(s.fullName)}
              {hasMessages && <div className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-brass-400" />}
            </button>
          );
        })}
      </nav>

      <SuspectProfile
        suspects={suspects}
        activeSuspectTab={activeSuspectTab}
        activeSuspectTarget={activeSuspectTarget}
        profileExpanded={profileExpanded}
        setProfileExpanded={setProfileExpanded}
        isLLMThinking={isLLMThinking}
        agentStep={agentStep}
      />

      {/* Lista wiadomości */}
      <div
        ref={chatContainerRef}
        className="flex-1 overflow-y-auto p-4 space-y-5 custom-scrollbar scroll-smooth min-h-0"
      >
        <AnimatePresence initial={false}>
          {messages
            .filter((m) => m.suspectId === activeSuspectTab)
            .slice(-30)
            .map((m) => {
              return (
                <ChatMessage
                  key={m.id}
                  message={m}
                  messages={messages}
                  suspects={suspects}
                  caseData={caseData}
                  setActiveView={setActiveView}
                  setFocusedNodeId={setFocusedNodeId}
                />
              );
            })}
        </AnimatePresence>

        {messages.filter((m) => m.suspectId === activeSuspectTab).length === 0 && (
          <div className="h-full flex flex-col items-center justify-center text-center py-20">
            <Activity className="w-8 h-8 mb-3 text-slate-700" />
            <p className="text-[13px] text-slate-600">Brak wiadomości</p>
          </div>
        )}

        {/* Stanowisko wobec osoby z tej zakładki. */}
        {currentPhase === 'werdykt' &&
          (() => {
            if (isGeneratingReasoning) {
              return (
                <div className="rounded-lg border border-slate-700 bg-slate-800/40 p-3 text-left flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 text-brass-400 animate-spin" />
                  <p className="text-[12.5px] text-slate-300">Prokurator analizuje materiał dowodowy…</p>
                </div>
              );
            }
            const a = assessments.find((x) => x.suspectId === activeSuspectTab);
            if (!a) return null;
            const style = STANDING_STYLES[a.standing];
            return (
              <div className={cn('rounded-lg border p-3 text-left', style.card)}>
                <p className={cn('text-[11.5px] font-semibold mb-1', style.text)}>
                  Stanowisko prokuratora — {style.label}
                </p>
                <p className="text-[12.5px] leading-relaxed text-slate-200">
                  {closingStatement(a, caseData, verdictReasoning)}
                </p>
              </div>
            );
          })()}
      </div>

      {/* Pole odpowiedzi — widoczne, gdy aplikacja czeka na użytkownika. */}
      {awaitingAnswer ? (
        <AnswerBox
          targetName={suspects.find((s) => s.id === awaitingAnswer.targetId)?.fullName ?? '?'}
          inputText={inputText}
          setInputText={setInputText}
          submitManualAnswer={submitManualAnswer}
        />
      ) : (
        <SessionStatus
          isSuspectThinking={isSuspectThinking}
          autoDelayMs={autoDelayMs}
          currentSpeaker={currentSpeaker}
          verdict={verdict}
          isPlaying={isPlaying}
          hasMessages={messages.length > 0}
          finished={currentPhase === 'werdykt'}
        />
      )}
    </section>
  );
}
