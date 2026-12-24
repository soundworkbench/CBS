import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Clock, ExternalLink, History } from 'lucide-react';
import type {
  IpdLinkEntityType,
  WorkItemHistoryEntry,
  WorkItemHistoryResponse,
  WorkItemHistoryType,
} from '../../shared/ipd-ops/index';
import {
  IPD_OPS_TOKENS,
  NEUTRAL_BORDER,
  SECONDARY_BTN_STYLE,
  SemanticPill,
  type SemanticTone,
} from './sharedStyles';
import { fetchWorkItemHistory } from './workItemCollaborationApi';
import { WorkItemImageGallery } from './WorkItemResourcesSection';

const HISTORY_TYPE_META: Record<WorkItemHistoryType, { label: string; tone: SemanticTone }> = {
  created: { label: '创建', tone: 'neutral' },
  status: { label: '状态流转', tone: 'info' },
  assignee: { label: '负责人变更', tone: 'warning' },
  content: { label: '内容变更', tone: 'neutral' },
  progress: { label: '任务进展', tone: 'success' },
};

function formatHistoryTime(iso: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 16).replace('T', ' ');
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
    page?: { limit?: number; offset?: number },
  ) => Promise<WorkItemHistoryResponse>;
  onLoadImageUrl?: (id: string, signal?: AbortSignal) => Promise<{ url: string; revoke: boolean }>;
}

export function WorkItemHistorySection({
  entityType,
  entityId,
  refreshKey,
  onLoadHistory = fetchWorkItemHistory,
  onLoadImageUrl,
}: WorkItemHistorySectionProps) {
  const [items, setItems] = useState<WorkItemHistoryEntry[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [order, setOrder] = useState<'desc' | 'asc'>('desc');

  const loadPage = useCallback(
    async (offset: number, append: boolean, cancelled: { current: boolean }) => {
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);
      try {
        const res = await onLoadHistory(entityType, entityId, { limit: 50, offset });
        if (cancelled.current) return;
        const nextItems = Array.isArray(res?.items) ? res.items : [];
        setItems((prev) => (append ? [...prev, ...nextItems] : nextItems));
        setHasMore(Boolean(res?.hasMore));
      } catch (err: any) {
        if (!cancelled.current) {
          setError(err?.message || '加载流转与变更历史失败');
        }
      } finally {
        if (!cancelled.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [entityId, entityType, onLoadHistory],
  );

  useEffect(() => {
    const cancelled = { current: false };
    void loadPage(0, false, cancelled);
    return () => {
      cancelled.current = true;
    };
  }, [loadPage, refreshKey]);

  const orderedItems = useMemo(
    () => (order === 'desc' ? items : [...items].reverse()),
    [items, order],
  );

  return (
    <section
      data-work-item-history={entityType}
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
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 500 }}>
          <History size={14} aria-hidden />
          <span>流转与变更历史</span>
          <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>（{items.length}）</span>
        </div>
        <button
          type="button"
          data-action="toggle-history-order"
          onClick={() => setOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'))}
          style={{ ...SECONDARY_BTN_STYLE, height: 26, fontSize: 11.5, padding: '0 8px' }}
        >
          <Clock size={12} aria-hidden />
          {order === 'desc' ? '倒序（最新在前）' : '正序（最早在前）'}
        </button>
      </div>

      {loading && items.length === 0 ? (
        <div style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>正在加载历史记录…</div>
      ) : error ? (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.danger }}>{error}</span>
          <button
            type="button"
            onClick={() => void loadPage(0, false, { current: false })}
            style={{ ...SECONDARY_BTN_STYLE, height: 26, fontSize: 11.5 }}
          >
            重试
          </button>
        </div>
      ) : orderedItems.length === 0 ? (
        <div style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>暂无流转与变更记录</div>
      ) : (
        <ol
          style={{
            listStyle: 'none',
            margin: 0,
            padding: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          {orderedItems.map((entry) => {
            const meta = HISTORY_TYPE_META[entry.type] ?? { label: entry.type, tone: 'neutral' as SemanticTone };
            return (
              <li
                key={entry.id}
                data-history-entry={entry.type}
                style={{
                  padding: '8px 10px',
                  border: NEUTRAL_BORDER,
                  borderRadius: 6,
                  background: IPD_OPS_TOKENS.surface,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  fontSize: 12.5,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <SemanticPill label={meta.label} tone={meta.tone} />
                    <span style={{ fontWeight: 500, color: IPD_OPS_TOKENS.textPrimary }}>
                      {entry.actorName || '工作台成员'}
                    </span>
                    <span style={{ fontSize: 11.5, color: IPD_OPS_TOKENS.textSecondary }}>
                      v{entry.lockVersion}
                    </span>
                  </div>
                  <time
                    dateTime={entry.createdAt}
                    style={{ fontSize: 11.5, color: IPD_OPS_TOKENS.textSecondary, fontVariantNumeric: 'tabular-nums' }}
                  >
                    {formatHistoryTime(entry.createdAt)}
                  </time>
                </div>

                {entry.type === 'created' && entry.changes.length === 0 ? (
                  <div style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>创建记录</div>
                ) : null}

                {entry.changes.length > 0 ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    {entry.changes.map((chg, idx) => (
                      <div key={`${chg.field}-${idx}`} style={{ fontSize: 12, color: IPD_OPS_TOKENS.textPrimary, lineHeight: 1.45 }}>
                        <span style={{ color: IPD_OPS_TOKENS.textSecondary }}>{chg.label}：</span>
                        <span>{chg.before ?? '空'}</span>
                        <span style={{ margin: '0 4px', color: IPD_OPS_TOKENS.textSecondary }}>→</span>
                        <span>{chg.after ?? '空'}</span>
                      </div>
                    ))}
                  </div>
                ) : null}

                {entry.progress ? (
                  <div
                    data-history-progress="true"
                    style={{
                      fontSize: 12.5,
                      color: IPD_OPS_TOKENS.textPrimary,
                      whiteSpace: 'pre-wrap',
                      lineHeight: 1.5,
                      padding: '6px 8px',
                      borderRadius: 5,
                      background: IPD_OPS_TOKENS.surfaceMuted,
                    }}
                  >
                    {entry.progress}
                  </div>
                ) : null}

                {entry.docLinks.length > 0 ? (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {entry.docLinks.map((link, idx) => (
                      <a
                        key={`${link.url}-${idx}`}
                        href={link.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          fontSize: 12,
                          color: IPD_OPS_TOKENS.brand,
                          textDecoration: 'none',
                          padding: '2px 7px',
                          border: NEUTRAL_BORDER,
                          borderRadius: 5,
                          background: IPD_OPS_TOKENS.surfaceMuted,
                        }}
                      >
                        <span>{link.title}</span>
                        <ExternalLink size={11} aria-hidden />
                      </a>
                    ))}
                  </div>
                ) : null}

                {entry.attachmentIds.length > 0 ? (
                  <WorkItemImageGallery
                    attachmentIds={entry.attachmentIds}
                    readOnly
                    onLoadImageUrl={onLoadImageUrl}
                  />
                ) : null}
              </li>
            );
          })}
        </ol>
      )}

      {hasMore ? (
        <div style={{ display: 'flex', justifyContent: 'center' }}>
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => void loadPage(items.length, true, { current: false })}
            style={{ ...SECONDARY_BTN_STYLE, height: 28, fontSize: 12 }}
          >
            {loadingMore ? '加载中…' : '加载更多'}
          </button>
        </div>
      ) : null}
    </section>
  );
}
