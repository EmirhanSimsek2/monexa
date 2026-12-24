import { useEffect, useRef, useState } from 'react';

interface OpenDialog {
  panel: HTMLElement;
  close: () => void;
}

/** Open dialogs in opening order; the keyboard belongs to the last one. */
const openDialogs: OpenDialog[] = [];

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function keepFocusInside(e: KeyboardEvent, panel: HTMLElement): void {
  const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
  const active = document.activeElement;
  const first = items[0];
  const last = items[items.length - 1];
  const leaves = !panel.contains(active) || active === (e.shiftKey ? first : last) || (e.shiftKey && active === panel);
  if (first && !leaves) return;
  e.preventDefault();
  (e.shiftKey ? last : first)?.focus();
}

function handleKeyDown(e: KeyboardEvent): void {
  const top = openDialogs[openDialogs.length - 1];
  if (!top || e.defaultPrevented || e.isComposing) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    top.close();
  } else if (e.key === 'Tab') {
    keepFocusInside(e, top.panel);
  }
}

/**
 * Keyboard behaviour of a modal or sheet while it is mounted: focus moves in, Tab stays inside, Escape calls `onClose`
 * of the top one only, and focus returns to where it was. Put the ref on the panel, with `tabIndex={-1}`.
 * Without `onClose` the dialog cannot be closed by Escape, and neither can those below it.
 */
export function useDialog<T extends HTMLElement>(onClose?: () => void) {
  const panelRef = useRef<T | null>(null);
  const closeRef = useRef(onClose);
  // Read while rendering: an `autoFocus` input inside the dialog takes the focus before effects run.
  const [opener] = useState(() => document.activeElement);

  useEffect(() => {
    closeRef.current = onClose;
  });

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const entry: OpenDialog = { panel, close: () => closeRef.current?.() };
    if (!openDialogs.length) document.addEventListener('keydown', handleKeyDown);
    openDialogs.push(entry);
    if (!panel.contains(document.activeElement)) panel.focus({ preventScroll: true });

    return () => {
      openDialogs.splice(openDialogs.indexOf(entry), 1);
      if (!openDialogs.length) document.removeEventListener('keydown', handleKeyDown);
      const below = openDialogs[openDialogs.length - 1]?.panel;
      const back = opener instanceof HTMLElement && opener.isConnected && opener !== document.body ? opener : below;
      back?.focus({ preventScroll: true });
    };
  }, [opener]);

  return panelRef;
}
