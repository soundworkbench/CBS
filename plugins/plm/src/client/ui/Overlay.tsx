import { Dialog, DialogTitle, Sheet } from '@soundworkbench/workbench-kit';
import { Content } from '@radix-ui/react-dialog';
import React, { createContext, useContext, useRef, type ComponentPropsWithoutRef } from 'react';
import { createPortal } from 'react-dom';
import { OVERLAY_LAYER, requestOverlayDismiss, useOverlay } from './overlayStack';

export const OverlayHostContext = createContext<HTMLElement | null>(null);

interface OverlayProps extends ComponentPropsWithoutRef<'div'> {
  onRequestClose: () => void;
  canClose?: () => boolean;
  protectChanges?: boolean;
  isDirty?: boolean;
  dismissOnBackdrop?: boolean;
  initialFocus?: string;
  drawer?: boolean;
  portaled?: boolean;
  as?: 'div' | 'aside';
}

export function Overlay({
  onRequestClose, canClose, protectChanges, isDirty, dismissOnBackdrop, initialFocus, drawer, portaled = true, as = 'div',
  style, onClick, ...props
}: OverlayProps) {
  const host = useContext(OverlayHostContext);
  const ref = useRef<HTMLElement | null>(null);
  useOverlay(true, ref, { requestClose: onRequestClose, canClose, protectChanges, isDirty, initialFocus });
  const content = React.createElement(as, {
    ...props,
    ref,
    tabIndex: -1,
    role: 'dialog',
    'aria-modal': true,
    'data-rd-overlay': drawer ? 'drawer' : 'dialog',
    style: { ...style, zIndex: OVERLAY_LAYER },
    onClick(event: React.MouseEvent<HTMLElement>) {
      onClick?.(event as React.MouseEvent<HTMLDivElement>);
      if (dismissOnBackdrop && event.target === event.currentTarget) requestOverlayDismiss(event.currentTarget);
    },
  });
  // The existing stack owns dirty checks, Escape and focus across nested
  // legacy sheets. Prevent a second dismissal from the Radix outside event.
  const Root = drawer ? Sheet : Dialog;
  const panel = (
    <Root open modal={false}>
      <DialogTitle hidden>{props['aria-label'] ?? (drawer ? '详情' : '对话框')}</DialogTitle>
      <Content asChild aria-describedby={undefined} aria-labelledby={props['aria-labelledby']}
        onInteractOutside={event => event.preventDefault()}
        onOpenAutoFocus={event => event.preventDefault()}
        onCloseAutoFocus={event => event.preventDefault()}>
        {content}
      </Content>
    </Root>
  );
  return host && portaled ? createPortal(panel, host) : panel;
}
