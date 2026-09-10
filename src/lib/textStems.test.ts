import { describe, expect, it } from 'vitest';
import { quoteAppearsInText, sharesStem } from './textLabels';

describe('sharesStem', () => {
  it('łączy odmiany tego samego słowa', () => {
    expect(sharesStem('Skradziony laptop ofiary', 'Zabranie laptopa i gotówki')).toBe(true);
    expect(sharesStem('Odcisk na statuetce', 'Statuetka z krwią')).toBe(true);
  });

  it('nie łączy słów, które mają tylko wspólny przedrostek', () => {
    expect(sharesStem('Przyjęcie w biurze', 'Przyjazd taksówką')).toBe(false);
    expect(sharesStem('Rozmowa z ofiarą', 'Rozmieszczenie gości')).toBe(false);
  });
});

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
