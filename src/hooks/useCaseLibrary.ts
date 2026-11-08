import { useMemo, useState } from 'react';
import { AVAILABLE_CASES } from '../cases';
import { loadCustomCases, persistCustomCases } from '../lib/caseStorage';
import type { CaseData } from '../types';

/** Biblioteka spraw: wbudowane i własne z localStorage, z komunikatem o błędzie zapisu albo odczytu. */
export function useCaseLibrary() {
  const initialLoad = useMemo(() => loadCustomCases(), []);
  const [customCases, setCustomCases] = useState<CaseData[]>(initialLoad.cases);
  const [storageNotice, setStorageNotice] = useState<string | null>(() => {
    const parts = [initialLoad.error, ...initialLoad.notes].filter(Boolean) as string[];
    return parts.length > 0 ? parts.join(' ') : null;
  });

  // Własne sprawy zastępują wbudowane o tym samym `id`, nowe są dopisane na końcu.
  const allCases = useMemo(() => {
    const customById = new Map(customCases.map((c) => [c.id, c]));
    const merged = AVAILABLE_CASES.map((c) => customById.get(c.id) ?? c);
    const builtinIds = new Set(AVAILABLE_CASES.map((c) => c.id));
    const extras = customCases.filter((c) => !builtinIds.has(c.id));
    return [...merged, ...extras];
  }, [customCases]);

  const isCustomCase = (id: string) => customCases.some((c) => c.id === id);

  // Nieudany zapis zgłaszamy — sprawa zostaje tylko do odświeżenia strony.
  const persist = (next: CaseData[]) => {
    const result = persistCustomCases(next);
    setStorageNotice(result.ok ? null : result.message);
    setCustomCases(next);
  };

  const saveCase = (caseData: CaseData) => persist([...customCases.filter((x) => x.id !== caseData.id), caseData]);
  const removeCase = (id: string) => persist(customCases.filter((x) => x.id !== id));

  return { allCases, isCustomCase, storageNotice, setStorageNotice, saveCase, removeCase };
}
