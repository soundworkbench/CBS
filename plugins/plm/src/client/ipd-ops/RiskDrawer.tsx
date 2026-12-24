import React from 'react';
import { Alert, Textarea } from '@soundworkbench/workbench-kit/patterns';
import { FormField, FormSection } from '@soundworkbench/workbench-kit';
import { axisLabels } from './RiskMatrix';
import { Lock } from 'lucide-react';
import {
  IPD_RISK_LEVELS,
  IPD_RISK_LEVEL_LABELS,
  IPD_RISK_STATUSES,
  IPD_RISK_STATUS_LABELS,
  type IpdDeriveResult,
  type IpdRiskLevel,
  type IpdRiskRecord,
  type IpdRiskStatus,
  type IpdWorkItemLinksResponse,
} from '../../shared/ipd-ops/index';
import type { useDictionary } from '../admin-config/runtime';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import { dismissOverlayFromButton } from '../ui/overlayStack';
import { RdSelect } from '../ui/RdSelect';
import type { IpdProjectOption } from './RequirementsView';
import { ResponsiblePersonPicker, type Person } from './ResponsiblePersonPicker';
import { WorkItemLinksSection } from './WorkItemLinksSection';
import { handleWorkItemLinkClick, safeInternalReturnPath } from './workItemNavigation';
import {
  DeleteRecordButton,
  INPUT_STYLE,
  IPD_OPS_TOKENS,
  NEUTRAL_BORDER,
  PRIMARY_BTN_STYLE,
  RightDrawer,
  SECONDARY_BTN_STYLE,
  TEXTAREA_STYLE,
} from './sharedStyles';

const axisOptions = [
  { value: '', label: '未评估' },
  ...IPD_RISK_LEVELS.map(value => ({ value, label: axisLabels[value] })),
];

export interface RiskDrawerProps {
  open: boolean;
  editing: IpdRiskRecord | null;
  projectId?: string;
  projectOptions: IpdProjectOption[];
  readOnly: boolean;
  isDrawerReadOnly: boolean;
  synced: boolean;
  canMove: boolean;
  moved: boolean;
  busy: boolean;
  taskAction: React.ReactNode;
  probability: IpdRiskLevel | null;
  impact: IpdRiskLevel | null;
  onProbabilityChange: (value: IpdRiskLevel | null) => void;
  onImpactChange: (value: IpdRiskLevel | null) => void;
  drawerError: string | null;
  types: ReturnType<typeof useDictionary>;
  riskType: string;
  formTitle: string;
  formLevel: IpdRiskLevel;
  formStatus: IpdRiskStatus;
  formProjectId: string;
  formDueDate: string;
  formOwner: Person | null;
  formMitigation: string;
  formDesc: string;
  onRiskTypeChange: (v: string) => void;
  onTitleChange: (v: string) => void;
  onLevelChange: (v: IpdRiskLevel) => void;
  onStatusChange: (v: IpdRiskStatus) => void;
  onProjectIdChange: (v: string) => void;
  onDueDateChange: (v: string) => void;
  onOwnerChange: (v: Person | null) => void;
  onMitigationChange: (v: string) => void;
  onDescChange: (v: string) => void;
  onSave: (e: React.FormEvent) => void;
  onDelete: () => void;
  onClose: () => void;
  fromPath?: string;
  onNavigatePath?: (path: string) => void;
  onDerived?: (result: IpdDeriveResult) => void;
  onLinksLoaded?: (res: IpdWorkItemLinksResponse) => void;
}

export function RiskDrawer({
  open,
  editing,
  projectId,
  projectOptions,
  readOnly,
  isDrawerReadOnly,
  synced,
  canMove,
  moved,
  busy,
  taskAction,
  probability,
  impact,
  onProbabilityChange,
  onImpactChange,
  drawerError,
  types,
  riskType,
  formTitle,
  formLevel,
  formStatus,
  formProjectId,
  formDueDate,
  formOwner,
  formMitigation,
  formDesc,
  onRiskTypeChange,
  onTitleChange,
  onLevelChange,
  onStatusChange,
  onProjectIdChange,
  onDueDateChange,
  onOwnerChange,
  onMitigationChange,
  onDescChange,
  onSave,
  onDelete,
  onClose,
  fromPath,
  onNavigatePath,
  onDerived,
  onLinksLoaded,
}: RiskDrawerProps) {
  const safeReturn = safeInternalReturnPath(fromPath);
  const projectName = editing?.projectId
    ? projectOptions.find((p) => p.projectId === editing.projectId)?.projectName
    : undefined;
  return (
    <RightDrawer
      open={open}
      title={editing ? `${editing.riskCode} · 风险详情` : '登记风险'}
      subtitle={editing ? `${IPD_RISK_LEVEL_LABELS[editing.riskLevel]} · v${editing.lockVersion}` : '登记项目技术、供应链或交付风险及缓解计划'}
      drawerKey="risk-drawer"
      onClose={onClose}
    >
      {safeReturn ? (
        <div style={{ marginBottom: 8 }}>
          <a
            href={safeReturn}
            data-action="return-source-item"
            onClick={(e) => handleWorkItemLinkClick(e, safeReturn, onNavigatePath)}
            style={{ fontSize: 12.5, color: IPD_OPS_TOKENS.brand, textDecoration: 'none' }}
          >
            ← 返回来源单据
          </a>
        </div>
      ) : null}
      <form onSubmit={onSave} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {synced && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 10px', borderRadius: 6, border: NEUTRAL_BORDER, background: IPD_OPS_TOKENS.surfaceMuted, fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>
            {readOnly && !canMove && <><Lock size={13} aria-hidden />只读</>}
            <span>{editing?.localEditedFields?.length ? '本地已修改（防同步覆盖）' : '飞书同步 · 修改仅保存在本地'}</span>
          </div>
        )}
        {drawerError && <Alert variant="destructive">{drawerError}</Alert>}
        <FormSection title="风险信息" columns={2}>
          <FormField label="风险标题" span={2} required>
            <input
              type="text"
              aria-label="风险标题"
              required
              disabled={isDrawerReadOnly}
              value={formTitle}
              onChange={(e) => onTitleChange(e.target.value)}
              style={{ ...INPUT_STYLE, width: '100%' }}
            />
          </FormField>
          <FormField label="所属项目">
            <RdSelect
              aria-label="风险所属项目"
              disabled={busy || Boolean(editing?.linkedTaskId) || (!canMove && (isDrawerReadOnly || Boolean(projectId)))}
              value={formProjectId}
              onValueChange={onProjectIdChange}
              style={{ ...INPUT_STYLE, width: '100%' }}
              options={[
                ...(!synced || !formProjectId ? [{ value: '', label: '未关联项目' }] : []),
                ...projectOptions.map((p) => ({ value: p.projectId, label: formatProjectDisplayName(p.projectId, p.projectName) })),
              ]}
            />
          </FormField>
          <FormField label="风险类型">
            <RdSelect
              aria-label="风险类型"
              disabled={isDrawerReadOnly}
              value={riskType}
              onValueChange={onRiskTypeChange}
              options={[
                ...(!editing?.riskType ? [{ value: '', label: '未指定' }] : []),
                ...types.choices([], editing?.riskType),
              ]}
            />
          </FormField>
          <FormField label="风险背景说明" span={2}>
            <Textarea
              rows={3}
              aria-label="风险描述"
              disabled={isDrawerReadOnly}
              value={formDesc}
              onChange={(e) => onDescChange(e.target.value)}
              style={TEXTAREA_STYLE}
            />
          </FormField>
        </FormSection>
        <FormSection title="风险评估" columns={2}>
          <FormField label="发生概率">
            <RdSelect aria-label="发生概率" value={probability ?? ''} disabled={isDrawerReadOnly}
              options={axisOptions} onValueChange={v => onProbabilityChange((v || null) as IpdRiskLevel | null)} />
          </FormField>
          <FormField label="影响程度">
            <RdSelect aria-label="影响程度" value={impact ?? ''} disabled={isDrawerReadOnly}
              options={axisOptions} onValueChange={v => onImpactChange((v || null) as IpdRiskLevel | null)} />
          </FormField>
          <FormField label="风险等级">
            <RdSelect
              aria-label="风险等级"
              disabled={isDrawerReadOnly}
              value={formLevel}
              onValueChange={(v) => onLevelChange(v as IpdRiskLevel)}
              style={{ ...INPUT_STYLE, width: '100%' }}
              options={IPD_RISK_LEVELS.map((value) => ({ value, label: IPD_RISK_LEVEL_LABELS[value] }))}
            />
          </FormField>
          <FormField label="状态">
            <RdSelect
              aria-label="风险状态"
              disabled={isDrawerReadOnly}
              value={formStatus}
              onValueChange={(v) => onStatusChange(v as IpdRiskStatus)}
              style={{ ...INPUT_STYLE, width: '100%' }}
              options={IPD_RISK_STATUSES.map((k) => ({ value: k, label: IPD_RISK_STATUS_LABELS[k] }))}
            />
          </FormField>
        </FormSection>
        <FormSection title="处置跟踪" columns={2}>
          <FormField label="责任人">
            <ResponsiblePersonPicker
              label="风险责任人"
              disabled={readOnly || busy}
              value={formOwner ?? { name: editing?.ownerName ?? '', userId: editing?.ownerUserId, departmentName: editing?.ownerDepartmentName }}
              onChange={onOwnerChange}
            />
          </FormField>
          <FormField label="截止日期">
            <input
              type="date"
              aria-label="风险截止日期"
              disabled={isDrawerReadOnly}
              value={formDueDate}
              onChange={(e) => onDueDateChange(e.target.value)}
              style={{ ...INPUT_STYLE, width: '100%' }}
            />
          </FormField>
          <FormField label="缓解措施" span={2}>
            <Textarea
              rows={3}
              aria-label="缓解措施"
              disabled={isDrawerReadOnly}
              value={formMitigation}
              onChange={(e) => onMitigationChange(e.target.value)}
              style={TEXTAREA_STYLE}
            />
          </FormField>
          {editing && <div>处置任务 {taskAction}</div>}
        </FormSection>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 4 }}>
          <div>
            {editing && !editing.linkedTaskId && !synced && !isDrawerReadOnly && (
              <DeleteRecordButton key={editing.id} kind="风险" title={editing.title} busy={busy} onDelete={onDelete} />
            )}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" style={SECONDARY_BTN_STYLE} onClick={dismissOverlayFromButton}>关闭</button>
            {(!isDrawerReadOnly || moved) && (
              <button type="submit" disabled={busy} style={PRIMARY_BTN_STYLE}>
                {busy ? '保存中…' : editing ? '保存修改' : '确认登记'}
              </button>
            )}
          </div>
        </div>
        {editing ? (
          <>
            <WorkItemLinksSection
              source={{
                entityType: 'risk',
                id: editing.id,
                code: editing.riskCode,
                title: editing.title,
                status: editing.status,
                lockVersion: editing.lockVersion,
                projectId: editing.projectId ?? '',
                projectName,
                stageName: editing.verificationNode ?? '',
                description: editing.description,
                assigneeName: editing.ownerName,
                assigneeUserId: editing.ownerUserId,
                assigneeDepartmentName: editing.ownerDepartmentName,
                riskLevel: editing.riskLevel,
                dueDate: editing.dueDate,
              }}
              readOnly={isDrawerReadOnly}
              onDerived={onDerived}
              onNavigatePath={onNavigatePath}
              onLinksLoaded={onLinksLoaded}
            />
            <div
              data-drawer-sync-meta="risk"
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
              <span>风险编号：{editing.riskCode}</span>
              <span>同步来源：{synced ? '飞书同步' : '本地登记'}</span>
            </div>
          </>
        ) : null}
      </form>
    </RightDrawer>
  );
}
