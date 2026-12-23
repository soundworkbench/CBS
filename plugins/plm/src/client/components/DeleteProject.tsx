import React, { useState } from 'react';
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle, Input,
} from '@soundworkbench/workbench-kit';
import { Button } from '@soundworkbench/workbench-kit/patterns';
import { errorText } from '../api/feedback';
import { deleteIpdProject } from '../ipd/ipdEngineApi';

export function DeleteProject({ projectId, name, lockVersion, disabled, onDeleted }: {
  projectId: string; name: string; lockVersion: number; disabled: boolean; onDeleted: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmName, setConfirmName] = useState('');
  const [error, setError] = useState('');
  async function remove() {
    if (busy || confirmName !== name || !name) return;
    setBusy(true);
    try {
      await deleteIpdProject({ projectId, confirmName, lockVersion });
      setOpen(false);
      await onDeleted();
    } catch (err) {
      setError(errorText(err, '删除项目失败'));
    } finally {
      setBusy(false);
    }
  }
  return <>
    <Button type="button" variant="ghost" disabled={disabled || busy} onClick={() => {
      setConfirmName('');
      setError('');
      setOpen(true);
    }}>删除空项目</Button>
    <AlertDialog open={open} onOpenChange={value => { if (!busy) setOpen(value); }}>
      <AlertDialogContent style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <AlertDialogTitle style={{ margin: 0 }}>确认删除空项目？</AlertDialogTitle>
        <AlertDialogDescription style={{ margin: 0 }}>项目及默认流程节点将隐藏。请输入原项目名称「{name}」确认。</AlertDialogDescription>
        <Input aria-label="确认项目名称" autoComplete="off" value={confirmName} disabled={busy}
          onChange={event => setConfirmName(event.target.value)} />
        {error && <p role="alert" style={{ margin: 0, color: 'var(--color-danger)', fontSize: 13 }}>{error}</p>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 4 }}>
          <AlertDialogCancel disabled={busy}>取消</AlertDialogCancel>
          <Button type="button" disabled={busy || !name || confirmName !== name} onClick={remove}>确认删除</Button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  </>;
}
