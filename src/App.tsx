/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  Users, 
  MessageSquare, 
  GitBranch, 
  Clock, 
  Search, 
  Activity, 
  AlertCircle,
  Play,
  Shield,
  Gavel,
  User
} from 'lucide-react';
import { TestimonyGraph } from './components/TestimonyGraph';
import { Message, TestimonyNode, TestimonyLink, CaseEvent, Suspect } from './types';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export default function App() {
  const [step, setStep] = useState<'setup' | 'config' | 'running' | 'summary'>('setup');
  const [caseDescription, setCaseDescription] = useState('Napad na magazyn elektroniki przy ul. Portowej 4. Skradziono towar o wartości 200 tys. PLN. Brak śladów włamania.');
  const [suspectCount, setSuspectCount] = useState(4);
  const [startTime, setStartTime] = useState('20:00');
  const [endTime, setEndTime] = useState('02:00');
  const [messages, setMessages] = useState<Message[]>([]);
  const [nodes, setNodes] = useState<TestimonyNode[]>([]);
  const [links, setLinks] = useState<TestimonyLink[]>([]);
  const [timeline, setTimeline] = useState<CaseEvent[]>([]);
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [activeSuspectTab, setActiveSuspectTab] = useState('S1');
  const [isThinking, setIsThinking] = useState(false);
  const [maxEvents] = useState(12); // Limit for the simulation session

  const chatContainerRef = useRef<HTMLDivElement>(null);

  const suspects = Array.from({ length: suspectCount }, (_, i) => ({
    id: `S${i + 1}`,
    name: `Podejrzany ${i + 1}`,
    status: 'interrogating' as const
  }));

  useEffect(() => {
    if (chatContainerRef.current) {
      const container = chatContainerRef.current;
      // Use requestAnimationFrame to ensure scroll happens after React render cycle
      requestAnimationFrame(() => {
        container.scrollTo({
          top: container.scrollHeight,
          behavior: 'smooth'
        });
      });
    }
  }, [messages]);

  const startPrototype = () => {
    setStep('running');
    setIsRunning(true);
    // Initial nodes based on case description
    setNodes([
      { id: 'crime', label: 'Zdarzenie Główne', type: 'event', suspects: suspects.map(s => s.id), status: 'confirmed' },
      { id: 'loc', label: 'Magazyn #4', type: 'location', suspects: suspects.map(s => s.id), status: 'confirmed' },
    ]);
    setLinks([{ source: 'crime', target: 'loc', type: 'relates' }]);
  };

  useEffect(() => {
    if (step !== 'running' || !isRunning) return;

    if (timeline.length >= maxEvents) {
      setTimeout(() => {
        setIsRunning(false);
        setStep('summary');
      }, 2000);
      return;
    }

    const interval = setInterval(() => {
      // Interview all suspects in each round
      suspects.forEach((suspect, index) => {
        setTimeout(() => {
          setIsThinking(true);
          
          setTimeout(() => {
            setIsThinking(false);
            const questionText = prosecutorQuestions[Math.floor(Math.random() * prosecutorQuestions.length)];
            const newMsg: Message = {
              id: Math.random().toString(),
              sender: 'prosecutor',
              text: questionText,
              timestamp: new Date(),
              suspectId: suspect.id
            };
            setMessages(prev => [...prev, newMsg]);

            setTimeout(() => {
              const responseText = mockResponses[Math.floor(Math.random() * mockResponses.length)];
              const responseMsg: Message = {
                id: Math.random().toString(),
                sender: 'suspect',
                text: responseText,
                timestamp: new Date(),
                suspectId: suspect.id
              };
              setMessages(prev => [...prev, responseMsg]);

                  if (Math.random() > 0.5) {
                    const eventOptions = [
                      { label: 'Białe Volvo pod magazynem', full: 'Zauważono białe Volvo zaparkowane tyłem do rampy' },
                      { label: 'Kłótnia o spłatę długu', full: 'Głośna wymiana zdań z ofiarą w biurze o godzinie 21:00' },
                      { label: 'Błędny czas wyjścia', full: 'Twierdzi, że opuścił biuro o 22:00, ale monitoring milczy' },
                      { label: 'Logowanie GPS: Portowa 4', full: 'Telefon służbowy zalogował się w stacji przekaźnikowej Portowa' },
                      { label: 'Brak kluczy do sejfu', full: 'W momencie kradzieży nie posiadał przy sobie kluczy dostępu' },
                      { label: 'Postać w kapturze', full: 'Na monitoringu widać postać o wzroście ok. 180cm w czarnym kapturze' },
                      { label: 'Zerwany sygnał GPS', full: 'Sygnał lokalizatora w aucie przestał nadawać na 15 minut' },
                      { label: 'Niejasne alibi (22:00)', full: 'Twierdzi, że był w domu, ale nikt tego nie potwierdza' },
                      { label: 'Ślady błota w szafce', full: 'Znaleziono zabłocone obuwie z charakterystycznym osadem' },
                      { label: 'Głuchy telefon z biura', full: 'Otrzymał połączenie z numeru biurowego tuż przed alarmem' }
                    ];
                    const eventData = eventOptions[Math.floor(Math.random() * eventOptions.length)];
                    const isContradiction = Math.random() > 0.75;
                    
                    setNodes(prevNodes => {
                      const newNodeId = 'n' + Math.floor(Math.random() * 1000000);
                      const newNode: TestimonyNode = {
                        id: newNodeId,
                        label: eventData.label,
                        type: 'evidence',
                        suspects: [suspect.id],
                        status: isContradiction ? 'contradiction' : 'unverified'
                      };

                  // Calculate progress time
                  const startHours = parseInt(startTime.split(':')[0]);
                  const startMins = parseInt(startTime.split(':')[1]);
                  const endHours = parseInt(endTime.split(':')[0]);
                  const endMins = parseInt(endTime.split(':')[1]);
                  
                  let startTotal = startHours * 60 + startMins;
                  let endTotal = endHours * 60 + endMins;
                  if (endTotal < startTotal) endTotal += 1440; // Next day
                  
                  const progress = timeline.length / maxEvents;
                  const currentTotal = startTotal + (endTotal - startTotal) * progress;
                  const currentH = Math.floor(currentTotal / 60) % 24;
                  const currentM = Math.floor(currentTotal % 60);
                  const timeString = `${currentH.toString().padStart(2, '0')}:${currentM.toString().padStart(2, '0')}`;

                  // Add to timeline
                  const newEvent: CaseEvent = {
                    id: Math.random().toString(),
                    time: timeString,
                    description: isContradiction ? `KONFLIKT: ${eventData.full}` : `${suspect.name}: ${eventData.full}`,
                    suspectId: suspect.id,
                    importance: isContradiction ? 'high' : 'medium',
                    nodeId: newNodeId
                  };
                  setTimeline(prev => [...prev, newEvent]);

                  setTimeout(() => {
                    const parentNode = Math.random() > 0.5 ? 'crime' : 'loc';
                    setLinks(prevLinks => [...prevLinks, { source: parentNode, target: newNodeId, type: 'relates' }]);
                  }, 0);

                  return [...prevNodes, newNode];
                });
              }
            }, 1000);
          }, 800);
        }, index * 1200); // Stagger the interviews slightly
      });

    }, 8000); // Slower interval since we interview all suspects

    return () => clearInterval(interval);
  }, [isRunning, step, timeline.length, startTime, endTime, maxEvents]);

  if (step === 'setup') {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-6 selection:bg-cyan-500/30">
        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="max-w-2xl w-full bg-slate-900/50 border border-slate-800 p-8 rounded-2xl glow-cyan"
        >
          <div className="flex items-center gap-4 mb-8">
            <div className="bg-cyan-600 p-3 rounded-xl shadow-lg shadow-cyan-500/20">
              <Shield className="w-6 h-6 text-white" />
            </div>
            <div>
              <h1 className="text-2xl font-bold font-display uppercase tracking-tight text-white">Konfiguracja Sprawy</h1>
              <p className="text-slate-500 text-sm font-mono tracking-widest">KROK 1/2: WPROWADZANIE DANYCH WEJŚCIOWYCH</p>
            </div>
          </div>

          <div className="space-y-6">
            <div>
              <label className="block text-xs font-bold text-slate-400 uppercase tracking-widest mb-2">Opis Zdarzenia (Dane Dowodowe)</label>
              <textarea 
                value={caseDescription}
                onChange={(e) => setCaseDescription(e.target.value)}
                className="w-full h-40 bg-slate-950 border border-slate-800 rounded-xl p-4 text-sm text-slate-300 focus:outline-none focus:border-cyan-500/50 transition-all font-sans leading-relaxed"
                placeholder="Wprowadź szczegóły śledztwa..."
              />
            </div>

            <button 
              onClick={() => setStep('config')}
              className="w-full bg-cyan-600 hover:bg-cyan-500 text-white font-bold py-4 rounded-xl transition-all uppercase tracking-widest shadow-lg shadow-cyan-500/10 flex items-center justify-center gap-2"
            >
              Dalej <Play className="w-4 h-4 fill-current" />
            </button>
          </div>
        </motion.div>
      </div>
    );
  }

  if (step === 'config') {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-6 bg-grid-slate-900/[0.2]">
        <motion.div 
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          className="max-w-md w-full bg-slate-900 border border-slate-800 p-8 rounded-2xl glow-cyan"
        >
          <div className="text-center mb-8">
            <div className="inline-block bg-cyan-500/10 p-4 rounded-full mb-4">
              <Users className="w-8 h-8 text-cyan-500" />
            </div>
            <h1 className="text-2xl font-bold font-display uppercase text-white">Konfiguracja Śledztwa</h1>
            <p className="text-slate-500 text-xs mt-2 uppercase tracking-[0.2em]">KROK 2/2: PARAMETRY ANALIZY</p>
          </div>

          <div className="space-y-6">
            <div>
              <div className="flex justify-between text-xs font-bold uppercase text-slate-400 mb-4 tracking-widest">
                <span>Liczba podejrzanych</span>
                <span className="text-cyan-400 font-mono text-lg">{suspectCount}</span>
              </div>
              <input 
                type="range" min="1" max="4" value={suspectCount}
                onChange={(e) => setSuspectCount(parseInt(e.target.value))}
                className="w-full accent-cyan-500 cursor-pointer h-2 bg-slate-800 rounded-full"
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
               <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-2">Czas Startu</label>
                  <input 
                    type="time" 
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg p-3 text-sm text-cyan-400 font-mono focus:border-cyan-500/50 outline-none"
                  />
               </div>
               <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-2">Czas Końca</label>
                  <input 
                    type="time" 
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg p-3 text-sm text-cyan-400 font-mono focus:border-cyan-500/50 outline-none"
                  />
               </div>
            </div>

            <div className="p-4 bg-slate-950/50 border border-slate-800 rounded-xl space-y-2">
                <div className="flex items-center gap-2 text-[10px] text-cyan-500 font-bold uppercase tracking-widest">
                  <Activity className="w-3 h-3" /> System Ready
                </div>
                <p className="text-[11px] text-slate-500 leading-relaxed italic">
                  Model AI zrekonstruuje chronologię zdarzeń w oknie czasowym {startTime} - {endTime} na podstawie zeznań.
                </p>
            </div>

            <div className="flex gap-4 pt-2">
               <button 
                onClick={() => setStep('setup')}
                className="flex-1 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold py-4 rounded-xl transition-all uppercase tracking-widest"
               >
                 Wstecz
               </button>
               <button 
                onClick={startPrototype}
                className="flex-[2] bg-cyan-600 hover:bg-cyan-500 text-white font-bold py-4 rounded-xl transition-all uppercase tracking-widest shadow-lg shadow-cyan-500/20"
               >
                 Zainicjuj Przesłuchanie
               </button>
            </div>
          </div>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="h-screen bg-slate-950 text-slate-200 font-sans selection:bg-cyan-500/30 overflow-hidden flex flex-col">
      {/* Header */}
      <header className="h-14 border-b border-slate-800 bg-slate-900/50 backdrop-blur-md flex items-center justify-between px-6 z-50">
        <div className="flex items-center gap-3">
          <div className="w-3 h-3 rounded-full bg-cyan-500 animate-pulse shadow-[0_0_8px_rgba(6,182,212,0.6)]" />
          <div>
            <h1 className="text-sm font-bold tracking-tight uppercase text-slate-100 font-display">
              Projekt LEX-4 <span className="text-cyan-500 font-mono text-xs ml-2">[PROKURATOR.v1.0]</span>
            </h1>
            <p className="text-[9px] text-slate-500 uppercase tracking-widest font-mono">Panel Śledczy • Analiza Czasu Rzeczywistego</p>
          </div>
        </div>

        <div className="flex items-center gap-6">
          <div className="flex items-center gap-6 text-[10px] font-mono text-slate-400">
            <div className="flex flex-col items-end">
              <span>AKTYWNE INSTANCJE: 04</span>
              <span className="text-cyan-400 uppercase">GPU_OK: ZSYNCHRONIZOWANO</span>
            </div>
          </div>
          {!isRunning && (
            <button 
              onClick={startPrototype}
              className="bg-cyan-600 hover:bg-cyan-500 text-white px-4 py-1.5 rounded text-xs font-bold transition-all flex items-center gap-2 uppercase tracking-widest border border-cyan-400 shadow-[0_0_10px_rgba(6,182,212,0.2)] font-display"
            >
              <Play className="w-3 h-3 fill-current" /> Zainicjuj Przesłuchanie
            </button>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 flex overflow-hidden">
        {/* Main Workspace (Expanded) */}
        <div className="flex-1 flex flex-col overflow-hidden min-w-0">
          {/* Top Section: Logic Visualization */}
          <div className="flex-1 grid grid-cols-12 gap-0 overflow-hidden border-b border-slate-800 min-h-0 h-full">
            {/* Visualizer (Graph) - Expanded to 9/12 width */}
            <div className="col-span-9 relative overflow-hidden border-r border-slate-800 bg-slate-950/20 min-w-0">
               <div className="absolute inset-0 p-6 flex flex-col gap-6">
                  <div className="flex items-center justify-between z-10">
                    <div className="space-y-1">
                      <div className="flex items-center gap-3">
                        <div className="w-1.5 h-6 bg-cyan-500 rounded-full" />
                        <h1 className="text-xl font-bold uppercase tracking-tight text-white font-display">Graf Dowodowy: Neuralna Analiza</h1>
                      </div>
                      <p className="text-[10px] font-mono text-slate-500 uppercase tracking-widest leading-none pl-4.5">Mapowanie relacji i rozbieżności w czasie rzeczywistym</p>
                    </div>
                    <div className="flex gap-4">
                       <button 
                         onClick={() => setStep('summary')}
                         className="bg-rose-500/10 hover:bg-rose-500/20 text-rose-500 px-4 py-2 rounded border border-rose-500/30 text-[10px] font-bold uppercase tracking-widest flex items-center gap-2 transition-all shadow-[0_0_15px_rgba(244,63,94,0.1)]"
                       >
                         <Gavel className="w-3 h-3" /> Raport Końcowy
                       </button>
                    </div>
                  </div>
                  <div className="flex-1 relative bg-slate-900/40 rounded-xl overflow-hidden border border-slate-800">
                    <TestimonyGraph 
                      nodes={nodes.filter(n => n.suspects.includes(activeSuspectTab))} 
                      links={links.filter(l => {
                        const sId = typeof l.source === 'string' ? l.source : (l.source as any).id;
                        const tId = typeof l.target === 'string' ? l.target : (l.target as any).id;
                        const sourceNode = nodes.find(n => n.id === sId);
                        const targetNode = nodes.find(n => n.id === tId);
                        // Check if both nodes in the link exist and if at least one belongs to the active suspect
                        return sourceNode && targetNode && 
                               (sourceNode.suspects.includes(activeSuspectTab) || targetNode.suspects.includes(activeSuspectTab));
                      })} 
                      focusedNodeId={focusedNodeId} 
                    />
                  </div>
               </div>
            </div>

            {/* Integrated Control & Dialogue Panel - 3/12 width */}
            <div className="col-span-3 bg-slate-900/30 flex flex-col min-h-0 min-w-0">
              {/* Suspect Selector Tabs */}
              <div className="p-2 bg-slate-950/50 border-b border-slate-800 overflow-x-auto flex gap-1 custom-scrollbar shrink-0 no-scrollbar">
                <style dangerouslySetInnerHTML={{__html: `
                  .no-scrollbar::-webkit-scrollbar { display: none; }
                  .no-scrollbar { -ms-overflow-style: none; scrollbar-width: none; }
                `}} />
                {suspects.map(s => {
                  const hasMessages = isRunning && messages.filter(m => m.suspectId === s.id).length > 0;
                  return (
                    <button 
                      key={s.id}
                      onClick={() => setActiveSuspectTab(s.id)}
                      className={cn(
                        "px-4 py-2 rounded-lg text-[9px] font-bold uppercase transition-all flex items-center gap-2 whitespace-nowrap border relative",
                        activeSuspectTab === s.id 
                          ? "bg-cyan-500 border-cyan-400 text-white shadow-[0_0_15px_rgba(6,182,212,0.3)]" 
                          : "text-slate-500 border-transparent hover:text-slate-400 hover:bg-slate-800/50"
                      )}
                    >
                      <div className={cn("w-1.5 h-1.5 rounded-full", s.id === 'S1' ? 'bg-amber-500' : s.id === 'S2' ? 'bg-cyan-500' : 'bg-rose-500')} />
                      {s.name.split(' ')[0]}
                      {hasMessages && (
                        <div className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-cyan-400 border border-slate-950 animate-pulse" />
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Interrogation Header */}
              <div className="p-3 border-b border-slate-800 flex items-center justify-between bg-slate-950/50">
                 <h2 className="text-[10px] font-bold uppercase tracking-widest flex items-center gap-2 font-mono">
                   <MessageSquare className="w-3 h-3 text-cyan-400" />
                   {activeSuspectTab === 'summary' ? 'LOG ZBIORCZY' : suspects.find(s => s.id === activeSuspectTab)?.name}
                 </h2>
                 {isThinking && <span className="text-[9px] font-mono text-cyan-400 animate-pulse">ANALIZA...</span>}
              </div>
              
              {/* Dialogue Container */}
              <div 
                ref={chatContainerRef}
                className="flex-1 overflow-y-auto p-4 space-y-6 custom-scrollbar scroll-smooth"
              >
                <AnimatePresence initial={false}>
                  {messages
                    .filter(m => activeSuspectTab === 'summary' || m.suspectId === activeSuspectTab)
                    .slice(-30)
                    .map((m) => {
                    const suspect = suspects.find(s => s.id === m.suspectId);
                    return (
                      <motion.div 
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        key={m.id}
                        className={cn(
                          "flex flex-col gap-1.5 w-full",
                          m.sender === 'prosecutor' ? "items-start" : "items-end text-right"
                        )}
                      >
                        <div className="flex items-center gap-2 px-1">
                           <span className="text-[8px] font-mono uppercase text-slate-500 font-bold tracking-widest flex items-center gap-1.5">
                             {m.sender === 'prosecutor' ? (
                               <><Shield className="w-2.5 h-2.5 text-cyan-500" /> SYSTEM</>
                             ) : (
                               <><User className="w-2.5 h-2.5 text-slate-400" /> {suspect?.name.split(' ')[0]}</>
                             )}
                           </span>
                        </div>
                        <div className={cn(
                          "max-w-[95%] p-3 rounded-lg text-[11px] leading-relaxed relative group transition-all font-sans",
                          m.sender === 'prosecutor' 
                            ? "bg-slate-800 text-slate-200 border border-slate-700/50" 
                            : "bg-slate-950 border border-slate-800 text-slate-400 italic"
                        )}>
                          {m.text}
                        </div>
                      </motion.div>
                    );
                  })}
                </AnimatePresence>
                {!isRunning && (
                  <div className="h-full flex flex-col items-center justify-center text-center opacity-10 py-20">
                    <Activity className="w-16 h-16 mb-4 text-cyan-400" />
                    <p className="text-xs uppercase tracking-[0.3em] font-display">System Oczekuje • Gotowość</p>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Bottom Section: Timeline & Chronology */}
          <footer className="h-44 shrink-0 border-t border-slate-800 bg-slate-900/50 p-6 flex flex-col gap-4">
            <div className="flex justify-between items-center px-4">
              <div className="text-[10px] font-mono text-slate-500 tracking-tighter uppercase font-bold">
                {activeSuspectTab === 'summary' ? 'Kompletna Chronologia Śledztwa' : `Chronologia: ${suspects.find(s => s.id === activeSuspectTab)?.name.split(' ')[0]}`}
              </div>
              <div className="text-[10px] font-mono text-cyan-400 uppercase font-bold tracking-widest flex items-center gap-2">
                <Clock className="w-3 h-3" /> OKNO CZASOWE: {startTime} — {endTime}
              </div>
            </div>

            <div className="relative flex-1 overflow-x-auto overflow-y-hidden custom-scrollbar pb-8">
              {/* Reference Markers */}
              <div className="absolute left-8 h-8 -top-2 flex flex-col items-center">
                 <div className="w-px h-full bg-slate-800" />
                 <span className="text-[8px] font-mono text-slate-600 mt-1">START</span>
              </div>
              <div className="absolute right-8 h-8 -top-2 flex flex-col items-center">
                 <div className="w-px h-full bg-slate-800" />
                 <span className="text-[8px] font-mono text-slate-600 mt-1">END</span>
              </div>

              <div className="absolute left-8 right-8 h-px bg-slate-800 top-[20px]"></div>
              
                  <div className="flex gap-24 px-32 min-w-max h-full relative items-start pt-2">
                     <AnimatePresence>
                       {timeline
                        .filter(ev => ev.suspectId === activeSuspectTab)
                        .map((event) => {
                         let displayLabel = event.description;
                         
                         // Strip suspect name prefix if present
                         if (displayLabel.includes(': ')) {
                           displayLabel = displayLabel.split(': ').slice(1).join(': ');
                         }
                         
                         // Strip quotes
                         displayLabel = displayLabel.replace(/"/g, '');
                         
                         // Add conflict emoji if needed
                         if (event.importance === 'high') {
                           displayLabel = '⚠️ ' + displayLabel;
                         }

                         return (
                           <motion.div 
                              initial={{ opacity: 0, scale: 0.5 }}
                              animate={{ opacity: 1, scale: 1 }}
                              key={event.id} 
                              onMouseEnter={() => setFocusedNodeId(event.nodeId || null)}
                              onMouseLeave={() => setFocusedNodeId(null)}
                              className="flex flex-col items-center group cursor-pointer relative"
                            >
                              <div className={cn(
                                "w-3 h-3 rounded-full border-4 border-slate-950 z-10 transition-all group-hover:scale-150",
                                event.importance === 'high' ? "bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.6)]" : "bg-cyan-500 shadow-[0_0_8px_rgba(6,182,212,0.6)]"
                              )} />
                              
                              <div className="mt-4 flex flex-col items-center text-center max-w-[180px]">
                                <span className="text-[10px] font-mono text-cyan-400 font-black group-hover:text-white transition-colors bg-slate-800/50 px-1.5 py-0.5 rounded border border-slate-700/50 shadow-sm">{event.time}</span>
                                <span className={cn(
                                  "text-[10px] font-bold uppercase line-clamp-4 leading-tight mt-2.5 transition-colors px-2",
                                  event.importance === 'high' ? "text-rose-400 group-hover:text-rose-300" : "text-slate-200 group-hover:text-cyan-400"
                                )}>
                                  {displayLabel}
                                </span>
                              </div>
                            </motion.div>
                          );
                        })}
                     </AnimatePresence>
                  </div>

              {timeline.length === 0 && (
                <div className="flex-1 flex items-center justify-center text-slate-700 text-[10px] uppercase font-mono italic tracking-[0.2em] w-full">
                  Oczekiwanie na pierwsze dowody chronologiczne...
                </div>
              )}
            </div>

            <div className="flex items-center gap-4 px-4 h-6">
              <div className="h-1 flex-1 bg-slate-800 rounded-full overflow-hidden">
                <motion.div 
                  initial={{ width: 0 }}
                  animate={{ width: isRunning ? `${Math.min(timeline.length * 10, 100)}%` : '0%' }}
                  className="h-full bg-gradient-to-r from-cyan-500 to-indigo-500 shadow-[0_0_10px_rgba(6,182,212,0.5)]" 
                />
              </div>
              <div className="text-[9px] font-mono text-slate-500 uppercase flex items-center gap-2">
                {isRunning ? (
                  <>
                    <Activity className="w-3 h-3 text-cyan-500" /> 
                    {Math.min(timeline.length * 10, 100)}% ZEZNAŃ ZSYNCHRONIZOWANYCH
                  </>
                ) : 'OCZEKIWANIE: 0% SYNCHRONIZACJI'}
              </div>
            </div>
          </footer>
        </div>
      </main>

      {/* Summary View Overlay */}
      <AnimatePresence>
        {step === 'summary' && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] bg-slate-950/90 backdrop-blur-xl flex items-center justify-center p-6"
          >
            <motion.div 
              initial={{ scale: 0.9, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              className="max-w-7xl w-full bg-slate-900 border border-slate-800 rounded-3xl overflow-hidden shadow-2xl flex flex-col max-h-[90vh]"
            >
              <div className="p-6 border-b border-slate-800 bg-slate-950/50 flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <div className="bg-rose-500/20 p-2 rounded-lg">
                    <Gavel className="w-6 h-6 text-rose-500" />
                  </div>
                  <div>
                    <h2 className="text-xl font-bold uppercase tracking-tight font-display">Raport Końcowy Śledztwa</h2>
                    <p className="text-[10px] font-mono text-slate-500 uppercase tracking-widest">Weryfikacja Krzyżowa i Dziennik Rozbieżności</p>
                  </div>
                </div>
                <button 
                  onClick={() => setStep('running')}
                  className="text-slate-500 hover:text-white transition-colors"
                >
                  <AlertCircle className="w-6 h-6" />
                </button>
              </div>

              <div className="flex-1 overflow-hidden grid grid-cols-12">
                {/* Global Graph Section */}
                <div className="col-span-8 border-r border-slate-800 bg-slate-950/20 relative">
                   <div className="absolute top-4 left-4 z-10">
                      <h3 className="text-xs font-bold text-slate-500 uppercase tracking-widest flex items-center gap-2 bg-slate-950/80 px-3 py-1.5 rounded-full border border-slate-800">
                        <Activity className="w-3 h-3 text-cyan-500" /> Pełny Graf Powiązań
                      </h3>
                   </div>
                   <div className="h-full w-full">
                     <TestimonyGraph nodes={nodes} links={links} focusedNodeId={null} />
                   </div>
                </div>

                {/* Right Panel: Conflicts & Key Timeline */}
                <div className="col-span-4 flex flex-col min-h-0">
                  <div className="flex-1 overflow-y-auto p-6 space-y-8 custom-scrollbar">
                    <div className="space-y-4">
                      <h3 className="text-xs font-bold text-rose-500 uppercase tracking-[0.2em] flex items-center gap-2">
                        <AlertCircle className="w-4 h-4" /> Wykryte Rozbieżności
                      </h3>
                      <div className="space-y-3">
                        {nodes.filter(n => n.status === 'contradiction').map((n, i) => (
                          <div key={i} className="p-4 bg-rose-500/10 border border-rose-500/20 rounded-xl">
                            <p className="text-rose-400 font-bold uppercase text-[11px] mb-1">Punkt Zapalny: {n.label}</p>
                            <p className="text-slate-400 text-xs leading-relaxed">
                              Sprzeczności w zeznaniach: {n.suspects.join(', ')}.
                            </p>
                          </div>
                        ))}
                        {nodes.filter(n => n.status === 'contradiction').length === 0 && (
                          <div className="p-6 border border-dashed border-slate-800 rounded-xl text-center">
                            <p className="text-slate-500 text-[10px] font-mono uppercase">Brak krytycznych błędów logicznych</p>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="space-y-4">
                      <h3 className="text-xs font-bold text-cyan-500 uppercase tracking-[0.2em] flex items-center gap-2">
                        <Clock className="w-4 h-4" /> Pełna Chronologia
                      </h3>
                      <div className="space-y-2 border-l border-slate-800 ml-2">
                        {timeline.map((ev, i) => (
                          <div key={i} className="flex gap-4 items-start pl-4 py-2 hover:bg-slate-800/30 transition-all border-b border-slate-800/30">
                            <span className="text-[10px] font-mono text-cyan-500 shrink-0">{ev.time}</span>
                            <p className="text-[11px] text-slate-300 leading-tight uppercase font-mono">{ev.description}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="p-6 bg-slate-950/80 border-t border-slate-800 flex justify-end gap-3">
                 <button 
                  onClick={() => window.location.reload()}
                  className="px-6 py-2.5 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-bold uppercase tracking-widest transition-all"
                 >
                   Nowe Śledztwo
                 </button>
                 <button 
                  onClick={() => setStep('running')}
                  className="px-6 py-2.5 bg-cyan-600 hover:bg-cyan-500 text-white rounded-xl text-xs font-bold uppercase tracking-widest transition-all shadow-lg shadow-cyan-500/20"
                 >
                   Powrót do Konsoli
                 </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Status Bar */}
      <footer className="h-8 border-t border-slate-800 bg-slate-950 px-6 flex items-center justify-between text-[10px] font-mono tracking-wider text-slate-500">
        <div className="flex gap-8 uppercase">
          <span className="flex items-center gap-2"><div className="w-1.5 h-1.5 rounded-full bg-cyan-500" /> STRUMIENIE: 4 AKTYWNE</span>
          <span>BUFOR_IO: 512MB/s</span>
          <span className="text-emerald-500">SESJA_STABILNA</span>
        </div>
        <div className="uppercase hidden md:block">
          ŚLEDCZY.v1.07 // KERNEL-9-PRACA-INZ
        </div>
      </footer>
    </div>
  );
}

const prosecutorQuestions = [
  "Gdzie znajdował się pan/pani o godzinie 22:00?",
  "Czy potwierdza pan/pani obecność osoby z nagrania w magazynie?",
  "Skąd wzięły się klucze w państwa posiadaniu?",
  "Czy widział(a) pan/pani kogoś jeszcze na miejscu zdarzenia?",
  "Pańskie zeznanie nie pokrywa się z zapisem monitoringu. Wyjaśnij to.",
  "Dlaczego wspólnik twierdzi, że drzwi były otwarte?",
];

const mockResponses = [
  "Nie przypominam sobie szczegółów z tej godziny.",
  "Klucze zostawiłem w samochodzie, tak jak mówiłem wcześniej.",
  "To kłamstwo, nikogo tam nie było poza mną.",
  "To było spotkanie towarzyskie, nic więcej o tym nie wiem.",
  "Dlaczego prokurator pyta o Magazyn #4? Nie mam z tym nic wspólnego.",
  "Widziałem tam białe Volvo, ale nie wiem do kogo należało.",
  "Mogę to potwierdzić, byłem wtedy w domu przed telewizorem.",
  "Nie widziałem żadnego samochodu przed budynkiem.",
  "O której to się stało? Bo mój zegarek wskazywał inną godzinę.",
];

