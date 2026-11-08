import type { CaseData, SuspectId, UntrustedJson } from '../../types';
import { newCaseId, suggestCaseCode } from '../../lib/caseIdentity';

/** Płeć nowej osoby jest pusta, dopóki nie podpowie jej imię i nazwisko albo nie wybierze jej autor. */
export const UNSET_GENDER = '' as unknown as CaseData['suspects'][number]['gender'];

/** Pusty szkielet nowej sprawy. `id` i `caseCode` nadaje `createCaseTemplate`, żeby każda sprawa dostała własny kod. */
export const CASE_SKELETON: Omit<CaseData, 'id' | 'caseCode'> = {
  caseTitle: '',
  synopsis: '',
  crimeDate: new Date().toISOString().slice(0, 10),
  victim: { fullName: '', role: '', deathTime: '21:00–23:00' },
  timelineConfig: {
    startHour: 18,
    endHour: 2,
    displayDate: '',
    crimeWindow: { start: '21:00', end: '23:00' },
  },
  mapConfig: { center: { lat: 52.2297, lng: 21.0122 }, zoom: 12 },
  knownLocations: {},
  suspects: [
    {
      id: 'S1',
      fullName: '',
      role: '',
      color: 'rose',
      gender: UNSET_GENDER,
      publicProfile: '',
      scenarioTruthful: true,
      scenarioNotes: '',
    },
    {
      id: 'S2',
      fullName: '',
      role: '',
      color: 'cyan',
      gender: UNSET_GENDER,
      publicProfile: '',
      scenarioTruthful: true,
      scenarioNotes: '',
    },
  ],
  keyEvidence: [],
  szczegolowePerSuspect: {},
  confrontationSequence: [],
  verificationQuestions: [],
  verdictTemplate: '',
};

/** Tworzy szkielet nowej sprawy przy otwarciu edytora. `existingCodes` służy do zaproponowania wolnego kodu. */
export function createCaseTemplate(existingCodes: string[]): CaseData {
  return {
    ...JSON.parse(JSON.stringify(CASE_SKELETON)),
    id: newCaseId(),
    caseCode: suggestCaseCode(existingCodes),
  };
}

/** Szkic nowej sprawy w pamięci przeglądarki do chwili zapisu — przeżywa zamknięcie edytora i odświeżenie strony. */
export const DRAFT_KEY = 'wp_case_editor_draft';

export function loadDraft(): CaseData | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && typeof parsed.id === 'string' && typeof parsed.caseCode === 'string'
      ? (parsed as CaseData)
      : null;
  } catch {
    return null;
  }
}

export function saveDraft(draft: CaseData): void {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // Brak dostępu do pamięci — szkic nie przetrwa zamknięcia.
  }
}

export function clearDraft(): void {
  try {
    localStorage.removeItem(DRAFT_KEY);
  } catch {
    // Brak dostępu do pamięci nie blokuje zapisu.
  }
}

export const VALID_SUSPECT_IDS = new Set(['S1', 'S2', 'S3', 'S4']);
export const SUSPECT_ID_ORDER: SuspectId[] = ['S1', 'S2', 'S3', 'S4'];
/** Sprawdza strukturę CaseData. Zwraca listę błędów (pusta = OK). */
export function validateCase(data: UntrustedJson): string[] {
  const errors: string[] = [];
  const req = (cond: boolean, msg: string) => {
    if (!cond) errors.push(msg);
  };

  req(typeof data === 'object' && data !== null, 'Dokument musi być obiektem.');
  if (typeof data !== 'object' || data === null) return errors;

  req(typeof data.caseTitle === 'string' && data.caseTitle.trim().length > 0, 'Podaj tytuł sprawy.');
  req(typeof data.caseCode === 'string' && data.caseCode.trim().length > 0, 'Podaj kod sprawy.');
  req(typeof data.synopsis === 'string' && data.synopsis.trim().length > 0, 'Podaj opis zdarzenia.');
  req(typeof data.crimeDate === 'string' && data.crimeDate.length > 0, 'Podaj datę zbrodni.');
  req(
    data.victim && typeof data.victim.fullName === 'string' && data.victim.fullName.trim().length > 0,
    'Podaj imię i nazwisko ofiary.'
  );

  const tc = data.timelineConfig;
  req(!!tc, 'Brak konfiguracji osi czasu.');
  if (tc) {
    req(typeof tc.startHour === 'number', 'Oś czasu: godzina początkowa musi być liczbą.');
    req(typeof tc.endHour === 'number', 'Oś czasu: godzina końcowa musi być liczbą.');
    req(typeof tc.displayDate === 'string' && tc.displayDate.length > 0, 'Oś czasu: podaj wyświetlaną datę.');
  }

  const suspects = data.suspects;
  req(
    Array.isArray(suspects) && suspects.length >= 1 && suspects.length <= 4,
    'Wymaganych jest od 1 do 4 podejrzanych.'
  );
  if (Array.isArray(suspects)) {
    const ids = new Set<string>();
    let liars = 0;
    let hasScenario = false;
    for (const s of suspects) {
      if (!VALID_SUSPECT_IDS.has(s?.id)) errors.push(`Podejrzany ma niepoprawny identyfikator "${s?.id}".`);
      if (ids.has(s?.id)) errors.push(`Zduplikowany identyfikator podejrzanego "${s?.id}".`);
      ids.add(s?.id);
      if (s?.scenarioTruthful === false) liars++;
      if (typeof s?.scenarioNotes === 'string' && s.scenarioNotes.trim()) hasScenario = true;
      if (typeof s?.fullName !== 'string' || !s.fullName.trim())
        errors.push(`Podejrzany ${s?.id}: podaj imię i nazwisko.`);
      if (s?.gender !== 'M' && s?.gender !== 'F') errors.push(`Podejrzany ${s?.id}: wybierz płeć.`);
    }
    // Scenariusz testowy jest opcjonalny, ale gdy jest wypełniony — najwyżej jeden „kłamca”.
    req(
      !hasScenario || liars <= 1,
      `Scenariusz testowy: co najwyżej jeden podejrzany może być oznaczony jako kłamca (zaznaczono: ${liars}).`
    );
  }

  const evidence = data.keyEvidence;
  req(Array.isArray(evidence) && evidence.length >= 1, 'Dodaj co najmniej jeden dowód.');
  if (Array.isArray(evidence)) {
    let scenes = 0;
    let confrontable = 0;
    for (const e of evidence) {
      if (typeof e?.label !== 'string' || !e.label.trim()) errors.push('Każdy dowód musi mieć nazwę.');
      if (typeof e?.description !== 'string' || !e.description.trim())
        errors.push(`Dowód "${e?.label ?? '?'}": podaj opis.`);
      if (e?.kind !== undefined && e.kind !== 'exhibit' && e.kind !== 'scene') {
        errors.push(`Dowód "${e?.label ?? '?'}": rola musi być "exhibit" albo "scene".`);
      }
      if (e?.kind === 'scene') scenes += 1;
      else confrontable += 1;
    }
    // Sprawa ma jedno miejsce znalezienia ciała.
    req(scenes <= 1, `Tylko jeden dowód może być oznaczony jako miejsce znalezienia ciała (oznaczono: ${scenes}).`);
    // Sprawa z samym miejscem ujawnienia nie ma czym konfrontować.
    req(
      evidence.length === 0 || confrontable >= 1,
      'Dodaj co najmniej jeden dowód do konfrontacji — sprawa złożona wyłącznie z miejsca znalezienia ciała nie da się przesłuchać.'
    );
  }
  const evidenceIds = new Set<string>(Array.isArray(evidence) ? evidence.map((e: UntrustedJson) => e?.id) : []);

  // Odwołania do nieistniejących podejrzanych (dotyczy edycji JSON; formularz czyści je w removeSuspect).
  const suspectIds = new Set<string>(Array.isArray(suspects) ? suspects.map((s: UntrustedJson) => s?.id) : []);
  if (Array.isArray(evidence)) {
    for (const e of evidence) {
      // Miejsce znalezienia ciała nie musi być przypisane do osoby.
      if (e?.kind !== 'scene' && Array.isArray(e?.suspectIds) && e.suspectIds.length === 0) {
        errors.push(`Dowód "${e?.label ?? e?.id ?? '?'}": zaznacz co najmniej jednego podejrzanego, którego dotyczy.`);
      }
      if (Array.isArray(e?.suspectIds)) {
        for (const sid of e.suspectIds) {
          if (!suspectIds.has(sid))
            errors.push(`Dowód "${e?.label ?? e?.id ?? '?'}": wskazuje nieistniejącego podejrzanego "${sid}".`);
        }
      }
      if (e?.confrontation?.targetSuspectId && !suspectIds.has(e.confrontation.targetSuspectId)) {
        errors.push(
          `Dowód "${e?.label ?? e?.id ?? '?'}": konfrontacja wskazuje nieistniejącego podejrzanego "${e.confrontation.targetSuspectId}".`
        );
      }
    }
  }
  if (Array.isArray(data.verificationQuestions)) {
    for (const vq of data.verificationQuestions) {
      if (vq?.targetSuspectId && !suspectIds.has(vq.targetSuspectId)) {
        errors.push(`Pytanie weryfikacyjne wskazuje nieistniejącego podejrzanego "${vq.targetSuspectId}".`);
      }
    }
  }
  if (data.szczegolowePerSuspect && typeof data.szczegolowePerSuspect === 'object') {
    for (const sid of Object.keys(data.szczegolowePerSuspect)) {
      if (!suspectIds.has(sid))
        errors.push(`Pytania szczegółowe zawierają wpis dla nieistniejącego podejrzanego "${sid}".`);
    }
  }

  const seq = data.confrontationSequence;
  if (Array.isArray(seq)) {
    for (const id of seq) {
      if (!evidenceIds.has(id)) errors.push(`Sekwencja konfrontacji wskazuje nieistniejący dowód "${id}".`);
    }
  }

  return errors;
}

/** Slug z tekstu (id dowodów). */
export const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(
      /[ąćęłńóśźż]/g,
      (c) => ({ ą: 'a', ć: 'c', ę: 'e', ł: 'l', ń: 'n', ó: 'o', ś: 's', ź: 'z', ż: 'z' })[c] ?? c
    )
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);

/** Uzupełnia pola generowane przed zapisem. Pytania, konfrontacje i werdykt powstają w trakcie przesłuchania. */
export function finalizeDraft(draft: CaseData): CaseData {
  const d: CaseData = JSON.parse(JSON.stringify(draft));

  // Stałe id także dla sprawy wklejonej jako JSON.
  if (!d.id) d.id = newCaseId();

  // Pola scenariusza zostają puste — pipeline generuje je z danych sprawy.
  d.confrontationSequence = d.confrontationSequence ?? [];
  d.szczegolowePerSuspect = d.szczegolowePerSuspect ?? {};
  d.verificationQuestions = d.verificationQuestions ?? [];
  d.verdictTemplate = d.verdictTemplate ?? '';

  return d;
}
