import { describe, expect, it } from 'vitest';
import { quoteAppearsInText } from '../../../src/lib/textLabels';

describe('quoteAppearsInText', () => {
  const answer = 'Nie planowałem tego. To wymknęło się spod kontroli, uderzyłem go statuetką.';

  it('przyjmuje cytat dosłowny i z inną interpunkcją', () => {
    expect(quoteAppearsInText('uderzyłem go statuetką', answer)).toBe(true);
    expect(quoteAppearsInText('To wymknęło się spod kontroli!', answer)).toBe(true);
  });

  it('odrzuca cytat, którego w odpowiedzi nie ma', () => {
    expect(quoteAppearsInText('Przyznaję się do zabójstwa z premedytacją', answer)).toBe(false);
  });
});
