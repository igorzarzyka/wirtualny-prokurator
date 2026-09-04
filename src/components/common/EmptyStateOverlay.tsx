import type { ReactNode } from 'react';

interface EmptyStateOverlayProps {
  children: ReactNode;
  /** 'subtle' = tylko tekst (dla ciemnego, pustego canvasu grafu); 'pill' = tekst w kapsule
   *  z tłem (dla widoków z jaśniejszym/zajętym podkładem, np. mapa z kafelkami). */
  variant?: 'subtle' | 'pill';
}

/** Wspólny, spójny wygląd "brak jeszcze danych" dla grafu/mapy/osi czasu — wcześniej każdy
 *  z tych trzech widoków miał osobno sformułowany (albo brakujący) pusty stan. */
export function EmptyStateOverlay({ children, variant = 'subtle' }: EmptyStateOverlayProps) {
  return (
    <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-[900]">
      <p
        className={
          variant === 'pill'
            ? 'text-[11px] font-mono text-slate-500 uppercase tracking-widest bg-slate-950/80 px-3 py-1 rounded'
            : 'text-[11px] font-mono text-slate-600 uppercase tracking-widest'
        }
      >
        {children}
      </p>
    </div>
  );
}
