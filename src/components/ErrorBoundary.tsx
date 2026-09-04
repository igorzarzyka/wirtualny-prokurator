import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertCircle } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

/** Siatka bezpieczeństwa na crash renderowania (np. wadliwe dane sprawy) — łapie tylko
 *  błędy render/lifecycle w drzewie poniżej, NIE błędy w handlerach zdarzeń ani w kodzie
 *  async (runSession już ma własną obsługę przez setErrorMsg — to jest ostatnia linia
 *  obrony, nie jej zamiennik). */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[ErrorBoundary] Nieobsłużony błąd renderowania:', error, info.componentStack);
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="fixed inset-0 z-[300] bg-slate-950 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-slate-900 border border-rose-500/30 rounded-3xl p-8 text-center shadow-2xl shadow-rose-500/10">
          <div className="bg-rose-500/20 w-14 h-14 rounded-full flex items-center justify-center mx-auto mb-4">
            <AlertCircle className="w-7 h-7 text-rose-400" />
          </div>
          <p className="text-xl font-bold text-white font-display tracking-tight mb-2">
            Wystąpił nieoczekiwany błąd
          </p>
          <p className="text-slate-400 text-sm mb-6">
            Aplikacja napotkała problem, z którego nie mogła się sama wyleczyć. Odśwież stronę,
            aby kontynuować — dane bieżącej sesji mogą zostać utracone.
          </p>
          <button
            onClick={() => window.location.reload()}
            className="bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 px-5 py-2.5 rounded-lg border border-rose-500/30 text-xs font-bold uppercase tracking-widest transition-all"
          >
            Odśwież stronę
          </button>
        </div>
      </div>
    );
  }
}
