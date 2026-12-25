import React, { useEffect, useLayoutEffect, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  RotateCcw,
  X,
} from 'lucide-react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogTitle,
  StatusPill,
} from '@soundworkbench/workbench-kit';
import { downloadDeliverable } from './ipdEngineApi.js';
import { downloadMarkdownDeliverable } from './DeliverableActions.js';
import { DeliverablePreviewBody, resolveDocStatusPill } from './DeliverablePreviewBody.js';

export interface PreviewModalItem {
  key: string;
  deliverableId: number | string | null;
  deliverableName: string;
  nodeKey: string;
  nodeLabel?: string;
  stageLabel?: string;
  status?: string;
  lastVerifiedStatus?: string;
  hasContent: boolean;
  attachmentId?: string;
  attachmentFilename?: string;
  inlineMarkdown?: string | null;
}

export interface DeliverablePreviewModalProps {
  open: boolean;
  projectId: string;
  items: ReadonlyArray<PreviewModalItem>;
  initialIndex?: number;
  canEdit?: boolean;
  onClose: () => void;
  onOpenInDocsTab?: (item: PreviewModalItem) => void;
  onVerify?: (item: PreviewModalItem, status: 'verified' | 'blocked') => Promise<void> | void;
}

export function DeliverablePreviewModal({
  open,
  projectId,
  items,
  initialIndex = 0,
  canEdit = false,
  onClose,
  onOpenInDocsTab,
  onVerify,
}: DeliverablePreviewModalProps) {
  const [index, setIndex] = useState(initialIndex);
  const [verifying, setVerifying] = useState(false);

  useEffect(() => {
    if (open) {
      const clamped = Math.max(0, Math.min(initialIndex, Math.max(0, items.length - 1)));
      setIndex(clamped);
    }
  }, [open, initialIndex, items.length]);

  useLayoutEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowLeft' && items.length > 1) {
        e.preventDefault();
        setIndex((prev) => (prev > 0 ? prev - 1 : prev));
      } else if (e.key === 'ArrowRight' && items.length > 1) {
        e.preventDefault();
        setIndex((prev) => (prev < items.length - 1 ? prev + 1 : prev));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, items.length, onClose]);

  if (!open || items.length === 0) return null;

  const current = items[Math.max(0, Math.min(index, items.length - 1))]!;
  const pill = resolveDocStatusPill(current.status, current.lastVerifiedStatus, current.hasContent);
  const displayTitle = current.attachmentFilename || current.deliverableName;

  const handleDownload = () => {
    if (current.attachmentId && current.attachmentFilename) {
      void downloadDeliverable(current.attachmentId, current.attachmentFilename, projectId, current.deliverableId);
    } else if (current.inlineMarkdown?.trim()) {
      downloadMarkdownDeliverable(current.deliverableName, current.inlineMarkdown);
    }
  };

  const handleVerify = async (nextStatus: 'verified' | 'blocked') => {
    if (!onVerify || verifying) return;
    setVerifying(true);
    try {
      await onVerify(current, nextStatus);
    } finally {
      setVerifying(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent
        showCloseButton={false}
        aria-label={`在线预览：${displayTitle}`}
        aria-describedby={undefined}
        data-testid="deliverable-preview-modal"
        style={{
          width: 'min(1160px, 94vw)',
          maxWidth: '94vw',
          height: 'min(88vh, 860px)',
          padding: 0,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <header
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            padding: '12px 18px',
            borderBottom: '1px solid var(--border)',
            background: 'var(--card)',
            flexShrink: 0,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: '1 1 auto' }}>
            <DialogTitle asChild>
              <strong
                data-testid="preview-modal-title"
                style={{
                  fontSize: 14.5,
                  fontWeight: 600,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {displayTitle}
              </strong>
            </DialogTitle>
            <StatusPill tone={pill.tone}>{pill.label}</StatusPill>
            {(current.stageLabel || current.nodeLabel) && (
              <span style={{ fontSize: 12, color: 'var(--muted-foreground)', whiteSpace: 'nowrap' }}>
                {[current.stageLabel, current.nodeLabel].filter(Boolean).join(' · ')}
              </span>
            )}
          </div>

          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            {items.length > 1 && (
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, marginRight: 4 }}>
                <Button
                  size="sm"
                  variant="outline"
                  aria-label="上一篇"
                  data-testid="preview-modal-prev"
                  disabled={index <= 0}
                  onClick={() => setIndex((i) => Math.max(0, i - 1))}
                >
                  <ChevronLeft size={14} aria-hidden="true" />
                </Button>
                <span
                  data-testid="preview-modal-counter"
                  style={{ fontSize: 12, color: 'var(--muted-foreground)', fontVariantNumeric: 'tabular-nums', padding: '0 4px' }}
                >
                  {index + 1} / {items.length}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  aria-label="下一篇"
                  data-testid="preview-modal-next"
                  disabled={index >= items.length - 1}
                  onClick={() => setIndex((i) => Math.min(items.length - 1, i + 1))}
                >
                  <ChevronRight size={14} aria-hidden="true" />
                </Button>
              </div>
            )}

            {onOpenInDocsTab && (
              <Button
                size="sm"
                variant="outline"
                data-testid="preview-modal-goto-docs"
                onClick={() => {
                  onOpenInDocsTab(current);
                  onClose();
                }}
              >
                <ExternalLink size={13} aria-hidden="true" />
                <span>文档页签</span>
              </Button>
            )}

            {(current.attachmentId || current.inlineMarkdown) && (
              <Button
                size="sm"
                variant="outline"
                data-testid="preview-modal-download"
                onClick={handleDownload}
              >
                <Download size={13} aria-hidden="true" />
                <span>下载</span>
              </Button>
            )}

            <Button
              size="sm"
              variant="ghost"
              aria-label="关闭预览"
              data-testid="preview-modal-close"
              onClick={onClose}
            >
              <X size={15} aria-hidden="true" />
            </Button>
          </div>
        </header>

        <div style={{ flex: '1 1 auto', overflow: 'auto', padding: '18px 22px', background: 'var(--background)' }}>
          <DeliverablePreviewBody
            projectId={projectId}
            deliverableId={current.deliverableId}
            deliverableName={current.deliverableName}
            attachmentId={current.attachmentId}
            attachmentFilename={current.attachmentFilename}
            hasContent={current.hasContent}
            inlineMarkdown={current.inlineMarkdown}
            onDownload={handleDownload}
          />
        </div>

        {canEdit && onVerify && current.deliverableId != null && (
          <DialogFooter
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'flex-end',
              gap: 8,
              padding: '10px 18px',
              borderTop: '1px solid var(--border)',
              background: 'var(--card)',
              flexShrink: 0,
              margin: 0,
            }}
          >
            <Button
              size="sm"
              variant="outline"
              disabled={verifying}
              onClick={() => void handleVerify('blocked')}
            >
              <RotateCcw size={13} aria-hidden="true" />
              <span>退回</span>
            </Button>
            <Button
              size="sm"
              disabled={verifying}
              onClick={() => void handleVerify('verified')}
            >
              <Check size={13} aria-hidden="true" />
              <span>核验通过</span>
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
