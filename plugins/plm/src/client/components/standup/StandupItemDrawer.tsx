import React, { useEffect, useState } from 'react';
import { Button, DetailDrawer, Input, StatusPill, Textarea } from '@soundworkbench/workbench-kit/patterns';
import { Check, Star } from 'lucide-react';
import { errorText } from '../../api/feedback';
import { RdSelect } from '../../ui/RdSelect';
import { fetchStandupItemComments, quickUpdateStandupItemApi } from './standupApi';
import {
  STANDUP_KIND_LABELS,
  standupItemKey,
  statusLabelForItem,
  statusOptionsForItem,
  statusToneForItem,
  type StandupComment,
  type StandupItem,
} from './standupTypes';

export interface StandupItemDrawerProps {
  item: StandupItem | null;
  projectName: string;
  position?: { current: number; total: number };
  peopleNames: string[];
  canWrite: boolean;
  onClose: () => void;
  onPrev?: () => void;
  onNext?: () => void;
  onTogglePassed: (item: StandupItem) => Promise<void> | void;
  onToggleMustTalk: (item: StandupItem) => Promise<void> | void;
  onUpdated: (item: StandupItem, nextLockVersion: number, markPassedAndAdvance: boolean) => Promise<void> | void;
}

export function StandupItemDrawer({
  item,
  projectName,
  position,
  peopleNames,
  canWrite,
  onClose,
  onPrev,
  onNext,
  onTogglePassed,
  onToggleMustTalk,
  onUpdated,
}: StandupItemDrawerProps) {
  const [status, setStatus] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [note, setNote] = useState('');
  const [comment, setComment] = useState('');
  const [comments, setComments] = useState<StandupComment[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const itemKey = item ? standupItemKey(item) : '';

  useEffect(() => {
    if (!item) return;
    setStatus(item.status);
    setOwnerName(item.ownerName === '未分配' ? '' : item.ownerName);
    setNote(item.note ?? '');
    setComment('');
    setError('');
    setBusy(false);

    const controller = new AbortController();
    setCommentsLoading(true);
    fetchStandupItemComments(item, controller.signal)
      .then(list => {
        if (!controller.signal.aborted) setComments(list);
      })
      .catch(() => {
        if (!controller.signal.aborted) setComments([]);
      })
      .finally(() => {
        if (!controller.signal.aborted) setCommentsLoading(false);
      });
    return () => controller.abort();
  }, [itemKey, item?.lockVersion]);

  if (!item) return null;

  const isReview = item.entityType === 'review';
  const statusOptions = statusOptionsForItem(item.entityType, item.status);

  function buildPatch(): Record<string, unknown> {
    if (!item) return {};
    if (isReview) {
      const trimmedNote = note.trim();
      return trimmedNote !== (item.note ?? '').trim() ? { note: trimmedNote } : {};
    }
    const patch: Record<string, unknown> = {};
    if (status && status !== item.status) {
      patch.status = status;
    }
    const trimmedOwner = ownerName.trim();
    const origOwner = item.ownerName === '未分配' ? '' : item.ownerName;
    if (trimmedOwner && trimmedOwner !== origOwner) {
      if (item.entityType === 'task') patch.assigneeName = trimmedOwner;
      else patch.ownerName = trimmedOwner;
    }
    return patch;
  }

  async function handleSubmit(markPassedAndAdvance: boolean) {
    if (!item || busy || !canWrite) return;
    const patch = buildPatch();
    const trimmedComment = comment.trim();
    const hasUpdate = Object.keys(patch).length > 0 || trimmedComment.length > 0;

    if (!hasUpdate && !markPassedAndAdvance) {
      setError('请先修改状态、责任人或填写最新进展');
      return;
    }

    setBusy(true);
    setError('');
    try {
      let nextLockVersion = item.lockVersion;
      if (hasUpdate) {
        const res = await quickUpdateStandupItemApi({
          entityType: item.entityType,
          entityId: item.entityId,
          projectId: item.projectId,
          lockVersion: item.lockVersion,
          ...(Object.keys(patch).length > 0 ? { patch } : {}),
          ...(trimmedComment ? { comment: trimmedComment } : {}),
        });
        nextLockVersion = res.lockVersion;
        if (trimmedComment) {
          setComments(prev => [
            ...prev,
            {
              id: res.commentId ?? Date.now(),
              authorName: '我',
              body: trimmedComment,
              createdAt: new Date().toISOString(),
            },
          ]);
          setComment('');
        }
      }
      await onUpdated(item, nextLockVersion, markPassedAndAdvance);
    } catch (err) {
      setError(errorText(err, '更新失败，请刷新后重试'));
    } finally {
      setBusy(false);
    }
  }

  const footer = (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, width: '100%', flexWrap: 'wrap' }}>
      <div style={{ display: 'flex', gap: 6 }}>
        <Button type="button" variant="ghost" size="sm" disabled={!onPrev || busy} onClick={onPrev}>
          上一条
        </Button>
        <Button type="button" variant="ghost" size="sm" disabled={!onNext || busy} onClick={onNext}>
          下一条
        </Button>
      </div>
      {canWrite && (
        <div style={{ display: 'flex', gap: 8 }}>
          <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => void handleSubmit(false)}>
            {busy ? '提交中…' : '提交进展'}
          </Button>
          <Button type="button" size="sm" disabled={busy} onClick={() => void handleSubmit(true)}>
            提交并过，看下一条
          </Button>
        </div>
      )}
    </div>
  );

  return (
    <DetailDrawer
      open
      onOpenChange={open => { if (!open) onClose(); }}
      recordKey={itemKey}
      code={`${STANDUP_KIND_LABELS[item.entityType]} #${item.entityId}`}
      status={<StatusPill tone={statusToneForItem(item)}>{statusLabelForItem(item.entityType, item.status)}</StatusPill>}
      title={item.title}
      description={`${projectName} · 责任人 ${item.ownerName}${item.dueDate ? ` · 截止 ${item.dueDate}` : ''}`}
      position={position}
      onPrev={onPrev}
      onNext={onNext}
      busy={busy}
      footer={footer}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <Button
            type="button"
            size="sm"
            variant={item.isMustTalk ? 'default' : 'secondary'}
            disabled={!canWrite || busy}
            onClick={() => void onToggleMustTalk(item)}
          >
            <Star size={14} fill={item.isMustTalk ? 'currentColor' : 'none'} aria-hidden="true" />
            {item.isMustTalk ? '已标必聊' : '标为必聊'}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={item.passedToday ? 'default' : 'secondary'}
            disabled={!canWrite || busy}
            onClick={() => void onTogglePassed(item)}
          >
            <Check size={14} aria-hidden="true" />
            {item.passedToday ? '今日已过' : '标为已过'}
          </Button>
          {item.focusReasons.map(reason => (
            <StatusPill key={reason} tone="warn">{reason}</StatusPill>
          ))}
        </div>

        {isReview ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>
              评审关口节点仅支持填写进展备注，不在此处修改关口结论。
            </div>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
              <span>评审进展备注</span>
              <Textarea
                aria-label="评审进展备注"
                rows={3}
                disabled={!canWrite || busy}
                value={note}
                onChange={e => setNote(e.target.value)}
                placeholder="补充评审准备进度、阻塞点或待确认项"
              />
            </label>
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
              <span>当前状态</span>
              <RdSelect
                aria-label="事项状态"
                disabled={!canWrite || busy}
                value={status}
                onValueChange={setStatus}
                options={statusOptions}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
              <span>责任人</span>
              <Input
                aria-label="责任人"
                disabled={!canWrite || busy}
                value={ownerName}
                onChange={e => setOwnerName(e.target.value)}
                placeholder="输入责任人姓名"
              />
            </label>
          </div>
        )}

        {!isReview && peopleNames.length > 0 && canWrite && (
          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
            <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>快选责任人:</span>
            {peopleNames.slice(0, 8).map(name => (
              <StatusPill
                key={name}
                tone={ownerName === name ? 'brand' : 'neutral'}
                onClick={() => setOwnerName(name)}
              >
                {name}
              </StatusPill>
            ))}
          </div>
        )}

        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
          <span>最新进展 / 会议纪要</span>
          <Textarea
            aria-label="最新进展"
            rows={4}
            disabled={!canWrite || busy}
            value={comment}
            onChange={e => setComment(e.target.value)}
            placeholder="记录今日同步进展、卡点或下一步计划"
          />
        </label>

        {error && <p role="alert" style={{ margin: 0, fontSize: 13, color: 'var(--destructive)' }}>{error}</p>}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, borderTop: '1px solid var(--border)', paddingTop: 12 }}>
          <strong style={{ fontSize: 13 }}>跟进记录（{comments.length}）</strong>
          {commentsLoading ? (
            <p role="status" style={{ margin: 0, fontSize: 12, color: 'var(--muted-foreground)' }}>正在加载跟进记录…</p>
          ) : comments.length === 0 ? (
            <p style={{ margin: 0, fontSize: 12, color: 'var(--muted-foreground)' }}>暂无跟进记录</p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {comments.map(c => (
                <div
                  key={c.id}
                  style={{
                    padding: '8px 10px',
                    borderRadius: 6,
                    background: 'var(--muted)',
                    border: '1px solid var(--border)',
                    fontSize: 12,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--muted-foreground)', marginBottom: 4 }}>
                    <span>{c.authorName}</span>
                    <span>{c.createdAt ? c.createdAt.slice(0, 16).replace('T', ' ') : ''}</span>
                  </div>
                  <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', color: 'var(--foreground)' }}>
                    {c.body}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </DetailDrawer>
  );
}
