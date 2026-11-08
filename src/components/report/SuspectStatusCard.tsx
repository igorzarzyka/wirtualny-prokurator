import type { CaseData } from '../../types';
import { cn } from '../../lib/cn';
import { contradictionLabel } from '../../lib/contradictionLabel';
import { pluralize } from '../../lib/plural';
import type { ContradictionTally, SuspectAssessment } from '../../lib/suspectAssessment';
import { STANDING_STYLES, suspectDotBg, suspectTextColor } from '../../lib/suspectStyles';

interface SuspectStatusCardProps {
  assessment: SuspectAssessment;
  caseData: CaseData;
  tally: ContradictionTally;
  suspectName: (suspectId: string) => string;
}

export function SuspectStatusCard({ assessment: a, caseData, tally, suspectName }: SuspectStatusCardProps) {
  const s = caseData.suspects.find((x) => x.id === a.suspectId);
  if (!s) return null;
  const style = STANDING_STYLES[a.standing];
  return (
    <div className={cn('rounded-xl border p-4', style.card)}>
      <div className="flex items-center gap-3 mb-2">
        <div className={cn('w-2.5 h-2.5 rounded-full', suspectDotBg(s.color))} />
        <p className="text-[18px] font-medium font-display text-slate-50">{s.fullName}</p>
        <span className={cn('text-[12px] font-mono', suspectTextColor(s.color))}>{s.id}</span>
        <span
          className={cn('ml-auto text-[12px] font-semibold px-2 py-1 rounded border border-current/40', style.text)}
        >
          {style.label}
        </span>
      </div>
      <p className="text-[12.5px] text-slate-500 mb-3">{s.role}</p>

      <p className={cn('text-[12.5px] leading-snug mb-3', style.text)}>{a.summary}</p>

      <div className="grid grid-cols-3 gap-2 text-[12px] text-slate-500 mb-3">
        <span>
          <span className="text-slate-300 font-bold">{a.questionsAsked}</span>{' '}
          {pluralize(a.questionsAsked, 'pytanie', 'pytania', 'pytań')}
        </span>
        <span>
          <span className="text-slate-300 font-bold">{a.answersGiven}</span>{' '}
          {pluralize(a.answersGiven, 'odpowiedź', 'odpowiedzi', 'odpowiedzi')}
        </span>
        <span>
          <span
            className={cn('font-bold', (tally.perSuspect[a.suspectId] ?? 0) > 0 ? 'text-blood-400' : 'text-slate-300')}
          >
            {tally.perSuspect[a.suspectId] ?? 0}
          </span>{' '}
          {pluralize(tally.perSuspect[a.suspectId] ?? 0, 'sprzeczność', 'sprzeczności', 'sprzeczności')}
        </span>
      </div>

      {/* Ostatnie pytanie padło przed zamknięciem przesłuchania, stąd różnica pytań i odpowiedzi. */}
      {a.questionsAsked > a.answersGiven && (
        <p className="text-[12px] text-slate-500 leading-snug mb-3">
          Ostatnie pytanie pozostało bez odpowiedzi — przesłuchanie zamknięto wcześniej.
        </p>
      )}

      {/* Kłamstwa i odpowiedzi wymijające każdej osoby, także zerowe. */}
      <p className="text-[12px] text-slate-500 mb-3">
        Kłamstwa wobec dowodów:{' '}
        <span className={cn('font-bold', (a.evidenceLies ?? 0) > 0 ? 'text-blood-400' : 'text-slate-300')}>
          {a.evidenceLies ?? a.liesAgainst.length}
        </span>{' '}
        (istotne dla zarzutu: {a.chargeLies}) • Odpowiedzi wymijające:{' '}
        <span className={cn('font-bold', a.evasiveAnswers > 0 ? 'text-amber-400' : 'text-slate-300')}>
          {a.evasiveAnswers}
        </span>
      </p>

      {/* Sprzeczność: co osoba powiedziała i co temu przeczy. */}
      {a.contradictions.length > 0 && (
        <div className="mb-3 space-y-1">
          <p className="text-[12px] text-blood-400/80">Sprzeczności w zeznaniach</p>
          {a.contradictions.map((c, i) => (
            <p key={i} className="text-[12px] text-slate-400 leading-snug">
              <span className="text-slate-300 font-bold">{c.label}</span>
              {c.said && <span className="italic"> — „{c.said}"</span>}
              {c.basis && <span> {c.basis}</span>}
              {(c.more ?? []).length > 0 && (
                <span className="text-slate-500"> Także: {(c.more ?? []).map((q) => `„${q}"`).join(', ')}.</span>
              )}
            </p>
          ))}
        </div>
      )}

      {/* Treść rozbieżności z innymi świadkami. */}
      {a.crossWitnessConflicts.length > 0 && (
        <div className="mb-3 space-y-1">
          <p className="text-[12px] text-amber-500/80">Rozbieżności z innymi świadkami</p>
          {a.crossWitnessConflicts.map((c) => {
            const mine = c.statementA.suspectId === a.suspectId ? c.statementA : c.statementB;
            const other = c.statementA.suspectId === a.suspectId ? c.statementB : c.statementA;
            return (
              <p key={c.id} className="text-[12px] text-slate-400 leading-snug">
                {/* Etykieta nazywa sporną kwestię. */}
                <span className="text-slate-300 font-bold">{contradictionLabel(c, caseData)}</span> —{' '}
                {suspectName(mine.suspectId)}: „{mine.text}"; {suspectName(other.suspectId)}: „{other.text}".
              </p>
            );
          })}
        </div>
      )}

      {a.confrontedEvidence.length > 0 && (
        <p className="text-[12px] text-slate-400 leading-snug">
          Przedstawione dowody: {a.confrontedEvidence.map((e) => e.label).join(', ')}
        </p>
      )}
      {/* Dowód tej osoby, którego jej nie przedstawiono. */}
      {a.unconfrontedEvidence.length > 0 && (
        <p className="text-[12px] text-amber-400/80 leading-snug mt-1">
          Nieprzedstawione: {a.unconfrontedEvidence.map((e) => e.label).join(', ')}
        </p>
      )}
    </div>
  );
}
