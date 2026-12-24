import type { KeyboardEvent, MouseEvent } from 'react';

/** Props that make a row (`div`) work like a button for the keyboard and screen readers. */
export function clickable<T extends HTMLElement>(onClick: (e: MouseEvent<T> | KeyboardEvent<T>) => void) {
  return {
    role: 'button',
    tabIndex: 0,
    onClick,
    onKeyDown: (e: KeyboardEvent<T>) => {
      // Keys pressed on a button inside the row belong to that button
      if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      onClick(e);
    },
  };
}
