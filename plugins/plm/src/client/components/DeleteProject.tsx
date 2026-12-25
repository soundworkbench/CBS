import React, { useState } from 'react';
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle, Input,
} from '@soundworkbench/workbench-kit';
import { Button, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { Trash2 } from 'lucide-react';
import { errorText } from '../api/feedback';
import { deleteIpdProject } from '../ipd/ipdEngineApi';

export interface DeleteProjectProps {
  projectId: string;
  name: string;
  lockVersion: number;
  source?: 'native' | 'meegle' | string;
  disabled?: boolean;
  compact?: boolean;
  onDeleted: () => Promise<void> | void;
}

export function DeleteProject({
  projectId,
  name,
  lockVersion,
  source = 'native',
  disabled = false,
  compact = false,
  onDeleted,
}: DeleteProjectProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmName, setConfirmName] = useState('');
  const [error, setError] = useState('');
  const isMeegle = source === 'meegle';

  async function remove() {
    if (busy || confirmName !== name || !name) return;
    setBusy(true);
    setError('');
    try {
      await deleteIpdProject({ projectId, confirmName, lockVersion });
      setOpen(false);
      await onDeleted();
    } catch (err) {
      setError(errorText(err, '移入回收站失败'));
    } finally {
      setBusy(false);
    }
  }

  function handleTriggerClick(event: React.MouseEvent<HTMLButtonElement>) {
    event.stopPropagation();
    setConfirmName('');
    setError('');
    setOpen(true);
  }

  return <>
    {compact ? (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={disabled || busy}
        aria-label={`移入回收站 ${name}`}
        title="移入回收站"
        data-delete-project-row={projectId}
        style={{ color: 'var(--color-danger)', paddingInline: 6 }}
        onClick={handleTriggerClick}
      >
        <Trash2 size={14} aria-hidden="true" />
      </Button>
    ) : (
      <Button
        type="button"
        variant="ghost"
        disabled={disabled || busy}
        data-delete-project-trigger={projectId}
        style={{ color: 'var(--color-danger)' }}
        onClick={handleTriggerClick}
      >
        <Trash2 size={14} aria-hidden="true" />
        移入回收站
      </Button>
    )}
    <AlertDialog open={open} onOpenChange={value => { if (!busy) setOpen(value); }}>
      <AlertDialogContent style={{ whiteSpace: 'normal', overflowWrap: 'anywhere', padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <AlertDialogTitle style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
          <span>确认移入回收站？</span>
          <StatusPill tone={isMeegle ? 'info' : 'quiet'}>{isMeegle ? '飞书同步' : '原生项目'}</StatusPill>
        </AlertDialogTitle>
        <AlertDialogDescription style={{ margin: 0 }}>
          {isMeegle
            ? '仅在本工作台隐藏，不改动飞书项目，可随时从回收站恢复。'
            : '项目及默认流程节点将移入回收站隐藏，可随时从回收站恢复。'}
          请输入原项目名称「{name}」确认。
        </AlertDialogDescription>
        <Input
          aria-label="确认项目名称"
          placeholder={name}
          autoComplete="off"
          value={confirmName}
          disabled={busy}
          onChange={event => setConfirmName(event.target.value)}
        />
        {error && <p role="alert" style={{ margin: 0, color: 'var(--color-danger)', fontSize: 13 }}>{error}</p>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 4 }}>
          <AlertDialogCancel disabled={busy}>取消</AlertDialogCancel>
          <Button
            type="button"
            disabled={busy || !name || confirmName !== name}
            data-confirm-delete-project="true"
            onClick={remove}
          >
            {busy ? '处理中…' : '确认移入回收站'}
          </Button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  </>;
}
