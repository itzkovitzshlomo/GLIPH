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

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : String(error),
    };
  }

  render() {
    if (this.state.hasError) {
      let isEn = false;
      try {
        isEn = typeof window !== 'undefined' && window.localStorage.getItem('glyphcraft_ui_lang') === 'en';
      } catch {
        isEn = false;
      }
      return (
        <div
          className="min-h-screen bg-[#1e1e1e] text-[#e8e8e8] flex items-center justify-center p-6"
          dir={isEn ? 'ltr' : 'rtl'}
        >
          <div className="max-w-md w-full bg-[#262626] border border-[#3f3f3f] rounded-xl p-6 space-y-4">
            <h1 className="text-base font-semibold text-white">
              {isEn ? 'An unexpected UI error occurred' : 'אירעה שגיאה בלתי צפויה בממשק'}
            </h1>
            <p className="text-sm text-[#b4b4b4] font-mono break-words">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 text-sm font-medium bg-[#1473e6] text-white rounded-lg hover:bg-[#2680eb] transition-colors"
            >
              {isEn ? 'Reload' : 'טען מחדש'}
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
