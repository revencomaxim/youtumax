import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'An unexpected error occurred in the studio.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('Studio ErrorBoundary caught error:', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#070B0E] text-[#F1F5F6] flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-[#0D1418] border border-[#24353F] rounded-lg p-6 space-y-4">
            <h1 className="font-display text-2xl font-bold text-[#F1F5F6]">
              Studio Recovery Needed
            </h1>
            <p className="text-sm text-[#A2B3BC] leading-relaxed">
              Something interrupted the workspace. Your saved drafts remain safe—reload to resume.
            </p>
            <div className="p-3 bg-[#090F13] border border-[#1E2E37] rounded text-xs font-mono text-[#FCA5A5] break-words max-h-40 overflow-y-auto">
              {this.state.message}
            </div>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 text-sm font-semibold text-[#070B0E] bg-[#F28C28] hover:bg-[#FF9E3D] rounded-md cursor-pointer transition-colors"
            >
              Reload Studio
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
