import React from 'react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@soundworkbench/workbench-kit';
import { Button } from '@soundworkbench/workbench-kit/patterns';
import { ExternalLink } from 'lucide-react';
import type { IpdLinkEntityType, IpdWorkItemLink } from '../../shared/ipd-ops/index';
import { IPD_OPS_TOKENS, NEUTRAL_BORDER, SemanticPill } from './sharedStyles';
import {
  buildWorkItemHref,
  currentReturnPath,
  LINK_ENTITY_LABELS,
  LINK_ENTITY_SHORT_LABELS,
  LINK_ENTITY_TONES,
  linkStatusLabel,
  linkStatusTone,
} from './workItemLinkHelpers';

export interface UnclosedLinksConfirmDialogProps {
  open: boolean;
  entityType: IpdLinkEntityType;
  unclosedLinks: IpdWorkItemLink[];
  relationByLinkId?: ReadonlyMap<number, '衍生自' | '已派生'>;
  busy?: boolean;
  onCancel: () => void;
  onForceClose: () => void;
  onNavigatePath?: (path: string) => void;
}

export function UnclosedLinksConfirmDialog({
  open,
  entityType,
  unclosedLinks,
  relationByLinkId,
  busy = false,
  onCancel,
  onForceClose,
  onNavigatePath,
}: UnclosedLinksConfirmDialogProps) {
  const fromPath = currentReturnPath();
  return (
    <AlertDialog open={open} onOpenChange={(next) => { if (!next && !busy) onCancel(); }}>
      <AlertDialogContent
        data-unclosed-links-dialog={entityType}
        style={{ maxWidth: 620, width: '92vw', padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}
      >
        <AlertDialogTitle style={{ margin: 0 }}>
          存在 {unclosedLinks.length} 项未闭环关联单
        </AlertDialogTitle>
        <AlertDialogDescription style={{ margin: 0 }}>
          关闭当前{LINK_ENTITY_LABELS[entityType]}前，以下关联单据尚未闭环。建议先处理关联单据，或确认后继续关闭。
        </AlertDialogDescription>

        <div
          style={{
            border: NEUTRAL_BORDER,
            borderRadius: 8,
            overflow: 'hidden',
            maxHeight: 260,
            overflowY: 'auto',
          }}
        >
          {unclosedLinks.map((link, idx) => {
            const href = buildWorkItemHref(link, fromPath);
            const relation = relationByLinkId?.get(link.linkId) ?? '双向关联';
            return (
              <div
                key={`${link.linkId}-${link.entityType}-${link.entityId}`}
                data-unclosed-link-row={link.code || String(link.entityId)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  padding: '8px 10px',
                  borderTop: idx > 0 ? NEUTRAL_BORDER : undefined,
                  fontSize: 12.5,
                  background: IPD_OPS_TOKENS.surface,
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
                  <a
                    href={href}
                    onClick={(e) => {
                      if (onNavigatePath && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                        e.preventDefault();
                        onCancel();
                        onNavigatePath(href);
                      }
                    }}
                    style={{
                      color: IPD_OPS_TOKENS.brand,
                      fontWeight: 500,
                      textDecoration: 'none',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      minWidth: 0,
                    }}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 220 }}>
                      {link.title}
                    </span>
                    <ExternalLink size={12} aria-hidden />
                  </a>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0, fontSize: 12 }}>
                  <span style={{ color: IPD_OPS_TOKENS.textSecondary }}>{relation}</span>
                  <span style={{ color: IPD_OPS_TOKENS.textSecondary }}>{link.assigneeName || '待分配'}</span>
                  <SemanticPill
                    label={linkStatusLabel(link.entityType, link.status)}
                    tone={linkStatusTone(link.entityType, link.status)}
                  />
                </div>
              </div>
            );
          })}
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
          <AlertDialogCancel disabled={busy} onClick={onCancel}>
            先去处理关联项
          </AlertDialogCancel>
          <Button
            type="button"
            variant="destructive"
            data-action="confirm-force-close"
            disabled={busy}
            onClick={onForceClose}
          >
            {busy ? '关闭中…' : '确认仍要关闭'}
          </Button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
