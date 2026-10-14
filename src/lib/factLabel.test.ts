/** Podpisy faktów — nazwy osób sprawy w nazwach swobodnych wracają do wielkiej litery. */

import { describe, expect, it } from 'vitest';
import { testCase } from './factFixtures';
import { restoreNames } from './factLabel';


describe('restoreNames — imiona i nazwiska w nazwach swobodnych', () => {
  it('„samochód adama pierwszego" → wielkie litery w każdej odmianie; zwykłe słowa bez zmian', () => {
    const caseData = testCase();
    expect(restoreNames('samochód adama pierwszego', caseData)).toBe('samochód Adama Pierwszego');
    expect(restoreNames('klucz do magazynu', caseData)).toBe('klucz do magazynu');
  });
});
