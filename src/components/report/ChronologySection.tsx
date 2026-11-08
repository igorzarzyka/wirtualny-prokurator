import { Clock } from 'lucide-react';
import type { ChronologyRow } from '../../lib/chronology';
import { cn } from '../../lib/cn';

interface ChronologySectionProps {
  chronology: ChronologyRow[];
  suspectName: (suspectId: string) => string;
}

export function ChronologySection({ chronology, suspectName }: ChronologySectionProps) {
  return (
    <div className="space-y-4">
      <h3 className="text-[19px] font-medium font-display text-slate-100 flex items-center gap-2">
        <Clock className="w-4 h-4 text-brass-400" /> Chronologia zdarzeń
      </h3>
      <div className="space-y-2 border-l border-slate-800 ml-2">
        {chronology.length === 0 ? (
          <p className="pl-4 text-[12px] text-slate-500 italic">
            Świadkowie nie podali jeszcze żadnych godzin — chronologia jest pusta.
          </p>
        ) : (
          chronology.map((row) => (
            <div
              key={row.id}
              className="flex gap-4 items-start pl-4 py-2 hover:bg-slate-800/30 border-b border-slate-800/30"
            >
              <span className="text-[12px] font-mono text-brass-500 shrink-0 w-24">{row.time}</span>
              <div className="text-[12.5px] leading-snug">
                <p>
                  <span
                    className={cn(
                      row.refutation?.kind === 'refuted'
                        ? 'text-slate-500 line-through decoration-blood-500/70'
                        : 'text-slate-300'
                    )}
                  >
                    {row.label}
                  </span>
                  {/* Źródło wpisu: akta albo czyje to zeznanie. */}
                  {row.source === 'evidence' ? (
                    <span className="text-slate-500"> — akta sprawy</span>
                  ) : (
                    row.who.length > 0 && (
                      <span className="text-slate-500"> — zeznanie: {row.who.map(suspectName).join(', ')}</span>
                    )
                  )}
                </p>
                {row.refutation && (
                  <p
                    className={cn(
                      'text-[12px] mt-0.5',
                      row.refutation.kind === 'refuted' ? 'text-blood-400' : 'text-amber-400'
                    )}
                  >
                    ⚠ {row.refutation.kind === 'refuted' ? 'Twierdzenie obalone' : 'Twierdzenie sporne'} —{' '}
                    {row.refutation.reason}
                  </p>
                )}
                {row.selfTimesDiffer && (
                  <p className="text-[12px] mt-0.5 text-amber-400">
                    {row.who.length > 1
                      ? '⚠ Świadkowie podają różne godziny tego pobytu.'
                      : '⚠ Ta sama osoba podała różne godziny tego pobytu.'}
                  </p>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
