import React, { useLayoutEffect } from 'react';
import { DetailDrawer } from '@soundworkbench/workbench-kit';
import { ensureKitRecordsStyles } from '../../ui/WorkbenchDensity';

export function VaultSheet({
  title,
  onClose,
  tools,
  wide,
  code,
  status,
  onOpenFullDetail,
  fullDetailLabel,
  children,
}: {
  title: string;
  onClose: () => void;
  tools?: React.ReactNode;
  wide?: boolean;
  code?: React.ReactNode;
  status?: React.ReactNode;
  onOpenFullDetail?: () => void;
  fullDetailLabel?: string;
  children: React.ReactNode;
}) {
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  return (
    <DetailDrawer
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={title}
      code={code}
      status={status}
      size={wide ? 'lg' : 'md'}
      onOpenFullDetail={onOpenFullDetail}
      fullDetailLabel={fullDetailLabel}
      headerExtra={tools}
      className={wide ? 'plm-vault-sheet-wide' : undefined}
    >
      {children}
    </DetailDrawer>
  );
}
