import type { Standing } from './suspectAssessment';

/** Kolory podejrzanych jako klasy Tailwind (zakładki, profil, raport). */
const SUSPECT_COLOR_MAPS: {
  dotBg: Record<string, string>;
  textStrong: Record<string, string>;
  accent: Record<string, string>;
  activeTab: Record<string, string>;
} = {
  // Aktywna zakładka w kolorze danej osoby.
  activeTab: {
    amber: 'bg-amber-500/15 border-amber-500/50 text-amber-200',
    cyan: 'bg-cyan-500/15 border-cyan-500/50 text-cyan-200',
    rose: 'bg-rose-500/15 border-rose-500/50 text-rose-200',
    violet: 'bg-violet-500/15 border-violet-500/50 text-violet-200',
    emerald: 'bg-emerald-500/15 border-emerald-500/50 text-emerald-200',
  },
  dotBg: {
    amber: 'bg-amber-500',
    cyan: 'bg-cyan-500',
    rose: 'bg-rose-500',
    violet: 'bg-violet-500',
    emerald: 'bg-emerald-500',
  },
  textStrong: {
    amber: 'text-amber-400',
    cyan: 'text-cyan-400',
    rose: 'text-rose-400',
    violet: 'text-violet-400',
    emerald: 'text-emerald-400',
  },
  accent: {
    amber: 'text-amber-400 bg-amber-500/5 border-amber-500/30',
    cyan: 'text-cyan-400 bg-cyan-500/5 border-cyan-500/30',
    rose: 'text-rose-400 bg-rose-500/5 border-rose-500/30',
    violet: 'text-violet-400 bg-violet-500/5 border-violet-500/30',
    emerald: 'text-emerald-400 bg-emerald-500/5 border-emerald-500/30',
  },
};

export const suspectDotBg = (c: string) => SUSPECT_COLOR_MAPS.dotBg[c] ?? 'bg-slate-500';
export const suspectTextColor = (c: string) => SUSPECT_COLOR_MAPS.textStrong[c] ?? 'text-slate-400';
export const suspectAccent = (c: string) =>
  SUSPECT_COLOR_MAPS.accent[c] ?? 'text-slate-400 bg-slate-800/40 border-slate-700/40';
export const suspectActiveTab = (c: string) =>
  SUSPECT_COLOR_MAPS.activeTab[c] ?? 'bg-slate-600 border-slate-500 text-slate-50';

/** Wygląd karty osoby w raporcie według stanowiska prokuratora. */
export const STANDING_STYLES: Record<Standing, { card: string; text: string; label: string }> = {
  accused: { card: 'border-blood-500/50 bg-blood-500/10', text: 'text-blood-400', label: '⚖ Zarzut' },
  cleared: {
    card: 'border-emerald-500/30 bg-emerald-500/5',
    text: 'text-emerald-400',
    label: '✓ Brak podstaw do zarzutu',
  },
  unresolved: {
    card: 'border-amber-500/30 bg-amber-500/5',
    text: 'text-amber-400',
    label: '? Materiał niejednoznaczny',
  },
  not_interrogated: { card: 'border-slate-700 bg-slate-800/20', text: 'text-slate-400', label: '– Brak zeznań' },
  // Awaria analizy ma osobny znacznik.
  not_assessed: {
    card: 'border-indigo-500/40 bg-indigo-500/5',
    text: 'text-indigo-300',
    label: '⚙ Analiza niedostępna',
  },
};
