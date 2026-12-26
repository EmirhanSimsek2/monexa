import React from 'react';
import { useDialog } from '../hooks/useDialog';

interface DialogProps {
  /** Name for screen readers. */
  label: string;
  onClose: () => void;
  overlayClassName: string;
  className: string;
  /** Also close when the area around the panel is clicked. Not for a form: people tap there to hide the keyboard. */
  closeOnOverlay?: boolean;
  children: React.ReactNode;
}

/** Overlay and panel shared by every modal and sheet. */
export const Dialog: React.FC<DialogProps> = ({
  label,
  onClose,
  overlayClassName,
  className,
  closeOnOverlay = false,
  children,
}) => {
  const panelRef = useDialog<HTMLDivElement>(onClose);
  return (
    <div
      className={overlayClassName}
      onClick={(e) => {
        if (closeOnOverlay && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        className={`outline-none ${className}`}
      >
        {children}
      </div>
    </div>
  );
};
