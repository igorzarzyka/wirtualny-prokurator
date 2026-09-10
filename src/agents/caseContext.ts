import { CaseData, CharacterBrief } from '../types';

/** Kontekst sprawy podawany modelom w promptach.
 *
 *  Powód istnienia: `caseData.synopsis`, `CharacterBrief.publicProfile` i
 *  `caseData.historicalTimeline` były wypełniane przez autora w formularzu, ale NIE CZYTAŁ ICH
 *  ŻADEN prompt — prokurator znał wyłącznie imię i rolę świadka. Dlatego nigdy nie pytał o
 *  relację z ofiarą ani o interes w sprawie: po prostu nie wiedział, że jakakolwiek relacja
 *  istnieje. Wpięcie tych pól nie łamie zasady „autor nie deklaruje sprawcy" — to są jawne
 *  fakty sprawy, znane przed przesłuchaniem, a nie odpowiedź na pytanie kto zabił. */

const SYNOPSIS_LIMIT = 900;
const PROFILE_LIMIT = 400;
const TIMELINE_ROWS = 8;

function trim(text: string | undefined, limit: number): string {
  const t = (text ?? '').trim();
  if (!t) return '';
  return t.length > limit ? `${t.slice(0, limit - 1)}…` : t;
}

/** Blok kontekstu do wklejenia w prompt. `target` (gdy podany) dostaje własną sekcję,
 *  bo to o jego relacji z ofiarą prokurator ma umieć zapytać. */
export function buildCaseContextBlock(caseData: CaseData, target?: CharacterBrief): string {
  const lines: string[] = [];

  lines.push(`Sprawa: ${caseData.caseTitle} (${caseData.caseCode}).`);
  lines.push(
    `Ofiara: ${caseData.victim.fullName} — ${caseData.victim.role}. Okno zgonu: ${caseData.victim.deathTime}, data: ${caseData.crimeDate}.`
  );

  const synopsis = trim(caseData.synopsis, SYNOPSIS_LIMIT);
  if (synopsis) lines.push(`Ustalenia śledztwa przed przesłuchaniem:\n${synopsis}`);

  if (target) {
    const profile = trim(target.publicProfile, PROFILE_LIMIT);
    lines.push(
      `Przesłuchiwany: ${target.fullName} — ${target.role}.${profile ? ` Co o nim wiadomo: ${profile}` : ''}`
    );
  }

  const others = caseData.suspects.filter((s) => !target || s.id !== target.id);
  if (others.length > 0) {
    lines.push(
      `Pozostali przesłuchiwani: ${others.map((s) => `${s.fullName} (${s.role})`).join(', ')}.`
    );
  }

  const timeline = (caseData.historicalTimeline ?? []).slice(0, TIMELINE_ROWS);
  if (timeline.length > 0) {
    lines.push(
      `Chronologia sprawy:\n${timeline.map((t) => `  ${t.date} — ${t.event}`).join('\n')}`
    );
  }

  lines.push(
    'Wszystko powyższe to fakty ustalone PRZED przesłuchaniem — możesz się do nich odwoływać. ' +
      'NIE wymyślaj niczego poza nimi i poza tym, co powiedzieli świadkowie.'
  );

  return lines.join('\n');
}

/** Czy z danych sprawy wynika JAKAKOLWIEK relacja świadka z ofiarą, o którą da się zapytać.
 *  Gdy autor nie napisał nic poza imieniem, pytanie o motyw byłoby zmyślaniem — wtedy
 *  prokurator ma wybrać inny wątek. */
export function hasRelationshipContext(caseData: CaseData, target: CharacterBrief): boolean {
  const material = `${target.role} ${target.publicProfile ?? ''} ${caseData.synopsis ?? ''}`.trim();
  return material.length >= 30;
}
