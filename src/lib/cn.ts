import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

/** Łączy klasy Tailwind, rozwiązując konflikty (np. dwa różne `px-*`) — używane
 *  wszędzie tam, gdzie klasa CSS zależy od warunku (stan aktywny, hover, itp.). */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
