import { Component, type ErrorInfo, type ReactNode } from 'react';
import { ShieldAlert, RotateCcw } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    message: '',
  };

  public static getDerivedStateFromError(error: Error): State {
    let readable = 'Ocorreu um erro inesperado ao renderizar o portal.';
    try {
      const parsed = JSON.parse(error.message) as { error?: string; operationType?: string; path?: string };
      if (parsed && parsed.operationType) {
        if (parsed.error?.toLowerCase().includes('quota exceeded')) {
          readable = 'A cota diária do banco de dados foi atingida. Tente novamente após a renovação diária.';
        } else if (parsed.error?.toLowerCase().includes('permission')) {
          readable = `Permissão insuficiente ao executar "${parsed.operationType}" em ${parsed.path ?? 'recurso protegido'}.`;
        } else if (parsed.error) {
          readable = parsed.error;
        }
      }
    } catch {
      if (error.message && error.message.length < 220) {
        readable = error.message;
      }
    }
    return { hasError: true, message: readable };
  }

  public componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Erro capturado pelo ErrorBoundary:', error, info);
  }

  public render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#090807] text-[#f2ece1] flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-[#15120f] border border-[#c9a14a]/35 p-8 text-center">
            <ShieldAlert className="w-10 h-10 text-[#c9a14a] mx-auto mb-4" />
            <h2 className="font-display text-2xl font-semibold text-[#f2ece1] mb-3">
              Interrupção no Portal Durin
            </h2>
            <p className="text-sm text-[#a69c8c] leading-relaxed mb-6">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#c9a14a] text-[#090807] text-sm font-semibold hover:bg-[#e6c678] transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-4 h-4" />
              Recarregar página
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
