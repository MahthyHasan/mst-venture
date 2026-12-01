'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { cx } from './cx.js';
import { Icon } from './icons.js';

/**
 * A panel over the page. Uses the browser's own dialog, which traps focus,
 * closes on Escape and keeps the page behind it still.
 */
export function Drawer({
  open,
  onClose,
  title,
  side = 'end',
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  /** `end` slides in from the reading direction's far side; `center` is a modal. */
  side?: 'end' | 'center';
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-label={title}
      onClose={onClose}
      onClick={(event) => {
        // A click on the dimmed area outside the panel closes it.
        if (event.target === ref.current) onClose();
      }}
      className={cx(
        'bg-transparent p-0 text-text',
        side === 'end'
          ? 'fixed inset-y-0 end-0 m-0 h-dvh max-h-none w-full max-w-md'
          : 'm-auto w-[calc(100%-2rem)] max-w-xl',
      )}
    >
      <div
        className={cx(
          'flex flex-col bg-surface shadow-2xl',
          side === 'end' ? 'h-dvh' : 'max-h-[85dvh] rounded-2xl',
        )}
      >
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex size-10 items-center justify-center rounded-full hover:bg-surface-muted"
          >
            {Icon.close()}
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">
          {open ? children : null}
        </div>
      </div>
    </dialog>
  );
}
