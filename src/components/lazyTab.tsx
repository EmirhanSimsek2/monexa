import React, { lazy, useState } from 'react';
import { translations } from '../i18n/translations';
import type { LanguageCode } from '../types/finance';

/** The file of a tab could not be loaded: no connection, or the host has a newer version only. */
export class TabLoadError extends Error {}

/**
 * A tab in a file of its own. After `preload` it opens at once; `React.lazy` alone would show the fallback for about
 * 300 ms at the first opening, even with the file in memory.
 */
export function lazyTab<P extends object>(load: () => Promise<React.ComponentType<P>>) {
  let loaded: React.ComponentType<P> | null = null;
  const preload = async () => {
    try {
      loaded = await load();
    } catch (error) {
      throw new TabLoadError('A tab could not be loaded', { cause: error });
    }
    return { default: loaded };
  };
  const Lazy = lazy(preload) as unknown as React.ComponentType<P>;
  const Tab: React.FC<P> = (props) => {
    // Chosen once per opening: another component type would mount the tab again and lose its state
    const [Shown] = useState(() => loaded ?? Lazy);
    return <Shown {...props} />;
  };
  return Object.assign(Tab, { preload });
}

/** Keeps the rest of the app when a tab cannot be loaded. Every other error goes on to `ErrorBoundary`. */
export class TabBoundary extends React.Component<
  { language: LanguageCode; children: React.ReactNode },
  { error: unknown }
> {
  state = { error: null as unknown };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (!(error instanceof TabLoadError)) throw error;
    const text = translations[this.props.language];
    return (
      <div role="alert" className="p-6 pt-16 flex flex-col items-center gap-4 text-center text-sm text-secondary">
        <p>{text.tabLoadFailed}</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="px-4 py-2.5 rounded-xl elevated-bg border subtle-border font-medium text-primary cursor-pointer"
        >
          {text.reload}
        </button>
      </div>
    );
  }
}
