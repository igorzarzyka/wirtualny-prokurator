import { CaseData, CharacterBrief } from '../types';

/** Kontekst sprawy dla promptów: opis sprawy, profile osób i chronologia wpisane przez autora w formularzu. */

const SYNOPSIS_LIMIT = 900;
const PROFILE_LIMIT = 400;
const TIMELINE_ROWS = 8;

function trim(text: string | undefined, limit: number): string {
  const t = (text ?? '').trim();
  if (!t) return '';
  return t.length > limit ? `${t.slice(0, limit - 1)}…` : t;
}

/** Buduje blok kontekstu sprawy do promptu. Gdy podano `target`, dostaje on osobną sekcję. */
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

/** Czy dane sprawy opisują jakąś relację świadka z ofiarą, o którą można zapytać. */
export function hasRelationshipContext(caseData: CaseData, target: CharacterBrief): boolean {
  const material = `${target.role} ${target.publicProfile ?? ''} ${caseData.synopsis ?? ''}`.trim();
  return material.length >= 30;
}
