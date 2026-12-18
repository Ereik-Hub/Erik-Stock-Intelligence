import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || 'An unexpected application error occurred.' };
  }

  render() {
    if (this.state.hasError) {
      let friendly = this.state.message;
      try {
        const parsed = JSON.parse(this.state.message);
        if (parsed?.error && parsed?.operationType) {
          friendly = `Access or validation notice (${parsed.operationType} on ${parsed.path || 'record'}): ${parsed.error}`;
        }
      } catch {
        // standard message
      }

      return (
        <div className="min-h-screen flex items-center justify-center bg-white dark:bg-[#121212] p-6">
          <div className="max-w-lg w-full border border-red-200 dark:border-red-900/60 bg-[#FAFAFB] dark:bg-[#1A1A1A] rounded-[24px] p-8">
            <h2 className="font-display text-2xl font-normal text-red-700 dark:text-red-400">
              Runtime Safeguard Triggered
            </h2>
            <p className="mt-3 text-sm text-[#777B86] dark:text-[#A0A0A0] leading-relaxed break-words">
              {friendly}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-6 h-10 px-5 text-sm font-medium bg-[#17191C] dark:bg-white text-white dark:text-black rounded-full hover:opacity-90 transition-opacity"
            >
              Reload Workspace
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
