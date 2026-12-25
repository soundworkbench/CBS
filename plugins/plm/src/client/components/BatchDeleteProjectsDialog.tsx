import React, { useEffect, useState } from 'react';
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle, Input,
} from '@soundworkbench/workbench-kit';
import { Button, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { Trash2 } from 'lucide-react';
import type { RdProject } from '../../shared/types';
import { errorText } from '../api/feedback';
import { batchDeleteIpdProjects, deleteIpdProject, type BatchDeleteIpdProjectsResult } from '../ipd/ipdEngineApi';

export interface BatchDeleteProjectsDialogProps {
  open: boolean;
  projects: RdProject[];
  onOpenChange: (open: boolean) => void;
  onCompleted: (result: BatchDeleteIpdProjectsResult) => Promise<void> | void;
}

export function BatchDeleteProjectsDialog({
  open,
  projects,
  onOpenChange,
  onCompleted,
}: BatchDeleteProjectsDialogProps) {
  const [confirmText, setConfirmText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<BatchDeleteIpdProjectsResult | null>(null);

  useEffect(() => {
    if (open) {
      setConfirmText('');
      setError('');
      setResult(null);
    }
  }, [open]);

  const single = projects.length === 1 ? projects[0] : null;
  const expectedPhrase = single ? single.n : `确认删除 ${projects.length} 个项目`;
  const hasMeegle = projects.some(p => p.source === 'meegle');
  const canSubmit = !busy && projects.length > 0 && confirmText === expectedPhrase;

  async function handleConfirm() {
    if (!canSubmit) return;
    setBusy(true);
    setError('');
    try {
      const res = await batchDeleteIpdProjects({
        items: projects.map(p => ({
          projectId: p.id,
          lockVersion: p.lockVersion ?? 1,
          confirmName: p.n,
        })),
        confirmIds: projects.map(p => p.id),
      });
      setResult(res);
      await onCompleted(res);
    } catch (err) {
      setError(errorText(err, '批量移入回收站失败'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={next => { if (!busy) onOpenChange(next); }}>
      <AlertDialogContent style={{ whiteSpace: 'normal', overflowWrap: 'anywhere', padding: 20, display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 520 }}>
        <AlertDialogTitle style={{ margin: 0 }}>
          {result ? '批量移入回收站结果' : `确认移入回收站（${projects.length} 个项目）`}
        </AlertDialogTitle>
        {result ? (
          <>
            <AlertDialogDescription style={{ margin: 0 }}>
              已移入回收站 {result.deleted.length} 项
              {result.failed.length > 0 ? `；被阻断 ${result.failed.length} 项` : ''}。
            </AlertDialogDescription>
            {result.failed.length > 0 && (
              <div
                role="alert"
                data-batch-delete-failed="true"
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  maxHeight: 220,
                  overflowY: 'auto',
                  padding: '10px 12px',
                  borderRadius: 'var(--radius)',
                  border: '1px solid var(--border)',
                  background: 'var(--muted)',
                  fontSize: 13,
                }}
              >
                {result.failed.map(item => (
                  <div key={item.id} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <strong style={{ color: 'var(--foreground)' }}>{item.name}</strong>
                    <span style={{ color: 'var(--color-danger)' }}>{item.reason}</span>
                  </div>
                ))}
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 4 }}>
              <Button type="button" onClick={() => onOpenChange(false)}>关闭</Button>
            </div>
          </>
        ) : (
          <>
            <AlertDialogDescription style={{ margin: 0 }}>
              {hasMeegle
                ? '飞书同步项目仅在本工作台隐藏，不改动飞书项目，可随时从回收站恢复。'
                : '所选项目及默认流程节点将移入回收站隐藏，可随时从回收站恢复。'}
            </AlertDialogDescription>
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                maxHeight: 180,
                overflowY: 'auto',
                padding: '8px 10px',
                borderRadius: 'var(--radius)',
                border: '1px solid var(--border)',
                background: 'var(--muted)',
                fontSize: 13,
              }}
            >
              {projects.map(project => (
                <div
                  key={project.id}
                  style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {project.n}
                  </span>
                  <StatusPill tone={project.source === 'meegle' ? 'info' : 'quiet'}>
                    {project.source === 'meegle' ? '飞书同步' : '原生'}
                  </StatusPill>
                </div>
              ))}
            </div>
            <div style={{ fontSize: 13, color: 'var(--muted-foreground)' }}>
              {single
                ? `请输入原项目名称「${expectedPhrase}」以确认：`
                : `请输入「${expectedPhrase}」以确认：`}
            </div>
            <Input
              aria-label="确认删除口令"
              placeholder={expectedPhrase}
              autoComplete="off"
              value={confirmText}
              disabled={busy}
              onChange={event => setConfirmText(event.target.value)}
            />
            {error && <p role="alert" style={{ margin: 0, color: 'var(--color-danger)', fontSize: 13 }}>{error}</p>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 4 }}>
              <AlertDialogCancel disabled={busy}>取消</AlertDialogCancel>
              <Button
                type="button"
                disabled={!canSubmit}
                data-confirm-batch-delete="true"
                onClick={handleConfirm}
              >
                {busy ? '处理中…' : '确认移入回收站'}
              </Button>
            </div>
          </>
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
}

export interface DeleteProjectTarget {
  projectId: string;
  name: string;
  lockVersion: number;
  source?: 'native' | 'meegle' | string;
}

export interface DeleteProjectConfirmDialogProps {
  target: DeleteProjectTarget | null;
  onClose: () => void;
  onDeleted: (target: DeleteProjectTarget) => Promise<void> | void;
}

export function DeleteProjectConfirmDialog({
  target,
  onClose,
  onDeleted,
}: DeleteProjectConfirmDialogProps) {
  const [busy, setBusy] = useState(false);
  const [confirmName, setConfirmName] = useState('');
  const [error, setError] = useState('');
  const open = target !== null;
  const projectId = target?.projectId ?? '';
  const name = target?.name ?? '';
  const lockVersion = target?.lockVersion ?? 1;
  const isMeegle = (target?.source ?? 'native') === 'meegle';

  useEffect(() => {
    if (target) {
      setConfirmName('');
      setError('');
      setBusy(false);
    }
  }, [target?.projectId, target?.lockVersion]);

  async function remove() {
    if (!target || busy || confirmName !== name || !name) return;
    setBusy(true);
    setError('');
    try {
      await deleteIpdProject({ projectId, confirmName, lockVersion });
      onClose();
      await onDeleted(target);
    } catch (err) {
      setError(errorText(err, '移入回收站失败'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={value => { if (!value && !busy) onClose(); }}>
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
  );
}

export function RowDeleteProjectButton({
  projectId,
  name,
  lockVersion,
  source = 'native',
  disabled = false,
  onDeleted,
}: {
  projectId: string;
  name: string;
  lockVersion: number;
  source?: 'native' | 'meegle' | string;
  disabled?: boolean;
  onDeleted: () => Promise<void> | void;
}) {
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

  return <>
    <Button
      type="button"
      variant="ghost"
      size="sm"
      disabled={disabled || busy}
      aria-label={`移入回收站 ${name}`}
      title="移入回收站"
      data-delete-project-row={projectId}
      style={{ color: 'var(--color-danger)', paddingInline: 6 }}
      onClick={event => {
        event.stopPropagation();
        setConfirmName('');
        setError('');
        setOpen(true);
      }}
    >
      <Trash2 size={14} aria-hidden="true" />
    </Button>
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
