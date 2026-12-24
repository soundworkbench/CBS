import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@soundworkbench/workbench-kit/patterns';
import { ArrowLeft, ExternalLink, GitBranchPlus } from 'lucide-react';
import type {
  IpdDeriveResult,
  IpdLinkEntityType,
  IpdWorkItemLink,
  IpdWorkItemLinksResponse,
} from '../../shared/ipd-ops/index';
import { isUnlinkedProjectId } from '../ui/formatFileSize';
import { fetchWorkItemLinks } from './ipdOpsApi';
import { IPD_OPS_TOKENS, NEUTRAL_BORDER, SemanticPill } from './sharedStyles';
import { WorkItemDeriveDialog, type WorkItemDeriveSource } from './WorkItemDeriveDialog';
import {
  buildWorkItemHref,
  currentReturnPath,
  isWorkItemClosed,
  LINK_ENTITY_SHORT_LABELS,
  LINK_ENTITY_TONES,
  linkStatusLabel,
  linkStatusTone,
  readSafeFromPath,
} from './workItemLinkHelpers';

export interface WorkItemLinksSectionProps {
  source: WorkItemDeriveSource;
  status: string;
  readOnly?: boolean;
  externalDeriveTarget?: IpdLinkEntityType | null;
  onExternalDeriveHandled?: () => void;
  onDerived?: (result: IpdDeriveResult) => void;
  onLinksLoaded?: (response: IpdWorkItemLinksResponse) => void;
  onNavigatePath?: (path: string) => void;
  onLoadLinks?: (entityType: IpdLinkEntityType, entityId: number) => Promise<IpdWorkItemLinksResponse>;
}

function LinkListGroup({
  title,
  testKey,
  items,
  fromPath,
  onNavigatePath,
}: {
  title: string;
  testKey: 'inbound' | 'outbound';
  items: IpdWorkItemLink[];
  fromPath?: string;
  onNavigatePath?: (path: string) => void;
}) {
  if (!items.length) return null;
  return (
    <div data-links-group={testKey} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ fontSize: 12, fontWeight: 500, color: IPD_OPS_TOKENS.textSecondary }}>
        {title}（{items.length}）
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {items.map((link) => {
          const href = buildWorkItemHref(link, fromPath);
          return (
            <a
              key={`${testKey}-${link.linkId}-${link.entityType}-${link.entityId}`}
              href={href}
              data-work-item-link={`${link.entityType}:${link.entityId}`}
              onClick={(e) => {
                if (onNavigatePath && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                  e.preventDefault();
                  onNavigatePath(href);
                }
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                padding: '7px 10px',
                border: NEUTRAL_BORDER,
                borderRadius: 7,
                background: IPD_OPS_TOKENS.surface,
                color: IPD_OPS_TOKENS.textPrimary,
                textDecoration: 'none',
                fontSize: 12.5,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, flex: 1, flexWrap: 'wrap' }}>
                <SemanticPill
                  label={LINK_ENTITY_SHORT_LABELS[link.entityType]}
                  tone={LINK_ENTITY_TONES[link.entityType]}
                />
                <span style={{ color: IPD_OPS_TOKENS.textSecondary, fontVariantNumeric: 'tabular-nums' }}>
                  {link.code}
                </span>
                <span
                  style={{
                    fontWeight: 500,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    maxWidth: 240,
                  }}
                  title={link.title}
                >
                  {link.title}
                </span>
                <ExternalLink size={12} aria-hidden style={{ color: IPD_OPS_TOKENS.textSecondary, flexShrink: 0 }} />
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0, fontSize: 12 }}>
                <span style={{ color: IPD_OPS_TOKENS.textSecondary }}>{link.assigneeName || '待分配'}</span>
                <SemanticPill
                  label={linkStatusLabel(link.entityType, link.status)}
                  tone={linkStatusTone(link.entityType, link.status)}
                />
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
  status,
  readOnly = false,
  externalDeriveTarget,
  onExternalDeriveHandled,
  onDerived,
  onLinksLoaded,
  onNavigatePath,
  onLoadLinks = fetchWorkItemLinks,
}: WorkItemLinksSectionProps) {
  const [links, setLinks] = useState<IpdWorkItemLinksResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [deriveTarget, setDeriveTarget] = useState<IpdLinkEntityType | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const onLinksLoadedRef = useRef(onLinksLoaded);
  onLinksLoadedRef.current = onLinksLoaded;

  const loadLinks = useCallback(async (cancelled: { current: boolean }) => {
    setLoading(true);
    try {
      const raw = await onLoadLinks(source.entityType, source.id);
      if (!cancelled.current) {
        const normalized: IpdWorkItemLinksResponse = {
          entityType: source.entityType,
          entityId: source.id,
          inboundLinks: Array.isArray(raw?.inboundLinks) ? raw.inboundLinks : [],
          outboundLinks: Array.isArray(raw?.outboundLinks) ? raw.outboundLinks : [],
          derivedTaskTotal: typeof raw?.derivedTaskTotal === 'number' ? raw.derivedTaskTotal : 0,
          derivedTaskDone: typeof raw?.derivedTaskDone === 'number' ? raw.derivedTaskDone : 0,
        };
        setLinks(normalized);
        onLinksLoadedRef.current?.(normalized);
      }
    } catch {
      if (!cancelled.current) setLinks(null);
    } finally {
      if (!cancelled.current) setLoading(false);
    }
  }, [onLoadLinks, source.entityType, source.id]);

  useEffect(() => {
    const cancelled = { current: false };
    void loadLinks(cancelled);
    return () => { cancelled.current = true; };
  }, [loadLinks, refreshTick]);

  useEffect(() => {
    if (externalDeriveTarget) {
      setDeriveTarget(externalDeriveTarget);
      onExternalDeriveHandled?.();
    }
  }, [externalDeriveTarget, onExternalDeriveHandled]);

  const hasValidProject = Boolean(source.projectId && !isUnlinkedProjectId(source.projectId));
  const closed = isWorkItemClosed(source.entityType, status);
  const canDerive = !readOnly && hasValidProject;
  const fromPath = currentReturnPath();
  const returnTo = readSafeFromPath();

  const deriveButtons: Array<{ target: IpdLinkEntityType; label: string; disabled: boolean; title?: string }> =
    source.entityType === 'task'
      ? [{
          target: 'issue',
          label: '派生问题',
          disabled: !canDerive || closed,
          title: closed ? '已关闭的任务需重新打开后再派生问题' : undefined,
        }]
      : source.entityType === 'risk'
        ? [
            {
              target: 'issue',
              label: '派生问题',
              disabled: !canDerive || closed,
              title: closed ? '已关闭的风险需重新打开后再派生问题' : undefined,
            },
            { target: 'task', label: '派生任务', disabled: !canDerive },
          ]
        : [
            { target: 'risk', label: '派生风险', disabled: !canDerive },
            { target: 'task', label: '派生任务', disabled: !canDerive },
          ];

  const hasAnyLinks = Boolean(links && (links.inboundLinks.length > 0 || links.outboundLinks.length > 0));

  return (
    <section
      data-work-item-links-section={source.entityType}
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
      {returnTo ? (
        <div>
          <a
            href={returnTo}
            data-action="return-source-work-item"
            onClick={(e) => {
              if (onNavigatePath && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                e.preventDefault();
                onNavigatePath(returnTo);
              }
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              fontSize: 12,
              color: IPD_OPS_TOKENS.brand,
              textDecoration: 'none',
            }}
          >
            <ArrowLeft size={13} aria-hidden />
            <span>返回来源单据</span>
          </a>
        </div>
      ) : null}

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <h4 style={{ margin: 0, fontSize: 13, fontWeight: 600, color: IPD_OPS_TOKENS.textPrimary }}>
            关联单据（双向追踪）
          </h4>
          {source.entityType !== 'task' && links && links.derivedTaskTotal > 0 ? (
            <span data-derived-task-progress="true">
              <SemanticPill
                label={`派生任务：已完成 ${links.derivedTaskDone}/${links.derivedTaskTotal}`}
                tone={links.derivedTaskDone >= links.derivedTaskTotal ? 'success' : 'info'}
              />
            </span>
          ) : null}
        </div>

        {!readOnly ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {deriveButtons.map((btn) => (
              <Button
                key={btn.target}
                type="button"
                size="sm"
                variant="outline"
                data-derive-action={`${source.entityType}:${btn.target}`}
                disabled={btn.disabled}
                title={btn.title ?? (!hasValidProject ? '请先关联有效项目后再派生' : undefined)}
                onClick={() => setDeriveTarget(btn.target)}
              >
                <GitBranchPlus size={13} aria-hidden />
                {btn.label}
              </Button>
            ))}
          </div>
        ) : null}
      </div>

      {loading && !links ? (
        <div style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>正在加载关联单据…</div>
      ) : hasAnyLinks && links ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <LinkListGroup
            title="关联来源（衍生自）"
            testKey="inbound"
            items={links.inboundLinks}
            fromPath={fromPath}
            onNavigatePath={onNavigatePath}
          />
          <LinkListGroup
            title="关联去向（已派生）"
            testKey="outbound"
            items={links.outboundLinks}
            fromPath={fromPath}
            onNavigatePath={onNavigatePath}
          />
        </div>
      ) : (
        <div style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>暂无关联单据</div>
      )}

      {deriveTarget ? (
        <WorkItemDeriveDialog
          open={Boolean(deriveTarget)}
          source={source}
          targetType={deriveTarget}
          onOpenChange={(open) => { if (!open) setDeriveTarget(null); }}
          onDerived={(result) => {
            onDerived?.(result);
            setRefreshTick((t) => t + 1);
          }}
        />
      ) : null}
    </section>
  );
}
