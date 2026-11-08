import { Map as MapIcon, Network, User, Users as UsersIcon } from 'lucide-react';
import type { CaseData, LocationMention, Message, TestimonyLink, TestimonyNode } from '../../types';
import { TestimonyGraphCytoscape } from '../graph/TestimonyGraphCytoscape';
import { CaseMap } from '../map/CaseMap';
import { cn } from '../../lib/cn';
import { evidenceForPerson, isKeyNode } from '../../lib/keyInfo';
import { evidenceTargets } from '../../lib/mapMarkers';
import { linkEndId } from '../../lib/graphLinks';
import { lastName } from '../../lib/personNames';

export type EvidenceView = 'graph' | 'map';
export type GraphScope = 'suspect' | 'all';

interface EvidencePanelProps {
  activeView: EvidenceView;
  setActiveView: (view: EvidenceView) => void;
  graphScope: GraphScope;
  setGraphScope: (scope: GraphScope) => void;
  nodes: TestimonyNode[];
  links: TestimonyLink[];
  caseData: CaseData;
  activeSuspectTab: string;
  focusedNodeId: string | null;
  focusSeq: number;
  setHoveredGraphNodeId: (nodeId: string | null) => void;
  messages: Message[];
  locationMentions: LocationMention[];
  setHoveredMapMarker: (marker: { id: string; label: string } | null) => void;
}

export function EvidencePanel({
  activeView,
  setActiveView,
  graphScope,
  setGraphScope,
  nodes,
  links,
  caseData,
  activeSuspectTab,
  focusedNodeId,
  focusSeq,
  setHoveredGraphNodeId,
  messages,
  locationMentions,
  setHoveredMapMarker,
}: EvidencePanelProps) {
  // `isolate` trzyma z-indexy panelu (przełączniki, Leaflet) pod oknami raportu.
  return (
    <section
      aria-label="Graf zeznań i mapa"
      className="lg:col-span-8 relative isolate overflow-hidden border-b lg:border-b-0 lg:border-r border-slate-800 bg-slate-950/20 min-w-0 h-[60vh] lg:h-auto"
    >
      {/* Pasek przełączników nad grafem i mapą, żeby nie zasłaniał legendy. */}
      <div className="absolute inset-0 p-3 flex flex-col gap-2">
        <div className="shrink-0 flex flex-wrap items-center gap-2">
          <div className="flex items-center bg-slate-950/90 rounded-lg border border-slate-700 overflow-hidden">
            <span className="pl-3 pr-1 text-[11px] font-semibold text-slate-500 select-none">Widok</span>
            <button
              type="button"
              onClick={() => setActiveView('graph')}
              className={cn(
                'px-3 py-1 text-[11.5px] font-semibold transition-all flex items-center gap-1.5',
                activeView === 'graph' ? 'bg-brass-500/15 text-brass-100' : 'text-slate-400 hover:text-slate-200'
              )}
            >
              <Network className="w-3.5 h-3.5" /> Graf
            </button>
            <button
              type="button"
              onClick={() => setActiveView('map')}
              className={cn(
                'px-3 py-1 text-[11.5px] font-semibold transition-all flex items-center gap-1.5',
                activeView === 'map' ? 'bg-brass-500/15 text-brass-100' : 'text-slate-400 hover:text-slate-200'
              )}
            >
              <MapIcon className="w-3.5 h-3.5" /> Mapa
            </button>
          </div>
          {/* Zakres grafu — jeden świadek albo cały materiał. */}
          {activeView === 'graph' && (
            <div className="flex items-center bg-slate-950/90 rounded-lg border border-slate-700 overflow-hidden">
              <span className="pl-3 pr-1 text-[11px] font-semibold text-slate-500 select-none">Zakres</span>
              <button
                type="button"
                onClick={() => setGraphScope('suspect')}
                className={cn(
                  'px-3 py-1 text-[11.5px] font-semibold transition-all flex items-center gap-1.5',
                  graphScope === 'suspect' ? 'bg-brass-500/15 text-brass-100' : 'text-slate-400 hover:text-slate-200'
                )}
              >
                <User className="w-3.5 h-3.5" /> Karta świadka
              </button>
              <button
                type="button"
                onClick={() => setGraphScope('all')}
                className={cn(
                  'px-3 py-1 text-[11.5px] font-semibold transition-all flex items-center gap-1.5',
                  graphScope === 'all' ? 'bg-brass-500/15 text-brass-100' : 'text-slate-400 hover:text-slate-200'
                )}
              >
                <UsersIcon className="w-3.5 h-3.5" /> Wszyscy
              </button>
            </div>
          )}
        </div>
        <div className="flex-1 min-h-0 w-full relative bg-slate-900/40 rounded-xl overflow-hidden border border-slate-800">
          {activeView === 'graph' ? (
            (() => {
              // Tryb „Wszyscy” pokazuje powiązania między świadkami.
              const allScope = graphScope === 'all';
              // Graf pokazuje tylko najważniejsze fakty — ta sama reguła co na osi czasu (`keyInfo`).
              const essential = (n: (typeof nodes)[number]) => isKeyNode(n, caseData, !allScope);
              // Na karcie osoby kolor dowodu dotyczy tylko tej osoby.
              const forCard = (n: (typeof nodes)[number]) => (allScope ? n : evidenceForPerson(n, activeSuspectTab));
              const pool = (
                allScope
                  ? nodes
                  : nodes.filter(
                      (n) => n.id === 'victim' || n.id === activeSuspectTab || n.suspects.includes(activeSuspectTab)
                    )
              ).map(forCard);
              const visibleNodes = pool.filter((n) => n.id === 'victim' || n.id === activeSuspectTab || essential(n));
              const visibleNodeIds = new Set(visibleNodes.map((n) => n.id));
              const visibleLinks = links.filter((l) => {
                const s = linkEndId(l.source);
                const t = linkEndId(l.target);
                return visibleNodeIds.has(s) && visibleNodeIds.has(t);
              });
              // Węzeł bez krawędzi na tej karcie łączymy z przesłuchiwanym.
              if (!allScope && visibleNodeIds.has(activeSuspectTab)) {
                const linkedIds = new Set<string>();
                for (const l of visibleLinks) {
                  linkedIds.add(linkEndId(l.source));
                  linkedIds.add(linkEndId(l.target));
                }
                for (const n of visibleNodes) {
                  if (n.id === 'victim' || n.id === activeSuspectTab || linkedIds.has(n.id)) continue;
                  visibleLinks.push({ source: activeSuspectTab, target: n.id, type: 'relates' });
                }
              }
              const activeSuspectName = (() => {
                if (allScope) return undefined;
                const s = caseData.suspects.find((s) => s.id === activeSuspectTab);
                return s ? lastName(s.fullName) : undefined;
              })();
              return (
                <TestimonyGraphCytoscape
                  nodes={visibleNodes}
                  links={visibleLinks}
                  focusedNodeId={focusedNodeId}
                  focusSeq={focusSeq}
                  scope={graphScope}
                  caseData={caseData}
                  activeSuspectName={activeSuspectName}
                  onNodeHover={setHoveredGraphNodeId}
                />
              );
            })()
          ) : (
            <CaseMap
              caseData={caseData}
              citedTargets={evidenceTargets(messages)}
              locationMentions={locationMentions}
              onMarkerHover={setHoveredMapMarker}
            />
          )}
        </div>
      </div>
    </section>
  );
}
