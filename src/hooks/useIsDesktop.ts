import { useSyncExternalStore } from 'react';

/** The `md` breakpoint in `index.css`: from here on the sidebar is shown instead of the bottom bar. */
const query = window.matchMedia('(min-width: 46rem)');

const subscribe = (onChange: () => void) => {
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
};

export const useIsDesktop = (): boolean => useSyncExternalStore(subscribe, () => query.matches);
