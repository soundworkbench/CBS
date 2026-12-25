import React, { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Input,
  Select,
  StatusPill,
} from '@soundworkbench/workbench-kit/patterns';
import { Users } from 'lucide-react';
import { COLLABORATION_LEVELS, type CollaborationLevel } from '../../../shared/account-domain';
import { isAuthError } from '../../api';
import {
  describeGovernanceError,
  removeAccountCollaborator,
  setAccountCollaborator,
  type MaskedCollaborator,
} from './api';

const LEVEL_LABELS: Record<CollaborationLevel, string> = {
  readonly: '只读查看',
  collaborate: '协作跟进',
};

const LEVEL_OPTIONS = COLLABORATION_LEVELS.map(level => ({
  value: level,
  label: LEVEL_LABELS[level],
}));

export interface CollaboratorTeamPanelProps {
  accountId: string;
  collaborators: readonly MaskedCollaborator[];
  readOnly: boolean;
  canManageCollaborators: boolean;
  onMutated(): void;
  onRevoked?(): void;
}

export function CollaboratorTeamPanel({
  accountId,
  collaborators,
  readOnly,
  canManageCollaborators,
  onMutated,
  onRevoked,
}: CollaboratorTeamPanelProps) {
  const [memberUserId, setMemberUserId] = useState('');
  const [memberLevel, setMemberLevel] = useState<CollaborationLevel>('readonly');
  const [busy, setBusy] = useState(false);
  const [revoked, setRevoked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setMemberUserId('');
    setMemberLevel('readonly');
    setRevoked(false);
    setError(null);
    setNotice(null);
  }, [accountId]);

  useEffect(() => {
    if (readOnly) {
      setMemberUserId('');
      setError(null);
    }
  }, [readOnly]);

  const editable = !readOnly && !revoked && canManageCollaborators;

  function handleMutationError(err: unknown, fallback: string) {
    setError(describeGovernanceError(err, fallback));
    if (isAuthError(err)) {
      setRevoked(true);
      setMemberUserId('');
      onRevoked?.();
    }
  }

  async function handleGrant() {
    if (!editable || busy) return;
    const trimmed = memberUserId.trim();
    if (!trimmed) {
      setError('请输入协作成员编号');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await setAccountCollaborator({
        accountId,
        userId: trimmed,
        accessLevel: memberLevel,
      });
      setMemberUserId('');
      setNotice('已保存单客户协作授权并记录不可变审计。');
      onMutated();
    } catch (err) {
      handleMutationError(err, '更新协作团队失败');
    } finally {
      setBusy(false);
    }
  }

  async function handleChangeLevel(userId: string, accessLevel: CollaborationLevel) {
    if (!editable || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await setAccountCollaborator({ accountId, userId, accessLevel });
      setNotice('已调整成员协作级别并记录审计。');
      onMutated();
    } catch (err) {
      handleMutationError(err, '调整协作级别失败');
    } finally {
      setBusy(false);
    }
  }

  async function handleRemove(userId: string) {
    if (!editable || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await removeAccountCollaborator({ accountId, userId });
      setNotice('已移除协作成员，其旧会话访问权限将立即失效。');
      onMutated();
    } catch (err) {
      handleMutationError(err, '移除协作成员失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      data-slot="collaborator-team-panel"
      aria-label="协作团队"
      style={{
        border: '1px solid var(--sw-border, var(--border))',
        borderRadius: '8px',
        background: 'var(--sw-surface, var(--card))',
        padding: '12px',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
          fontSize: '13px',
          fontWeight: 500,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <Users size={14} aria-hidden="true" />
          <span>协作团队</span>
          <span
            style={{
              color: 'var(--sw-muted-text, var(--muted-foreground))',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {collaborators.length}
          </span>
        </div>
        {!editable && (
          <StatusPill tone="neutral">只读视图</StatusPill>
        )}
      </div>

      {error && <Alert variant="destructive" role="alert">{error}</Alert>}
      {notice && <Alert role="status">{notice}</Alert>}

      {revoked ? (
        <div style={{ fontSize: '13px', color: 'var(--sw-muted-text, var(--muted-foreground))' }}>
          授权状态已变更，页面已清除失权内容。
        </div>
      ) : collaborators.length > 0 ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }} data-slot="collaborator-team-list">
          {collaborators.map((member, index) => (
            <div
              key={member.userId ?? `${member.userName}-${index}`}
              data-slot="collaborator-team-row"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '8px',
                paddingBlock: '6px',
                borderBottom: '1px solid var(--sw-border, var(--border))',
                fontSize: '13px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                <span>{member.userName}</span>
                <StatusPill tone={member.accessLevel === 'collaborate' ? 'info' : 'neutral'}>
                  {LEVEL_LABELS[member.accessLevel]}
                </StatusPill>
              </div>
              {editable && member.userId && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Select
                    label={`调整 ${member.userName} 权限`}
                    value={member.accessLevel}
                    onValueChange={val => void handleChangeLevel(member.userId!, val as CollaborationLevel)}
                    options={LEVEL_OPTIONS}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => void handleRemove(member.userId!)}
                  >
                    移除成员
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div style={{ fontSize: '13px', color: 'var(--sw-muted-text, var(--muted-foreground))' }}>
          暂无协作团队成员
        </div>
      )}

      {editable && (
        <div
          data-slot="collaborator-team-form"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'flex-end',
            gap: '8px',
            paddingTop: '4px',
          }}
        >
          <div style={{ flex: '1 1 120px', minWidth: '120px' }}>
            <label
              htmlFor={`gov-collab-user-${accountId}`}
              style={{ display: 'block', fontSize: '13px', marginBottom: '4px' }}
            >
              新增协作成员编号
            </label>
            <Input
              id={`gov-collab-user-${accountId}`}
              placeholder="输入成员编号"
              value={memberUserId}
              disabled={busy}
              onChange={event => setMemberUserId(event.target.value)}
            />
          </div>
          <div style={{ flex: '0 1 140px' }}>
            <Select
              label="授予协作级别"
              value={memberLevel}
              onValueChange={val => setMemberLevel(val as CollaborationLevel)}
              options={LEVEL_OPTIONS}
            />
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => void handleGrant()}
          >
            {busy ? '提交中…' : '添加协作成员'}
          </Button>
        </div>
      )}
    </section>
  );
}
