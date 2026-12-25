import React, { useLayoutEffect, useRef } from 'react';
import { DetailDrawer } from '@soundworkbench/workbench-kit';

export interface TestDrawerProps {
  open: boolean;
  title: string;
  subtitle?: string;
  drawerKey: string;
  headerAction?: React.ReactNode;
  onExpandDetail?: () => void;
  onClose: () => void;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

function TestDrawerKeyBridge({ drawerKey }: { drawerKey: string }) {
  const markerRef = useRef<HTMLSpanElement | null>(null);
  useLayoutEffect(() => {
    const drawerEl = markerRef.current?.closest<HTMLElement>('[data-slot="detail-drawer"]');
    if (!drawerEl) return;
    drawerEl.setAttribute('data-test-mgmt-drawer', drawerKey);
  }, [drawerKey]);
  return <span ref={markerRef} style={{ display: 'none' }} aria-hidden="true" />;
}

export function TestDrawer({
  open,
  title,
  subtitle,
  drawerKey,
  headerAction,
  onExpandDetail,
  onClose,
  footer,
  children,
}: TestDrawerProps) {
  if (!open) return null;

  return (
    <DetailDrawer
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      recordKey={drawerKey}
      size="md"
      code={subtitle || undefined}
      title={<span className="rd-tm-drawer-title">{title}</span>}
      closeLabel="关闭抽屉"
      onOpenFullDetail={!headerAction && onExpandDetail ? () => onExpandDetail() : undefined}
      fullDetailLabel="完整详情"
      headerExtra={headerAction ?? undefined}
      footer={footer ? <div className="rd-tm-drawer-footer">{footer}</div> : undefined}
      className="rd-tm-drawer"
    >
      <TestDrawerKeyBridge drawerKey={drawerKey} />
      <div className="rd-tm-drawer-body">{children}</div>
    </DetailDrawer>
  );
}
