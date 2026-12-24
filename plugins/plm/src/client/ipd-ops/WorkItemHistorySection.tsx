import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@soundworkbench/workbench-kit';
import { Clock, ExternalLink, History, Link2 } from 'lucide-react';
import {
  IPD_ISSUE_STATUS_LABELS,
  IPD_RISK_STATUS_LABELS,
  IPD_TASK_STATUS_LABELS,
  type IpdLinkEntityType,
  type WorkItemHistoryEntry,
  type WorkItemHistoryResponse,
  type WorkItemHistoryType,
} from '../../shared/ipd-ops/index';
import { fetchWorkItemHistory } from './ipdOpsApi';
import {
  IPD_OPS_TOKENS,
  NEUTRAL_BORDER,
  SECONDARY_BTN_STYLE,
  SemanticPill,
  type SemanticTone,
} from './sharedStyles';
import { isSafeClientDocUrl, WorkItemAttachmentThumb } from './WorkItemAttachmentsSection';

const HISTORY_TYPE_META: Record<WorkItemHistoryType, { label: string; tone: SemanticTone }> = {
  created: { label: '创建单据', tone: 'info' },
  status: { label: '状态流转', tone: 'warning' },
  assignee: { label: '指派变更', tone: 'info' },
  content: { label: '内容变更', tone: 'neutral' },
  progress: { label: '进展记录', tone: 'success' },
};

function formatHistoryTime(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso || '—';
  const y = parsed.getFullYear();
  const m = String(parsed.getMonth() + 1).padStart(2, '0');
  const d = String(parsed.getDate()).padStart(2, '0');
  const hh = String(parsed.getHours()).padStart(2, '0');
  const mm = String(parsed.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${d} ${hh}:${mm}`;
}

function formatFieldValue(entityType: IpdLinkEntityType, field: string, value: string | null): string {
  if (value === null || value === '') return '空';
  if (field === 'status') {
    if (entityType === 'task' && value in IPD_TASK_STATUS_LABELS) {
      return IPD_TASK_STATUS_LABELS[value as keyof typeof IPD_TASK_STATUS_LABELS];
    }
    if (entityType === 'risk' && value in IPD_RISK_STATUS_LABELS) {
      return IPD_RISK_STATUS_LABELS[value as keyof typeof IPD_RISK_STATUS_LABELS];
    }
    if (entityType === 'issue' && value in IPD_ISSUE_STATUS_LABELS) {
      return IPD_ISSUE_STATUS_LABELS[value as keyof typeof IPD_ISSUE_STATUS_LABELS];
    }
  }
  return value;
}

export interface WorkItemHistorySectionProps {
  entityType: IpdLinkEntityType;
  entityId: number;
  refreshKey?: string | number;
  onLoadHistory?: (
    entityType: IpdLinkEntityType,
    entityId: number,
    options?: { limit?: number; offset?: number },
  ) => Promise<WorkItemHistoryResponse>;
}

const PAGE_LIMIT = 50;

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
  const [order, setOrder] = useState<'desc' | 'asc'>('desc');
  const [preview, setPreview] = useState<{ src: string; alt: string } | null>(null);

  const loadInitial = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await onLoadHistory(entityType, entityId, { limit: PAGE_LIMIT, offset: 0 });
      setItems(Array.isArray(res?.items) ? res.items : []);
      setHasMore(Boolean(res?.hasMore));
    } catch {
      setErrorMsg('历史记录加载失败');
    } finally {
      setLoading(false);
    }
  }, [entityType, entityId, onLoadHistory]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setErrorMsg(null);
    onLoadHistory(entityType, entityId, { limit: PAGE_LIMIT, offset: 0 })
      .then((res) => {
        if (!active) return;
        setItems(Array.isArray(res?.items) ? res.items : []);
        setHasMore(Boolean(res?.hasMore));
      })
      .catch(() => {
        if (!active) return;
        setErrorMsg('历史记录加载失败');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [entityType, entityId, refreshKey, onLoadHistory]);

  const handleLoadMore = async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const res = await onLoadHistory(entityType, entityId, { limit: PAGE_LIMIT, offset: items.length });
      const next = Array.isArray(res?.items) ? res.items : [];
      setItems((prev) => [...prev, ...next]);
      setHasMore(Boolean(res?.hasMore));
    } catch {
      setErrorMsg('加载更多历史记录失败');
    } finally {
      setLoadingMore(false);
    }
  };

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
        background: IPD_OPS_TOKENS.surface,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600 }}>
          <History size={14} aria-hidden />
          <span>流转与变更历史</span>
          {items.length > 0 ? (
            <span style={{ fontSize: 12, fontWeight: 400, color: IPD_OPS_TOKENS.textSecondary }}>
              （{items.length}{hasMore ? '+' : ''}）
            </span>
          ) : null}
        </div>
        {items.length > 1 ? (
          <button
            type="button"
            data-action="toggle-history-order"
            onClick={() => setOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'))}
            style={{ ...SECONDARY_BTN_STYLE, height: 26, fontSize: 12 }}
          >
            {order === 'desc' ? '按时间倒序' : '按时间正序'}
          </button>
        ) : null}
      </div>

      {loading && items.length === 0 ? (
        <div style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>正在加载历史记录…</div>
      ) : errorMsg ? (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 12, color: IPD_OPS_TOKENS.danger }}>
          <span>{errorMsg}</span>
          <button type="button" onClick={() => void loadInitial()} style={{ ...SECONDARY_BTN_STYLE, height: 26, fontSize: 12 }}>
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
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  padding: '8px 10px',
                  border: NEUTRAL_BORDER,
                  borderRadius: 6,
                  background: IPD_OPS_TOKENS.surfaceMuted,
                  fontSize: 12.5,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <SemanticPill label={meta.label} tone={meta.tone} />
                    <span style={{ fontWeight: 500, color: IPD_OPS_TOKENS.textPrimary }}>{entry.actorName}</span>
                    <span style={{ fontSize: 11.5, color: IPD_OPS_TOKENS.textSecondary }}>v{entry.lockVersion}</span>
                  </div>
                  <time
                    dateTime={entry.createdAt}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      fontSize: 11.5,
                      color: IPD_OPS_TOKENS.textSecondary,
                      fontVariantNumeric: 'tabular-nums',
                    }}
                  >
                    <Clock size={12} aria-hidden />
                    {formatHistoryTime(entry.createdAt)}
                  </time>
                </div>

                {entry.type === 'created' && entry.changes.length === 0 ? (
                  <div style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>创建了该单据</div>
                ) : null}

                {entry.changes.length > 0 ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {entry.changes.map((chg, idx) => (
                      <div key={`${chg.field}-${idx}`} style={{ fontSize: 12, lineHeight: 1.5, color: IPD_OPS_TOKENS.textPrimary }}>
                        <span style={{ color: IPD_OPS_TOKENS.textSecondary }}>{chg.label}：</span>
                        <span>{formatFieldValue(entityType, chg.field, chg.before)}</span>
                        <span style={{ margin: '0 4px', color: IPD_OPS_TOKENS.textSecondary }}>→</span>
                        <span style={{ fontWeight: 500 }}>{formatFieldValue(entityType, chg.field, chg.after)}</span>
                      </div>
                    ))}
                  </div>
                ) : null}

                {entry.progress ? (
                  <div
                    data-history-progress-body="true"
                    style={{
                      padding: '6px 8px',
                      border: NEUTRAL_BORDER,
                      borderRadius: 5,
                      background: IPD_OPS_TOKENS.surface,
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                      lineHeight: 1.5,
                    }}
                  >
                    {entry.progress}
                  </div>
                ) : null}

                {entry.docLinks.length > 0 ? (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {entry.docLinks.map((link, idx) => (
                      isSafeClientDocUrl(link.url) ? (
                        <a
                          key={`${link.url}-${idx}`}
                          href={link.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            padding: '2px 8px',
                            border: NEUTRAL_BORDER,
                            borderRadius: 5,
                            background: IPD_OPS_TOKENS.surface,
                            color: IPD_OPS_TOKENS.textPrimary,
                            textDecoration: 'none',
                            fontSize: 12,
                          }}
                        >
                          <Link2 size={11} aria-hidden />
                          <span>{link.title}</span>
                          <ExternalLink size={11} aria-hidden />
                        </a>
                      ) : (
                        <span key={`${link.url}-${idx}`} style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>
                          {link.title}
                        </span>
                      )
                    ))}
                  </div>
                ) : null}

                {entry.attachmentIds.length > 0 ? (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {entry.attachmentIds.map((attId, idx) => (
                      <WorkItemAttachmentThumb
                        key={attId}
                        id={attId}
                        alt={`历史图片附件 ${idx + 1}`}
                        onPreview={(src, alt) => setPreview({ src, alt })}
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
        <div style={{ display: 'flex', justifyContent: 'center' }}>
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => void handleLoadMore()}
            style={{ ...SECONDARY_BTN_STYLE, height: 28, fontSize: 12 }}
          >
            {loadingMore ? '加载中…' : '加载更多历史'}
          </button>
        </div>
      ) : null}

      <Dialog open={Boolean(preview)} onOpenChange={(open) => { if (!open) setPreview(null); }}>
        <DialogContent style={{ maxWidth: '88vw' }}>
          <DialogHeader>
            <DialogTitle>{preview?.alt ?? '历史图片预览'}</DialogTitle>
          </DialogHeader>
          {preview ? (
            <img
              src={preview.src}
              alt={preview.alt}
              style={{ maxWidth: '82vw', maxHeight: '72vh', objectFit: 'contain', borderRadius: 6 }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </section>
  );
}
