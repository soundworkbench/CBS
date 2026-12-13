import { Checkbox } from '@soundworkbench/workbench-kit/patterns';
/**
 * Sub-sections for EditableNodeDrawer:
 * - PLM Controlled Deliverables binding list
 * - PMO Pre-Review Criteria Checklist (manual toggle vs non-spoofable PLM auto-check + veto tag)
 * - Collaboration Comments (@LPDT / @硬件 / @QE / @NPI) + Chronological Immutable Audit Feed
 */

import { RdSelect } from '../ui/RdSelect';
import React from 'react';
import { Send, ShieldCheck } from 'lucide-react';
import {
  formatIpdTimestamp,
  IPD_ARTIFACT_KIND_LABELS,
  IPD_DELIVERABLE_STATUS_META,
  IPD_MENTION_CHIPS,
  IPD_ROLE_OPTIONS,
  IPD_SOURCE_CHANNEL_LABELS,
  IPD_STATUS_META,
  type IpdNodeAuditLog,
  type IpdNodeComment,
  type IpdNodeDeliverable,
  type IpdNodeStatus,
  type IpdPlmCandidateArtifact,
  type IpdPreReviewCriterion,
} from './ipdClientTypes.js';
import {
  cardSurfaceStyle,
  compactButtonStyle,
  fieldControlStyle,
  fieldGroupStyle,
  fieldLabelStyle,
  IPD_TOKENS,
  mutedPillStyle,
  primaryButtonStyle,
  sectionCardStyle,
  sectionHeaderStyle,
  sectionTitleStyle,
  statusDotStyle,
  subtleCardStyle,
  twoColGridStyle,
} from './ipdStyles.js';

export interface NodePropertiesSectionProps {
  nodeKey: string;
  status: IpdNodeStatus;
  ownerRole: string;
  isReviewGate: boolean;
  isReadonly: boolean;
  isWritingField: boolean;
  plannedEndDraft: string;
  actualEndDraft: string;
  onChangeStatus: (status: IpdNodeStatus) => void;
  onChangeRole: (role: string) => void;
  onChangePlannedEndDraft: (val: string) => void;
  onChangeActualEndDraft: (val: string) => void;
  onCommitDate: (field: 'plannedEnd' | 'actualEnd', draft: string) => void;
  onOpenTrGate?: (nodeKey: string) => void;
  onOpenFeishuCard?: (nodeKey: string) => void;
}

export function NodePropertiesSection({
  nodeKey,
  status,
  ownerRole,
  isReviewGate,
  isReadonly,
  isWritingField,
  plannedEndDraft,
  actualEndDraft,
  onChangeStatus,
  onChangeRole,
  onChangePlannedEndDraft,
  onChangeActualEndDraft,
  onCommitDate,
  onOpenTrGate,
  onOpenFeishuCard,
}: NodePropertiesSectionProps) {
  return (
    <section style={sectionCardStyle}>
      <div style={sectionHeaderStyle}>
        <span style={sectionTitleStyle}>节点执行属性</span>
        <div style={{ display: 'flex', gap: '6px' }}>
          {isReviewGate && onOpenTrGate && (
            <button type="button" className="cry-ipd-btn-secondary" data-testid="drawer-open-tr-btn" onClick={() => onOpenTrGate(nodeKey)} style={compactButtonStyle}>
              <ShieldCheck size={12} />
              打开准出核验
            </button>
          )}
          {!isReadonly && onOpenFeishuCard && (
            <button type="button" className="cry-ipd-btn-secondary" data-testid="drawer-open-feishu-btn" onClick={() => onOpenFeishuCard(nodeKey)} style={compactButtonStyle}>
              推送飞书卡
            </button>
          )}
        </div>
      </div>

      <div style={twoColGridStyle}>
        <label style={fieldGroupStyle}>
          <span style={fieldLabelStyle}>当前状态</span>
          <RdSelect
            data-testid="drawer-select-status"
            value={status}
            disabled={isReadonly || isWritingField}
            onValueChange={(nextValue) => onChangeStatus(nextValue as IpdNodeStatus)}
            style={fieldControlStyle}
            options={(Object.keys(IPD_STATUS_META) as IpdNodeStatus[]).map((st) => ({
                value: st,
                label: `${IPD_STATUS_META[st].label} ${isReviewGate && st === 'done' ? '（须经阶段评审签核）' : ''}`,
                disabled: isReviewGate && st === 'done',
              }))}
          />
        </label>

        <label style={fieldGroupStyle}>
          <span style={fieldLabelStyle}>责任角色</span>
          <RdSelect
            data-testid="drawer-select-role"
            value={ownerRole}
            disabled={isReadonly || isWritingField}
            onValueChange={(nextValue) => onChangeRole(nextValue)}
            style={fieldControlStyle}
            options={IPD_ROLE_OPTIONS.map((role) => ({ value: role, label: role }))}
          />
        </label>

        <label style={fieldGroupStyle}>
          <span style={fieldLabelStyle}>计划完成日期（失焦或回车保存）</span>
          <input
            type="date"
            data-testid="drawer-input-planned-end"
            value={plannedEndDraft}
            disabled={isReadonly || isWritingField}
            onChange={(e) => onChangePlannedEndDraft(e.target.value)}
            onBlur={() => onCommitDate('plannedEnd', plannedEndDraft)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                onCommitDate('plannedEnd', plannedEndDraft);
              }
            }}
            style={fieldControlStyle}
          />
        </label>

        <label style={fieldGroupStyle}>
          <span style={fieldLabelStyle}>实际完成日期（失焦或回车保存）</span>
          <input
            type="date"
            data-testid="drawer-input-actual-end"
            value={actualEndDraft}
            disabled={isReadonly || isWritingField}
            onChange={(e) => onChangeActualEndDraft(e.target.value)}
            onBlur={() => onCommitDate('actualEnd', actualEndDraft)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                onCommitDate('actualEnd', actualEndDraft);
              }
            }}
            style={fieldControlStyle}
          />
        </label>
      </div>
    </section>
  );
}

export interface NodeDeliverablesSectionProps {
  deliverables: IpdNodeDeliverable[];
  unboundArtifacts: IpdPlmCandidateArtifact[];
  isReadonly: boolean;
  isBinding: boolean;
  onBindArtifact: (artifactRefId: string) => void;
}

export function NodeDeliverablesSection({
  deliverables,
  unboundArtifacts,
  isReadonly,
  isBinding,
  onBindArtifact,
}: NodeDeliverablesSectionProps) {
  return (
    <section style={sectionCardStyle}>
      <div style={sectionHeaderStyle}>
        <span style={sectionTitleStyle}>PLM 受控交付件挂接区</span>
        {!isReadonly && unboundArtifacts.length > 0 && (
          <RdSelect
            data-testid="drawer-bind-plm-select"
            aria-label="挂接 PLM 交付件"
            value=""
            disabled={isBinding}
            onValueChange={(nextValue) => onBindArtifact(nextValue)}
            style={{ ...fieldControlStyle, width: 'auto', maxWidth: '220px', height: '26px', fontSize: '11.5px' }}
            options={[
              { value: '', label: '+ 一键挂接 PLM 交付件...' },
              ...unboundArtifacts.map((item) => ({
                value: item.artifactRefId,
                label: `${IPD_ARTIFACT_KIND_LABELS[item.artifactKind] ?? item.artifactKind} · ${item.deliverableName}`,
              })),
            ]}
          />
        )}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
        {deliverables.length === 0 ? (
          <div style={{ fontSize: '12px', color: IPD_TOKENS.textMuted }}>暂未挂接 PLM 受控交付件。</div>
        ) : (
          deliverables.map((item) => {
            const stMeta =
              IPD_DELIVERABLE_STATUS_META[item.lastVerifiedStatus] ??
              IPD_DELIVERABLE_STATUS_META.pending;
            const statusColor =
              item.lastVerifiedStatus === 'block'
                ? IPD_TOKENS.errText
                : item.lastVerifiedStatus === 'pass'
                  ? IPD_TOKENS.okText
                  : IPD_TOKENS.warnText;
            return (
              <div
                key={String(item.id ?? item.artifactRefId)}
                data-testid={`drawer-deliverable-${item.artifactRefId}`}
                style={{ ...subtleCardStyle, padding: '7px 9px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '12.5px', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {item.deliverableName}
                  </div>
                  <div style={{ fontSize: '11px', color: IPD_TOKENS.textMuted }}>
                    {IPD_ARTIFACT_KIND_LABELS[item.artifactKind] ?? item.artifactKind}
                    {item.note ? ` · ${item.note}` : ''}
                  </div>
                </div>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '11.5px', fontWeight: 500, color: statusColor, flexShrink: 0 }}>
                  <span style={statusDotStyle(stMeta.dotColor)} />
                  {stMeta.label}
                </span>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}

export interface NodeChecklistSectionProps {
  criteria: IpdPreReviewCriterion[];
  foolproofTip?: string | null;
  isReadonly: boolean;
  isMutatingNode: boolean;
  onToggleItem: (item: IpdPreReviewCriterion) => void;
}

export function isCriterionPassed(item: IpdPreReviewCriterion): boolean {
  if (item.checkMode === 'auto_plm') {
    return item.verdict === 'pass';
  }
  return item.isChecked || item.verdict === 'pass' || item.verdict === 'conditional_pass';
}

export function NodeChecklistSection({
  criteria,
  foolproofTip,
  isReadonly,
  isMutatingNode,
  onToggleItem,
}: NodeChecklistSectionProps) {
  const passedCount = criteria.filter(isCriterionPassed).length;

  return (
    <section style={sectionCardStyle}>
      <div style={sectionHeaderStyle}>
        <span style={sectionTitleStyle}>PMO 预评审自检清单</span>
        <span data-testid="drawer-checklist-summary" style={{ fontSize: '11.5px', color: IPD_TOKENS.textMuted }}>
          {passedCount} / {criteria.length} 通过
        </span>
      </div>

      {foolproofTip && (
        <div
          data-testid="drawer-foolproof-tip"
          style={{ ...subtleCardStyle, padding: '7px 10px', fontSize: '11.5px', color: IPD_TOKENS.textSecondary, marginBottom: '8px', lineHeight: 1.45 }}
        >
          防呆提示：{foolproofTip}
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
        {criteria.map((item) => {
          const isAuto = item.checkMode === 'auto_plm';
          const effectiveChecked = isCriterionPassed(item);
          const isAutoFail = isAuto && item.verdict === 'fail';
          const autoDotColor = isAutoFail
            ? IPD_TOKENS.errDot
            : effectiveChecked
              ? IPD_TOKENS.okDot
              : IPD_TOKENS.warnDot;
          const autoColor = isAutoFail
            ? IPD_TOKENS.errText
            : effectiveChecked
              ? IPD_TOKENS.okText
              : IPD_TOKENS.warnText;

          return (
            <label
              key={String(item.id ?? item.itemKey)}
              data-testid={`drawer-checklist-row-${item.itemKey}`}
              style={{ ...cardSurfaceStyle, padding: '6px 9px', display: 'flex', alignItems: 'flex-start', gap: '8px', fontSize: '12px', cursor: isReadonly || isAuto ? 'default' : 'pointer' }}
            >
              <Checkbox
                data-testid={`drawer-checklist-input-${item.itemKey}`}
                checked={effectiveChecked}
                disabled={isReadonly || isAuto || isMutatingNode}
                onCheckedChange={() => onToggleItem(item)}
                style={{ marginTop: '2px' }}
              />
              <span style={{ flex: 1, color: effectiveChecked ? IPD_TOKENS.textMuted : IPD_TOKENS.textPrimary }}>
                {item.title}
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                {item.isVeto && (
                  <span data-testid={`drawer-checklist-veto-${item.itemKey}`} style={mutedPillStyle}>
                    一票否决
                  </span>
                )}
                {isAuto ? (
                  <span
                    data-testid={`drawer-checklist-auto-${item.itemKey}`}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '11px', fontWeight: 500, color: autoColor }}
                  >
                    <span style={statusDotStyle(autoDotColor)} />
                    {isAutoFail ? 'PLM 自动核验 · 不通过' : effectiveChecked ? 'PLM 自动核验 · 通过' : 'PLM 自动核验 · 待检'}
                  </span>
                ) : (
                  <span style={{ fontSize: '11px', color: IPD_TOKENS.textMuted }}>
                    {item.checkMode === 'ai_doc' ? '文档预审' : '人工自检'}
                  </span>
                )}
              </span>
            </label>
          );
        })}
      </div>
    </section>
  );
}

export interface NodeTimelineEntry {
  id: string;
  kind: 'comment' | 'audit';
  actorRole: string;
  sourceLabel: string;
  text: string;
  createdAt: string;
}

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  project_created: '初始化原生项目',
  status_changed: '更新节点状态',
  node_updated: '更新节点执行属性',
  deliverable_bound: '挂接 PLM 受控交付件',
  checklist_toggled: '更新预评审自检项',
  comment_added: '发表协作评论',
  tr_approved: '阶段评审签核通过',
  tr_rejected: '阶段评审退回整改',
  tr_reopened: '重开阶段评审',
  feishu_callback: '飞书交互卡片回写',
};

function compareTimestamps(a: string, b: string): number {
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (!Number.isNaN(ta) && !Number.isNaN(tb)) return ta - tb;
  return a.localeCompare(b);
}

export function buildNodeTimeline(
  comments: readonly IpdNodeComment[],
  auditLogs: readonly IpdNodeAuditLog[],
): NodeTimelineEntry[] {
  return [
    ...comments.map((c, idx) => ({
      id: `c-${idx}-${c.id ?? ''}`,
      kind: 'comment' as const,
      actorRole: c.authorRole,
      sourceLabel: IPD_SOURCE_CHANNEL_LABELS[c.sourceChannel] ?? '工作台',
      text: c.body,
      createdAt: c.createdAt,
    })),
    ...auditLogs.map((a, idx) => ({
      id: `a-${idx}-${a.id ?? ''}`,
      kind: 'audit' as const,
      actorRole: a.actorRole,
      sourceLabel: IPD_SOURCE_CHANNEL_LABELS[a.sourceChannel] ?? '系统核验',
      text: a.summary || AUDIT_ACTION_LABELS[a.action] || a.action,
      createdAt: a.createdAt,
    })),
  ].sort((a, b) => compareTimestamps(a.createdAt, b.createdAt));
}

export interface NodeCommentsSectionProps {
  timeline: NodeTimelineEntry[];
  commentText: string;
  isReadonly: boolean;
  isPosting: boolean;
  onChangeComment: (value: string) => void;
  onInsertMention: (chipLabel: string) => void;
  onPostComment: () => void;
}

export function NodeCommentsSection({
  timeline,
  commentText,
  isReadonly,
  isPosting,
  onChangeComment,
  onInsertMention,
  onPostComment,
}: NodeCommentsSectionProps) {
  return (
    <section style={sectionCardStyle}>
      <div style={sectionHeaderStyle}>
        <span style={sectionTitleStyle}>协作评论与不可变审计轨迹</span>
        <span style={{ fontSize: '11px', color: IPD_TOKENS.textMuted }}>按时间顺序留痕</span>
      </div>

      {!isReadonly && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginBottom: '6px' }}>
            {IPD_MENTION_CHIPS.map((chip) => (
              <button
                key={chip.label}
                type="button"
                className="cry-ipd-btn-secondary"
                data-testid={`drawer-mention-${chip.label.slice(1)}`}
                onClick={() => onInsertMention(chip.label)}
                style={{ ...compactButtonStyle, height: '22px', padding: '0 7px', fontSize: '11px', color: IPD_TOKENS.textSecondary }}
              >
                {chip.label}
              </button>
            ))}
          </div>
          <div style={{ display: 'flex', gap: '7px', marginBottom: '10px' }}>
            <input
              type="text"
              data-testid="drawer-comment-input"
              value={commentText}
              placeholder="输入评审意见或点击上方角色快捷提醒..."
              onChange={(e) => onChangeComment(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === 'Enter' &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing &&
                  !isPosting
                ) {
                  e.preventDefault();
                  onPostComment();
                }
              }}
              style={fieldControlStyle}
            />
            <button
              type="button"
              className="cry-ipd-btn-primary"
              data-testid="drawer-comment-submit"
              disabled={!commentText.trim() || isPosting}
              onClick={onPostComment}
              style={{ ...primaryButtonStyle, flexShrink: 0, opacity: !commentText.trim() || isPosting ? 0.55 : 1 }}
            >
              <Send size={12} />
              发送
            </button>
          </div>
        </>
      )}

      <div data-testid="drawer-audit-feed" style={{ display: 'flex', flexDirection: 'column', maxHeight: '180px', overflowY: 'auto' }}>
        {timeline.length === 0 ? (
          <div style={{ fontSize: '12px', color: IPD_TOKENS.textMuted }}>暂无评论与审计记录。</div>
        ) : (
          timeline.map((entry) => (
            <div
              key={entry.id}
              data-testid={`drawer-timeline-entry-${entry.kind}`}
              style={{ padding: '7px 2px', borderBottom: `1px solid ${IPD_TOKENS.border}`, fontSize: '11.5px' }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', color: IPD_TOKENS.textMuted, fontSize: '11px', marginBottom: '2px' }}>
                <span>
                  <strong style={{ color: IPD_TOKENS.textPrimary }}>{entry.actorRole}</strong> · {entry.sourceLabel}
                </span>
                <span>{formatIpdTimestamp(entry.createdAt)}</span>
              </div>
              <div style={{ color: IPD_TOKENS.textSecondary }}>{entry.text}</div>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
