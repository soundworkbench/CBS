import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert } from '@soundworkbench/workbench-kit/patterns';
import { Clock, ExternalLink, History, Link2, RefreshCw } from 'lucide-react';
import type {
  IpdLinkEntityType,
  WorkItemHistoryEntry,
  WorkItemHistoryResponse,
  WorkItemHistoryType,
} from '../../shared/ipd-ops/index';
import { fetchWorkItemHistory } from './ipdOpsApi';
import { isSafeWorkItemDocUrl } from './workItemAttachmentApi';
import { AttachmentImageLightbox, WorkItemAttachmentThumb } from './WorkItemAttachmentsSection';
import { IPD_OPS_TOKENS, NEUTRAL_BORDER, SECONDARY_BTN_STYLE, SemanticPill, type SemanticTone } from './sharedStyles';

const HISTORY_TYPE_META: Record<WorkItemHistoryType, { label: string; tone: SemanticTone }> = {
  created: { label: '创建记录', tone: 'info' },
  status: { label: '状态流转', tone: 'warning' },
  assignee: { label: '责任人变更', tone: 'info' },
  content: { label: '内容变更', tone: 'neutral' },
  progress: { label: '任务进展', tone: 'success' },
};

function formatHistoryTime(iso: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export interface WorkItemHistorySectionProps {
  entityType: IpdLinkEntityType;
  entityId: number;
  refreshKey?: number | string;
  onLoadHistory?: (
    entityType: IpdLinkEntityType,
    entityId: number,
    params?: { limit?: number; offset?: number },
  ) => Promise<WorkItemHistoryResponse>;
}

export function WorkItemHistorySection({
  entityType,
  entityId,
  refreshKey,
  onLoadHistory = fetchWorkItemHistory,
}: WorkItemHistorySectionProps) {
  const [items, setItems] = useState<WorkItemHistoryEntry[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');
  const [lightbox, setLightbox] = useState<{ src: string; id: string } | null>(null);

  const loadInitial = useCallback(async () => {
    if (!Number.isInteger(entityId) || entityId <= 0) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await onLoadHistory(entityType, entityId, { limit: 50, offset: 0 });
      setItems(res.items ?? []);
      setHasMore(Boolean(res.hasMore));
    } catch (err: any) {
      setErrorMsg(err?.message || '历史记录加载失败');
    } finally {
      setLoading(false);
    }
  }, [entityId, entityType, onLoadHistory]);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial, refreshKey]);

  const handleLoadMore = async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    setErrorMsg(null);
    try {
      const res = await onLoadHistory(entityType, entityId, { limit: 50, offset: items.length });
      setItems((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        const next = [...prev];
        for (const entry of res.items ?? []) {
          if (!seen.has(entry.id)) next.push(entry);
        }
        return next;
      });
      setHasMore(Boolean(res.hasMore));
    } catch (err: any) {
      setErrorMsg(err?.message || '加载更多历史失败');
    } finally {
      setLoadingMore(false);
    }
  };

  const displayedItems = useMemo(() => {
    if (sortOrder === 'desc') return items;
    return [...items].reverse();
  }, [items, sortOrder]);

  return (
    <section
      data-work-item-history={`${entityType}:${entityId}`}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        padding: 12,
        border: NEUTRAL_BORDER,
        borderRadius: 8,
        background: IPD_OPS_TOKENS.surfaceMuted,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 500, fontSize: 13 }}>
          <History size={14} aria-hidden />
          <span>流转与变更历史</span>
          <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>({items.length})</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            data-action="toggle-history-order"
            onClick={() => setSortOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'))}
            style={{ ...SECONDARY_BTN_STYLE, height: 26, fontSize: 11.5, padding: '0 8px' }}
          >
            {sortOrder === 'desc' ? '时间倒序' : '时间正序'}
          </button>
          <button
            type="button"
            aria-label="刷新历史记录"
            data-action="refresh-history"
            disabled={loading}
            onClick={() => void loadInitial()}
            style={{ ...SECONDARY_BTN_STYLE, height: 26, fontSize: 11.5, padding: '0 8px' }}
          >
            <RefreshCw size={12} aria-hidden />
          </button>
        </div>
      </div>

      {errorMsg ? (
        <Alert variant="destructive">{errorMsg}</Alert>
      ) : null}

      {loading && items.length === 0 ? (
        <div style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>正在加载历史记录…</div>
      ) : displayedItems.length === 0 ? (
        <div style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>暂无流转与变更记录</div>
      ) : (
        <ol
          data-history-timeline="true"
          style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}
        >
          {displayedItems.map((entry) => {
            const meta = HISTORY_TYPE_META[entry.type] ?? { label: entry.type, tone: 'neutral' as SemanticTone };
            return (
              <li
                key={entry.id}
                data-history-entry={entry.id}
                data-history-type={entry.type}
                style={{
                  padding: '8px 10px',
                  borderRadius: 6,
                  border: NEUTRAL_BORDER,
                  background: IPD_OPS_TOKENS.surface,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  fontSize: 12.5,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <SemanticPill label={meta.label} tone={meta.tone} />
                    <span style={{ fontWeight: 500, color: IPD_OPS_TOKENS.textPrimary }}>{entry.actorName}</span>
                    <span style={{ fontSize: 11.5, color: IPD_OPS_TOKENS.textSecondary }}>v{entry.lockVersion}</span>
                  </div>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5, color: IPD_OPS_TOKENS.textSecondary }}>
                    <Clock size={11} aria-hidden />
                    {formatHistoryTime(entry.createdAt)}
                  </span>
                </div>

                {entry.changes.length > 0 ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {entry.changes.map((chg, idx) => (
                      <div
                        key={`${entry.id}-${chg.field}-${idx}`}
                        style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary, lineHeight: 1.5 }}
                      >
                        <span style={{ color: IPD_OPS_TOKENS.textPrimary, fontWeight: 500 }}>{chg.label}：</span>
                        <span>{chg.before ?? '空'}</span>
                        <span> → </span>
                        <span style={{ color: IPD_OPS_TOKENS.textPrimary }}>{chg.after ?? '空'}</span>
                      </div>
                    ))}
                  </div>
                ) : null}

                {entry.progress ? (
                  <div
                    data-history-progress="true"
                    style={{
                      padding: '6px 8px',
                      borderRadius: 6,
                      border: NEUTRAL_BORDER,
                      background: IPD_OPS_TOKENS.surfaceMuted,
                      color: IPD_OPS_TOKENS.textPrimary,
                      fontSize: 12.5,
                      lineHeight: 1.5,
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                    }}
                  >
                    {entry.progress}
                  </div>
                ) : null}

                {entry.docLinks.length > 0 ? (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {entry.docLinks.map((link, idx) =>
                      isSafeWorkItemDocUrl(link.url) ? (
                        <a
                          key={`${entry.id}-link-${idx}`}
                          href={link.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            padding: '3px 8px',
                            borderRadius: 5,
                            border: NEUTRAL_BORDER,
                            background: IPD_OPS_TOKENS.surfaceMuted,
                            color: IPD_OPS_TOKENS.textPrimary,
                            textDecoration: 'none',
                            fontSize: 12,
                          }}
                        >
                          <Link2 size={11} aria-hidden />
                          <span>{link.title}</span>
                          <ExternalLink size={11} aria-hidden style={{ color: IPD_OPS_TOKENS.textSecondary }} />
                        </a>
                      ) : null,
                    )}
                  </div>
                ) : null}

                {entry.attachmentIds.length > 0 ? (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {entry.attachmentIds.map((attId) => (
                      <WorkItemAttachmentThumb
                        key={`${entry.id}-att-${attId}`}
                        id={attId}
                        readOnly
                        onOpenPreview={(src, targetId) => setLightbox({ src, id: targetId })}
                      />
                    ))}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}

      {hasMore ? (
        <button
          type="button"
          disabled={loadingMore}
          data-action="load-more-history"
          onClick={() => void handleLoadMore()}
          style={{ ...SECONDARY_BTN_STYLE, height: 28, fontSize: 12, alignSelf: 'flex-start' }}
        >
          {loadingMore ? '加载中…' : '加载更多历史'}
        </button>
      ) : null}

      <AttachmentImageLightbox preview={lightbox} onClose={() => setLightbox(null)} />
    </section>
  );
}
