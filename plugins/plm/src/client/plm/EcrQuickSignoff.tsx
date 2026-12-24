import React, { useMemo, useState } from 'react';
import { Button, Textarea } from '@soundworkbench/workbench-kit/patterns';
import { SignoffChecklist, type SignoffChecklistItem, type SignoffStatus } from '@soundworkbench/workbench-kit';
import { ECR_PROXY_SIGNOFF_ROLES, WORKBENCH_WRITE_ALLOWED_ROLES } from '../../shared/access-control/roles';
import { useWorkbenchCapabilities, useWorkbenchRoleAccess } from '../access-control/AccessControlContext';
import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';
import { CARD_BOX_STYLE } from './ecrPresentation';
import type { PlmEcrDetailProps } from './PlmEcrDetail';

// The server adds this hint to the list when it can check the company directory.
type SignoffScope = NonNullable<PlmEcrDetailProps['ecr']['signoffScope']> & { directoryLinked?: boolean };

type Props = Required<Pick<PlmEcrDetailProps, 'ecr' | 'signingNode' | 'onSignoffNode'>>;

function toSignoffStatus(status: 'pending' | 'approved' | 'rejected'): SignoffStatus {
  if (status === 'approved') return 'passed';
  if (status === 'rejected') return 'rejected';
  return 'pending';
}

export function EcrQuickSignoff({ ecr, signingNode, onSignoffNode }: Props) {
  const { userId } = useWorkbenchCapabilities();
  const canWrite = useWorkbenchRoleAccess(WORKBENCH_WRITE_ALLOWED_ROLES);
  const canProxy = useWorkbenchRoleAccess(ECR_PROXY_SIGNOFF_ROLES);
  const [proxy, setProxy] = useState(false);
  const [reason, setReason] = useState('');
  const [selection, setSelection] = useState('');
  const [comment, setComment] = useState('');
  const [error, setError] = useState('');
  const scope: SignoffScope | undefined = ecr.signoffScope;
  const eligible = Boolean(userId && canWrite && (!scope || scope.userId === userId) &&
    userId !== ecr.applicantUserId && userId !== ecr.submittedByUserId);
  const pending = (ecr.reviewNodes ?? []).filter(node => eligible && node.status === 'pending' &&
    node.assigneeName?.trim() && !node.assigneeName.trim().startsWith('待指派'));
  const mine = pending.filter(node => scope
    ? scope.nodeIds.includes(node.nodeId)
    : String(node.assigneeUserId ?? '').trim() === userId);
  const others = canProxy ? pending.filter(node => !mine.includes(node)) : [];
  const isProxy = proxy && others.length > 0;
  const options = isProxy ? others : mine;
  const selected = options.find(node => node.nodeId === selection) ?? options[0];
  const disabled = signingNode || !selected || (isProxy && !reason.trim());

  const checklistItems = useMemo<SignoffChecklistItem[]>(() => {
    const visibleNodes = isProxy
      ? others
      : (ecr.reviewNodes ?? []).filter(node =>
          mine.includes(node) || (
            eligible && node.status !== 'pending' && (scope
              ? scope.nodeIds.includes(node.nodeId)
              : String(node.assigneeUserId ?? '').trim() === userId)
          ),
        );
    return visibleNodes.map(node => ({
      id: node.nodeId,
      label: node.roleLabel,
      requirement: node.lockedReason || undefined,
      status: toSignoffStatus(node.status),
      owner: node.assigneeName || undefined,
      signedAt: node.signedAt ? node.signedAt.replace('T', ' ').slice(0, 19) : undefined,
      note: node.comment || undefined,
    }));
  }, [ecr.reviewNodes, eligible, isProxy, mine, others, scope, userId]);

  function emptyReason() {
    const waiting = (ecr.reviewNodes ?? []).filter(node => node.status === 'pending');
    if (!waiting.length) return '当前无待签节点';
    if (!canWrite) return '当前角色缺少工程变更签批权限，请联系管理员开通';
    if (userId && (userId === ecr.applicantUserId || userId === ecr.submittedByUserId)) {
      return '本人为申请人或提交人，不可自行签批';
    }
    // An account link only matters for nodes assigned through the directory.
    if (userId && scope?.userId === userId && scope.directoryLinked === false &&
        waiting.some(node => node.assigneeMemberKey && !String(node.assigneeUserId ?? '').trim())) {
      return '当前账号尚未关联企业通讯录在职成员，请联系管理员核对';
    }
    return '当前没有分配给本人的可签节点';
  }

  function reset() {
    setSelection('');
    setReason('');
    setComment('');
    setError('');
  }

  async function sign(decision: 'approved' | 'rejected') {
    if (disabled || !selected) return;
    setError('');
    try {
      const note = comment.trim() || undefined;
      if (isProxy) {
        await onSignoffNode(ecr, selected.nodeId, decision, note, { isProxySignoff: true, proxyReason: reason.trim() });
      } else {
        await onSignoffNode(ecr, selected.nodeId, decision, note);
      }
      reset();
      setProxy(false);
    } catch (err) {
      setError(errorText(err, '电子签批失败'));
    }
  }

  return (
    <div style={CARD_BOX_STYLE} className="flex flex-col gap-3" data-plm-ecr-quick-signoff="true">
      <strong>待签节点快捷电子签批</strong>
      {others.length > 0 && (
        <label className="inline-flex items-center gap-2">
          <input type="checkbox" checked={isProxy} disabled={signingNode}
            onChange={event => { reset(); setProxy(event.target.checked); }} />
          授权代签
        </label>
      )}
      {error && <div className="cs-alert cs-alert--danger" role="alert">{error}</div>}
      {checklistItems.length > 0 && (
        <SignoffChecklist
          title={isProxy ? '代签会签清单' : '本人会签清单'}
          items={checklistItems}
          readOnly
        />
      )}
      {!selected ? (
        <span style={{ color: 'var(--sw-muted-text)' }}>{emptyReason()}</span>
      ) : (
        <>
          <div className="plm-field">
            <label htmlFor="plmEcrSignoffNode">选择待签会签节点</label>
            <RdSelect id="plmEcrSignoffNode" className="cs-select" style={{ width: '100%' }}
              disabled={signingNode} value={selected.nodeId}
              onValueChange={id => { reset(); setSelection(id); }}
              options={options.map(n => ({ value: n.nodeId, label: n.roleLabel + ' · ' + n.assigneeName }))} />
          </div>
          {isProxy && (
            <div className="plm-field">
              <label htmlFor="plmEcrProxyReason">代签原因（必填）</label>
              <Textarea id="plmEcrProxyReason" required maxLength={500} rows={2} disabled={signingNode}
                value={reason} onChange={event => setReason(event.target.value)} />
            </div>
          )}
          <div className="plm-field">
            <label htmlFor="plmEcrSignoffComment">会签意见</label>
            <Textarea id="plmEcrSignoffComment" className="plm-textarea" rows={2} maxLength={1000}
              placeholder="输入质量复核、认证评估或工程确认意见…" disabled={signingNode}
              value={comment} onChange={event => setComment(event.target.value)} />
          </div>
          <div className="flex gap-2">
            <Button disabled={disabled} data-plm-signoff-approve="true" onClick={() => void sign('approved')}>
              {signingNode ? '签批中…' : '同意变更'}
            </Button>
            <Button variant="outline" disabled={disabled} data-plm-signoff-reject="true" onClick={() => void sign('rejected')}>
              不予变更
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
