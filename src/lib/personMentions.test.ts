/** Rozpoznanie osoby w tekście decyduje, czy potwierdzający jest podmiotem potwierdzanego faktu.
 *  Musi działać w każdym przypadku gramatycznym i nie może mylić osób o tym samym nazwisku. */

import { describe, expect, it } from 'vitest';
import { mentionsPerson } from './personMentions';

const agnieszka = { fullName: 'Agnieszka Rams', gender: 'F' as const };
const marek = { fullName: 'Marek Duda', gender: 'M' as const };
const ewa = { fullName: 'Ewa Zduniak', gender: 'F' as const };
const henryk = { fullName: 'Henryk Zduniak' };
const people = [agnieszka, marek, ewa, henryk];

describe('mentionsPerson', () => {
  it('rozpoznaje osobę w różnych przypadkach gramatycznych', () => {
    expect(mentionsPerson('Agnieszka Rams była w galerii o 19:45.', agnieszka, people)).toBe(true);
    expect(mentionsPerson('Ochroniarz widział Agnieszkę Rams przy wyjściu.', agnieszka, people)).toBe(true);
    expect(mentionsPerson('Rozmawiał z Agnieszką Rams.', agnieszka, people)).toBe(true);
    expect(mentionsPerson('Alibi Marka Dudy potwierdza pracownica.', marek, people)).toBe(true);
    expect(mentionsPerson('Spotkał się z Markiem Dudą.', marek, people)).toBe(true);
    expect(mentionsPerson('Alibi Ewy Zduniak potwierdza sąsiadka.', ewa, people)).toBe(true);
  });

  it('nie myli osób o tym samym nazwisku — ofiary i żony', () => {
    expect(mentionsPerson('Henryk Zduniak zginął w magazynie.', ewa, people)).toBe(false);
    expect(mentionsPerson('Żona Zduniaka była w domu.', ewa, people)).toBe(false);
    expect(mentionsPerson('Ewa Zduniak była w domu.', ewa, people)).toBe(true);
  });

  it('samo nazwisko wystarcza, gdy nikt inny w sprawie go nie nosi', () => {
    expect(mentionsPerson('Rams oddała klucz o 20:10.', agnieszka, people)).toBe(true);
  });

  it('nie znajduje osoby, której w tekście nie ma', () => {
    expect(mentionsPerson('Marek Duda zamykał kawiarnię razem z pracownicą.', agnieszka, people)).toBe(false);
  });
});
