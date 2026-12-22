import React from 'react';
import { Button } from '@soundworkbench/workbench-kit/patterns';

export function EcrCreateButton({ canWrite, onOpen }: { canWrite: boolean; onOpen: () => void }) {
  const hintId = React.useId();
  const reason = '当前角色无工程变更发起权限，请联系管理员';
  return (
    <span className="inline-flex flex-wrap items-center gap-2" title={canWrite ? undefined : reason}>
      <Button
        type="button"
        size="sm"
        data-plm-drawer-trigger="true"
        data-plm-new-ecr="true"
        disabled={!canWrite}
        aria-describedby={canWrite ? undefined : hintId}
        style={canWrite ? undefined : { background: 'var(--sw-muted-surface)', color: 'var(--sw-muted-text)' }}
        onClick={canWrite ? onOpen : undefined}
      >
        + 发起变更申请
      </Button>
      {!canWrite && <small id={hintId} style={{ color: 'var(--sw-muted-text)' }}>{reason}</small>}
    </span>
  );
}
