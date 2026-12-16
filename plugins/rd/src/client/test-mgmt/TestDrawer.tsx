import React from 'react';
import { X } from 'lucide-react';
import { Button } from '@soundworkbench/workbench-kit/patterns';
import { Overlay } from '../ui/Overlay';
import { dismissOverlayFromButton } from '../ui/overlayStack';

export interface TestDrawerProps {
  open: boolean;
  title: string;
  subtitle?: string;
  drawerKey: string;
  onClose: () => void;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

export function TestDrawer({
  open,
  title,
  subtitle,
  drawerKey,
  onClose,
  footer,
  children,
}: TestDrawerProps) {
  if (!open) return null;
  return (
    <Overlay
      onRequestClose={onClose}
      drawer
      dismissOnBackdrop
      aria-label={title}
      data-test-mgmt-drawer={drawerKey}
      className="rd-tm-drawer-backdrop"
    >
      <div className="rd-tm-drawer" onClick={(e) => e.stopPropagation()}>
        <div className="rd-tm-drawer-header">
          <div style={{ minWidth: 0 }}>
            <div className="rd-tm-drawer-title">{title}</div>
            {subtitle ? <div className="rd-tm-drawer-sub">{subtitle}</div> : null}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="关闭抽屉"
            onClick={(e) => {
              dismissOverlayFromButton(e);
              onClose();
            }}
          >
            <X size={15} aria-hidden="true" />
          </Button>
        </div>
        <div className="rd-tm-drawer-body">{children}</div>
        {footer ? <div className="rd-tm-drawer-footer">{footer}</div> : null}
      </div>
    </Overlay>
  );
}
