/**
 * Stan zwinięcia legendy (graf, mapa, oś czasu) zapamiętany w przeglądarce. Za pierwszym razem legenda jest
 * rozwinięta, potem domyślnie zwinięta.
 */

import { useState } from 'react';

const PREFIX = 'vp:legend:';

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(PREFIX + key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(PREFIX + key, value);
  } catch {
    // brak pamięci przeglądarki — stan tylko w tej sesji
  }
}

export function useLegendOpen(key: string): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState<boolean>(() => {
    const stored = read(key);
    if (stored === null) {
      // Pierwsze otwarcie: pokazujemy, a następnym razem zwijamy.
      write(key, 'closed');
      return true;
    }
    return stored === 'open';
  });
  const set = (value: boolean) => {
    setOpen(value);
    write(key, value ? 'open' : 'closed');
  };
  return [open, set];
}
