/** TYMCZASOWE odtworzenie przebiegu przesłuchania na prawdziwym modelu (przez lokalny serwer Flask),
 *  z pamięcią odpowiedzi modelu na dysku. Uruchamiane tylko z REPLAY_FILE; do usunięcia po diagnozie. */
import { describe, it } from 'vitest';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { CASE_DATA_INTELIGENTNY_DOM } from './cases/inteligentnyDom';
import type { CaseData, Message, SuspectId } from './types';
import type { Fact } from './lib/facts';
import { ensureEvidenceFacts } from './agents/EvidenceFacts';
import { runParser } from './agents/Parser';
import { recordClaims, recomputeFindings, resetSessionFacts, sessionClaims, sessionFindings } from './agents/sessionFacts';
import { pickProsecutorAction } from './agents/pipeline';
import { timelineFromFacts } from './lib/timelineFromFacts';
import { graphFromFacts } from './lib/graphFromFacts';
import { generateVerdictReasoning, normalizeVerdictReasoning } from './agents/VerdictReasoner';
import { admissionsForVerdict } from './lib/findings';
import { minutesToTime } from './lib/timelineMerge';
import { assessSuspects } from './lib/suspectAssessment';

const FILE = process.env.REPLAY_FILE;
const CACHE = process.env.REPLAY_CACHE ?? '';
const OUT = process.env.REPLAY_OUT ?? '';

const hh = (m?: number) => (m === undefined ? '' : minutesToTime(m));
const fmt = (f: Fact) =>
  `${f.id} ${f.subject} ${f.polarity === 'denied' ? '¬' : ''}${f.predicate}${f.actionType ? ':' + f.actionType : ''}${
    f.channel ? ':' + f.channel : ''
  }${f.relationKind ? ':' + f.relationKind : ''} obj=${f.object ?? ''} place=${f.place ?? ''} t=${hh(f.time?.from)}-${hh(f.time?.to)}${
    f.timeBorrowed ? ' (pożyczona)' : ''
  }${f.untilEnd ? ' do-końca' : ''}${f.habitual ? ' zwyczaj' : ''}${f.stayed ? ' bez-wyjścia' : ''}${f.crimeLink ? ' link=' + f.crimeLink : ''}${
    f.manner ? ' manner=' + f.manner : ''
  }${f.relativeToAct ? ' wzgl=' + f.relativeToAct : ''} label=${f.label ?? ''} „${f.quote}”`;

describe.skipIf(!FILE)('odtworzenie przebiegu', () => {
  it('przebieg', async () => {
    let cache: Record<string, unknown> = CACHE && fs.existsSync(CACHE) ? JSON.parse(fs.readFileSync(CACHE, 'utf8')) : {};
    let fresh = 0;
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: unknown, init: any) => {
      if (String(url) !== '/api/llm') return realFetch(url as any, init);
      const body = JSON.parse(init.body);
      const key = createHash('sha1')
        .update(JSON.stringify([body.tier, body.systemPrompt, body.userContent, body.temperature, body.maxTokens]))
        .digest('hex');
      let data = cache[key];
      if (!data) {
        const res = await realFetch('http://127.0.0.1:5000/api/llm', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: init.body,
        });
        if (!res.ok) return new Response(await res.text(), { status: res.status });
        data = await res.json();
        cache[key] = data;
        fresh += 1;
        if (CACHE) fs.writeFileSync(CACHE, JSON.stringify(cache));
      }
      return new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;

    const caseData: CaseData = CASE_DATA_INTELIGENTNY_DOM;
    const entries: Array<{ s: SuspectId; phase: Message['phase']; q: string; a: string; cited?: string }> = JSON.parse(
      fs.readFileSync(FILE!, 'utf8')
    );
    const lines: string[] = [];
    const log = (s = '') => lines.push(s);

    resetSessionFacts();
    const evidence = await ensureEvidenceFacts(caseData);
    log(`# REJESTR (${evidence.status})`);
    for (const p of evidence.registry.places) log(`  miejsce ${p.key} „${p.name}” within=${p.within ?? ''} site=${p.site ?? ''} homeOf=${(p.homeOf ?? []).join(',')}`);
    for (const o of evidence.registry.objects) log(`  przedmiot ${o.key} „${o.name}” role=${o.role ?? ''}`);
    log(`  scena: ${evidence.registry.scenePlaces.join(', ')}`);
    log('# FAKTY Z AKT');
    for (const f of evidence.facts) log('  ' + fmt(f) + ` [${(f.origin as any).evidenceId}]`);

    const messages: Message[] = [];
    const admissions: Array<{ suspectId: string; quote: string; scope?: 'act' | 'element' }> = [];
    const motives: Array<{ suspectId: string; quote: string; kind?: any }> = [];
    const circumstances: any[] = [];
    const retractions: Array<{ suspectId: string; quote: string }> = [];
    let n = 0;
    for (const e of entries) {
      const q = e.q === '@auto' ? pickProsecutorAction(messages, caseData).questionText : e.q;
      n += 1;
      messages.push({ id: `p${n}`, sender: 'prosecutor', text: q, timestamp: new Date(), suspectId: e.s, phase: e.phase, ...(e.cited ? { citedEvidenceId: e.cited } : {}) });
      messages.push({ id: `a${n}`, sender: 'suspect', text: e.a, timestamp: new Date(), suspectId: e.s });
      if (e.phase === 'pouczenie') continue;
      const answerIndex = messages.length - 1;
      const priorAct = sessionFindings().admissions.some((a) => a.suspectId === e.s && a.scope === 'act');
      const parse = await runParser(e.a, e.s, caseData, q, { registry: evidence.registry, messageId: `a${n}`, seq: answerIndex, priorAct });
      const turn = recordClaims(parse.claims ?? [], caseData, evidence);
      log('');
      log(`## a${n} ${e.s} [${e.phase}] Q: ${q.slice(0, 160)}`);
      log(`   A: ${e.a}`);
      for (const f of parse.claims ?? []) log('   ' + fmt(f));
      for (const a of parse.admissions ?? []) log(`   PRZYZNANIE ${a.scope}: „${a.quote}” (${a.label})`);
      for (const m of parse.motives ?? []) log(`   MOTYW ${m.kind}: „${m.quote}”`);
      for (const c of parse.circumstances ?? []) log(`   OKOLICZNOŚĆ ${c.kind}: „${c.quote}”`);
      if (parse.retraction) log(`   ODWOŁANIE: „${parse.retraction.quote}”`);
      if (parse.evasive) log('   WYMIJAJĄCA');
      for (const l of turn.lies) log(`   >> KŁAMSTWO(${l.kind}) „${l.statement}” ⟂ „${l.basis}” ${l.evidenceId}`);
      for (const c of turn.crossWitness) log(`   >> ROZBIEŻNOŚĆ ${c.statementA.suspectId}:„${c.statementA.text}” ⟂ ${c.statementB.suspectId}:„${c.statementB.text}”`);
      for (const a of parse.admissions ?? []) {
        const i = admissions.findIndex((x) => x.suspectId === e.s && x.scope === a.scope && x.quote === a.quote);
        if (i < 0) admissions.push({ suspectId: e.s, quote: a.quote, scope: a.scope });
      }
      for (const m of parse.motives ?? []) motives.push({ suspectId: e.s, quote: m.quote, kind: m.kind });
      for (const c of parse.circumstances ?? []) circumstances.push({ ...c, suspectId: e.s });
      if (parse.retraction) retractions.push({ suspectId: e.s, quote: parse.retraction.quote });
    }

    const findings = recomputeFindings(caseData, evidence);
    log('');
    log('# USTALENIA KOŃCOWE');
    for (const l of findings.lies)
      log(`  KŁAMSTWO ${l.kind} ${l.suspectId} [${l.relevance}] „${l.statement}” ⟂ „${l.basis}” ${l.evidenceId} more=${(l.more ?? []).length}`);
    for (const c of findings.crossWitness)
      log(`  ROZBIEŻNOŚĆ ${c.severity} ${c.topic}: ${c.statementA.suspectId}:„${c.statementA.text}” ⟂ ${c.statementB.suspectId}:„${c.statementB.text}”`);
    for (const c of findings.confirmations) {
      const claim = sessionClaims().find((x) => x.id === c.claimId);
      log(`  POTWIERDZENIE ${c.suspectId} ${c.evidenceId} alibi=${c.alibi} „${claim?.quote ?? c.claimId}”`);
    }
    for (const w of findings.witnessSupport) log(`  WSPARCIE ${w.suspectId}←${w.confirmedBy} ${w.label}`);
    for (const a of findings.admissions) log(`  PRZYZNANIE ${a.suspectId} ${a.scope} „${a.quote}” (${a.label}) more=${(a.more ?? []).length}`);
    log(`  odwołane fakty: ${(findings.retracted ?? []).length}`);

    const tl = timelineFromFacts(sessionClaims(), caseData, evidence.registry);
    log('');
    log('# OŚ CZASU');
    for (const r of tl.ranges) log('  PASMO ' + JSON.stringify(r));
    for (const ev of tl.events) log('  ZDARZENIE ' + JSON.stringify(ev));

    const graph = graphFromFacts({ caseData, claims: sessionClaims(), findings, registry: evidence.registry, messages });
    log('');
    log(`# GRAF (${graph.nodes.length} węzłów)`);
    for (const node of graph.nodes) log('  ' + JSON.stringify(node));

    const extras = {
      admissions: admissionsForVerdict(findings),
      motives,
      circumstances,
      retractions,
      findings,
      evidenceFacts: evidence.facts,
      relationAnalysis: evidence.status,
      claims: sessionClaims(),
      registry: evidence.registry,
    };
    const reasoning = process.env.REPLAY_VERDICT
      ? await generateVerdictReasoning(messages, findings.crossWitness, caseData, extras)
      : normalizeVerdictReasoning(
          { accusedId: 'S1', accusedName: 'Michał Rudnicki', charge: 'Art. 148 §1 KK — Zabójstwo', chargeRationale: '', justification: '' },
          caseData,
          { messages, ...extras }
        );
    log('');
    log('# WERDYKT');
    log(JSON.stringify(reasoning, null, 2));
    const cards = assessSuspects({ caseData, messages, nodes: graph.nodes, crossWitness: findings.crossWitness, reasoning, findings });
    log('');
    log('# KARTY');
    for (const c of cards) log(JSON.stringify(c, null, 2));
    log('');
    log(`# nowych wywołań modelu: ${fresh}`);
    if (OUT) fs.writeFileSync(OUT, lines.join('\n'));
  }, 1_800_000);
});
