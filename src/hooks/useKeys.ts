import { useEffect, type RefObject } from 'react';

const TEXT_FIELD = 'input, textarea, select, [contenteditable="true"]';

/**
 * Lets a keypad on the screen take keys of a real keyboard too. `onKey` returns true when it has used the key. Keys are
 * left alone while a text field has the focus, while another dialog is on top, and with Ctrl, Alt or Cmd.
 */
export function useKeys(rootRef: RefObject<HTMLElement | null>, onKey: (key: string) => boolean): void {
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      const root = rootRef.current;
      if (!root || e.defaultPrevented || e.isComposing || e.ctrlKey || e.altKey || e.metaKey) return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (target?.closest(TEXT_FIELD)) return;
      const dialog = root.closest('[role="dialog"]');
      const focused = target?.closest('[role="dialog"]');
      if (focused ? focused !== dialog : [...document.querySelectorAll('[role="dialog"]')].at(-1) !== dialog) return;
      // Enter presses the button that was reached with the keyboard; one that was clicked only happens to have the focus
      if (e.key === 'Enter' && target?.matches('button:focus-visible')) return;
      if (onKey(e.key)) e.preventDefault();
    };
    document.addEventListener('keydown', handle);
    return () => document.removeEventListener('keydown', handle);
  });
}
