/** Nazwisko z pełnego imienia (ostatni wyraz). */
export function lastName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/);
  return parts[parts.length - 1] ?? fullName;
}

/** Zwrot do świadka: „Panie Kowalski” albo „Pani Kowalska”. */
export function formalAddress(person: { fullName: string; gender?: string }): string {
  const surname = lastName(person.fullName);
  return person.gender === 'F' ? `Pani ${surname}` : `Panie ${surname}`;
}
