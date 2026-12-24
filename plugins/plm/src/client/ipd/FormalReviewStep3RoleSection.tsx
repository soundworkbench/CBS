import React, { useState } from 'react';
import { Button, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { Send, Users, X } from 'lucide-react';
import { ReviewerConflictNotice } from './FormalReviewStep4RoleSection';
import type {
  FormalReviewNotificationsReceipt,
  IpdEmployeeDirectoryItem,
  IpdEmployeeDirectoryResponse,
  IpdReviewerConflictDisclosure,
  IpdRoleReviewerRef,
} from './ipdClientTypes.js';
import { cardSurfaceStyle, IPD_TOKENS, subtleCardStyle } from './ipdStyles.js';
import { ProjectManagerCombobox } from './ProjectManagerCombobox.js';

export interface Step3RoleRowDraft {
  roleKey: string;
  roleName: string;
  reviewers: IpdRoleReviewerRef[];
}

export interface FormalReviewStep3RoleSectionProps {
  roleRows: ReadonlyArray<Step3RoleRowDraft>;
  selectableReviewers: ReadonlyArray<IpdEmployeeDirectoryItem>;
  onSearchReviewers?: (query: string, signal?: AbortSignal) => Promise<IpdEmployeeDirectoryResponse | null>;
  uniqueReviewerCount: number;
  canSubmit: boolean;
  disabled: boolean;
  starting: boolean;
  lastReceipt: FormalReviewNotificationsReceipt | null;
  conflictDisclosures?: ReadonlyArray<IpdReviewerConflictDisclosure>;
  onAddReviewer: (roleKey: string, item: IpdEmployeeDirectoryItem) => void;
  onRemoveReviewer: (roleKey: string, reviewer: IpdRoleReviewerRef) => void;
  onStart: () => void;
  onPrev: () => void;
  onGoSignoff: () => void;
}

function reviewerKey(r: IpdRoleReviewerRef): string {
  if (r.userId) return `u:${r.userId}`;
  if (r.memberId) return `m:${r.memberId}`;
  return `n:${r.displayName}`;
}

export function FormalReviewStep3RoleSection({
  roleRows,
  selectableReviewers,
  onSearchReviewers,
  uniqueReviewerCount,
  canSubmit,
  disabled,
  starting,
  lastReceipt,
  conflictDisclosures,
  onAddReviewer,
  onRemoveReviewer,
  onStart,
  onPrev,
  onGoSignoff,
}: FormalReviewStep3RoleSectionProps) {
  const [pickerValues, setPickerValues] = useState<Record<string, string>>({});
  const [editingRoleKey, setEditingRoleKey] = useState<string | null>(null);

  return (
    <div data-testid="formal-review-step-start" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <div style={{ ...subtleCardStyle, padding: '8px 12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 600 }}>
          <Users size={13} aria-hidden="true" />
          预设评审角色与评委（自动带出项目团队，支持现场微调）
        </span>
        <span data-testid="formal-review-notify-count" style={{ fontSize: '12px', fontWeight: 600, color: IPD_TOKENS.brand }}>
          共 {roleRows.length} 个评审角色 · 已绑定 {uniqueReviewerCount} 位评委
        </span>
      </div>

      {roleRows.length === 0 ? (
        <div style={{ fontSize: '12px', color: IPD_TOKENS.textMuted }}>
          当前节点尚未配置预设评审角色，请在管理配置页维护评审角色策略。
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          {roleRows.map((row) => {
            const isEditing = editingRoleKey === row.roleKey;
            return (
              <div
                key={row.roleKey}
                data-testid={`step3-role-row-${row.roleKey}`}
                style={{
                  ...cardSurfaceStyle,
                  padding: '8px 10px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', flex: 1, minWidth: '180px' }}>
                    <span style={{ fontSize: '12.5px', fontWeight: 600, color: IPD_TOKENS.textPrimary, minWidth: '84px' }}>
                      {row.roleName}
                    </span>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
                      {row.reviewers.length === 0 ? (
                        <StatusPill tone="warn">未指定评审人</StatusPill>
                      ) : (
                        row.reviewers.map((rev) => (
                          <span
                            key={reviewerKey(rev)}
                            data-testid={`step3-role-reviewer-${row.roleKey}-${rev.userId ?? rev.displayName}`}
                            style={{
                              ...subtleCardStyle,
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              padding: '2px 7px',
                              fontSize: '12px',
                            }}
                          >
                            <span>{rev.displayName || rev.userId}</span>
                            {!disabled && (
                              <button
                                type="button"
                                aria-label={`移除${row.roleName}评审人${rev.displayName || rev.userId}`}
                                data-testid={`step3-role-remove-${row.roleKey}-${rev.userId ?? rev.displayName}`}
                                onClick={() => onRemoveReviewer(row.roleKey, rev)}
                                style={{
                                  border: 'none',
                                  background: 'transparent',
                                  padding: 0,
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  color: IPD_TOKENS.textMuted,
                                }}
                              >
                                <X size={12} aria-hidden="true" />
                              </button>
                            )}
                          </span>
                        ))
                      )}

                      {!disabled && (
                        <Button
                          size="sm"
                          variant="ghost"
                          data-testid={`step3-role-adjust-${row.roleKey}`}
                          onClick={() => setEditingRoleKey(isEditing ? null : row.roleKey)}
                        >
                          {isEditing ? '收起' : '+ 微调'}
                        </Button>
                      )}
                    </div>
                  </div>
                </div>

                {isEditing && !disabled && (
                  <div style={{ maxWidth: '300px' }}>
                    <ProjectManagerCombobox
                      value={pickerValues[row.roleKey] ?? ''}
                      onChange={(v) => setPickerValues((prev) => ({ ...prev, [row.roleKey]: v }))}
                      onSelectItem={(item) => {
                        onAddReviewer(row.roleKey, item);
                        setPickerValues((prev) => ({ ...prev, [row.roleKey]: '' }));
                      }}
                      onSearch={onSearchReviewers}
                      preloadedItems={selectableReviewers}
                      placeholder={`搜索添加${row.roleName}评委…`}
                      emptyText={`未找到匹配的${row.roleName}`}
                      aria-label={`添加${row.roleName}评委`}
                      data-testid={`step3-role-picker-${row.roleKey}`}
                      style={{ height: '26px', fontSize: '12px' }}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <ReviewerConflictNotice items={conflictDisclosures} />

      {lastReceipt && (
        <div role="status" data-testid="step3-notify-receipt" style={{ ...subtleCardStyle, padding: '9px 12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '12px', color: IPD_TOKENS.textPrimary }}>
            飞书通知回执：已发送 {lastReceipt.sent} · 排队 {lastReceipt.queued} · 失败 {lastReceipt.failed}
            {lastReceipt.suppressed > 0 ? ` · 抑制 ${lastReceipt.suppressed}` : ''}
          </span>
          <Button size="sm" variant="outline" data-testid="step3-goto-signoff" onClick={onGoSignoff}>
            进入第 4 步会签
          </Button>
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
        <Button size="sm" variant="outline" onClick={onPrev}>
          上一步：实时预审
        </Button>
        <Button
          size="sm"
          variant="default"
          disabled={starting || disabled || !canSubmit}
          data-testid="step3-start-review"
          onClick={onStart}
        >
          <Send size={12} aria-hidden="true" />
          {starting ? '发起中…' : '发起正式评审'}
        </Button>
      </div>
    </div>
  );
}
