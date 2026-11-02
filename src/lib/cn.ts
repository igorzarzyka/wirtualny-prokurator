import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

/** Łączy klasy Tailwind i rozwiązuje konflikty (np. dwa różne `px-*`). */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
