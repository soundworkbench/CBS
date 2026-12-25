import React from 'react';
import { Input, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { Download, Eye } from 'lucide-react';
import { isReviewNodeKey } from '../../shared/ai-prereview/index';
import {
  DeliverableActions,
  DeliverableAttachmentList,
  downloadMarkdownDeliverable,
} from './DeliverableActions';
import type { IpdAgentDeliverableRecord } from './ipdClientTypes.js';
import { compactButtonStyle, IPD_TOKENS } from './ipdStyles.js';

export interface NativeDeliverableRowModel {
  key: string;
  name: string;
  status: string;
  blocked: boolean;
  artifactRefId?: string;
  subtitle?: string | null;
  agentItem?: IpdAgentDeliverableRecord;
}

export function PrecheckFailureBanner({
  failure,
}: {
  failure: { name: string; summary: string; issues: string[] };
}) {
  return (
    <div
      role="alert"
      data-testid="native-deliverable-precheck-issues"
      style={{
        fontSize: 12,
        color: IPD_TOKENS.errText,
        padding: '8px 10px',
        borderRadius: 'var(--radius-sm)',
        border: '1px solid var(--destructive)',
        background: 'var(--card)',
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
      }}
    >
      <div style={{ fontWeight: 600 }}>
        「{failure.name}」资料预检未达标，请补全后重新上传
      </div>
      {failure.issues.length > 0 ? (
        <ul style={{ margin: 0, paddingLeft: 16 }}>
          {failure.issues.map((issue, i) => (
            <li key={i}>{issue}</li>
          ))}
        </ul>
      ) : (
        <div>{failure.summary}</div>
      )}
    </div>
  );
}

export interface NativeDeliverableRowProps {
  row: NativeDeliverableRowModel;
  index: number;
  nodeKey: string;
  hasPlmBind: boolean;
  effectiveReadonly: boolean;
  canSpotCheck: boolean;
  saving: boolean;
  isRejecting: boolean;
  rejectionReason: string;
  onRejectionReasonChange: (value: string) => void;
  onStartReject: () => void;
  onCancelReject: () => void;
  onUpload: (item: IpdAgentDeliverableRecord, file: File) => void;
  onSubmit: (item: IpdAgentDeliverableRecord) => void;
  onVerify: (item: IpdAgentDeliverableRecord, status: 'verified' | 'blocked') => void;
  onConfirmReject: (item: IpdAgentDeliverableRecord, reason: string) => void;
  onPreviewByKey: (key: string) => void;
  onDownloadAttachment: (id: string, filename: string) => void;
  onDeleteAttachment: (item: IpdAgentDeliverableRecord, id: string) => void;
}

export function NativeDeliverableRow({
  row,
  index,
  nodeKey,
  hasPlmBind,
  effectiveReadonly,
  canSpotCheck,
  saving,
  isRejecting,
  rejectionReason,
  onRejectionReasonChange,
  onStartReject,
  onCancelReject,
  onUpload,
  onSubmit,
  onVerify,
  onConfirmReject,
  onPreviewByKey,
  onDownloadAttachment,
  onDeleteAttachment,
}: NativeDeliverableRowProps) {
  const agentItem = row.agentItem;
  const hasAttachments = Boolean(agentItem?.attachments?.length);
  const hasLegacyMarkdown = !hasAttachments && Boolean(agentItem?.contentMarkdown?.trim());
  const isReviewNode = isReviewNodeKey(nodeKey);

  return (
    <div
      data-testid={
        hasPlmBind && row.artifactRefId
          ? `drawer-deliverable-${row.artifactRefId}`
          : `native-deliverable-row-${row.key}`
      }
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        padding: '6px 0',
        borderTop: index > 0 ? '1px solid var(--border)' : undefined,
        fontSize: 12,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ minWidth: 0 }}>
          <span style={{ fontWeight: 500 }}>{row.name}</span>
          {row.subtitle && (
            <div style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>{row.subtitle}</div>
          )}
        </div>
        <span style={{ color: row.blocked ? 'var(--destructive)' : 'var(--foreground)' }}>
          {agentItem?.status === 'draft' ? <StatusPill tone="quiet">草稿</StatusPill> : row.status}
        </span>
      </div>

      {!effectiveReadonly && agentItem && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <DeliverableActions
            name={agentItem.deliverableName}
            disabled={saving}
            onUpload={(file) => onUpload(agentItem, file)}
            onSubmit={() => onSubmit(agentItem)}
            onVerify={(status) => onVerify(agentItem, status)}
          />
        </div>
      )}

      {canSpotCheck &&
        !isReviewNode &&
        agentItem &&
        agentItem.status === 'verified' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              data-testid={`native-deliverable-spot-reject-${row.key}`}
              disabled={saving}
              style={{ ...compactButtonStyle, height: '24px', fontSize: '12px', color: 'var(--destructive)' }}
              onClick={onStartReject}
            >
              抽查退回
            </button>
          </div>
        )}

      {isRejecting && agentItem && (
        <div
          data-testid={`native-deliverable-reject-form-${row.key}`}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            flexWrap: 'wrap',
            padding: '6px 8px',
            borderRadius: 'var(--radius-sm)',
            border: '1px solid var(--border)',
            background: 'var(--muted)',
          }}
        >
          <Input
            type="text"
            aria-label="整改意见"
            placeholder="填写整改意见（必填）"
            value={rejectionReason}
            maxLength={1000}
            disabled={saving}
            onChange={(e) => onRejectionReasonChange(e.target.value)}
            style={{
              flex: '1 1 180px',
              height: '26px',
              fontSize: '12px',
            }}
          />
          <button
            type="button"
            data-testid={`native-deliverable-reject-confirm-${row.key}`}
            disabled={saving || !rejectionReason.trim()}
            style={{ ...compactButtonStyle, height: '26px', fontSize: '12px', color: 'var(--destructive)' }}
            onClick={() => onConfirmReject(agentItem, rejectionReason.trim())}
          >
            确认退回
          </button>
          <button
            type="button"
            disabled={saving}
            style={{ ...compactButtonStyle, height: '26px', fontSize: '12px' }}
            onClick={onCancelReject}
          >
            取消
          </button>
        </div>
      )}

      {agentItem && (agentItem.status === 'blocked' || agentItem.lastVerifiedStatus === 'fail') && (
        <div
          data-testid="native-deliverable-rejection-reason"
          style={{ fontSize: 12, color: 'var(--destructive)', fontWeight: 500 }}
        >
          已退回，请整改重传{agentItem.rejectionReason ? `：${agentItem.rejectionReason}` : ''}
        </div>
      )}

      {agentItem?.quickPrecheck && !agentItem.quickPrecheck.passed && (
        <div style={{ fontSize: 12, color: IPD_TOKENS.errText }}>
          预检未达标：{agentItem.quickPrecheck.issues.join('；') || agentItem.quickPrecheck.summary}
        </div>
      )}

      {agentItem && (
        <DeliverableAttachmentList
          attachments={agentItem.attachments}
          canDelete={!effectiveReadonly && isReviewNode}
          disabled={saving}
          onPreview={(id) => onPreviewByKey(`att:${id}`)}
          onDownload={onDownloadAttachment}
          onDelete={(id) => onDeleteAttachment(agentItem, id)}
        />
      )}

      {hasLegacyMarkdown && agentItem && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            data-testid={`native-deliverable-preview-md-${row.key}`}
            style={{ ...compactButtonStyle, maxWidth: '100%', display: 'inline-flex', alignItems: 'center', gap: 5 }}
            onClick={() => onPreviewByKey(`md:${String(agentItem.id ?? agentItem.deliverableName)}`)}
          >
            <Eye size={12} aria-hidden="true" />
            <span>{agentItem.deliverableName}.md</span>
          </button>
          <button
            type="button"
            data-testid={`native-deliverable-export-md-${row.key}`}
            style={{ ...compactButtonStyle, display: 'inline-flex', alignItems: 'center', gap: 4 }}
            onClick={() => downloadMarkdownDeliverable(agentItem.deliverableName, agentItem.contentMarkdown!)}
          >
            <Download size={11} aria-hidden="true" />
            <span>下载 {agentItem.deliverableName}.md</span>
          </button>
        </div>
      )}
    </div>
  );
}
