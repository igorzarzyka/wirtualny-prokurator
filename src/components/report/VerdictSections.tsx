import { Activity, AlertCircle, CheckCircle2, FileText, Gavel, MessageSquare, Shield, User } from 'lucide-react';
import type { CaseData, VerdictReasoning } from '../../types';
import { evidenceLabel } from '../../lib/evidenceRefs';
import { countLabel } from '../../lib/plural';
import { cn } from '../../lib/cn';

/**
 * Sekcje uzasadnienia — wspólne dla okna werdyktu i pełnego raportu. Kolejność: wniosek i kwalifikacja,
 * przyznanie z potwierdzeniami, tok rozumowania, motyw, kłamstwa i fakty z akt. Zawsze nazwa dowodu i nazwisko,
 * nigdy surowe id.
 */
export function VerdictSections({ reasoning, caseData }: { reasoning: VerdictReasoning; caseData: CaseData }) {
  const nameOf = (id?: string) => caseData.suspects.find((s) => s.id === id)?.fullName ?? 'osoba nieustalona';
  const admissions = reasoning.admissions ?? [];
  const acts = admissions.filter((a) => a.scope !== 'element');
  const elements = admissions.filter((a) => a.scope === 'element');
  const corroborations = reasoning.corroborations ?? [];
  const evidenceLies = reasoning.detectedLies.filter((l) => !!l.evidenceId);
  const versionChanges = reasoning.detectedLies.filter((l) => !l.evidenceId);
  const liars = caseData.suspects.filter((s) => evidenceLies.some((l) => l.suspectId === s.id));
  const truthful = caseData.suspects.filter((s) => !liars.includes(s));
  const unattributedLies = evidenceLies.filter((l) => !l.suspectId);
  // Tok rozumowania jako główna treść; gdy go brak — proza.
  const chain = reasoning.logicalChain ?? [];

  return (
    <div className="space-y-6">
      {/* Źródło rozstrzygnięcia: reguła albo awaria. */}
      {reasoning.decisionSource === 'admission_rule' && (
        <p className="text-[11px] leading-relaxed text-amber-200 border border-amber-500/40 bg-amber-500/10 rounded px-3 py-2">
          Wskazanie wynika z reguły silnika: do czynu przyznała się dokładnie jedna osoba — przyznanie ustalono z faktów
          jej odpowiedzi i potwierdzono drugim, niezależnym odczytaniem tego zdania — a analiza modelu nikogo nie wskazała.
        </p>
      )}
      {reasoning.analysisFailed && (
        <p className="text-[11px] leading-relaxed text-slate-300 border border-slate-600 bg-slate-800/60 rounded px-3 py-2">
          {/* Przyczyna awarii. */}
          Pełna analiza modelu była niedostępna{' '}
          {reasoning.analysisFailure === 'timeout'
            ? '(model nie odpowiedział w wyznaczonym czasie, także przy ponowieniu)'
            : reasoning.analysisFailure === 'format'
              ? '(odpowiedź modelu nie była poprawnym zapisem wyniku, także przy ponowieniu)'
              : '(błąd usługi modelu, także przy ponowieniu)'}{' '}
          — poniższe sekcje zawierają tylko to, co ustalono deterministycznie.
        </p>
      )}
      {reasoning.relationAnalysis === 'unavailable' && (
        <p className="text-[11px] leading-relaxed text-slate-300 border border-amber-600/50 bg-amber-900/20 rounded px-3 py-2">
          {/* Bez faktów z akt silnik nie porównuje zeznań z dowodami. */}
          Nie udało się ustalić faktów z akt sprawy — relacji dowód–zeznanie nie porównano, więc raport nie
          zawiera kłamstw obalonych dowodami. Sprzeczności z własną wersją i rozbieżności między świadkami są ustalone.
        </p>
      )}

      {reasoning.accusedId && (
        <Section icon={<Shield className="w-3.5 h-3.5" />} title="Kwalifikacja czynu" tone="text-rose-400">
          <p className="text-[12px] text-slate-200 font-bold">
            {reasoning.charge}
            {/* Wątpliwość co do kwalifikacji widoczna w wyniku. */}
            {reasoning.chargeReview && (
              <span className="ml-2 text-[9px] font-mono uppercase tracking-widest px-1.5 py-0.5 rounded border text-amber-300 border-amber-500/50">
                ⚠ wymaga przeglądu
              </span>
            )}
          </p>
          {reasoning.chargeRationale && <p className="text-[11px] text-slate-400 leading-relaxed mt-1">{reasoning.chargeRationale}</p>}
        </Section>
      )}

      {/* Przyznanie na górze: czyn, elementy i dowody, które je potwierdzają. */}
      {admissions.length > 0 && (
        <Section icon={<MessageSquare className="w-3.5 h-3.5" />} title="Przyznanie się" tone="text-amber-400">
          <ul className="space-y-2">
            {acts.map((a, i) => (
              <li key={`act-${i}`} className="text-[12px] leading-relaxed border-l-2 border-rose-500/60 pl-3">
                <span className="font-bold text-amber-200">{nameOf(a.suspectId)}</span>
                <span className="mx-1.5 text-[9px] font-mono uppercase tracking-widest px-1.5 py-0.5 rounded border text-rose-300 border-rose-500/50">
                  do czynu
                </span>
                <span className="text-slate-200 italic">„{a.statement}"</span>
              </li>
            ))}
          </ul>
          {elements.length > 0 && (
            <div className="mt-3">
              <p className="text-[10px] font-mono uppercase tracking-widest text-slate-500 mb-1">Przyznane elementy czynu</p>
              <ul className="space-y-1.5">
                {elements.map((a, i) => (
                  <li key={`el-${i}`} className="text-[12px] leading-relaxed border-l-2 border-amber-500/40 pl-3">
                    {a.label && <span className="font-bold text-amber-100">{a.label}: </span>}
                    <span className="text-slate-300 italic">„{a.statement}"</span>
                    {!acts.some((x) => x.suspectId === a.suspectId) && <span className="text-slate-500"> — {nameOf(a.suspectId)}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {corroborations.length > 0 && (
            <div className="mt-3">
              <p className="text-[10px] font-mono uppercase tracking-widest text-emerald-500/80 mb-1 flex items-center gap-1.5">
                <CheckCircle2 className="w-3 h-3" /> Przyznanie potwierdzają dowody
              </p>
              <ul className="space-y-1.5">
                {corroborations.map((c, i) => (
                  <li key={`co-${i}`} className="text-[12px] leading-relaxed flex gap-2">
                    <span className="text-emerald-400 shrink-0">✓</span>
                    <span>
                      <span className="text-slate-300 italic">„{c.said}"</span>
                      <span className="text-slate-500"> — {evidenceLabel(caseData, c.evidenceId)}: </span>
                      <span className="text-slate-400">{c.basis}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Section>
      )}

      {/* Tok rozumowania i ocena prokuratora. */}
      {(chain.length > 0 || reasoning.justification) && (
        <Section icon={<Gavel className="w-3.5 h-3.5" />} title="Uzasadnienie" tone="text-cyan-400">
          {chain.length > 0 ? (
            <ol className="space-y-1.5">
              {chain.map((step, i) => (
                <li key={i} className="text-[12px] text-slate-300 leading-relaxed flex gap-3">
                  <span className="text-cyan-400 font-bold shrink-0 font-mono">{i + 1}.</span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-[12px] text-slate-300 leading-relaxed whitespace-pre-wrap">{reasoning.justification}</p>
          )}
          {chain.length > 0 && reasoning.justificationAssessment && (
            <div className="mt-3">
              <p className="text-[10px] font-mono uppercase tracking-widest text-slate-500 mb-1">Ocena prokuratora</p>
              <p className="text-[12px] text-slate-300 leading-relaxed">{reasoning.justificationAssessment}</p>
            </div>
          )}
        </Section>
      )}

      {/* „Ustalony” tylko, gdy osoba sama podała powód; inaczej „wniosek”. */}
      <Section
        icon={<Activity className="w-3.5 h-3.5" />}
        title={reasoning.motive && reasoning.motiveSource === 'inferred' ? 'Motyw — wniosek z materiału' : 'Ustalony motyw'}
        tone="text-violet-400"
      >
        <p className={cn('text-[12px] leading-relaxed', reasoning.motive ? 'text-slate-300' : 'text-slate-500 italic')}>
          {reasoning.motive ?? 'Przesłuchanie nie ujawniło motywu.'}
        </p>
        {reasoning.motive && reasoning.motiveSource === 'inferred' && (
          <p className="text-[10px] text-slate-500 italic mt-1">Powód nie padł wprost w zeznaniach — to wniosek z zebranego materiału.</p>
        )}
      </Section>

      {/* Kłamstwo = twierdzenie obalone dowodem z akt. Zmiana własnej wersji to osobna kategoria. */}
      <Section icon={<AlertCircle className="w-3.5 h-3.5" />} title="Kłamstwa obalone dowodem" tone="text-rose-400">
        <div className="space-y-3">
          {liars.map((s) => {
            const lies = evidenceLies.filter((l) => l.suspectId === s.id);
            const charge = lies.filter((l) => l.relevance === 'charge').length;
            return (
              <div key={s.id}>
                <p className="text-[11px] font-bold text-slate-200">
                  {s.fullName}{' '}
                  <span className="font-normal text-slate-500">
                    — {countLabel(lies.length, 'kłamstwo', 'kłamstwa', 'kłamstw')}
                    {charge > 0 && `, w tym istotne dla zarzutu: ${charge}`}
                  </span>
                </p>
                <ul className="mt-1 space-y-1.5">
                  {lies.map((l, i) => (
                    <LieItem key={i} lie={l} />
                  ))}
                </ul>
              </div>
            );
          })}
          {unattributedLies.length > 0 && (
            <div>
              <p className="text-[11px] font-bold text-slate-400">Autor nieustalony</p>
              <ul className="mt-1 space-y-1.5">
                {unattributedLies.map((l, i) => (
                  <LieItem key={i} lie={l} />
                ))}
              </ul>
            </div>
          )}
          {truthful.length > 0 && (
            <p className="text-[11px] text-slate-500">
              {liars.length === 0 ? 'Żadnej osobie' : `${truthful.map((s) => s.fullName).join(', ')} —`}{' '}
              {liars.length === 0 ? 'nie wykazano kłamstwa obalonego dowodem.' : 'bez kłamstw obalonych dowodem.'}
            </p>
          )}
        </div>
      </Section>

      {versionChanges.length > 0 && (
        <Section icon={<AlertCircle className="w-3.5 h-3.5" />} title="Zmiany wersji (odwołane twierdzenia)" tone="text-amber-400">
          <ul className="space-y-1.5">
            {versionChanges.map((l, i) => (
              <li key={i} className="text-[12px] leading-relaxed border-l-2 border-amber-500/40 pl-3">
                <span className="font-bold text-amber-200">{nameOf(l.suspectId)}</span>
                <span className="text-slate-300"> — wcześniej: „{l.statement}"</span>
                <p className="text-slate-400 text-[11px] mt-0.5">{l.evidenceContradicting}</p>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {reasoning.crossWitnessSupport.length > 0 && (
        <Section icon={<User className="w-3.5 h-3.5" />} title="Potwierdzenia przez innych świadków" tone="text-amber-400">
          <ul className="space-y-2">
            {reasoning.crossWitnessSupport.map((c, i) => (
              <li key={i} className="text-[12px] text-slate-300 leading-relaxed flex gap-2">
                <span className="text-amber-400 shrink-0">↔</span>
                <span>
                  {c.fact}
                  {c.confirmedBy.length > 0 && (
                    <span className="ml-2 text-[10px] text-amber-500/80">(potwierdza: {c.confirmedBy.map(nameOf).join(', ')})</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {reasoning.establishedFacts.length > 0 && (
        <Section icon={<FileText className="w-3.5 h-3.5" />} title="Ustalone fakty z akt" tone="text-emerald-400">
          <ul className="space-y-2">
            {reasoning.establishedFacts.map((f, i) => (
              <li key={i} className="text-[12px] text-slate-300 leading-relaxed flex gap-2">
                <span className="text-emerald-400 shrink-0">✓</span>
                <span>
                  {f.fact}
                  {f.sourceEvidenceIds.length > 0 && (
                    <span className="ml-2 text-[10px] text-slate-500">(źródło: {f.sourceEvidenceIds.map((id) => evidenceLabel(caseData, id)).join(', ')})</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {reasoning.legalBasis.length > 0 && (
        <Section icon={<Shield className="w-3.5 h-3.5" />} title="Podstawa prawna" tone="text-slate-400">
          <ul className="space-y-1">
            {reasoning.legalBasis.map((b, i) => (
              <li key={i} className="text-[11px] text-slate-400 font-mono">
                • {b}
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}

function Section({ icon, title, tone, children }: { icon: React.ReactNode; title: string; tone: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className={cn('text-[10px] font-mono uppercase tracking-widest mb-2 flex items-center gap-2', tone)}>
        {icon} {title}
      </h3>
      {children}
    </section>
  );
}

function LieItem({ lie }: { lie: VerdictReasoning['detectedLies'][number] }) {
  return (
    <li className="text-[12px] leading-relaxed border-l-2 border-rose-500/40 pl-3">
      <p className="text-rose-200">
        <span className="text-rose-500 font-bold">✗ </span>„{lie.statement}"
        {lie.relevance && (
          <span
            className={cn(
              'ml-2 text-[9px] font-mono uppercase tracking-widest px-1.5 py-0.5 rounded border',
              lie.relevance === 'charge' ? 'text-rose-300 border-rose-500/40' : 'text-slate-400 border-slate-600'
            )}
          >
            {lie.relevance === 'charge' ? 'istotne dla zarzutu' : 'sprawa uboczna'}
          </span>
        )}
      </p>
      {/* Podstawa: nazwa dowodu i jego treść. */}
      <p className="text-slate-400 text-[11px] mt-0.5">Przeczy temu: {lie.evidenceContradicting}</p>
    </li>
  );
}
