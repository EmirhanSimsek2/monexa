import React from 'react';
import { LOCAL_STORAGE_KEY } from '../context/FinanceContext';
import { translations } from '../i18n/translations';
import type { LanguageCode } from '../types/finance';

function readRawData(): string | null {
  try {
    return localStorage.getItem(LOCAL_STORAGE_KEY);
  } catch {
    return null;
  }
}

function readLanguage(raw: string | null): LanguageCode {
  try {
    return JSON.parse(raw ?? '')?.settings?.language === 'en' ? 'en' : 'tr';
  } catch {
    return 'tr';
  }
}

function downloadRaw(raw: string): void {
  const url = URL.createObjectURL(new Blob([raw], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `monexa-raw-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

/** Last resort instead of a blank screen. It wraps FinanceProvider, so it cannot use its context; it never clears data. */
export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error('Monexa crashed', error);
  }

  render() {
    if (!this.state.failed) return this.props.children;

    const raw = readRawData();
    const text = translations[readLanguage(raw)];
    return (
      <div role="alert" className="app-height w-screen app-bg text-primary flex items-center justify-center p-6">
        <div className="w-full max-w-sm surface-bg rounded-2xl p-5 space-y-3 border subtle-border text-center">
          <h1 className="text-base font-semibold">{text.crashTitle}</h1>
          <p className="text-sm text-secondary">{text.crashInfo}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="w-full py-2.5 rounded-xl bg-expense-fill text-white font-semibold text-sm cursor-pointer"
          >
            {text.reload}
          </button>
          {raw && (
            <button
              type="button"
              onClick={() => downloadRaw(raw)}
              className="w-full py-2.5 rounded-xl elevated-bg border subtle-border text-sm font-medium cursor-pointer"
            >
              {text.downloadData}
            </button>
          )}
        </div>
      </div>
    );
  }
}
