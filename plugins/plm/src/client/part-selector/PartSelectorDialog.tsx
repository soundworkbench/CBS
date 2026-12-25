import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@soundworkbench/workbench-kit';
import React, { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { dismissOverlayFromButton, requestOverlayDismiss, useOverlay } from '../ui/overlayStack';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import { buttonStyle, partStyles as s } from './partSelectorStyles';

export function PartSelectorDialog({
  title, children, onClose, wide = false, protectChanges = false, closeDisabled = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  protectChanges?: boolean;
  closeDisabled?: boolean;
}) {
  const heading = useId();
  const contentRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  useLayoutEffect(() => {
    const content = contentRef.current;
    const overlay = content?.previousElementSibling;
    if (!content || !(overlay instanceof HTMLElement) || overlay.getAttribute('data-slot') !== 'dialog-overlay') return;
    const handleOverlayClick = () => {
      requestOverlayDismiss(content, 'backdrop');
    };
    overlay.addEventListener('click', handleOverlayClick);
    return () => overlay.removeEventListener('click', handleOverlayClick);
  }, []);

  useOverlay(true, contentRef, {
    requestClose: onClose,
    canClose: () => !closeDisabled,
    protectChanges,
    isDirty: protectChanges,
  });

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && contentRef.current) requestOverlayDismiss(contentRef.current, 'backdrop');
      }}
    >
      <DialogContent
        ref={contentRef}
        showCloseButton={false}
        aria-labelledby={heading}
        aria-describedby={undefined}
        onEscapeKeyDown={(event) => event.preventDefault()}
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onInteractOutside={(event) => {
          event.preventDefault();
          if (contentRef.current) requestOverlayDismiss(contentRef.current, 'backdrop');
        }}
        style={{
          maxWidth: wide ? 'min(1040px, 94vw)' : 560,
          width: '94vw',
          maxHeight: '88vh',
          overflowY: 'auto',
        }}
      >
        <DialogHeader style={{ ...s.spread, marginBottom: 14, flexDirection: 'row', alignItems: 'center' }}>
          <DialogTitle id={heading} style={s.sectionTitle}>{title}</DialogTitle>
          <button
            type="button"
            style={buttonStyle(false, closeDisabled)}
            aria-label="关闭"
            disabled={closeDisabled}
            onClick={dismissOverlayFromButton}
          >
            关闭
          </button>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}
