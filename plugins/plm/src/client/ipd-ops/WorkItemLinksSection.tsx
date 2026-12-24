import React, { useEffect, useState } from 'react';
import { Button, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { ArrowUpRight, GitBranch } from 'lucide-react';
import type {
  IpdDeriveResult,
  IpdLinkEntityType,
  IpdWorkItemLink,
  IpdWorkItemLinksResponse,
} from '../../shared/ipd-ops/index';
import { isUnlinkedProjectId } from '../ui/formatFileSize';
import { fetchIpdWorkItemLinks } from './ipdOpsApi';
import { IPD_OPS_TOKENS, NEUTRAL_BORDER } from './sharedStyles';
import { WorkItemDeriveModal, type DeriveSourceInfo } from './WorkItemDeriveModal';
import {
  buildWorkItemHref,
  buildWorkItemSelfPath,
  handleWorkItemLinkClick,
  LINK_ENTITY_TYPE_LABELS,
  LINK_ENTITY_TYPE_TONES,
  linkStatusDisplay,
} from './workItemNavigation';

export interface WorkItemLinksSectionProps {
  source: DeriveSourceInfo;
  readOnly?: boolean;
  externalDeriveTarget?: IpdLinkEntityType | null;
  onExternalDeriveHandled?: () => void;
  onDerived?: (result: IpdDeriveResult) => void;
  onNavigatePath?: (path: string) => void;
  onLinksLoaded?: (res: IpdWorkItemLinksResponse) => void;
  onFetchLinks?: (entityType: IpdLinkEntityType, entityId: number) => Promise<IpdWorkItemLinksResponse>;
}

function isSourceClosed(entityType: IpdLinkEntityType, status: string): boolean {
  if (entityType === 'task') return status === 'done' || status === 'cancelled';
  return status === 'closed' || status === '已关闭';
}

function LinkListGroup({
  title,
  direction,
  links,
  selfPath,
  onNavigatePath,
}: {
  title: string;
  direction: 'inbound' | 'outbound';
  links: IpdWorkItemLink[];
  selfPath: string;
  onNavigatePath?: (path: string) => void;
}) {
  if (links.length === 0) return null;
  return (
    <div data-link-group={direction} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ fontSize: 12, fontWeight: 500, color: IPD_OPS_TOKENS.textSecondary }}>
        {title}（{links.length}）
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {links.map((item) => {
          const href = buildWorkItemHref(item, selfPath);
          const status = linkStatusDisplay(item.entityType, item.status);
          return (
            <a
              key={`${direction}-${item.linkId}-${item.entityType}-${item.entityId}`}
              href={href}
              data-work-item-link={`${item.entityType}:${item.entityId}`}
              onClick={(e) => handleWorkItemLinkClick(e, href, onNavigatePath)}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                padding: '8px 10px',
                border: NEUTRAL_BORDER,
                borderRadius: 6,
                background: IPD_OPS_TOKENS.surface,
                color: IPD_OPS_TOKENS.textPrimary,
                textDecoration: 'none',
                fontSize: 12.5,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, flex: 1 }}>
                <StatusPill tone={LINK_ENTITY_TYPE_TONES[item.entityType]}>
                  {LINK_ENTITY_TYPE_LABELS[item.entityType]}
                </StatusPill>
                <span style={{ fontFamily: 'var(--font-mono, monospace)', fontSize: 11.5, color: IPD_OPS_TOKENS.textSecondary, flexShrink: 0 }}>
                  {item.code}
                </span>
                <span
                  title={item.title}
                  style={{
                    fontWeight: 500,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    minWidth: 0,
                  }}
                >
                  {item.title}
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>
                  {item.assigneeName || '待分配'}
                </span>
                <StatusPill tone={status.tone}>{status.label}</StatusPill>
                <ArrowUpRight size={13} aria-hidden style={{ color: IPD_OPS_TOKENS.textSecondary }} />
              </div>
            </a>
          );
        })}
      </div>
    </div>
  );
}

export function WorkItemLinksSection({
  source,
  readOnly = false,
  externalDeriveTarget = null,
  onExternalDeriveHandled,
  onDerived,
  onNavigatePath,
  onLinksLoaded,
  onFetchLinks = fetchIpdWorkItemLinks,
}: WorkItemLinksSectionProps) {
  const [linksData, setLinksData] = useState<IpdWorkItemLinksResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [deriveTarget, setDeriveTarget] = useState<IpdLinkEntityType | null>(null);

  useEffect(() => {
    if (externalDeriveTarget) {
      setDeriveTarget(externalDeriveTarget);
      onExternalDeriveHandled?.();
    }
  }, [externalDeriveTarget, onExternalDeriveHandled]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    onFetchLinks(source.entityType, source.id)
      .then((res) => {
        if (!active) return;
        const normalized: IpdWorkItemLinksResponse = {
          entityType: source.entityType,
          entityId: source.id,
          inboundLinks: Array.isArray(res?.inboundLinks) ? res.inboundLinks : [],
          outboundLinks: Array.isArray(res?.outboundLinks) ? res.outboundLinks : [],
          derivedTaskTotal: typeof res?.derivedTaskTotal === 'number' ? res.derivedTaskTotal : 0,
          derivedTaskDone: typeof res?.derivedTaskDone === 'number' ? res.derivedTaskDone : 0,
        };
        setLinksData(normalized);
        onLinksLoaded?.(normalized);
      })
      .catch(() => {
        if (!active) return;
        setLinksData({
          entityType: source.entityType,
          entityId: source.id,
          inboundLinks: [],
          outboundLinks: [],
          derivedTaskTotal: 0,
          derivedTaskDone: 0,
        });
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [source.entityType, source.id, refreshTick, onFetchLinks]);

  const selfPath = buildWorkItemSelfPath(source.entityType, source.id, source.code);
  const hasProject = Boolean(source.projectId && !isUnlinkedProjectId(source.projectId));
  const closed = isSourceClosed(source.entityType, source.status);
  const inboundLinks = linksData?.inboundLinks ?? [];
  const outboundLinks = linksData?.outboundLinks ?? [];
  const derivedTaskTotal = linksData?.derivedTaskTotal ?? 0;
  const derivedTaskDone = linksData?.derivedTaskDone ?? 0;
  const showProgress = (source.entityType === 'issue' || source.entityType === 'risk') && derivedTaskTotal > 0;

  const handleDerived = (result: IpdDeriveResult) => {
    setRefreshTick((t) => t + 1);
    onDerived?.(result);
  };

  return (
    <section
      data-work-item-links-section={source.entityType}
      style={{
        marginTop: 12,
        padding: 12,
        border: NEUTRAL_BORDER,
        borderRadius: 8,
        background: IPD_OPS_TOKENS.surfaceMuted,
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 600, fontSize: 13 }}>
            <GitBranch size={14} aria-hidden />
            关联单据（双向追踪）
          </span>
          {showProgress ? (
            <span data-derived-task-progress="true">
              <StatusPill tone={derivedTaskDone === derivedTaskTotal ? 'ok' : 'info'}>
                派生任务已完成 {derivedTaskDone}/{derivedTaskTotal}
              </StatusPill>
            </span>
          ) : null}
        </div>

        {!readOnly && hasProject ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {source.entityType === 'task' ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                data-action="derive-issue-from-task"
                disabled={closed}
                title={closed ? '任务已关闭，重新打开后可派生问题' : '原任务将保留并自动标记为受阻'}
                onClick={() => setDeriveTarget('issue')}
              >
                派生问题
              </Button>
            ) : null}
            {source.entityType === 'risk' ? (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-action="derive-issue-from-risk"
                  disabled={closed}
                  title={closed ? '风险已关闭，重新打开后可派生问题' : '原风险将保留并自动标记为已触发'}
                  onClick={() => setDeriveTarget('issue')}
                >
                  派生问题
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-action="derive-task-from-risk"
                  onClick={() => setDeriveTarget('task')}
                >
                  派生任务
                </Button>
              </>
            ) : null}
            {source.entityType === 'issue' ? (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-action="derive-risk-from-issue"
                  onClick={() => setDeriveTarget('risk')}
                >
                  派生风险
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-action="derive-task-from-issue"
                  onClick={() => setDeriveTarget('task')}
                >
                  派生任务
                </Button>
              </>
            ) : null}
          </div>
        ) : null}
      </div>

      {loading && !linksData ? (
        <div style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>正在加载关联单据…</div>
      ) : inboundLinks.length === 0 && outboundLinks.length === 0 ? (
        <div data-work-item-links-empty="true" style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>
          暂无关联单据
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <LinkListGroup
            title="关联来源（衍生自）"
            direction="inbound"
            links={inboundLinks}
            selfPath={selfPath}
            onNavigatePath={onNavigatePath}
          />
          <LinkListGroup
            title="关联去向（已派生）"
            direction="outbound"
            links={outboundLinks}
            selfPath={selfPath}
            onNavigatePath={onNavigatePath}
          />
        </div>
      )}

      <WorkItemDeriveModal
        open={Boolean(deriveTarget)}
        source={source}
        targetType={deriveTarget}
        onClose={() => setDeriveTarget(null)}
        onDerived={handleDerived}
      />
    </section>
  );
}
