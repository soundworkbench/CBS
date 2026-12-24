import React from 'react';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@soundworkbench/workbench-kit';
import { Button, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { ArrowUpRight } from 'lucide-react';
import type { IpdWorkItemLink } from '../../shared/ipd-ops/index';
import { IPD_OPS_TOKENS, NEUTRAL_BORDER } from './sharedStyles';
import {
  buildWorkItemHref,
  handleWorkItemLinkClick,
  LINK_ENTITY_TYPE_LABELS,
  LINK_ENTITY_TYPE_TONES,
  linkStatusDisplay,
} from './workItemNavigation';

export interface UnclosedLinksCloseDialogProps {
  open: boolean;
  entityLabel: string;
  unclosedLinks: IpdWorkItemLink[];
  inboundLinkIds?: ReadonlySet<number>;
  outboundLinkIds?: ReadonlySet<number>;
  selfPath?: string;
  busy?: boolean;
  onCancel: () => void;
  onForceClose: () => void;
  onNavigatePath?: (path: string) => void;
}

export function UnclosedLinksCloseDialog({
  open,
  entityLabel,
  unclosedLinks,
  inboundLinkIds,
  outboundLinkIds,
  selfPath,
  busy = false,
  onCancel,
  onForceClose,
  onNavigatePath,
}: UnclosedLinksCloseDialogProps) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => { if (!next && !busy) onCancel(); }}>
      <AlertDialogContent
        data-unclosed-links-dialog="true"
        style={{ maxWidth: 580, maxHeight: '84vh', overflowY: 'auto' }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>存在未闭环的关联单据</AlertDialogTitle>
          <AlertDialogDescription>
            该{entityLabel}尚有 {unclosedLinks.length} 项未关闭的关联单据。建议先处理关联项，或确认仍要强制关闭。
          </AlertDialogDescription>
        </AlertDialogHeader>

        <div
          data-unclosed-links-list="true"
          style={{ display: 'flex', flexDirection: 'column', gap: 8, margin: '8px 0' }}
        >
          {unclosedLinks.map((item) => {
            const href = buildWorkItemHref(item, selfPath);
            const status = linkStatusDisplay(item.entityType, item.status);
            const relation = inboundLinkIds?.has(item.linkId)
              ? '衍生自'
              : outboundLinkIds?.has(item.linkId)
                ? '已派生'
                : '派生关联';
            return (
              <div
                key={`unclosed-${item.linkId}-${item.entityType}-${item.entityId}`}
                data-unclosed-link-item={`${item.entityType}:${item.entityId}`}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  padding: '8px 10px',
                  border: NEUTRAL_BORDER,
                  borderRadius: 6,
                  background: IPD_OPS_TOKENS.surfaceMuted,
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
                  <a
                    href={href}
                    data-unclosed-link-nav={`${item.entityType}:${item.entityId}`}
                    onClick={(e) => {
                      onCancel();
                      handleWorkItemLinkClick(e, href, onNavigatePath);
                    }}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 3,
                      color: IPD_OPS_TOKENS.brand,
                      fontWeight: 500,
                      textDecoration: 'none',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      minWidth: 0,
                    }}
                    title={item.title}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {item.title}
                    </span>
                    <ArrowUpRight size={12} aria-hidden style={{ flexShrink: 0 }} />
                  </a>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                  <span style={{ fontSize: 11.5, color: IPD_OPS_TOKENS.textSecondary }}>{relation}</span>
                  <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>
                    {item.assigneeName || '待分配'}
                  </span>
                  <StatusPill tone={status.tone}>{status.label}</StatusPill>
                </div>
              </div>
            );
          })}
        </div>

        <AlertDialogFooter>
          <Button
            type="button"
            variant="outline"
            data-action="cancel-force-close"
            disabled={busy}
            onClick={onCancel}
          >
            先去处理关联项
          </Button>
          <Button
            type="button"
            className="cs-btn--primary"
            data-action="confirm-force-close"
            disabled={busy}
            onClick={onForceClose}
          >
            {busy ? '关闭中…' : '确认仍要关闭'}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
