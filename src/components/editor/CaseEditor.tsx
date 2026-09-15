import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  Save,
  X,
  AlertCircle,
  FileJson,
  ClipboardList,
  ChevronDown,
  Plus,
  Trash2,
  User,
  FileText,
  Clock,
} from 'lucide-react';
import { CaseData, GeoLocation, SuspectId } from '../../types';
import { geocodeDetailed } from '../../agents/Geocoder';
import { newCaseId, suggestCaseCode } from '../../lib/caseIdentity';
import { genderConflict, suggestGender } from '../../lib/polishNames';

/** Płeć nowej osoby jest PUSTA, dopóki nie podpowie jej imię i nazwisko albo nie wybierze jej
 *  autor — walidacja „wybierz płeć" działa dopiero wtedy. Dawny domyślny „mężczyzna" przechodził
 *  walidację po cichu i psuł odmianę w raporcie oraz formy w przesłuchaniu. */
const UNSET_GENDER = '' as unknown as CaseData['suspects'][number]['gender'];

interface Props {
  /** null = nowa sprawa (edytor startuje z pustego szkieletu). */
  initialCase: CaseData | null;
  /** Kody już zajęte przez inne sprawy — do zaproponowania wolnego kodu i do walidacji. */
  existingCodes?: string[];
  onSave: (caseData: CaseData) => void;
  onClose: () => void;
}

/** Pusty szkielet nowej sprawy — formularz wypełnia go danymi użytkownika.
 *  `id` i `caseCode` są nadawane w `createCaseTemplate`, a NIE tutaj: gdy powstawały w zasięgu
 *  modułu, wyliczały się raz na załadowanie strony, więc dwie sprawy założone bez odświeżenia
 *  dostawały ten sam kod — a ponieważ kod był kluczem zapisu, druga nadpisywała pierwszą. */
const CASE_SKELETON: Omit<CaseData, 'id' | 'caseCode'> = {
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

/** Tworzy szkielet nowej sprawy — wołane przy OTWARCIU edytora, nie przy imporcie modułu.
 *  `existingCodes` służy tylko do zaproponowania kodu, który nie jest jeszcze zajęty. */
function createCaseTemplate(existingCodes: string[]): CaseData {
  return {
    ...JSON.parse(JSON.stringify(CASE_SKELETON)),
    id: newCaseId(),
    caseCode: suggestCaseCode(existingCodes),
  };
}

/** Szkic NOWEJ sprawy trzymany w pamięci przeglądarki do chwili zapisu.
 *
 *  Powód istnienia: zamknięcie edytora przed zapisem gubiło cały formularz, a ponowne otwarcie
 *  losowało nowy kod sprawy — użytkownik widział na starcie jeden kod, a w raporcie inny,
 *  i nie miał jak tego powiązać. Teraz kod nadany przy pierwszym otwarciu przeżywa zamknięcie
 *  edytora i odświeżenie strony, aż do zapisu albo świadomego „zacznij od nowa". */
const DRAFT_KEY = 'wp_case_editor_draft';

function loadDraft(): CaseData | null {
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

function saveDraft(draft: CaseData): void {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // Brak pamięci albo zablokowany zapis — szkic po prostu nie przetrwa zamknięcia edytora.
  }
}

function clearDraft(): void {
  try {
    localStorage.removeItem(DRAFT_KEY);
  } catch {
    // Jak wyżej: brak dostępu do pamięci nie może blokować zapisu sprawy.
  }
}

const VALID_SUSPECT_IDS = new Set(['S1', 'S2', 'S3', 'S4']);
const SUSPECT_ID_ORDER: SuspectId[] = ['S1', 'S2', 'S3', 'S4'];
const COLOR_OPTIONS: Array<{ value: string; label: string; dot: string }> = [
  { value: 'rose', label: 'Różowy', dot: 'bg-rose-500' },
  { value: 'cyan', label: 'Błękitny', dot: 'bg-cyan-500' },
  { value: 'amber', label: 'Bursztynowy', dot: 'bg-amber-500' },
  { value: 'violet', label: 'Fioletowy', dot: 'bg-violet-500' },
  { value: 'emerald', label: 'Zielony', dot: 'bg-emerald-500' },
];

/** Waliduje strukturę CaseData. Zwraca listę błędów po polsku (pusta = OK). */
function validateCase(data: any): string[] {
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
    // Notatki testowe są opcjonalne — prawdziwa sprawa nie zna odpowiedzi z góry. Jeśli ktoś
    // jednak wypełnia scenariusz testowy (do trybu automatycznego), musi być spójny: co najwyżej
    // jeden "kłamca" — nie wymagamy już, żeby KAŻDA sprawa miała dokładnie jednego.
    req(!hasScenario || liars <= 1, `Scenariusz testowy: co najwyżej jeden podejrzany może być oznaczony jako kłamca (zaznaczono: ${liars}).`);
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
    // Sprawa ma JEDNO miejsce znalezienia ciała. Dwa oznaczone dawałyby dwie czerwone pinezki
    // i dwa różne konteksty zdarzenia — nie do rozstrzygnięcia ani dla mapy, ani dla prokuratora.
    req(scenes <= 1, `Tylko jeden dowód może być oznaczony jako miejsce znalezienia ciała (oznaczono: ${scenes}).`);
    // Sprawa złożona wyłącznie z miejsca ujawnienia nie ma czym konfrontować — przesłuchanie
    // przeszłoby od razu do werdyktu, a autor nie dowiedziałby się dlaczego.
    req(
      evidence.length === 0 || confrontable >= 1,
      'Dodaj co najmniej jeden dowód do konfrontacji — sprawa złożona wyłącznie z miejsca znalezienia ciała nie da się przesłuchać.'
    );
  }
  const evidenceIds = new Set<string>(Array.isArray(evidence) ? evidence.map((e: any) => e?.id) : []);

  // Siatka bezpieczeństwa na martwe referencje do usuniętych/nieistniejących podejrzanych —
  // przez UI formularza chroni przed tym removeSuspect (czyści referencje przy usuwaniu), ale
  // to jedyna linia obrony dla ręcznej edycji w trybie JSON, która nie przechodzi przez ten kod.
  const suspectIds = new Set<string>(Array.isArray(suspects) ? suspects.map((s: any) => s?.id) : []);
  if (Array.isArray(evidence)) {
    for (const e of evidence) {
      // Miejsce znalezienia ciała z natury nie dotyczy konkretnej osoby — wymaganie przypisania
      // blokowało zapis KAŻDEJ sprawy, w której autor je oznaczył.
      if (e?.kind !== 'scene' && Array.isArray(e?.suspectIds) && e.suspectIds.length === 0) {
        errors.push(`Dowód "${e?.label ?? e?.id ?? '?'}": zaznacz co najmniej jednego podejrzanego, którego dotyczy.`);
      }
      if (Array.isArray(e?.suspectIds)) {
        for (const sid of e.suspectIds) {
          if (!suspectIds.has(sid)) errors.push(`Dowód "${e?.label ?? e?.id ?? '?'}": wskazuje nieistniejącego podejrzanego "${sid}".`);
        }
      }
      if (e?.confrontation?.targetSuspectId && !suspectIds.has(e.confrontation.targetSuspectId)) {
        errors.push(`Dowód "${e?.label ?? e?.id ?? '?'}": konfrontacja wskazuje nieistniejącego podejrzanego "${e.confrontation.targetSuspectId}".`);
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
      if (!suspectIds.has(sid)) errors.push(`Pytania szczegółowe zawierają wpis dla nieistniejącego podejrzanego "${sid}".`);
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

/** Slug z tekstu — do generowania id dowodów. */
const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[ąćęłńóśźż]/g, (c) => ({ ą: 'a', ć: 'c', ę: 'e', ł: 'l', ń: 'n', ó: 'o', ś: 's', ź: 'z', ż: 'z' })[c] ?? c)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);

/** Uzupełnia pola generowane automatycznie przed zapisem.
 *  Pytania, konfrontacje i werdykt generuje prokurator (LLM) w trakcie przesłuchania —
 *  z formularza trafiają wyłącznie fakty sprawy. */
function finalizeDraft(draft: CaseData): CaseData {
  const d: CaseData = JSON.parse(JSON.stringify(draft));

  // Sprawa musi mieć trwałą tożsamość, nawet gdy przyszła z ręcznie wklejonego JSON-a.
  if (!d.id) d.id = newCaseId();

  // więc wymyślone tu krawędzie "pierwszy dowód → reszta" i tak nigdy nie były odczytywane.

  // Pola scenariuszowe zostają puste — pipeline generuje je w runtime z danych sprawy.
  d.confrontationSequence = d.confrontationSequence ?? [];
  d.szczegolowePerSuspect = d.szczegolowePerSuspect ?? {};
  d.verificationQuestions = d.verificationQuestions ?? [];
  d.verdictTemplate = d.verdictTemplate ?? '';

  return d;
}

// ── Drobne komponenty formularza ─────────────────────────────────────────────

const inputCls =
  'w-full bg-slate-950 border border-slate-700 focus:border-cyan-500 focus:outline-none rounded-lg px-2.5 py-1.5 text-[12px] text-slate-200 placeholder:text-slate-600';
const labelCls = 'block text-[9px] font-bold uppercase tracking-widest text-slate-500 mb-1';

const Field: React.FC<{
  label: string;
  value: string | number;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
  disabled?: boolean;
  hint?: string;
}> = ({ label, value, onChange, placeholder, type = 'text', disabled, hint }) => (
  <div>
    <label className={labelCls}>
      {label}
      {hint && <span className="ml-1 normal-case font-normal text-slate-600">({hint})</span>}
    </label>
    <input
      type={type}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className={`${inputCls} ${disabled ? 'opacity-50 cursor-not-allowed' : ''}`}
    />
  </div>
);

/** `<select>` stylowany spójnie z resztą formularza (appearance-none + własny chevron).
 *  Zastrzeżenie: sama OTWARTA lista opcji nadal renderuje się natywnie przez przeglądarkę
 *  we wszystkich silnikach — to fundamentalne ograniczenie CSS, nie luka w tym komponencie. */
const Select: React.FC<{
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: Array<{ value: string; label: string }>;
}> = ({ label, value, onChange, options }) => (
  <div>
    <label className={labelCls}>{label}</label>
    <div className="relative">
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${inputCls} appearance-none pr-7 cursor-pointer`}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <ChevronDown className="w-3.5 h-3.5 text-slate-500 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
    </div>
  </div>
);

/** Lokalizacja dowodu: adres wpisuje autor, współrzędne przychodzą WYŁĄCZNIE z geokodowania.
 *
 *  Dawniej samo wpisanie pierwszego znaku w to pole tworzyło obiekt `location` ze środka mapy
 *  sprawy. Skutek był ten sam w każdej sprawie: wszystkie niezgeokodowane dowody sklejały się
 *  w jedną pinezkę w centrum miasta i wyglądały jak ustalone miejsca. Teraz adres i współrzędne
 *  są rozdzielone — adres bez współrzędnych to poprawny, jawnie pokazywany stan.
 *
 *  Statusy geokodera są rozróżnione, bo wcześniej „nie znaleziono" i „padła sieć" mówiły
 *  użytkownikowi dokładnie to samo zdanie, a to dwa różne problemy z dwoma różnymi krokami. */
const EvidenceLocationField: React.FC<{
  address: string;
  location: GeoLocation | undefined;
  biasCenter?: { lat: number; lng: number };
  onAddressChange: (address: string) => void;
  onResolved: (loc: GeoLocation) => void;
  onClear: () => void;
}> = ({ address, location, biasCenter, onAddressChange, onResolved, onClear }) => {
  const [status, setStatus] = useState<'idle' | 'loading' | 'not_found' | 'error'>('idle');
  const [farInfo, setFarInfo] = useState<{ km: number; address: string } | null>(null);
  const [errorMessage, setErrorMessage] = useState('');

  const handleGeocode = async () => {
    if (!address.trim()) return;
    setStatus('loading');
    setFarInfo(null);
    const outcome = await geocodeDetailed(address, biasCenter);
    if (outcome.status === 'ok') {
      onResolved(outcome.location);
      setStatus('idle');
    } else if (outcome.status === 'far') {
      // Miejsce ZNALEZIONE, tylko daleko. Alibi 300 km od miejsca zbrodni to materiał
      // dowodowy, nie błąd — przyjmujemy je i tylko prosimy autora o potwierdzenie.
      onResolved(outcome.location);
      setStatus('idle');
      setFarInfo({ km: Math.round(outcome.distanceKm), address: outcome.location.address });
    } else if (outcome.status === 'not_found') {
      setStatus('not_found');
    } else {
      setErrorMessage(outcome.message);
      setStatus('error');
    }
  };

  return (
    <div>
      <label className={labelCls}>
        Miejsce dowodu{' '}
        <span className="normal-case font-normal text-slate-600">
          (opcjonalnie — bez geokodowania miejsce zostaje w aktach, ale nie pojawi się na mapie)
        </span>
      </label>
      <div className="flex gap-2 items-center">
        <input
          value={address}
          onChange={(e) => {
            onAddressChange(e.target.value);
            if (status !== 'loading') setStatus('idle');
          }}
          // Geokodowanie startuje po opuszczeniu pola, więc autor nie musi pamiętać o przycisku.
          // Throttling ~1 s siedzi w samym geokoderze, więc szybkie przejście tabem po wielu
          // dowodach jest bezpieczne dla limitów Nominatim.
          onBlur={() => {
            if (address.trim() && !location && status === 'idle') void handleGeocode();
          }}
          placeholder="np. ul. Grzybowska 62, Warszawa"
          className={`${inputCls} flex-1`}
        />
        <button
          type="button"
          onClick={handleGeocode}
          disabled={!address.trim() || status === 'loading'}
          className="px-3 py-1.5 bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 rounded-lg text-[10px] font-bold uppercase tracking-widest disabled:opacity-30 transition-all shrink-0"
        >
          {status === 'loading' ? 'Szukam…' : location ? 'Ponów' : 'Geokoduj'}
        </button>
        <button
          type="button"
          onClick={() => {
            onClear();
            setFarInfo(null);
            setStatus('idle');
          }}
          disabled={!location}
          className="p-1.5 text-slate-600 hover:text-rose-400 disabled:opacity-30 shrink-0"
          title="Usuń współrzędne (adres zostaje)"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>
      {location && !farInfo && (
        <p className="text-[9px] font-mono text-emerald-500 mt-1">
          ✓ Na mapie: {location.lat.toFixed(4)}, {location.lng.toFixed(4)}
        </p>
      )}
      {location && farInfo && (
        <p className="text-[9px] font-mono text-amber-400 mt-1 leading-snug">
          ⚠ Znaleziono {farInfo.km} km od środka mapy sprawy: {farInfo.address}. Czy to właściwe miejsce?
          Jeśli nie — popraw adres i naciśnij „Ponów".
        </p>
      )}
      {!location && address.trim() !== '' && status === 'idle' && (
        <p className="text-[9px] font-mono text-slate-500 mt-1">
          Adres zapisany bez współrzędnych — dowód nie pojawi się na mapie.
        </p>
      )}
      {status === 'not_found' && (
        <p className="text-[9px] font-mono text-rose-400 mt-1">
          Nie znaleziono tego adresu w bazie OpenStreetMap — spróbuj dokładniejszego zapisu
          (ulica, numer, miasto). Adres zostaje w aktach mimo braku pinezki.
        </p>
      )}
      {status === 'error' && (
        <p className="text-[9px] font-mono text-amber-400 mt-1 leading-snug">
          Nie udało się połączyć z geokoderem ({errorMessage || 'błąd sieci'}). To NIE znaczy, że
          adres jest zły — spróbuj ponownie za chwilę.
        </p>
      )}
    </div>
  );
};

const Area: React.FC<{
  label: string;
  value: string;
  onChange: (v: string) => void;
  rows?: number;
  placeholder?: string;
  hint?: string;
}> = ({ label, value, onChange, rows = 3, placeholder, hint }) => (
  <div>
    <label className={labelCls}>
      {label}
      {hint && <span className="ml-1 normal-case font-normal text-slate-600">({hint})</span>}
    </label>
    <textarea
      value={value}
      rows={rows}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className={`${inputCls} resize-y custom-scrollbar`}
    />
  </div>
);

const Section: React.FC<{
  icon: React.ReactNode;
  title: string;
  subtitle?: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}> = ({ icon, title, subtitle, open, onToggle, children }) => (
  <div className="border border-slate-800 rounded-xl overflow-hidden bg-slate-950/40">
    <button
      type="button"
      onClick={onToggle}
      className="w-full flex items-center gap-3 px-4 py-3 hover:bg-slate-800/30 transition-all text-left"
    >
      <span className="text-cyan-400">{icon}</span>
      <span className="flex-1">
        <span className="block text-[12px] font-bold uppercase tracking-widest text-slate-200">{title}</span>
        {subtitle && <span className="block text-[10px] text-slate-500">{subtitle}</span>}
      </span>
      <ChevronDown className={`w-4 h-4 text-slate-500 transition-transform ${open ? 'rotate-180' : ''}`} />
    </button>
    {open && <div className="px-4 pb-4 space-y-3 border-t border-slate-800/60 pt-3">{children}</div>}
  </div>
);

// ── Główny komponent ─────────────────────────────────────────────────────────

export const CaseEditor: React.FC<Props> = ({ initialCase, existingCodes = [], onSave, onClose }) => {
  const [restoredDraft] = useState<CaseData | null>(() => (initialCase ? null : loadDraft()));
  const [draft, setDraft] = useState<CaseData>(() =>
    initialCase ? JSON.parse(JSON.stringify(initialCase)) : restoredDraft ?? createCaseTemplate(existingCodes)
  );
  const [showDraftNotice, setShowDraftNotice] = useState(restoredDraft !== null);
  // Szkic zapisujemy tylko dla NOWEJ sprawy — edycja istniejącej ma swój zapis w bibliotece.
  useEffect(() => {
    if (!initialCase) saveDraft(draft);
  }, [draft, initialCase]);

  const startFresh = () => {
    const fresh = createCaseTemplate(existingCodes);
    setDraft(fresh);
    if (mode === 'json') setJsonText(JSON.stringify(fresh, null, 2));
    setShowDraftNotice(false);
    setErrors([]);
  };
  const [mode, setMode] = useState<'form' | 'json'>('form');
  const [jsonText, setJsonText] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [openSections, setOpenSections] = useState<Set<string>>(new Set(['basic']));
  // Sekcja "scenariusz testowy AI" per podejrzany — domyślnie zwinięta, bo to opcjonalne
  // dane WYŁĄCZNIE do trybu automatycznego, nie część prawdziwej sprawy.
  const [openTestScenarios, setOpenTestScenarios] = useState<Set<string>>(new Set());
  // Ostrzeżenie o dowodach osieroconych przez usunięcie podejrzanego — pokazywane od razu,
  // a nie dopiero przy zapisie, kiedy autor już nie pamięta, co usunął.
  const [orphanWarning, setOrphanWarning] = useState<string | null>(null);

  const toggleSection = (id: string) =>
    setOpenSections((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const toggleTestScenario = (id: string) =>
    setOpenTestScenarios((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const patch = (p: Partial<CaseData>) => setDraft((prev) => ({ ...prev, ...p }));

  const switchMode = (target: 'form' | 'json') => {
    if (target === mode) return;
    if (target === 'json') {
      setJsonText(JSON.stringify(draft, null, 2));
      setMode('json');
      setErrors([]);
    } else {
      try {
        const parsed = JSON.parse(jsonText);
        setDraft(parsed);
        setMode('form');
        setErrors([]);
      } catch (e: any) {
        setErrors([`Nie można wrócić do formularza — błąd składni JSON: ${e?.message ?? e}`]);
      }
    }
  };

  const handleSave = () => {
    let candidate: CaseData;
    if (mode === 'json') {
      try {
        candidate = JSON.parse(jsonText);
      } catch (e: any) {
        setErrors([`Błąd składni JSON: ${e?.message ?? e}`]);
        return;
      }
    } else {
      candidate = finalizeDraft(draft);
    }
    const validationErrors = validateCase(candidate);
    // Kolizja kodu nie kasuje już żadnych danych (kluczem zapisu jest `id`), ale dwie sprawy
    // o tym samym numerze są na liście nie do rozróżnienia — dlatego blokujemy zapis.
    const code = typeof candidate.caseCode === 'string' ? candidate.caseCode.trim() : '';
    if (code && existingCodes.some((c) => c.trim() === code)) {
      validationErrors.push(`Sygnatura „${code}" jest już użyta w innej sprawie — nadaj inną.`);
    }
    if (validationErrors.length > 0) {
      setErrors(validationErrors);
      return;
    }
    setErrors([]);
    if (!initialCase) clearDraft();
    onSave(candidate);
  };

  // ── Mutatory sekcji ──
  const setSuspect = (idx: number, p: Partial<CaseData['suspects'][number]>) =>
    setDraft((prev) => ({
      ...prev,
      suspects: prev.suspects.map((s, i) => (i === idx ? { ...s, ...p } : s)),
    }));

  const setLiar = (idx: number) =>
    setDraft((prev) => ({
      ...prev,
      // Toggle: kliknięcie już zaznaczonego "kłamcy" wyłącza scenariusz (nikt nie jest kłamcą),
      // zamiast wymuszać dokładnie jednego — scenariusz testowy jest teraz opcjonalny.
      suspects: prev.suspects.map((s, i) => ({
        ...s,
        scenarioTruthful: i === idx ? (s.scenarioTruthful === false ? true : false) : true,
      })),
    }));

  const addSuspect = () =>
    setDraft((prev) => {
      if (prev.suspects.length >= 4) return prev;
      const usedIds = new Set(prev.suspects.map((s) => s.id));
      const freeId = SUSPECT_ID_ORDER.find((id) => !usedIds.has(id))!;
      const usedColors = new Set(prev.suspects.map((s) => s.color));
      const freeColor = COLOR_OPTIONS.find((c) => !usedColors.has(c.value))?.value ?? 'slate';
      return {
        ...prev,
        suspects: [
          ...prev.suspects,
          {
            id: freeId,
            fullName: '',
            role: '',
            color: freeColor,
            gender: UNSET_GENDER,
            publicProfile: '',
            scenarioTruthful: true,
            scenarioNotes: '',
          },
        ],
      };
    });

  /** Usuwając podejrzanego trzeba wyczyścić WSZYSTKIE odwołania do jego id — inaczej dowód/pytanie
   *  wskazujące na usunięty id po cichu nigdy nie trafia do konfrontacji (pickProsecutorAction
   *  w pipeline.ts nie znajduje `target`, więc bez ostrzeżenia przeskakuje prosto do werdyktu). */
  const removeSuspect = (idx: number) =>
    setDraft((prev) => {
      if (prev.suspects.length <= 1) return prev;
      const removedId = prev.suspects[idx].id;
      const { [removedId]: _dropped, ...restSzczegolowe } = prev.szczegolowePerSuspect;

      // Ostrzeżenie POKAZUJEMY w chwili usuwania, kiedy da się jeszcze cofnąć decyzję.
      // Wcześniej dowód, który po tej operacji przestawał kogokolwiek dotyczyć, cicho
      // wypadał z konfrontacji, a autor dowiadywał się o tym dopiero po przesłuchaniu.
      const orphaned = prev.keyEvidence.filter(
        (e) => e.kind !== 'scene' && e.suspectIds.length > 0 && e.suspectIds.every((id) => id === removedId)
      );
      setOrphanWarning(
        orphaned.length > 0
          ? `Usunięcie ${prev.suspects[idx].fullName.trim() || removedId} pozostawiło bez przypisanej osoby: ${orphaned
              .map((e) => e.label || e.id)
              .join(', ')}. Wskaż inną osobę przy tych dowodach albo je usuń.`
          : null
      );

      return {
        ...prev,
        suspects: prev.suspects.filter((_, i) => i !== idx),
        keyEvidence: prev.keyEvidence.map((e) => ({
          ...e,
          suspectIds: e.suspectIds.filter((id) => id !== removedId),
          confrontation:
            e.confrontation && e.confrontation.targetSuspectId === removedId
              ? undefined
              : e.confrontation,
        })),
        verificationQuestions: prev.verificationQuestions.filter(
          (vq) => vq.targetSuspectId !== removedId
        ),
        szczegolowePerSuspect: restSzczegolowe,
      };
    });

  const setEvidence = (idx: number, p: Partial<CaseData['keyEvidence'][number]>) =>
    setDraft((prev) => ({
      ...prev,
      keyEvidence: prev.keyEvidence.map((e, i) => (i === idx ? { ...e, ...p } : e)),
    }));

  const addEvidence = () =>
    setDraft((prev) => ({
      ...prev,
      keyEvidence: [
        ...prev.keyEvidence,
        {
          id: `ev-dowod-${prev.keyEvidence.length + 1}-${Date.now() % 10000}`,
          label: '',
          type: 'evidence' as const,
          description: '',
          suspectIds: [],
        },
      ],
    }));

  const removeEvidence = (idx: number) =>
    setDraft((prev) => ({ ...prev, keyEvidence: prev.keyEvidence.filter((_, i) => i !== idx) }));

  /** Zapisuje SAM adres. Współrzędne nie powstają tutaj nigdy — przychodzą wyłącznie z
   *  geokodowania (`setEvidenceGeocoded`). Poprzednia wersja podstawiała środek mapy już przy
   *  pierwszym wpisanym znaku, przez co każdy niezgeokodowany dowód udawał ustalone miejsce.
   *  Zmiana adresu unieważnia stare współrzędne: należały do poprzedniego adresu. */
  const setEvidenceAddress = (idx: number, value: string) =>
    setDraft((prev) => ({
      ...prev,
      keyEvidence: prev.keyEvidence.map((e, i) => {
        if (i !== idx) return e;
        const changed = (e.address ?? '') !== value;
        return { ...e, address: value, location: changed ? undefined : e.location };
      }),
    }));

  /** Współrzędne potwierdzone przez geokoder. Adres z wyniku nadpisuje wpisany przez autora
   *  tylko w polu `location.address` — to, co autor napisał, zostaje w `address` nietknięte. */
  const setEvidenceGeocoded = (idx: number, loc: GeoLocation) =>
    setDraft((prev) => ({
      ...prev,
      keyEvidence: prev.keyEvidence.map((e, i) => (i === idx ? { ...e, location: loc } : e)),
    }));

  const clearEvidenceLocation = (idx: number) =>
    setDraft((prev) => ({
      ...prev,
      keyEvidence: prev.keyEvidence.map((e, i) => (i === idx ? { ...e, location: undefined } : e)),
    }));

  /** Rola dowodu. Semantyka radia: zaznaczenie „miejsce znalezienia ciała" zdejmuje tę rolę
   *  z pozostałych dowodów, bo sprawa ma jedno takie miejsce i to ono rysuje czerwoną pinezkę. */
  const setEvidenceKind = (idx: number, kind: 'exhibit' | 'scene') =>
    setDraft((prev) => ({
      ...prev,
      keyEvidence: prev.keyEvidence.map((e, i) => {
        if (i === idx) return { ...e, kind };
        return kind === 'scene' && e.kind === 'scene' ? { ...e, kind: 'exhibit' as const } : e;
      }),
    }));

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[300] bg-slate-950/95 backdrop-blur-xl flex items-center justify-center p-6"
    >
      <motion.div
        initial={{ scale: 0.95, y: 20 }}
        animate={{ scale: 1, y: 0 }}
        className="max-w-5xl w-full h-[92vh] bg-slate-900 border border-slate-700 rounded-2xl overflow-hidden shadow-2xl flex flex-col"
      >
        {/* Nagłówek */}
        <div className="p-4 border-b border-slate-800 bg-slate-950/60 flex items-center gap-3 shrink-0">
          <div className="bg-cyan-600/20 p-2 rounded-lg border border-cyan-500/20">
            <ClipboardList className="w-5 h-5 text-cyan-400" />
          </div>
          <div className="flex-1">
            <h2 className="text-base font-bold uppercase tracking-tight text-white font-display">
              {initialCase ? `Edycja: ${initialCase.caseTitle}` : 'Nowa sprawa'}
            </h2>
            <p className="text-[10px] font-mono text-slate-500 uppercase tracking-widest">
              Zapis do przeglądarki — zmiany przetrwają odświeżenie strony
            </p>
          </div>
          {/* Toggle Formularz / JSON */}
          <div className="flex bg-slate-950/80 rounded-lg border border-slate-800 overflow-hidden mr-2">
            <button
              type="button"
              onClick={() => switchMode('form')}
              className={`px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest transition-all flex items-center gap-1.5 ${
                mode === 'form' ? 'bg-cyan-500 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <ClipboardList className="w-3 h-3" /> Formularz
            </button>
            <button
              type="button"
              onClick={() => switchMode('json')}
              className={`px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest transition-all flex items-center gap-1.5 ${
                mode === 'json' ? 'bg-cyan-500 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <FileJson className="w-3 h-3" /> JSON
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-500 hover:text-white p-2 rounded-lg hover:bg-slate-800 transition-all"
            title="Zamknij bez zapisu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Błędy walidacji */}
        {errors.length > 0 && (
          <div className="px-4 py-3 bg-rose-950/40 border-b border-rose-500/30 shrink-0 max-h-36 overflow-y-auto custom-scrollbar">
            <div className="flex items-center gap-2 mb-1.5">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
              <span className="text-[10px] font-bold uppercase tracking-widest text-rose-400">
                Popraw przed zapisem ({errors.length})
              </span>
            </div>
            <ul className="space-y-0.5">
              {errors.map((e, i) => (
                <li key={i} className="text-[11px] text-rose-200 pl-6">
                  • {e}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Przywrócony szkic — użytkownik musi wiedzieć, że dane i kod sprawy są tymi samymi,
            które widział przy poprzednim otwarciu, i móc świadomie zacząć od zera. */}
        {showDraftNotice && (
          <div className="px-4 py-3 bg-cyan-950/40 border-b border-cyan-500/30 shrink-0 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
            <p className="text-[11px] text-cyan-100 flex-1 leading-snug">
              Przywrócono niezapisany szkic nowej sprawy — wpisane dane i kod sprawy ({draft.caseCode}) zostały
              zachowane po zamknięciu edytora.
            </p>
            <button
              type="button"
              onClick={startFresh}
              className="text-[9px] font-bold uppercase tracking-widest text-cyan-300 hover:text-white shrink-0"
            >
              Zacznij od nowa
            </button>
            <button
              type="button"
              onClick={() => setShowDraftNotice(false)}
              className="text-[9px] font-bold uppercase tracking-widest text-cyan-400 hover:text-cyan-200 shrink-0"
            >
              OK
            </button>
          </div>
        )}

        {/* Skutek uboczny usunięcia podejrzanego — nie blokuje zapisu, ale musi być widoczny. */}
        {orphanWarning && (
          <div className="px-4 py-3 bg-amber-950/40 border-b border-amber-500/30 shrink-0 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <p className="text-[11px] text-amber-100 flex-1 leading-snug">{orphanWarning}</p>
            <button
              type="button"
              onClick={() => setOrphanWarning(null)}
              className="text-[9px] font-bold uppercase tracking-widest text-amber-400 hover:text-amber-200 shrink-0"
            >
              Rozumiem
            </button>
          </div>
        )}

        {/* Zawartość */}
        {mode === 'json' ? (
          <textarea
            value={jsonText}
            onChange={(e) => setJsonText(e.target.value)}
            spellCheck={false}
            className="flex-1 min-h-0 w-full bg-slate-950 text-slate-200 font-mono text-[12px] leading-relaxed p-4 resize-none focus:outline-none custom-scrollbar"
          />
        ) : (
          <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-4 space-y-3">
            {/* 1. Podstawowe */}
            <Section
              icon={<FileText className="w-4 h-4" />}
              title="Podstawowe informacje"
              subtitle="Tytuł, data i opis zdarzenia"
              open={openSections.has('basic')}
              onToggle={() => toggleSection('basic')}
            >
              <div className="grid grid-cols-3 gap-3">
                <Field label="Tytuł sprawy" value={draft.caseTitle} onChange={(v) => patch({ caseTitle: v })} placeholder="np. Sprawa Kowalskiego" />
                {/* Kod jest etykietą, nie kluczem zapisu (tym jest niewidoczne `id`), więc można
                    go swobodnie poprawiać także przy edycji istniejącej sprawy. */}
                <Field label="Kod sprawy" value={draft.caseCode} onChange={(v) => patch({ caseCode: v })} hint="sygnatura" />
                <Field label="Data zbrodni" value={draft.crimeDate} onChange={(v) => patch({ crimeDate: v })} type="date" />
              </div>
              <Area
                label="Opis zdarzenia"
                value={draft.synopsis}
                onChange={(v) => patch({ synopsis: v })}
                rows={4}
                placeholder="Co się stało, gdzie, kiedy, jak znaleziono ofiarę…"
              />
            </Section>

            {/* 2. Ofiara */}
            <Section
              icon={<User className="w-4 h-4" />}
              title="Ofiara"
              open={openSections.has('victim')}
              onToggle={() => toggleSection('victim')}
            >
              <div className="grid grid-cols-3 gap-3">
                <Field label="Imię i nazwisko" value={draft.victim.fullName} onChange={(v) => patch({ victim: { ...draft.victim, fullName: v } })} />
                <Field label="Kim była" value={draft.victim.role} onChange={(v) => patch({ victim: { ...draft.victim, role: v } })} placeholder="np. właściciel restauracji" />
                <Field label="Okno zgonu" value={draft.victim.deathTime} onChange={(v) => patch({ victim: { ...draft.victim, deathTime: v } })} hint="np. 22:30–23:30" />
              </div>
            </Section>

            {/* 3. Oś czasu i mapa */}
            <Section
              icon={<Clock className="w-4 h-4" />}
              title="Oś czasu i mapa"
              open={openSections.has('time')}
              onToggle={() => toggleSection('time')}
            >
              <div className="grid grid-cols-4 gap-3">
                <Field label="Oś: od godziny" type="number" value={draft.timelineConfig.startHour} onChange={(v) => patch({ timelineConfig: { ...draft.timelineConfig, startHour: parseInt(v) || 0 } })} />
                <Field label="Oś: do godziny" type="number" value={draft.timelineConfig.endHour} onChange={(v) => patch({ timelineConfig: { ...draft.timelineConfig, endHour: parseInt(v) || 0 } })} />
                <Field label="Wyświetlana data" value={draft.timelineConfig.displayDate} onChange={(v) => patch({ timelineConfig: { ...draft.timelineConfig, displayDate: v } })} placeholder="np. 15.03.2025" />
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Zbrodnia od" value={draft.timelineConfig.crimeWindow?.start ?? ''} onChange={(v) => patch({ timelineConfig: { ...draft.timelineConfig, crimeWindow: { start: v, end: draft.timelineConfig.crimeWindow?.end ?? '' } } })} placeholder="21:00" />
                  <Field label="do" value={draft.timelineConfig.crimeWindow?.end ?? ''} onChange={(v) => patch({ timelineConfig: { ...draft.timelineConfig, crimeWindow: { start: draft.timelineConfig.crimeWindow?.start ?? '', end: v } } })} placeholder="23:00" />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <Field label="Mapa: szerokość geo. (lat)" type="number" value={draft.mapConfig?.center.lat ?? 52.23} onChange={(v) => patch({ mapConfig: { center: { lat: parseFloat(v) || 0, lng: draft.mapConfig?.center.lng ?? 21.01 }, zoom: draft.mapConfig?.zoom ?? 12 } })} />
                <Field label="Mapa: długość geo. (lng)" type="number" value={draft.mapConfig?.center.lng ?? 21.01} onChange={(v) => patch({ mapConfig: { center: { lat: draft.mapConfig?.center.lat ?? 52.23, lng: parseFloat(v) || 0 }, zoom: draft.mapConfig?.zoom ?? 12 } })} />
                <Field label="Mapa: przybliżenie" type="number" value={draft.mapConfig?.zoom ?? 12} onChange={(v) => patch({ mapConfig: { center: draft.mapConfig?.center ?? { lat: 52.23, lng: 21.01 }, zoom: parseInt(v) || 12 } })} />
              </div>
            </Section>

            {/* 4. Podejrzani */}
            <Section
              icon={<User className="w-4 h-4" />}
              title={`Podejrzani (${draft.suspects.length}/4)`}
              subtitle="Prokurator ustala sprawcę sam, z przesłuchania — nic tu z góry nie zaznaczaj"
              open={openSections.has('suspects')}
              onToggle={() => toggleSection('suspects')}
            >
              {draft.suspects.map((s, idx) => (
                <div key={s.id} className="border border-slate-800 rounded-lg p-3 space-y-2 bg-slate-950/50">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-mono font-bold text-slate-500">{s.id}</span>
                    <button type="button" onClick={() => removeSuspect(idx)} disabled={draft.suspects.length <= 1} className="ml-auto p-1 text-slate-600 hover:text-rose-400 disabled:opacity-30" title="Usuń podejrzanego">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-4 gap-2">
                    <Field
                      label="Imię i nazwisko"
                      value={s.fullName}
                      onChange={(v) => {
                        // Dopóki autor nie wybrał płci sam, podpowiada ją forma imienia i nazwiska
                        // („Ewa Nowicka" → kobieta). Wcześniej każda nowa osoba była po cichu
                        // mężczyzną i raport pisał „Wobec Ewy Nowicki".
                        const suggested = suggestGender(v);
                        setSuspect(idx, { fullName: v, ...(!s.genderConfirmed && suggested ? { gender: suggested } : {}) });
                      }}
                    />
                    <Field label="Rola" value={s.role} onChange={(v) => setSuspect(idx, { role: v })} placeholder="np. wspólnik ofiary" />
                    <Select
                      label={s.genderConfirmed || !s.gender ? 'Płeć' : 'Płeć (podpowiedź)'}
                      value={s.gender ?? ''}
                      onChange={(v) => setSuspect(idx, { gender: v as 'M' | 'F', genderConfirmed: v === 'M' || v === 'F' })}
                      options={[
                        ...(s.gender === 'M' || s.gender === 'F' ? [] : [{ value: '', label: '— wybierz —' }]),
                        { value: 'M', label: 'Mężczyzna' },
                        { value: 'F', label: 'Kobieta' },
                      ]}
                    />
                    <Select
                      label="Kolor"
                      value={s.color}
                      onChange={(v) => setSuspect(idx, { color: v })}
                      options={COLOR_OPTIONS}
                    />
                  </div>
                  {(s.gender === 'M' || s.gender === 'F') && genderConflict(s.fullName, s.gender) && (
                    <p className="text-[10px] text-amber-400 leading-snug">
                      Wybrana płeć nie pasuje do formy imienia lub nazwiska („{s.fullName}"). Sprawdź — od płci zależy
                      odmiana w raporcie („Wobec…"), zwrot „Pan/Pani" i formy „byłem/byłam" w symulacji.
                    </p>
                  )}
                  <Area label="Profil publiczny" value={s.publicProfile} onChange={(v) => setSuspect(idx, { publicProfile: v })} rows={2} placeholder="Co o nim wiadomo oficjalnie — zawód, wiek, powiązania ze sprawą…" />

                  {/* Scenariusz testowy AI — opcjonalny, zwinięty domyślnie. Prokurator i werdykt
                      TEGO NIE CZYTAJĄ; służy wyłącznie symulacji odpowiedzi w trybie automatycznym. */}
                  <div className="border border-dashed border-amber-800/40 rounded-lg overflow-hidden">
                    <button
                      type="button"
                      onClick={() => toggleTestScenario(s.id)}
                      className="w-full flex items-center gap-1.5 px-2.5 py-1.5 bg-amber-950/20 hover:bg-amber-950/30 text-left"
                    >
                      <span className="text-[10px]">🧪</span>
                      <span className="text-[10px] font-bold uppercase tracking-widest text-amber-500/80">
                        Scenariusz testowy AI (opcjonalnie)
                      </span>
                      <span className="text-[9px] text-slate-600 ml-auto">
                        {openTestScenarios.has(s.id) ? 'zwiń ▲' : 'rozwiń ▼'}
                      </span>
                    </button>
                    {openTestScenarios.has(s.id) && (
                      <div className="p-2.5 space-y-2 bg-slate-950/60">
                        <p className="text-[10px] text-slate-500 leading-snug">
                          Używane WYŁĄCZNIE do automatycznej symulacji odpowiedzi w trybie testowym —
                          prawdziwe przesłuchanie tego nie czyta. Prawdziwa sprawa nie potrzebuje tej sekcji:
                          prokurator ustala sprawcę wyłącznie z przesłuchania i dowodów.
                        </p>
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={s.scenarioTruthful === false}
                            onChange={() => setLiar(idx)}
                            className="accent-rose-500"
                          />
                          <span className={`text-[10px] font-bold uppercase tracking-widest ${s.scenarioTruthful === false ? 'text-rose-400' : 'text-slate-500'}`}>
                            W tym scenariuszu kłamie (sprawca)
                          </span>
                        </label>
                        <Area
                          label="Notatki scenariusza (dla AI)"
                          value={s.scenarioNotes ?? ''}
                          onChange={(v) => setSuspect(idx, { scenarioNotes: v })}
                          rows={4}
                          hint="prawdziwa chronologia wieczoru, alibi, co ukrywa — na tej podstawie AI symuluje odpowiedź"
                          placeholder="Np.: Mówi prawdę. 25.06 od 20:00 do 23:00 był w restauracji X z Y. Wie że…"
                        />
                      </div>
                    )}
                  </div>
                </div>
              ))}
              <button type="button" onClick={addSuspect} disabled={draft.suspects.length >= 4} className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-30 rounded-lg text-[10px] font-bold uppercase tracking-widest text-slate-300">
                <Plus className="w-3 h-3" /> Dodaj podejrzanego
              </button>
            </Section>


            {/* 6. Dowody */}
            <Section
              icon={<FileText className="w-4 h-4" />}
              title={`Dowody (${draft.keyEvidence.length})`}
              subtitle="Dowody z konfrontacją są przedstawiane podejrzanym w fazie 4"
              open={openSections.has('evidence')}
              onToggle={() => toggleSection('evidence')}
            >
              {draft.keyEvidence.map((e, idx) => (
                <div key={e.id} className="border border-slate-800 rounded-lg p-3 space-y-2 bg-slate-950/50">
                  <div className="flex items-center gap-2">
                    <span className="text-[9px] font-mono text-slate-600">#{idx + 1}</span>
                    <button type="button" onClick={() => removeEvidence(idx)} className="ml-auto p-1 text-slate-600 hover:text-rose-400" title="Usuń dowód">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-[2fr_1fr_100px] gap-2">
                    <Field label="Nazwa dowodu" value={e.label} onChange={(v) => setEvidence(idx, { label: v, id: e.id.startsWith('ev-dowod-') && v.trim() ? `ev-${slugify(v)}-${idx}` : e.id })} placeholder="np. Monitoring bramy 22:57" />
                    <Select
                      label="Typ"
                      value={e.type}
                      onChange={(v) => setEvidence(idx, { type: v as any })}
                      options={[
                        { value: 'evidence', label: 'Dowód' },
                        { value: 'event', label: 'Zdarzenie' },
                        { value: 'person', label: 'Osoba' },
                        { value: 'location', label: 'Miejsce' },
                      ]}
                    />
                    <Field label="Godzina" value={e.time ?? ''} onChange={(v) => setEvidence(idx, { time: v || undefined })} placeholder="22:57" />
                  </div>
                  {/* Rola dowodu — deklarowana, nigdy zgadywana z nazwy. Silnik wyłącza z
                      konfrontacji WYŁĄCZNIE dowód oznaczony tu jako miejsce znalezienia ciała
                      i tylko on rysuje czerwoną pinezkę na mapie. */}
                  <Select
                    label="Rola w sprawie"
                    value={e.kind ?? 'exhibit'}
                    onChange={(v) => setEvidenceKind(idx, v as 'exhibit' | 'scene')}
                    options={[
                      { value: 'exhibit', label: 'Dowód do konfrontacji' },
                      { value: 'scene', label: 'Miejsce znalezienia ciała (nie do konfrontacji)' },
                    ]}
                  />
                  <Area label="Opis" value={e.description} onChange={(v) => setEvidence(idx, { description: v })} rows={2} />
                  <div>
                    <label className={labelCls}>Dotyczy podejrzanych</label>
                    <div className="flex gap-3">
                      {draft.suspects.map((s) => (
                        <label key={s.id} className="flex items-center gap-1 cursor-pointer text-[11px] text-slate-300">
                          <input
                            type="checkbox"
                            checked={e.suspectIds.includes(s.id)}
                            onChange={(ev) =>
                              setEvidence(idx, {
                                suspectIds: ev.target.checked
                                  ? [...e.suspectIds, s.id]
                                  : e.suspectIds.filter((x) => x !== s.id),
                              })
                            }
                            className="accent-cyan-500"
                          />
                          {s.id}
                        </label>
                      ))}
                    </div>
                  </div>
                  <EvidenceLocationField
                    // Adres czytamy z własnego pola dowodu, nie z `location.address`: adres
                    // istnieje także wtedy, gdy współrzędnych nie ma i nigdy nie było.
                    address={e.address ?? ''}
                    location={e.location}
                    biasCenter={draft.mapConfig?.center}
                    onAddressChange={(v) => setEvidenceAddress(idx, v)}
                    onResolved={(loc) => setEvidenceGeocoded(idx, loc)}
                    onClear={() => clearEvidenceLocation(idx)}
                  />
                </div>
              ))}
              <button type="button" onClick={addEvidence} className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 rounded-lg text-[10px] font-bold uppercase tracking-widest text-slate-300">
                <Plus className="w-3 h-3" /> Dodaj dowód
              </button>
            </Section>

            {/* Informacja: resztę robi prokurator */}
            <div className="border border-cyan-500/20 bg-cyan-500/5 rounded-xl px-4 py-3">
              <p className="text-[11px] text-cyan-200/90 leading-relaxed">
                <span className="font-bold uppercase tracking-widest text-[9px] text-cyan-400 block mb-1">
                  Jak działa przesłuchanie
                </span>
                Wprowadzasz wyłącznie fakty sprawy. Pytania szczegółowe, konfrontacje z dowodami,
                pytania weryfikacyjne do świadków i akt oskarżenia formułuje prokurator AI w trakcie
                przesłuchania — na podstawie dowodów i tego, co zeznają podejrzani.
              </p>
            </div>
          </div>
        )}

        {/* Stopka */}
        <div className="p-4 border-t border-slate-800 bg-slate-950/60 flex items-center justify-between shrink-0">
          <p className="text-[10px] font-mono text-slate-600">
            {mode === 'form'
              ? 'Przebieg przesłuchania (pytania, konfrontacje, werdykt) generuje prokurator AI z wprowadzonych faktów.'
              : 'Tryb zaawansowany — pełna struktura CaseData w JSON.'}
          </p>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-[11px] font-bold uppercase tracking-widest transition-all"
            >
              Anuluj
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="px-5 py-2 bg-cyan-600 hover:bg-cyan-500 text-white rounded-xl text-[11px] font-bold uppercase tracking-widest transition-all flex items-center gap-2"
            >
              <Save className="w-3.5 h-3.5" /> Zapisz sprawę
            </button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
};
