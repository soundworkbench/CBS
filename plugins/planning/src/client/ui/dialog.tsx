import React, { createContext, useContext, useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@soundworkbench/workbench-kit';

const DismissDialog = createContext<() => void>(() => {});

export function DialogClose({ children, ...props }: Omit<React.ComponentProps<typeof Button>, 'onClick'>) {
  const dismiss = useContext(DismissDialog);
  return <Button variant="outline" type="button" {...props} onClick={dismiss}>{children}</Button>;
}

export function Dialog({ container, title, description, onClose, children, drawer, dismissible = true }: React.PropsWithChildren<{
  container: HTMLElement; title: string; description?: string; onClose(): void; drawer?: boolean; dismissible?: boolean;
}>) {
  const heading = useId();
  const details = useId();
  const ref = useRef<HTMLDialogElement>(null);
  const dismiss = () => {
    const dialog = ref.current;
    if (!dialog || !dismissible || dialog.dataset.closing) return;
    dialog.dataset.closing = 'true';
    const animations = dialog.getAnimations?.().filter((animation) => animation.playState !== 'finished') ?? [];
    if (!animations.length) onClose();
    else void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
      if (dialog.isConnected) onClose();
    });
  };

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const opener = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);

  return createPortal(<dialog ref={ref} className={drawer ? 'plan-dialog plan-row-drawer' : 'plan-dialog'} aria-labelledby={heading} aria-describedby={description ? details : undefined}
    onCancel={(event) => { event.preventDefault(); dismiss(); }}
    onClick={(event) => {
      if (event.target !== event.currentTarget) return;
      const box = event.currentTarget.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dismiss();
    }}>
    <header className="plan-dialog-heading">
      <h2 id={heading}>{title}</h2>
      {description && <p id={details}>{description}</p>}
    </header>
    <div className="plan-dialog-content"><DismissDialog.Provider value={dismiss}>{children}</DismissDialog.Provider></div>
  </dialog>, container);
}
