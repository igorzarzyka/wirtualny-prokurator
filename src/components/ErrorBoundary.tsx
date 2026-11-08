import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertCircle } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

/** Łapie błędy renderowania w drzewie poniżej. */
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
        <div className="max-w-md w-full bg-slate-900 border border-blood-500/30 rounded-2xl p-8 text-center shadow-2xl shadow-black/30">
          <div className="bg-blood-500/20 w-14 h-14 rounded-full flex items-center justify-center mx-auto mb-4">
            <AlertCircle className="w-7 h-7 text-blood-400" />
          </div>
          <p className="text-[22px] font-medium text-slate-50 font-display mb-2">Wystąpił nieoczekiwany błąd</p>
          <p className="text-slate-400 text-sm mb-6">
            Aplikacja napotkała problem, z którego nie mogła się sama wyleczyć. Odśwież stronę, aby kontynuować — dane
            bieżącej sesji mogą zostać utracone.
          </p>
          <button
            onClick={() => window.location.reload()}
            className="bg-blood-500/10 hover:bg-blood-500/20 text-blood-300 px-5 py-2.5 rounded-lg border border-blood-500/30 text-[12.5px] font-semibold transition-all"
          >
            Odśwież stronę
          </button>
        </div>
      </div>
    );
  }
}
