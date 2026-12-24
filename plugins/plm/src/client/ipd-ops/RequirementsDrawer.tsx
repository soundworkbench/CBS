import React, { useState } from 'react';
import { Alert, Button, Input, StatusPill, Textarea } from '@soundworkbench/workbench-kit/patterns';
import { Lock, Trash2 } from 'lucide-react';
import {
  IPD_REQ_LAYERS,
  IPD_REQ_LAYER_LABELS,
  IPD_REQ_PRIORITIES,
  IPD_REQ_SOURCES,
  IPD_REQ_STATUSES,
  pendingAcceptance,
  requirementStatusLabel,
  type IpdReqLayer,
  type IpdReqPriority,
  type IpdReqSource,
  type IpdReqStatus,
  type IpdRequirementCreateInput,
  type IpdRequirementRecord,
  type IpdRequirementUpdateInput,
} from '../../shared/ipd-ops/index';
import { errorText } from '../api/feedback';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import { dismissOverlayFromButton } from '../ui/overlayStack';
import { RdSelect } from '../ui/RdSelect';
import {
  INPUT_STYLE,
  IPD_OPS_TOKENS,
  NEUTRAL_BORDER,
  PRIMARY_BTN_STYLE,
  RightDrawer,
  SECONDARY_BTN_STYLE,
  TEXTAREA_STYLE,
} from './sharedStyles';
import { canEdit, fieldOptions } from './writeback';
import type { IpdProjectOption } from './RequirementsView';

export interface RequirementsDrawerProps {
  open: boolean;
  sessionKey: number;
  editing: IpdRequirementRecord | null;
  readOnly: boolean;
  projectId?: string;
  projectOptions: IpdProjectOption[];
  allItems: IpdRequirementRecord[];
  onClose: () => void;
  onCreateRequirement: (input: IpdRequirementCreateInput) => Promise<IpdRequirementRecord>;
  onUpdateRequirement: (id: number, input: IpdRequirementUpdateInput) => Promise<IpdRequirementRecord>;
  onDeleteRequirement: (id: number, lockVersion?: number) => Promise<{ deletedId: number }>;
  onCreated: (created: IpdRequirementRecord) => void;
  onUpdated: (updated: IpdRequirementRecord) => void;
  onDeleted: (deletedId: number) => void;
}

type RequirementsDrawerFormProps = Omit<RequirementsDrawerProps, 'open' | 'sessionKey'>;

function RequirementsDrawerForm({
  editing,
  readOnly,
  projectId,
  projectOptions,
  allItems,
  onClose,
  onCreateRequirement,
  onUpdateRequirement,
  onDeleteRequirement,
  onCreated,
  onUpdated,
  onDeleted,
}: RequirementsDrawerFormProps) {
  const [formTitle, setFormTitle] = useState(editing ? editing.title : '');
  const [targetVersion, setTargetVersion] = useState(editing ? (editing.targetVersion ?? '') : '');
  const [formDesc, setFormDesc] = useState(editing ? editing.description : '');
  const [formProjectId, setFormProjectId] = useState(
    editing ? (editing.projectId ?? '') : (projectId ?? projectOptions[0]?.projectId ?? ''),
  );
  const [formParentId, setFormParentId] = useState(editing?.parentReqId ? String(editing.parentReqId) : '');
  const [formLayer, setFormLayer] = useState<IpdReqLayer>(editing ? editing.reqLayer : 'product');
  const [formSource, setFormSource] = useState<IpdReqSource>(editing ? editing.source : '内部优化');
  const [formPriority, setFormPriority] = useState<IpdReqPriority>(editing ? editing.priority : 'P1');
  const [reason, setReason] = useState('');
  const [formStatus, setFormStatus] = useState<IpdReqStatus>(editing ? editing.status : '待评审');
  const [formOwner, setFormOwner] = useState(editing ? editing.ownerName : '');
  const [busy, setBusy] = useState(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  const synced = editing?.sourceSystem === 'meegle';
  const pending = editing?.status === pendingAcceptance;
  const isDrawerReadOnly = readOnly || pending || (synced && !editing.writebackEnabled);

  const handleSave = async (acceptanceAction?: IpdRequirementUpdateInput['acceptanceAction']) => {
    if (busy || readOnly || (!acceptanceAction && (isDrawerReadOnly || !formTitle.trim()))) return;
    if (acceptanceAction === 'submit' && editing && (
      formTitle !== editing.title || formDesc !== editing.description || formPriority !== editing.priority ||
      formStatus !== editing.status || formLayer !== editing.reqLayer || formSource !== editing.source ||
      formOwner !== editing.ownerName || targetVersion !== (editing.targetVersion ?? '') ||
      formProjectId !== (editing.projectId ?? '') || formParentId !== String(editing.parentReqId ?? '')
    )) {
      setDrawerError('请先保存修改，再提交验收');
      return;
    }
    if (acceptanceAction === 'return' && !reason.trim()) {
      setDrawerError('请填写退回原因');
      return;
    }
    setBusy(true);
    setDrawerError(null);
    try {
      if (editing) {
        const updated = await onUpdateRequirement(editing.id, acceptanceAction ? {
          lockVersion: editing.lockVersion, acceptanceAction,
          ...(acceptanceAction === 'return' && { returnReason: reason.trim() }),
        } : {
          ...(canEdit(editing, 'title') && { title: formTitle.trim() }),
          ...(canEdit(editing, 'description') && { description: formDesc.trim() }),
          ...(canEdit(editing, 'priority') && { priority: formPriority }),
          ...(!synced && {
            targetVersion: targetVersion.trim(),
            projectId: formProjectId.trim() || null,
            parentReqId: formParentId ? Number(formParentId) : null,
            reqLayer: formLayer,
            source: formSource,
            status: formStatus,
            ownerName: formOwner.trim(),
          }),
          lockVersion: editing.lockVersion,
        });
        onUpdated(updated);
      } else {
        const created = await onCreateRequirement({
          title: formTitle.trim(),
          description: formDesc.trim(),
          targetVersion: targetVersion.trim(),
          projectId: formProjectId.trim() || null,
          parentReqId: formParentId ? Number(formParentId) : null,
          reqLayer: formLayer,
          source: formSource,
          priority: formPriority,
          status: formStatus,
          ownerName: formOwner.trim() || undefined,
        });
        onCreated(created);
      }
      onClose();
    } catch (err) {
      setDrawerError(errorText(err, '保存需求失败'));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (isDrawerReadOnly || synced || !editing) return;
    setBusy(true);
    setDrawerError(null);
    try {
      await onDeleteRequirement(editing.id, editing.lockVersion);
      onDeleted(editing.id);
      onClose();
    } catch (err) {
      setDrawerError(errorText(err, '删除需求失败'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={e => { e.preventDefault(); void handleSave(); }} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {synced && isDrawerReadOnly && !pending && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 10px', borderRadius: 6, border: NEUTRAL_BORDER, background: IPD_OPS_TOKENS.surfaceMuted, fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>
          <Lock size={13} aria-hidden />
          <span>该需求同步自飞书项目，字段只读。</span>
        </div>
      )}
      {drawerError && <Alert variant="destructive">{drawerError}</Alert>}
      {editing?.returnReason && <Alert>退回原因：{editing.returnReason}</Alert>}
      {pending && <StatusPill tone="warn">待提出人验收</StatusPill>}
      {pending && !readOnly && editing.canAccept && <>
        <Textarea aria-label="退回原因" placeholder="退回修改时请填写原因" maxLength={1000} rows={2}
          value={reason} disabled={busy} onChange={e => setReason(e.target.value)} />
        <div className="rd-inline-actions">
          <Button type="button" size="sm" disabled={busy} onClick={() => void handleSave('accept')}>验收通过（闭环）</Button>
          <Button type="button" size="sm" variant="outline" disabled={busy}
            onClick={() => void handleSave('return')}>退回修改</Button>
        </div>
      </>}
      <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>需求标题</span>
        <Input
          type="text"
          aria-label="需求标题"
          required
          disabled={isDrawerReadOnly || !canEdit(editing, 'title')}
          value={formTitle}
          onChange={(e) => setFormTitle(e.target.value)}
          style={{ ...INPUT_STYLE, width: '100%' }}
        />
      </label>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>需求层级</span>
          <RdSelect
            aria-label="需求层级"
            disabled={synced || isDrawerReadOnly}
            value={formLayer}
            onValueChange={(v) => setFormLayer(v as IpdReqLayer)}
            style={{ ...INPUT_STYLE, width: '100%' }}
            options={IPD_REQ_LAYERS.map((k) => ({ value: k, label: IPD_REQ_LAYER_LABELS[k] }))}
          />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>需求来源</span>
          <RdSelect
            aria-label="需求来源"
            disabled={synced || isDrawerReadOnly}
            value={formSource}
            onValueChange={(v) => setFormSource(v as IpdReqSource)}
            style={{ ...INPUT_STYLE, width: '100%' }}
            options={IPD_REQ_SOURCES.map((k) => ({ value: k, label: k }))}
          />
        </label>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>优先级</span>
          <RdSelect
            aria-label="需求优先级"
            disabled={isDrawerReadOnly || !canEdit(editing, 'priority')}
            value={formPriority}
            onValueChange={(v) => setFormPriority(v as IpdReqPriority)}
            style={{ ...INPUT_STYLE, width: '100%' }}
            options={fieldOptions(editing, 'priority', IPD_REQ_PRIORITIES, formPriority)}
          />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>状态</span>
          <RdSelect
            aria-label="需求状态"
            disabled={synced || isDrawerReadOnly}
            value={formStatus}
            onValueChange={(v) => setFormStatus(v as IpdReqStatus)}
            style={{ ...INPUT_STYLE, width: '100%' }}
            options={IPD_REQ_STATUSES.filter(k => k === editing?.status || (k !== pendingAcceptance && k !== '已发布'))
              .map(k => ({ value: k, label: requirementStatusLabel(k) }))}
          />
        </label>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>关联项目</span>
          <RdSelect
            aria-label="需求关联项目"
            disabled={synced || isDrawerReadOnly || Boolean(projectId)}
            value={formProjectId}
            onValueChange={setFormProjectId}
            style={{ ...INPUT_STYLE, width: '100%' }}
            options={[
              { value: '', label: '未关联项目' },
              ...projectOptions.map((p) => ({ value: p.projectId, label: formatProjectDisplayName(p.projectId, p.projectName) })),
            ]}
          />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>负责人角色</span>
          <Input
            type="text"
            aria-label="需求负责人"
            disabled={synced || isDrawerReadOnly}
            value={formOwner}
            onChange={(e) => setFormOwner(e.target.value)}
            style={{ ...INPUT_STYLE, width: '100%' }}
          />
        </label>
      </div>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>上级父需求（可选）</span>
        <RdSelect
          aria-label="上级父需求"
          disabled={synced || isDrawerReadOnly}
          value={formParentId}
          onValueChange={setFormParentId}
          style={{ ...INPUT_STYLE, width: '100%' }}
          options={[
            { value: '', label: '无（顶层需求）' },
            ...allItems
              .filter((r) => r.id !== editing?.id)
              .map((r) => ({ value: String(r.id), label: `${r.reqCode} · ${r.title}` })),
          ]}
        />
      </label>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>目标版本</span>
        <Input aria-label="需求目标版本" value={targetVersion} maxLength={120} disabled={synced || isDrawerReadOnly}
          onChange={e => setTargetVersion(e.target.value)} style={{ ...INPUT_STYLE, width: '100%' }} />
      </label>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>需求描述</span>
        <Textarea
          rows={4}
          aria-label="需求描述"
          disabled={isDrawerReadOnly || !canEdit(editing, 'description')}
          value={formDesc}
          onChange={(e) => setFormDesc(e.target.value)}
          style={TEXTAREA_STYLE}
        />
      </label>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 4 }}>
        <div>
          {editing && !synced && !isDrawerReadOnly && (
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void handleDelete()}>
              <Trash2 size={14} aria-hidden /> 删除
            </Button>
          )}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" style={SECONDARY_BTN_STYLE} onClick={dismissOverlayFromButton}>关闭</button>
          {!readOnly && editing && ['开发中', '已验证'].includes(editing.status) && (
            <Button type="button" size="sm" variant="outline" disabled={busy}
              onClick={() => void handleSave('submit')}>提交验收</Button>
          )}
          {!isDrawerReadOnly && (
            <button type="submit" disabled={busy} style={PRIMARY_BTN_STYLE}>
              {busy ? '保存中…' : editing ? '保存修改' : '确认创建'}
            </button>
          )}
        </div>
      </div>
      {editing ? (
        <div
          data-drawer-sync-meta="requirement"
          style={{
            marginTop: 8,
            padding: '8px 10px',
            borderTop: NEUTRAL_BORDER,
            fontSize: 11.5,
            color: IPD_OPS_TOKENS.textSecondary,
            display: 'flex',
            flexWrap: 'wrap',
            gap: '4px 12px',
          }}
        >
          <span>需求编号：{editing.reqCode}</span>
          <span>同步来源：{synced ? (editing.writebackEnabled ? '飞书同步' : '飞书只读') : '本地创建'}</span>
        </div>
      ) : null}
    </form>
  );
}

export function RequirementsDrawer({
  open,
  sessionKey,
  editing,
  ...rest
}: RequirementsDrawerProps) {
  return (
    <RightDrawer
      open={open}
      title={editing ? `${editing.reqCode} · 需求详情` : '新建需求'}
      subtitle={editing ? `${IPD_REQ_LAYER_LABELS[editing.reqLayer]} · v${editing.lockVersion}` : '录入客户、产品或系统分层需求'}
      drawerKey="requirement-drawer"
      onClose={rest.onClose}
    >
      <RequirementsDrawerForm key={sessionKey} editing={editing} {...rest} />
    </RightDrawer>
  );
}
