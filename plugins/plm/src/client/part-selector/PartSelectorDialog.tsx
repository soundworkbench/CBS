import React, { useId, type ReactNode } from 'react';
import { Overlay } from '../ui/Overlay';
import { dismissOverlayFromButton } from '../ui/overlayStack';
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

  return (
    <Overlay aria-labelledby={heading} onRequestClose={onClose} canClose={() => !closeDisabled}
      protectChanges={protectChanges} isDirty={protectChanges} dismissOnBackdrop className="rd-centered-overlay">
      <div style={{ ...s.modal, width: wide ? 1040 : s.modal.width }}>
        <header style={{ ...s.spread, marginBottom: 14 }}>
          <h2 id={heading} style={s.sectionTitle}>{title}</h2>
          <button type="button" style={buttonStyle(false, closeDisabled)} aria-label="关闭"
            disabled={closeDisabled} onClick={dismissOverlayFromButton}>关闭</button>
        </header>
        {children}
      </div>
    </Overlay>
  );
}
