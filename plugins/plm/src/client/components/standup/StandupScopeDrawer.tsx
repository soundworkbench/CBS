import React, { useEffect, useState } from 'react';
import { Button, DetailDrawer, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { errorText } from '../../api/feedback';
import { saveStandupScopeApi } from './standupApi';
import type { StandupCandidate, StandupSettings } from './standupTypes';

export interface StandupScopeDrawerProps {
  open: boolean;
  lineCode: string;
  lineLabel: string;
  settings: StandupSettings;
  candidates: StandupCandidate[];
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}

export function StandupScopeDrawer({
  open,
  lineCode,
  lineLabel,
  settings,
  candidates,
  onClose,
  onSaved,
}: StandupScopeDrawerProps) {
  const [pinned, setPinned] = useState<Set<string>>(() => new Set(settings.pinnedProjectIds));
  const [excluded, setExcluded] = useState<Set<string>>(() => new Set(settings.excludedProjectIds));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setPinned(new Set(settings.pinnedProjectIds));
    setExcluded(new Set(settings.excludedProjectIds));
    setError('');
    setBusy(false);
  }, [open, settings.lockVersion, lineCode]);

  function togglePin(projectId: string) {
    setPinned(prev => {
      const next = new Set(prev);
      if (next.has(projectId)) next.delete(projectId);
      else next.add(projectId);
      return next;
    });
    setExcluded(prev => {
      if (!prev.has(projectId)) return prev;
      const next = new Set(prev);
      next.delete(projectId);
      return next;
    });
  }

  function toggleExclude(projectId: string) {
    setExcluded(prev => {
      const next = new Set(prev);
      if (next.has(projectId)) next.delete(projectId);
      else next.add(projectId);
      return next;
    });
    setPinned(prev => {
      if (!prev.has(projectId)) return prev;
      const next = new Set(prev);
      next.delete(projectId);
      return next;
    });
  }

  async function handleSave() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await saveStandupScopeApi({
        lineCode,
        lockVersion: settings.lockVersion,
        pinnedProjectIds: [...pinned],
        excludedProjectIds: [...excluded],
      });
      await onSaved();
      onClose();
    } catch (err) {
      setError(errorText(err, '保存纳管范围失败，请刷新后重试'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <DetailDrawer
      open={open}
      onOpenChange={next => { if (!next) onClose(); }}
      title="纳管项目设置"
      description={`${lineLabel} · 手动置顶或隐藏早会项目`}
      busy={busy}
      footer={
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, width: '100%' }}>
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>取消</Button>
          <Button type="button" disabled={busy} onClick={() => void handleSave()}>
            {busy ? '保存中…' : '保存范围'}
          </Button>
        </div>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <p style={{ margin: 0, fontSize: 12, color: 'var(--muted-foreground)' }}>
          进行中的研发项目默认纳入早会；可手动置顶重点关注项目，或隐藏暂不参与早会的项目。
        </p>
        {error && <p role="alert" style={{ margin: 0, fontSize: 13, color: 'var(--destructive)' }}>{error}</p>}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {candidates.map(c => {
            const isPinned = pinned.has(c.projectId);
            const isExcluded = excluded.has(c.projectId);
            return (
              <div
                key={c.projectId}
                data-scope-project={c.projectId}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  padding: '8px 10px',
                  border: '1px solid var(--border)',
                  borderRadius: 6,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                  <span style={{ fontSize: 13, fontWeight: 500, overflowWrap: 'anywhere' }}>{c.projectName}</span>
                  <StatusPill tone={isExcluded ? 'quiet' : isPinned ? 'brand' : c.managedStatus === 'default' ? 'ok' : 'neutral'}>
                    {isExcluded ? '已隐藏' : isPinned ? '手动置顶' : c.managedStatus === 'default' ? '默认纳管' : '未纳管'}
                  </StatusPill>
                </div>
                <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                  <Button
                    type="button"
                    size="sm"
                    variant={isPinned ? 'default' : 'secondary'}
                    disabled={busy}
                    onClick={() => togglePin(c.projectId)}
                  >
                    {isPinned ? '取消置顶' : '置顶'}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={isExcluded ? 'destructive' : 'ghost'}
                    disabled={busy}
                    onClick={() => toggleExclude(c.projectId)}
                  >
                    {isExcluded ? '恢复显示' : '隐藏'}
                  </Button>
                </div>
              </div>
            );
          })}
          {candidates.length === 0 && (
            <p style={{ margin: 0, fontSize: 13, color: 'var(--muted-foreground)' }}>当前产品线暂无可配置项目</p>
          )}
        </div>
      </div>
    </DetailDrawer>
  );
}
