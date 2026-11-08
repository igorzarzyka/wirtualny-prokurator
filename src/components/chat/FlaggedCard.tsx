import type { ReactNode } from 'react';
import { Network } from 'lucide-react';
import { cn } from '../../lib/cn';

/** Wyróżniona karta w czacie: dowód konfrontacji albo wykryta sprzeczność. Wspólny układ, różny kolor. */
const FLAGGED_CARD_STYLES = {
  evidence: { border: 'border-blood-500/40', bg: 'bg-blood-500/10', text: 'text-blood-400', body: 'text-blood-100' },
  contradiction: {
    border: 'border-amber-500/40',
    bg: 'bg-amber-500/10',
    text: 'text-amber-400',
    body: 'text-amber-100',
  },
} as const;

export function FlaggedCard({
  variant,
  icon,
  label,
  onActivate,
  children,
}: {
  variant: keyof typeof FLAGGED_CARD_STYLES;
  icon: ReactNode;
  label: string;
  /** Kliknięcie karty — pokazuje odpowiadający węzeł w grafie. */
  onActivate?: () => void;
  children: ReactNode;
}) {
  const s = FLAGGED_CARD_STYLES[variant];
  if (onActivate) {
    return (
      <button
        type="button"
        onClick={onActivate}
        title="Pokaż ten dowód na grafie zeznań"
        className={cn(
          'max-w-[95%] w-full rounded-lg border px-3 py-2 text-left transition-all hover:brightness-125 cursor-pointer',
          s.border,
          s.bg
        )}
      >
        <div className="flex items-center gap-1.5 mb-1">
          {icon}
          <span className={cn('text-[11.5px] font-semibold', s.text)}>{label}</span>
          <Network className="w-2.5 h-2.5 ml-auto opacity-50" />
        </div>
        <div className={cn('text-[12px] leading-snug', s.body)}>{children}</div>
      </button>
    );
  }
  return (
    <div className={cn('max-w-[95%] rounded-lg border px-3 py-2 text-left', s.border, s.bg)}>
      <div className="flex items-center gap-1.5 mb-1">
        {icon}
        <span className={cn('text-[11.5px] font-semibold', s.text)}>{label}</span>
      </div>
      <div className={cn('text-[12px] leading-snug', s.body)}>{children}</div>
    </div>
  );
}
