import type { ReactNode } from 'react';

interface EmptyStateOverlayProps {
  children: ReactNode;
  /** 'subtle' — sam tekst (pusty graf); 'pill' — tekst w kapsule z tłem (np. mapa). */
  variant?: 'subtle' | 'pill';
}

/** Wspólny komunikat „brak danych” dla grafu, mapy i osi czasu. */
export function EmptyStateOverlay({ children, variant = 'subtle' }: EmptyStateOverlayProps) {
  return (
    <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-[900]">
      <p
        className={
          variant === 'pill'
            ? 'text-[12px] text-slate-500 bg-slate-950/80 px-3 py-1 rounded'
            : 'text-[12px] text-slate-600'
        }
      >
        {children}
      </p>
    </div>
  );
}
