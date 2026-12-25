import { DetailDrawer } from '@soundworkbench/workbench-kit';
import { Textarea } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import React, { useEffect, useLayoutEffect, useState } from 'react';
import {
  DELEGATION_SCOPES,
  DELEGATION_SCOPE_LABELS,
  type DelegationScope,
  type UpsertDelegationInput,
  type WorkboxDelegationRecord,
} from '../../shared/workbox/index.js';
import {
  WB_BORDER,
  WB_INPUT_STYLE,
  WB_PRIMARY_BTN_STYLE,
  WB_SECONDARY_BTN_STYLE,
  WB_TEXTAREA_STYLE,
  WB_TOKENS,
} from './workboxStyles.js';

export interface DelegationDrawerProps {
  open: boolean;
  currentUserId?: string;
  initialRecord?: WorkboxDelegationRecord | null;
  submitting?: boolean;
  errorMessage?: string | null;
  onClose: () => void;
  onSubmit: (payload: UpsertDelegationInput) => Promise<void> | void;
}

function toDateTimeLocalValue(iso: string | undefined, fallbackOffsetHours = 0): string {
  const date = iso ? new Date(iso) : new Date(Date.now() + fallbackOffsetHours * 3_600_000);
  if (!Number.isFinite(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function DelegationDrawer({
  open,
  currentUserId,
  initialRecord,
  submitting = false,
  errorMessage = null,
  onClose,
  onSubmit,
}: DelegationDrawerProps) {
  const [delegateUserId, setDelegateUserId] = useState('');
  const [delegateName, setDelegateName] = useState('');
  const [scope, setScope] = useState<DelegationScope>('all');
  const [validFrom, setValidFrom] = useState('');
  const [validTo, setValidTo] = useState('');
  const [reason, setReason] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);

  useEffect(() => {
    if (!open) return;
    setLocalError(null);
    if (initialRecord) {
      setDelegateUserId(initialRecord.delegate_user_id);
      setDelegateName(initialRecord.delegate_name);
      setScope(initialRecord.scope);
      setValidFrom(toDateTimeLocalValue(initialRecord.valid_from));
      setValidTo(toDateTimeLocalValue(initialRecord.valid_to));
      setReason(initialRecord.reason);
    } else {
      setDelegateUserId('');
      setDelegateName('');
      setScope('all');
      setValidFrom(toDateTimeLocalValue(undefined, 0));
      setValidTo(toDateTimeLocalValue(undefined, 72));
      setReason('');
    }
  }, [open, initialRecord]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    const trimmedId = delegateUserId.trim();
    const trimmedName = delegateName.trim();
    if (!/^[1-9]\d{0,17}$/.test(trimmedId)) {
      setLocalError('代理人用户 ID 必须为正整数');
      return;
    }
    if (currentUserId && trimmedId === currentUserId) {
      setLocalError('不允许将审批权限代理给自己');
      return;
    }
    if (!trimmedName) {
      setLocalError('请填写代理人角色或称谓');
      return;
    }
    const fromDate = new Date(validFrom);
    const toDate = new Date(validTo);
    if (!Number.isFinite(fromDate.getTime()) || !Number.isFinite(toDate.getTime())) {
      setLocalError('请填写有效的代理生效起止时间');
      return;
    }
    if (toDate.getTime() <= fromDate.getTime()) {
      setLocalError('生效截止时间必须晚于开始时间');
      return;
    }

    const payload: UpsertDelegationInput = {
      ...(initialRecord
        ? { id: initialRecord.id, expected_lock_version: initialRecord.lock_version }
        : {}),
      delegate_user_id: trimmedId,
      delegate_name: trimmedName,
      scope,
      valid_from: fromDate.toISOString(),
      valid_to: toDate.toISOString(),
      reason: reason.trim(),
    };

    await onSubmit(payload);
  };

  const displayError = localError || errorMessage;

  return (
    <DetailDrawer
      open={open}
      onOpenChange={(next) => {
        if (!next && !submitting) onClose();
      }}
      recordKey={initialRecord ? `delegation:${initialRecord.id}` : 'delegation:new'}
      title={initialRecord ? '编辑出差代理转签' : '新建出差代理转签'}
      description="有效期内指定范围的评审与会签事项将同步路由至代理人工作台"
      closeLabel="关闭抽屉"
      size="sm"
      busy={submitting}
    >
      <form
        data-testid="workbox-delegation-drawer"
        onSubmit={handleSubmit}
        style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          gap: 16,
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {displayError ? (
            <div
              role="alert"
              data-testid="delegation-drawer-error"
              style={{
                padding: '10px 12px',
                border: WB_BORDER,
                borderRadius: 7,
                background: WB_TOKENS.surfaceSubtle,
                color: WB_TOKENS.danger,
                fontSize: 12,
              }}
            >
              {displayError}
            </div>
          ) : null}

          <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
            <span style={{ fontWeight: 500, color: WB_TOKENS.textPrimary }}>
              代理人用户 ID *
            </span>
            <input
              type="text"
              data-testid="delegation-delegate-id"
              value={delegateUserId}
              onChange={(e) => setDelegateUserId(e.target.value)}
              placeholder="例如：1002"
              style={WB_INPUT_STYLE}
            />
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
            <span style={{ fontWeight: 500, color: WB_TOKENS.textPrimary }}>
              代理人角色/称谓 *
            </span>
            <input
              type="text"
              data-testid="delegation-delegate-name"
              value={delegateName}
              onChange={(e) => setDelegateName(e.target.value)}
              placeholder="例如：硬件负责人 / PDT经理"
              style={WB_INPUT_STYLE}
            />
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
            <span style={{ fontWeight: 500, color: WB_TOKENS.textPrimary }}>代理审批范围 *</span>
            <RdSelect
              data-testid="delegation-scope"
              value={scope}
              onValueChange={(nextValue) => setScope(nextValue as DelegationScope)}
              style={WB_INPUT_STYLE}
              options={DELEGATION_SCOPES.map((sc) => ({ value: sc, label: DELEGATION_SCOPE_LABELS[sc] }))}
            />
          </label>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
              <span style={{ fontWeight: 500, color: WB_TOKENS.textPrimary }}>生效开始时间 *</span>
              <input
                type="datetime-local"
                data-testid="delegation-valid-from"
                value={validFrom}
                onChange={(e) => setValidFrom(e.target.value)}
                style={WB_INPUT_STYLE}
              />
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
              <span style={{ fontWeight: 500, color: WB_TOKENS.textPrimary }}>生效截止时间 *</span>
              <input
                type="datetime-local"
                data-testid="delegation-valid-to"
                value={validTo}
                onChange={(e) => setValidTo(e.target.value)}
                style={WB_INPUT_STYLE}
              />
            </label>
          </div>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
            <span style={{ fontWeight: 500, color: WB_TOKENS.textPrimary }}>出差/委托事由</span>
            <Textarea
              rows={3}
              data-testid="delegation-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="例如：客户现场驻场联调，期间委托代为评审与会签"
              style={WB_TEXTAREA_STYLE}
            />
          </label>
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            gap: 10,
            paddingTop: 14,
            borderTop: WB_BORDER,
          }}
        >
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            style={WB_SECONDARY_BTN_STYLE}
          >
            取消
          </button>
          <button
            type="submit"
            data-testid="delegation-submit-btn"
            disabled={submitting}
            style={{
              ...WB_PRIMARY_BTN_STYLE,
              opacity: submitting ? 0.65 : 1,
            }}
          >
            {submitting ? '提交中...' : initialRecord ? '保存变更' : '确认启用代理'}
          </button>
        </div>
      </form>
    </DetailDrawer>
  );
}
