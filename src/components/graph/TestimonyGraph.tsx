import React, { useState } from 'react';
import { TestimonyNode, TestimonyLink } from '../../types';
import { CASE_DATA } from '../../cases/olimpia';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

interface Props {
  nodes: TestimonyNode[];
  links: TestimonyLink[];
  focusedNodeId?: string | null;
}

/** Wyświetla siatkę kart konfrontacji z informacją o świadku i wyniku konfrontacji. */
export const TestimonyGraph: React.FC<Props> = ({ nodes, focusedNodeId }) => {
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Filter to evidence-prefixed nodes (created when prosecutor cites in konfrontacja)
  const evidenceNodes = nodes.filter((n) => n.id.startsWith('ev-'));

  // Set of evidence IDs that have an associated contradiction node (target suspect was confronted)
  const confrontedEvidenceIds = new Set(
    nodes
      .filter((n) => n.id.startsWith('contradiction-') && n.id.includes('ev-'))
      .map((n) => {
        // Extract evidence id from contradiction id like "contradiction-12345-ev-bts"
        const match = n.id.match(/(ev-[a-z]+)$/);
        return match ? match[1] : null;
      })
      .filter((s): s is string => s !== null)
  );

  const colorMap: Record<string, { border: string; bg: string; text: string; accent: string }> = {
    amber: {
      border: 'border-amber-500/40',
      bg: 'bg-amber-500/5',
      text: 'text-amber-300',
      accent: 'text-amber-400',
    },
    cyan: {
      border: 'border-cyan-500/40',
      bg: 'bg-cyan-500/5',
      text: 'text-cyan-300',
      accent: 'text-cyan-400',
    },
    rose: {
      border: 'border-rose-500/40',
      bg: 'bg-rose-500/5',
      text: 'text-rose-300',
      accent: 'text-rose-400',
    },
  };

  return (
    <div className="w-full h-full bg-slate-950/50 rounded-lg border border-slate-800 overflow-hidden relative data-grid-pattern">
      <div className="absolute top-4 left-4 z-10">
        <h3 className="text-[10px] font-bold text-slate-500 uppercase tracking-widest flex items-center gap-2 font-mono">
          <div className="w-2 h-2 rounded-full bg-cyan-500 animate-pulse shadow-[0_0_8px_rgba(6,182,212,0.6)]" />
          KARTY KONFRONTACJI: LIVE
        </h3>
      </div>

      {evidenceNodes.length === 0 ? (
        <div className="absolute inset-0 flex items-center justify-center">
          <p className="text-[11px] font-mono text-slate-700 uppercase tracking-widest">
            Oczekiwanie na konfrontacje…
          </p>
        </div>
      ) : (
        <div className="absolute inset-0 pt-14 pb-4 px-4 overflow-y-auto custom-scrollbar">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {evidenceNodes.map((ev) => {
              const evidence = CASE_DATA.keyEvidence.find((e) => e.id === ev.id);
              const target = evidence?.confrontation
                ? CASE_DATA.suspects.find((s) => s.id === evidence.confrontation!.targetSuspectId)
                : undefined;
              const isConfronted = confrontedEvidenceIds.has(ev.id);
              const isFocused = ev.id === focusedNodeId || ev.id === selectedId;
              const styles = colorMap[target?.color ?? 'rose'];

              return (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => setSelectedId(selectedId === ev.id ? null : ev.id)}
                  className={cn(
                    'rounded-xl border p-3 space-y-2 text-left transition-all hover:scale-[1.02]',
                    styles.border,
                    styles.bg,
                    isFocused && 'ring-2 ring-white/30 shadow-lg'
                  )}
                >
                  {/* Header */}
                  <div className="flex items-center justify-between">
                    <span className="text-[9px] font-mono uppercase tracking-widest text-slate-500">
                      [{ev.id}]
                    </span>
                    {evidence?.time && (
                      <span className="text-[9px] font-mono text-cyan-400">
                        godz. {evidence.time}
                      </span>
                    )}
                  </div>

                  {/* Evidence title */}
                  <p className="text-[12px] font-bold text-slate-100 leading-tight">
                    {evidence?.label ?? ev.label}
                  </p>

                  {/* Description (truncated) */}
                  {evidence?.description && (
                    <p
                      className={cn(
                        'text-[10px] text-slate-400 leading-snug',
                        !isFocused && 'line-clamp-2'
                      )}
                    >
                      {evidence.description}
                    </p>
                  )}

                  {/* Confrontation footer — status differentiates truthful (alibi confirmed) from liar (sprzeczność) */}
                  {target && (
                    <div className="pt-2 border-t border-slate-800/60 space-y-0.5">
                      <p className="text-[8px] font-mono uppercase tracking-widest text-slate-600">
                        Konfrontowany
                      </p>
                      <p className={cn('text-[10px] font-bold', styles.text)}>{target.fullName}</p>
                      <p
                        className={cn(
                          'text-[9px] font-mono uppercase tracking-widest mt-1',
                          isConfronted
                            ? target.truthful
                              ? 'text-emerald-400'
                              : 'text-rose-400'
                            : 'text-slate-600'
                        )}
                      >
                        {isConfronted
                          ? target.truthful
                            ? '✓ Alibi potwierdzone'
                            : '✗ Sprzeczność z alibi'
                          : '○ Konfrontacja w toku'}
                      </p>
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
