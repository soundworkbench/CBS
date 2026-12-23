import React from 'react';
import { ArrowUpRight, ShieldCheck } from 'lucide-react';
import {
  DELEGATION_SCOPE_LABELS,
  DELEGATION_STATUS_LABELS,
  type DelegationStatus,
  type WorkboxApprovalItem,
  type WorkboxDelegationRecord,
  type WorkboxDeliverableItem,
  type WorkboxNavigateTarget,
  type WorkboxTaskItem,
  type WorkboxUrgency,
} from '../../shared/workbox/index.js';
import {
  SemanticDotPill,
  WB_BORDER,
  WB_SECONDARY_BTN_STYLE,
  WB_TOKENS,
  type WbTone,
} from './workboxStyles.js';

const URGENCY_META: Record<WorkboxUrgency, { label: string; tone: WbTone }> = {
  overdue: { label: '已逾期', tone: 'danger' },
  due_soon: { label: '3日内临期', tone: 'warning' },
  normal: { label: '正常推进', tone: 'neutral' },
};

const DELEGATION_STATUS_TONE: Record<DelegationStatus, WbTone> = {
  active: 'success',
  revoked: 'neutral',
  expired: 'warning',
};

function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return iso;
  return `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)}`;
}

export function WorkboxTasksPanel({
  items,
  onNavigate,
}: {
  items: WorkboxTaskItem[];
  onNavigate?: (target: WorkboxNavigateTarget) => void;
}) {
  return (
    <div data-testid="wb-panel-tasks">
      {items.length === 0 ? (
        <div style={{ padding: 32, textAlign: 'center', color: WB_TOKENS.textSecondary }}>
          暂无待办研发任务或待闭环缺陷
        </div>
      ) : (
        items.map((item, idx) => (
          <div
            key={item.id}
            data-testid={`wb-task-row-${item.code}`}
            onClick={() => onNavigate?.(item.navigateTarget)}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              padding: '12px 16px',
              borderTop: idx > 0 ? WB_BORDER : 'none',
              cursor: onNavigate ? 'pointer' : 'default',
            }}
          >
            <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 12, color: WB_TOKENS.textSecondary }}>{item.code}</span>
                <span style={{ fontWeight: 500, color: WB_TOKENS.textPrimary }}>{item.title}</span>
              </div>
              <div style={{ fontSize: 12, color: WB_TOKENS.textSecondary }}>
                {item.projectName} · {item.phase} · 优先级 {item.priority}
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
              <span style={{ fontSize: 12, color: WB_TOKENS.textSecondary }}>
                {item.dueDate ?? '无截止日'}
              </span>
              <SemanticDotPill
                label={URGENCY_META[item.urgency].label}
                tone={URGENCY_META[item.urgency].tone}
              />
              {onNavigate ? <ArrowUpRight size={14} color={WB_TOKENS.textSecondary} /> : null}
            </div>
          </div>
        ))
      )}
    </div>
  );
}

export function WorkboxApprovalsPanel({
  items,
  onNavigate,
}: {
  items: WorkboxApprovalItem[];
  onNavigate?: (target: WorkboxNavigateTarget) => void;
}) {
  return (
    <div data-testid="wb-panel-approvals">
      {items.length === 0 ? (
        <div style={{ padding: 32, textAlign: 'center', color: WB_TOKENS.textSecondary }}>
          暂无待审节点、工程变更或图纸会签
        </div>
      ) : (
        items.map((item, idx) => (
          <div
            key={item.id}
            data-testid={`wb-approval-row-${item.refCode}`}
            onClick={() => onNavigate?.(item.navigateTarget)}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              padding: '12px 16px',
              borderTop: idx > 0 ? WB_BORDER : 'none',
              cursor: onNavigate ? 'pointer' : 'default',
            }}
          >
            <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 12, color: WB_TOKENS.textSecondary }}>{item.refCode}</span>
                <span style={{ fontWeight: 500, color: WB_TOKENS.textPrimary }}>{item.title}</span>
                {item.isDelegated && item.delegatedFromName ? (
                  <SemanticDotPill
                    testId={`wb-delegated-badge-${item.refCode}`}
                    label={`代理自 ${item.delegatedFromName}`}
                    tone="info"
                  />
                ) : null}
              </div>
              <div style={{ fontSize: 12, color: WB_TOKENS.textSecondary }}>
                {DELEGATION_SCOPE_LABELS[item.category]} · {item.stageLabel}
                {item.projectName ? ` · ${item.projectName}` : ''}
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
              <SemanticDotPill
                label={URGENCY_META[item.urgency].label}
                tone={URGENCY_META[item.urgency].tone}
              />
              {onNavigate ? <ArrowUpRight size={14} color={WB_TOKENS.textSecondary} /> : null}
            </div>
          </div>
        ))
      )}
    </div>
  );
}

export function WorkboxDeliverablesPanel({
  items,
  onNavigate,
}: {
  items: WorkboxDeliverableItem[];
  onNavigate?: (target: WorkboxNavigateTarget) => void;
}) {
  return (
    <div data-testid="wb-panel-deliverables">
      {items.length === 0 ? (
        <div style={{ padding: 32, textAlign: 'center', color: WB_TOKENS.textSecondary }}>
          暂无即将到期或未齐套的阶段交付件
        </div>
      ) : (
        items.map((item, idx) => (
          <div
            key={item.id}
            data-testid={`wb-deliverable-row-${item.artifactRefId || item.id}`}
            onClick={() => onNavigate?.(item.navigateTarget)}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              padding: '12px 16px',
              borderTop: idx > 0 ? WB_BORDER : 'none',
              cursor: onNavigate ? 'pointer' : 'default',
            }}
          >
            <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div style={{ fontWeight: 500, color: WB_TOKENS.textPrimary }}>
                {item.deliverableName}
              </div>
              <div style={{ fontSize: 12, color: WB_TOKENS.textSecondary }}>
                {item.projectName} · {item.nodeName} · 产物编号 {item.artifactRefId || '未绑定'}
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
              <span style={{ fontSize: 12, color: WB_TOKENS.textSecondary }}>
                {item.dueDate ?? '待齐套'}
              </span>
              <SemanticDotPill
                label={
                  item.verifiedStatus === 'block'
                    ? '核验阻断'
                    : URGENCY_META[item.urgency].label
                }
                tone={item.verifiedStatus === 'block' ? 'danger' : URGENCY_META[item.urgency].tone}
              />
              {onNavigate ? <ArrowUpRight size={14} color={WB_TOKENS.textSecondary} /> : null}
            </div>
          </div>
        ))
      )}
    </div>
  );
}

export function WorkboxDelegationsPanel({
  canWrite,
  delegationsOut,
  delegationsIn,
  revokingId,
  onEdit,
  onRevoke,
}: {
  canWrite: boolean;
  delegationsOut: WorkboxDelegationRecord[];
  delegationsIn: WorkboxDelegationRecord[];
  revokingId: number | null;
  onEdit: (record: WorkboxDelegationRecord) => void;
  onRevoke: (record: WorkboxDelegationRecord) => void;
}) {
  return (
    <div
      data-testid="wb-panel-delegations"
      style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 16 }}
    >
      <div>
        <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 10 }}>
          我的出差代理配置（我委托给他人）
        </div>
        {delegationsOut.length === 0 ? (
          <div
            style={{
              padding: '20px 12px',
              border: WB_BORDER,
              borderRadius: 8,
              textAlign: 'center',
              color: WB_TOKENS.textSecondary,
            }}
          >
            {canWrite ? '尚未配置出差代理转签，可点击右上角「配置出差代理」新建' : '暂无出差代理转签'}
          </div>
        ) : (
          <div style={{ border: WB_BORDER, borderRadius: 8, overflow: 'hidden' }}>
            {delegationsOut.map((rec, idx) => (
              <div
                key={rec.id}
                data-testid={`wb-deleg-out-${rec.id}`}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '12px 14px',
                  borderTop: idx > 0 ? WB_BORDER : 'none',
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 500 }}>
                      代理给：{rec.delegate_name}（ID {rec.delegate_user_id}）
                    </span>
                    <SemanticDotPill
                      label={DELEGATION_STATUS_LABELS[rec.effective_status]}
                      tone={DELEGATION_STATUS_TONE[rec.effective_status]}
                    />
                  </div>
                  <div style={{ fontSize: 12, color: WB_TOKENS.textSecondary }}>
                    范围：{DELEGATION_SCOPE_LABELS[rec.scope]} · 有效期：
                    {formatDateTime(rec.valid_from)} ~ {formatDateTime(rec.valid_to)}
                  </div>
                  {rec.reason ? (
                    <div style={{ fontSize: 12, color: WB_TOKENS.textSecondary }}>
                      事由：{rec.reason}
                    </div>
                  ) : null}
                </div>
                {canWrite && rec.effective_status === 'active' ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                    <button
                      type="button"
                      data-testid={`wb-deleg-edit-${rec.id}`}
                      onClick={() => onEdit(rec)}
                      style={WB_SECONDARY_BTN_STYLE}
                    >
                      编辑
                    </button>
                    <button
                      type="button"
                      data-testid={`wb-deleg-revoke-${rec.id}`}
                      disabled={revokingId === rec.id}
                      onClick={() => onRevoke(rec)}
                      style={{ ...WB_SECONDARY_BTN_STYLE, color: WB_TOKENS.danger }}
                    >
                      {revokingId === rec.id ? '撤销中...' : '撤销'}
                    </button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>

      <div>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 14,
            fontWeight: 600,
            marginBottom: 10,
          }}
        >
          <ShieldCheck size={15} color={WB_TOKENS.brand} />
          <span>他人委托给我的生效代理</span>
        </div>
        {delegationsIn.length === 0 ? (
          <div
            style={{
              padding: '16px 12px',
              border: WB_BORDER,
              borderRadius: 8,
              textAlign: 'center',
              color: WB_TOKENS.textSecondary,
            }}
          >
            当前无他人委托给您的生效代理
          </div>
        ) : (
          <div style={{ border: WB_BORDER, borderRadius: 8, overflow: 'hidden' }}>
            {delegationsIn.map((rec, idx) => (
              <div
                key={rec.id}
                data-testid={`wb-deleg-in-${rec.id}`}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '12px 14px',
                  borderTop: idx > 0 ? WB_BORDER : 'none',
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontWeight: 500 }}>代理自 {rec.delegator_name}</span>
                    <SemanticDotPill label={DELEGATION_SCOPE_LABELS[rec.scope]} tone="info" />
                  </div>
                  <div style={{ fontSize: 12, color: WB_TOKENS.textSecondary }}>
                    有效期：{formatDateTime(rec.valid_from)} ~ {formatDateTime(rec.valid_to)}
                    {rec.reason ? ` · ${rec.reason}` : ''}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
