import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { Save, X, AlertCircle, FileJson, ClipboardList, Plus, Trash2, User, FileText, Clock } from 'lucide-react';
import { CaseData, GeoLocation, TestimonyNode } from '../../types';
import { genderConflict, suggestGender } from '../../lib/polishNames';
import {
  SUSPECT_ID_ORDER,
  UNSET_GENDER,
  clearDraft,
  createCaseTemplate,
  finalizeDraft,
  loadDraft,
  saveDraft,
  slugify,
  validateCase,
} from './caseDraft';
import { Area, COLOR_OPTIONS, EvidenceLocationField, Field, Section, Select, labelCls } from './EditorFields';

interface Props {
  /** null = nowa sprawa. */
  initialCase: CaseData | null;
  /** Kody zajęte przez inne sprawy. */
  existingCodes?: string[];
  onSave: (caseData: CaseData) => void;
  onClose: () => void;
}

// ─── Główny komponent ───

export const CaseEditor: React.FC<Props> = ({ initialCase, existingCodes = [], onSave, onClose }) => {
  const [restoredDraft] = useState<CaseData | null>(() => (initialCase ? null : loadDraft()));
  const [draft, setDraft] = useState<CaseData>(() =>
    initialCase ? JSON.parse(JSON.stringify(initialCase)) : (restoredDraft ?? createCaseTemplate(existingCodes))
  );
  const [showDraftNotice, setShowDraftNotice] = useState(restoredDraft !== null);
  // Szkic tylko dla nowej sprawy.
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
  // Scenariusz testowy dla każdego podejrzanego — domyślnie zwinięty.
  const [openTestScenarios, setOpenTestScenarios] = useState<Set<string>>(new Set());
  // Ostrzeżenie o dowodach bez osoby po usunięciu podejrzanego.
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
      } catch (e: unknown) {
        setErrors([`Nie można wrócić do formularza — błąd składni JSON: ${e instanceof Error ? e.message : e}`]);
      }
    }
  };

  const handleSave = () => {
    let candidate: CaseData;
    if (mode === 'json') {
      try {
        candidate = JSON.parse(jsonText);
      } catch (e: unknown) {
        setErrors([`Błąd składni JSON: ${e instanceof Error ? e.message : e}`]);
        return;
      }
    } else {
      candidate = finalizeDraft(draft);
    }
    const validationErrors = validateCase(candidate);
    // Dwie sprawy z tym samym kodem byłyby nie do odróżnienia na liście, więc blokujemy zapis.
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

  // ─── Zmiany sekcji ───
  const setSuspect = (idx: number, p: Partial<CaseData['suspects'][number]>) =>
    setDraft((prev) => ({
      ...prev,
      suspects: prev.suspects.map((s, i) => (i === idx ? { ...s, ...p } : s)),
    }));

  const setLiar = (idx: number) =>
    setDraft((prev) => ({
      ...prev,
      // Kliknięcie zaznaczonego „kłamcy” odznacza go (scenariusz jest opcjonalny).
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

  /** Usunięcie podejrzanego czyści wszystkie odwołania do jego id. */
  const removeSuspect = (idx: number) =>
    setDraft((prev) => {
      if (prev.suspects.length <= 1) return prev;
      const removedId = prev.suspects[idx].id;
      const { [removedId]: _dropped, ...restSzczegolowe } = prev.szczegolowePerSuspect;

      // Ostrzeżenie pokazujemy od razu przy usuwaniu.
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
          confrontation: e.confrontation && e.confrontation.targetSuspectId === removedId ? undefined : e.confrontation,
        })),
        verificationQuestions: prev.verificationQuestions.filter((vq) => vq.targetSuspectId !== removedId),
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

  /** Zapisuje sam adres. Zmiana adresu usuwa stare współrzędne. */
  const setEvidenceAddress = (idx: number, value: string) =>
    setDraft((prev) => ({
      ...prev,
      keyEvidence: prev.keyEvidence.map((e, i) => {
        if (i !== idx) return e;
        const changed = (e.address ?? '') !== value;
        return { ...e, address: value, location: changed ? undefined : e.location };
      }),
    }));

  /** Współrzędne z geokodera. */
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

  /** Rola dowodu. Miejsce znalezienia ciała może mieć tylko jeden dowód. */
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
      className="fixed inset-0 z-[300] bg-slate-950/95 backdrop-blur-xl flex items-center justify-center p-2 sm:p-6"
    >
      <motion.div
        initial={{ scale: 0.95, y: 20 }}
        animate={{ scale: 1, y: 0 }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="case-editor-title"
        className="max-w-5xl w-full h-[92vh] bg-slate-900 border border-slate-700 rounded-2xl overflow-hidden shadow-2xl flex flex-col"
      >
        {/* Nagłówek */}
        <div className="p-4 border-b border-slate-800 bg-slate-950/60 flex flex-wrap items-center gap-3 shrink-0">
          <div className="bg-brass-500/10 p-2.5 rounded-full border border-brass-500/40">
            <ClipboardList className="w-4 h-4 text-brass-400" />
          </div>
          <div className="flex-1">
            <h2 id="case-editor-title" className="text-[19px] leading-tight font-medium text-slate-50 font-display">
              {initialCase ? `Edycja: ${initialCase.caseTitle}` : 'Nowa sprawa'}
            </h2>
            <p className="text-[11.5px] text-slate-500">Zapis do przeglądarki — zmiany przetrwają odświeżenie strony</p>
          </div>
          {/* Przełącznik Formularz / JSON */}
          <div className="flex bg-slate-950/80 rounded-lg border border-slate-800 overflow-hidden mr-2">
            <button
              type="button"
              onClick={() => switchMode('form')}
              className={`px-3 py-1.5 text-[12.5px] font-medium transition-all flex items-center gap-1.5 ${
                mode === 'form' ? 'bg-brass-500/15 text-brass-100' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <ClipboardList className="w-3 h-3" /> Formularz
            </button>
            <button
              type="button"
              onClick={() => switchMode('json')}
              className={`px-3 py-1.5 text-[12.5px] font-medium transition-all flex items-center gap-1.5 ${
                mode === 'json' ? 'bg-brass-500/15 text-brass-100' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <FileJson className="w-3 h-3" /> JSON
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-500 hover:text-slate-50 p-2 rounded-lg hover:bg-slate-800 transition-all"
            title="Zamknij bez zapisu"
            aria-label="Zamknij bez zapisu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Błędy walidacji */}
        {errors.length > 0 && (
          <div className="px-4 py-3 bg-blood-950/40 border-b border-blood-500/30 shrink-0 max-h-36 overflow-y-auto custom-scrollbar">
            <div className="flex items-center gap-2 mb-1.5">
              <AlertCircle className="w-4 h-4 text-blood-400 shrink-0" />
              <span className="text-[11.5px] font-semibold text-blood-400">Popraw przed zapisem ({errors.length})</span>
            </div>
            <ul className="space-y-0.5">
              {errors.map((e, i) => (
                <li key={i} className="text-[12px] text-blood-200 pl-6">
                  • {e}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Przywrócony szkic, z opcją rozpoczęcia od nowa. */}
        {showDraftNotice && (
          <div className="px-4 py-3 bg-brass-950/40 border-b border-brass-500/30 shrink-0 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-brass-400 shrink-0 mt-0.5" />
            <p className="text-[12px] text-brass-100 flex-1 leading-snug">
              Przywrócono niezapisany szkic nowej sprawy — wpisane dane i kod sprawy ({draft.caseCode}) zostały
              zachowane po zamknięciu edytora.
            </p>
            <button
              type="button"
              onClick={startFresh}
              className="text-[11.5px] font-semibold text-brass-300 hover:text-slate-50 shrink-0"
            >
              Zacznij od nowa
            </button>
            <button
              type="button"
              onClick={() => setShowDraftNotice(false)}
              className="text-[11.5px] font-semibold text-brass-400 hover:text-brass-200 shrink-0"
            >
              OK
            </button>
          </div>
        )}

        {/* Skutek usunięcia podejrzanego. */}
        {orphanWarning && (
          <div className="px-4 py-3 bg-amber-950/40 border-b border-amber-500/30 shrink-0 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <p className="text-[12px] text-amber-100 flex-1 leading-snug">{orphanWarning}</p>
            <button
              type="button"
              onClick={() => setOrphanWarning(null)}
              className="text-[11.5px] font-semibold text-amber-400 hover:text-amber-200 shrink-0"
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
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Field
                  label="Tytuł sprawy"
                  value={draft.caseTitle}
                  onChange={(v) => patch({ caseTitle: v })}
                  placeholder="np. Sprawa Kowalskiego"
                />
                {/* Kod jest etykietą, więc można go zmieniać także przy edycji. */}
                <Field
                  label="Kod sprawy"
                  value={draft.caseCode}
                  onChange={(v) => patch({ caseCode: v })}
                  hint="sygnatura"
                />
                <Field
                  label="Data zbrodni"
                  value={draft.crimeDate}
                  onChange={(v) => patch({ crimeDate: v })}
                  type="date"
                />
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
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Field
                  label="Imię i nazwisko"
                  value={draft.victim.fullName}
                  onChange={(v) => patch({ victim: { ...draft.victim, fullName: v } })}
                />
                <Field
                  label="Kim była"
                  value={draft.victim.role}
                  onChange={(v) => patch({ victim: { ...draft.victim, role: v } })}
                  placeholder="np. właściciel restauracji"
                />
                <Field
                  label="Okno zgonu"
                  value={draft.victim.deathTime}
                  onChange={(v) => patch({ victim: { ...draft.victim, deathTime: v } })}
                  hint="np. 22:30–23:30"
                />
              </div>
            </Section>

            {/* 3. Oś czasu i mapa */}
            <Section
              icon={<Clock className="w-4 h-4" />}
              title="Oś czasu i mapa"
              open={openSections.has('time')}
              onToggle={() => toggleSection('time')}
            >
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <Field
                  label="Oś: od godziny"
                  type="number"
                  value={draft.timelineConfig.startHour}
                  onChange={(v) => patch({ timelineConfig: { ...draft.timelineConfig, startHour: parseInt(v) || 0 } })}
                />
                <Field
                  label="Oś: do godziny"
                  type="number"
                  value={draft.timelineConfig.endHour}
                  onChange={(v) => patch({ timelineConfig: { ...draft.timelineConfig, endHour: parseInt(v) || 0 } })}
                />
                <Field
                  label="Wyświetlana data"
                  value={draft.timelineConfig.displayDate}
                  onChange={(v) => patch({ timelineConfig: { ...draft.timelineConfig, displayDate: v } })}
                  placeholder="np. 15.03.2025"
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <Field
                    label="Zbrodnia od"
                    value={draft.timelineConfig.crimeWindow?.start ?? ''}
                    onChange={(v) =>
                      patch({
                        timelineConfig: {
                          ...draft.timelineConfig,
                          crimeWindow: { start: v, end: draft.timelineConfig.crimeWindow?.end ?? '' },
                        },
                      })
                    }
                    placeholder="21:00"
                  />
                  <Field
                    label="do"
                    value={draft.timelineConfig.crimeWindow?.end ?? ''}
                    onChange={(v) =>
                      patch({
                        timelineConfig: {
                          ...draft.timelineConfig,
                          crimeWindow: { start: draft.timelineConfig.crimeWindow?.start ?? '', end: v },
                        },
                      })
                    }
                    placeholder="23:00"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Field
                  label="Mapa: szerokość geo. (lat)"
                  type="number"
                  value={draft.mapConfig?.center.lat ?? 52.23}
                  onChange={(v) =>
                    patch({
                      mapConfig: {
                        center: { lat: parseFloat(v) || 0, lng: draft.mapConfig?.center.lng ?? 21.01 },
                        zoom: draft.mapConfig?.zoom ?? 12,
                      },
                    })
                  }
                />
                <Field
                  label="Mapa: długość geo. (lng)"
                  type="number"
                  value={draft.mapConfig?.center.lng ?? 21.01}
                  onChange={(v) =>
                    patch({
                      mapConfig: {
                        center: { lat: draft.mapConfig?.center.lat ?? 52.23, lng: parseFloat(v) || 0 },
                        zoom: draft.mapConfig?.zoom ?? 12,
                      },
                    })
                  }
                />
                <Field
                  label="Mapa: przybliżenie"
                  type="number"
                  value={draft.mapConfig?.zoom ?? 12}
                  onChange={(v) =>
                    patch({
                      mapConfig: {
                        center: draft.mapConfig?.center ?? { lat: 52.23, lng: 21.01 },
                        zoom: parseInt(v) || 12,
                      },
                    })
                  }
                />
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
                    <span className="text-[11.5px] font-mono font-bold text-slate-500">{s.id}</span>
                    <button
                      type="button"
                      onClick={() => removeSuspect(idx)}
                      disabled={draft.suspects.length <= 1}
                      className="ml-auto p-1 text-slate-600 hover:text-blood-400 disabled:opacity-30"
                      title="Usuń podejrzanego"
                      aria-label="Usuń podejrzanego"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                    <Field
                      label="Imię i nazwisko"
                      value={s.fullName}
                      onChange={(v) => {
                        // Dopóki autor nie wybierze płci, podpowiada ją imię i nazwisko.
                        const suggested = suggestGender(v);
                        setSuspect(idx, {
                          fullName: v,
                          ...(!s.genderConfirmed && suggested ? { gender: suggested } : {}),
                        });
                      }}
                    />
                    <Field
                      label="Rola"
                      value={s.role}
                      onChange={(v) => setSuspect(idx, { role: v })}
                      placeholder="np. wspólnik ofiary"
                    />
                    <Select
                      label={s.genderConfirmed || !s.gender ? 'Płeć' : 'Płeć (podpowiedź)'}
                      value={s.gender ?? ''}
                      onChange={(v) =>
                        setSuspect(idx, { gender: v as 'M' | 'F', genderConfirmed: v === 'M' || v === 'F' })
                      }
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
                    <p className="text-[11.5px] text-amber-400 leading-snug">
                      Wybrana płeć nie pasuje do formy imienia lub nazwiska („{s.fullName}"). Sprawdź — od płci zależy
                      odmiana w raporcie („Wobec…"), zwrot „Pan/Pani" i formy „byłem/byłam" w symulacji.
                    </p>
                  )}
                  <Area
                    label="Profil publiczny"
                    value={s.publicProfile}
                    onChange={(v) => setSuspect(idx, { publicProfile: v })}
                    rows={2}
                    placeholder="Co o nim wiadomo oficjalnie — zawód, wiek, powiązania ze sprawą…"
                  />

                  {/* Scenariusz testowy — opcjonalny, tylko dla trybu Auto. */}
                  <div className="border border-dashed border-amber-800/40 rounded-lg overflow-hidden">
                    <button
                      type="button"
                      onClick={() => toggleTestScenario(s.id)}
                      className="w-full flex items-center gap-1.5 px-2.5 py-1.5 bg-amber-950/20 hover:bg-amber-950/30 text-left"
                    >
                      <span className="text-[11.5px]">🧪</span>
                      <span className="text-[11.5px] font-semibold text-amber-500/80">
                        Scenariusz testowy AI (opcjonalnie)
                      </span>
                      <span className="text-[11.5px] text-slate-600 ml-auto">
                        {openTestScenarios.has(s.id) ? 'zwiń ▲' : 'rozwiń ▼'}
                      </span>
                    </button>
                    {openTestScenarios.has(s.id) && (
                      <div className="p-2.5 space-y-2 bg-slate-950/60">
                        <p className="text-[11.5px] text-slate-500 leading-snug">
                          Używane WYŁĄCZNIE do automatycznej symulacji odpowiedzi w trybie testowym — prawdziwe
                          przesłuchanie tego nie czyta. Prawdziwa sprawa nie potrzebuje tej sekcji: prokurator ustala
                          sprawcę wyłącznie z przesłuchania i dowodów.
                        </p>
                        <label className="flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={s.scenarioTruthful === false}
                            onChange={() => setLiar(idx)}
                            className="accent-blood-500"
                          />
                          <span
                            className={`text-[12px] font-medium ${s.scenarioTruthful === false ? 'text-blood-400' : 'text-slate-500'}`}
                          >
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
              <button
                type="button"
                onClick={addSuspect}
                disabled={draft.suspects.length >= 4}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-30 rounded-lg text-[11.5px] font-semibold text-slate-300"
              >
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
                    <span className="text-[11.5px] font-mono text-slate-600">#{idx + 1}</span>
                    <button
                      type="button"
                      onClick={() => removeEvidence(idx)}
                      className="ml-auto p-1 text-slate-600 hover:text-blood-400"
                      title="Usuń dowód"
                      aria-label="Usuń dowód"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-[2fr_1fr_100px] gap-2">
                    <Field
                      label="Nazwa dowodu"
                      value={e.label}
                      onChange={(v) =>
                        setEvidence(idx, {
                          label: v,
                          id: e.id.startsWith('ev-dowod-') && v.trim() ? `ev-${slugify(v)}-${idx}` : e.id,
                        })
                      }
                      placeholder="np. Monitoring bramy 22:57"
                    />
                    <Select
                      label="Typ"
                      value={e.type}
                      onChange={(v) => setEvidence(idx, { type: v as TestimonyNode['type'] })}
                      options={[
                        { value: 'evidence', label: 'Dowód' },
                        { value: 'event', label: 'Zdarzenie' },
                        { value: 'person', label: 'Osoba' },
                        { value: 'location', label: 'Miejsce' },
                      ]}
                    />
                    <Field
                      label="Godzina"
                      value={e.time ?? ''}
                      onChange={(v) => setEvidence(idx, { time: v || undefined })}
                      placeholder="22:57"
                    />
                  </div>
                  {/* Rola dowodu. Miejsce znalezienia ciała nie trafia do konfrontacji i ma czerwoną pinezkę. */}
                  <Select
                    label="Rola w sprawie"
                    value={e.kind ?? 'exhibit'}
                    onChange={(v) => setEvidenceKind(idx, v as 'exhibit' | 'scene')}
                    options={[
                      { value: 'exhibit', label: 'Dowód do konfrontacji' },
                      { value: 'scene', label: 'Miejsce znalezienia ciała (nie do konfrontacji)' },
                    ]}
                  />
                  <Area
                    label="Opis"
                    value={e.description}
                    onChange={(v) => setEvidence(idx, { description: v })}
                    rows={2}
                  />
                  <div>
                    <label className={labelCls}>Dotyczy podejrzanych</label>
                    <div className="flex gap-3">
                      {draft.suspects.map((s) => (
                        <label key={s.id} className="flex items-center gap-1 cursor-pointer text-[12px] text-slate-300">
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
                            className="accent-brass-500"
                          />
                          {s.id}
                        </label>
                      ))}
                    </div>
                  </div>
                  <EvidenceLocationField
                    // Adres z pola dowodu (istnieje także bez współrzędnych).
                    address={e.address ?? ''}
                    location={e.location}
                    biasCenter={draft.mapConfig?.center}
                    onAddressChange={(v) => setEvidenceAddress(idx, v)}
                    onResolved={(loc) => setEvidenceGeocoded(idx, loc)}
                    onClear={() => clearEvidenceLocation(idx)}
                  />
                </div>
              ))}
              <button
                type="button"
                onClick={addEvidence}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 rounded-lg text-[11.5px] font-semibold text-slate-300"
              >
                <Plus className="w-3 h-3" /> Dodaj dowód
              </button>
            </Section>

            {/* Informacja: resztę robi prokurator */}
            <div className="border border-brass-500/20 bg-brass-500/5 rounded-xl px-4 py-3">
              <p className="text-[12px] text-brass-200/90 leading-relaxed">
                <span className="font-semibold text-[11.5px] text-brass-400 block mb-1">Jak działa przesłuchanie</span>
                Wprowadzasz wyłącznie fakty sprawy. Pytania szczegółowe, konfrontacje z dowodami, pytania weryfikacyjne
                do świadków i akt oskarżenia formułuje prokurator AI w trakcie przesłuchania — na podstawie dowodów i
                tego, co zeznają podejrzani.
              </p>
            </div>
          </div>
        )}

        {/* Stopka */}
        <div className="p-4 border-t border-slate-800 bg-slate-950/60 flex items-center justify-between shrink-0">
          <p className="text-[12px] text-slate-500">
            {mode === 'form'
              ? 'Przebieg przesłuchania (pytania, konfrontacje, werdykt) generuje prokurator AI z wprowadzonych faktów.'
              : 'Tryb zaawansowany — pełna struktura CaseData w JSON.'}
          </p>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-[12px] font-semibold transition-all"
            >
              Anuluj
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="px-5 py-2 bg-brass-600 hover:bg-brass-500 text-slate-950 rounded-xl text-[12px] font-semibold transition-all flex items-center gap-2"
            >
              <Save className="w-3.5 h-3.5" /> Zapisz sprawę
            </button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
};
