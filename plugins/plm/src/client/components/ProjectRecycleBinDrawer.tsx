import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
  CollectionView,
  DetailDrawer,
  StatusPill,
  type CollectionColumnOption,
} from '@soundworkbench/workbench-kit';
import { RotateCcw } from 'lucide-react';
import { errorText } from '../api/feedback';
import {
  fetchIpdProjectRecycleBin,
  restoreIpdProject,
  type RecycleBinProjectItem,
} from '../ipd/ipdEngineApi';

const LIST_ONLY_MODES: readonly ['list'] = ['list'];
const RECYCLE_BIN_EXPORTABLE = { fileName: '项目回收站.csv' } as const;
const getRecycleBinRowId = (item: RecycleBinProjectItem) => item.work_item_id;

export interface ProjectRecycleBinDrawerProps {
  open: boolean;
  onClose: () => void;
  onRestored: (result: { projectId: string; name: string; isMeegle: boolean; refreshQueued?: boolean }) => Promise<void> | void;
  onTotalChange?: (total: number) => void;
}

function formatDeletedAt(value: string | null): string {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())} ${pad(parsed.getHours())}:${pad(parsed.getMinutes())}`;
}

export function ProjectRecycleBinDrawer({
  open,
  onClose,
  onRestored,
  onTotalChange,
}: ProjectRecycleBinDrawerProps) {
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [items, setItems] = useState<RecycleBinProjectItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmItem, setConfirmItem] = useState<RecycleBinProjectItem | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const pageSize = 20;

  const loadBin = useCallback(async (targetPage: number, signal?: AbortSignal) => {
    setLoading(true);
    setError('');
    try {
      const res = await fetchIpdProjectRecycleBin({ page: targetPage, pageSize }, signal);
      if (signal?.aborted) return;
      setItems(res.items ?? []);
      setTotal(res.total ?? 0);
      onTotalChange?.(res.total ?? 0);
    } catch (err) {
      if (signal?.aborted) return;
      setError(errorText(err, '加载回收站失败'));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [onTotalChange]);

  useEffect(() => {
    if (!open) return;
    setNotice('');
    setConfirmItem(null);
    const controller = new AbortController();
    void loadBin(page, controller.signal);
    return () => controller.abort();
  }, [open, page, loadBin]);

  async function handleConfirmRestore() {
    if (!confirmItem || restoringId) return;
    const target = confirmItem;
    setRestoringId(target.work_item_id);
    setError('');
    try {
      const res = await restoreIpdProject({
        projectId: target.work_item_id,
        lockVersion: target.lock_version,
      });
      const isMeegle = target.source === 'meegle';
      setConfirmItem(null);
      setItems(prev => prev.filter(item => item.work_item_id !== target.work_item_id));
      const nextTotal = Math.max(0, total - 1);
      setTotal(nextTotal);
      onTotalChange?.(nextTotal);
      setNotice(
        isMeegle
          ? `已恢复项目「${target.name}」（飞书同步项目将自动触发一次状态同步）`
          : `已恢复项目「${target.name}」`,
      );
      await onRestored({
        projectId: target.work_item_id,
        name: target.name,
        isMeegle,
        refreshQueued: res.refreshQueued,
      });
    } catch (err) {
      setError(errorText(err, '恢复项目失败'));
    } finally {
      setRestoringId(null);
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const columns = useMemo<readonly CollectionColumnOption<RecycleBinProjectItem>[]>(
    () => [
      {
        key: 'name',
        label: '项目名称',
        primary: true,
        minWidth: 160,
        filter: 'text',
        filterValueGetter: (item) => item.name,
        render: (item) => (
          <span data-recycle-bin-row={item.work_item_id} style={{ fontWeight: 500 }}>
            {item.name}
          </span>
        ),
      },
      {
        key: 'source',
        label: '来源',
        width: 84,
        minWidth: 76,
        filter: 'text',
        filterValueGetter: (item) => (item.source === 'meegle' ? '飞书' : '本地'),
        render: (item) => {
          const isMeegle = item.source === 'meegle';
          return <StatusPill tone={isMeegle ? 'info' : 'quiet'}>{isMeegle ? '飞书' : '本地'}</StatusPill>;
        },
      },
      {
        key: 'line_name',
        label: '产品线',
        minWidth: 110,
        filter: 'text',
        filterValueGetter: (item) => item.line_name || '未分线',
        render: (item) => (
          <span className="rd-col-nowrap" style={{ color: 'var(--muted-foreground)' }}>
            {item.line_name || '未分线'}
          </span>
        ),
      },
      {
        key: 'stage',
        label: '阶段',
        width: 90,
        minWidth: 76,
        filter: 'text',
        filterValueGetter: (item) => item.stage || '',
        render: (item) => (
          <span className="rd-col-nowrap" style={{ color: 'var(--muted-foreground)' }}>
            {item.stage || '—'}
          </span>
        ),
      },
      {
        key: 'deleted_by',
        label: '删除人',
        minWidth: 100,
        filter: 'text',
        filterValueGetter: (item) => item.deleted_by_nickname || item.deleted_by_user_id || '',
        render: (item) => (
          <span className="rd-col-nowrap">
            {item.deleted_by_nickname || item.deleted_by_user_id || '—'}
          </span>
        ),
      },
      {
        key: 'deleted_at',
        label: '删除时间',
        minWidth: 145,
        filter: 'text',
        filterValueGetter: (item) => formatDeletedAt(item.deleted_at),
        render: (item) => (
          <span className="rd-col-nowrap" style={{ fontVariantNumeric: 'tabular-nums' }}>
            {formatDeletedAt(item.deleted_at)}
          </span>
        ),
      },
      {
        key: 'actions',
        label: '操作',
        align: 'right',
        width: 100,
        minWidth: 92,
        render: (item) => {
          const busy = restoringId === item.work_item_id;
          return (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={Boolean(restoringId)}
              data-restore-project={item.work_item_id}
              onClick={() => setConfirmItem(item)}
            >
              <RotateCcw size={13} aria-hidden="true" />
              {busy ? '恢复中…' : '恢复'}
            </Button>
          );
        },
      },
    ],
    [restoringId],
  );

  return (
    <>
      <DetailDrawer
        open={open}
        onOpenChange={next => { if (!next) onClose(); }}
        size="lg"
        title="项目回收站"
        description={`共 ${total} 个已移入回收站的项目 · 永久保留，支持随时一键恢复`}
      >
        <div
          data-project-recycle-bin="true"
          style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
        >
          <div
            style={{
              padding: '8px 12px',
              borderRadius: 'var(--radius)',
              border: '1px solid var(--border)',
              background: 'var(--muted)',
              color: 'var(--muted-foreground)',
              fontSize: 12.5,
            }}
          >
            回收站中的项目将永久保留，不提供物理彻底删除，可随时一键恢复。
          </div>

          {notice && (
            <div
              role="status"
              data-recycle-bin-notice="true"
              style={{
                padding: '8px 12px',
                borderRadius: 'var(--radius)',
                border: '1px solid var(--border)',
                background: 'var(--background)',
                color: 'var(--foreground)',
                fontSize: 13,
              }}
            >
              {notice}
            </div>
          )}

          {error && (
            <div role="alert" style={{ color: 'var(--color-danger)', fontSize: 13 }}>
              {error}
            </div>
          )}

          <CollectionView<RecycleBinProjectItem>
            label="项目回收站列表"
            manual
            items={items}
            getItemId={getRecycleBinRowId}
            totalCount={total}
            columns={columns}
            modes={LIST_ONLY_MODES}
            defaultDisplayMode="list"
            tableEngine="grid"
            density="compact"
            exportable={RECYCLE_BIN_EXPORTABLE}
            loading={loading && items.length === 0}
            loadingMessage="正在加载回收站…"
            emptyTitle="回收站为空"
          />

          {totalPages > 1 && (
            <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 12.5, color: 'var(--muted-foreground)' }}>
                第 {page} / {totalPages} 页
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={page <= 1 || loading}
                onClick={() => setPage(p => Math.max(1, p - 1))}
              >
                上一页
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={page >= totalPages || loading}
                onClick={() => setPage(p => Math.min(totalPages, p + 1))}
              >
                下一页
              </Button>
            </div>
          )}
        </div>
      </DetailDrawer>

      <AlertDialog
        open={Boolean(confirmItem)}
        onOpenChange={next => { if (!next && !restoringId) setConfirmItem(null); }}
      >
        <AlertDialogContent style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <AlertDialogTitle style={{ margin: 0 }}>确认恢复项目？</AlertDialogTitle>
          <AlertDialogDescription style={{ margin: 0 }}>
            {confirmItem?.source === 'meegle'
              ? `恢复项目「${confirmItem.name}」后将重新显示在项目清单中，并自动触发一次飞书状态同步。`
              : `恢复项目「${confirmItem?.name ?? ''}」后将重新显示在项目清单中，并还原被隐藏的流程节点。`}
          </AlertDialogDescription>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 4 }}>
            <AlertDialogCancel disabled={Boolean(restoringId)}>取消</AlertDialogCancel>
            <Button
              type="button"
              disabled={Boolean(restoringId)}
              data-confirm-restore-project="true"
              onClick={handleConfirmRestore}
            >
              {restoringId ? '恢复中…' : '确认恢复'}
            </Button>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
