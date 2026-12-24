import { useDictionary } from '../admin-config/runtime';
import { ResponsiblePersonPicker, type Person } from './ResponsiblePersonPicker';
import { canEdit, fieldOptions } from './writeback';
import { Input, Textarea } from '@soundworkbench/workbench-kit/patterns';
import { FormField, FormSection } from '@soundworkbench/workbench-kit';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import { RdSelect } from '../ui/RdSelect';
import { dismissOverlayFromButton } from '../ui/overlayStack';
import React from 'react';
import { ArrowUpRight, Lock } from 'lucide-react';
import {
  IPD_ISSUE_ALLOWED_TRANSITIONS,
  IPD_ISSUE_SEVERITIES,
  IPD_ISSUE_PRIORITIES,
  IPD_TASK_PRIORITIES,
  type IpdDeriveResult,
  type IpdIssuePriority,
  IPD_ISSUE_SEVERITY_LABELS,
  IPD_ISSUE_SOURCE_LABELS,
  IPD_ISSUE_SOURCE_TYPES,
  IPD_ISSUE_STATUS_LABELS,
  type IpdIssueRecord,
  type IpdIssueSeverity,
  type IpdIssueSourceType,
  type IpdIssueStatus,
  type IpdWorkItemLinksResponse,
  type WorkItemDocLink,
} from '../../shared/ipd-ops/index';
import { EntityCommentThread } from '../collab-ops/index';
import {
  DeleteRecordButton,
  INPUT_STYLE,
  IPD_OPS_TOKENS,
  NEUTRAL_BORDER,
  PRIMARY_BTN_STYLE,
  RightDrawer,
  SECONDARY_BTN_STYLE,
  SemanticPill,
  TEXTAREA_STYLE,
  type SemanticTone,
} from './sharedStyles';
import { WorkItemAttachmentsSection } from './WorkItemAttachmentsSection';
import { WorkItemHistorySection } from './WorkItemHistorySection';
import { WorkItemLinksSection } from './WorkItemLinksSection';

export interface IssueProjectOption {
  productLine?: string;
  projectId: string;
  projectName?: string;
}

const SEVERITY_TONE: Record<IpdIssueSeverity, SemanticTone> = {
  S0: 'danger',
  S1: 'warning',
  S2: 'info',
  S3: 'neutral',
};

const ISSUE_STATUS_TONE: Record<IpdIssueStatus, SemanticTone> = {
  open: 'danger',
  triaged: 'warning',
  fixing: 'info',
  verifying: 'info',
  closed: 'success',
};

export function issueChoices(source: IpdIssueSourceType, options?: Record<string, string[]>) {
  const priorities = source === 'hardware_dvt' ? IPD_TASK_PRIORITIES : IPD_ISSUE_PRIORITIES;
  return {
    priorities: priorities.filter(value => !options?.priority || options.priority.includes(value)),
    severities: IPD_ISSUE_SEVERITIES.filter(value => !options?.severity || options.severity.includes(value)),
  };
}

export interface IssueCreateDrawerProps {
  choices?: ReturnType<typeof issueChoices>;
  open: boolean;
  fixedProjectId?: string;
  availableProjects: IssueProjectOption[];
  projectId: string;
  title: string;
  sourceType: IpdIssueSourceType;
  priority: IpdIssuePriority;
  onPriorityChange: (value: IpdIssuePriority) => void;
  severity: IpdIssueSeverity;
  productCode: string;
  dueDate?: string;
  docLinks?: WorkItemDocLink[];
  reproSteps: string;
  owner: Person;
  busy: boolean;
  errorMsg: string | null;
  onProjectIdChange: (v: string) => void;
  onTitleChange: (v: string) => void;
  onSourceTypeChange: (v: IpdIssueSourceType) => void;
  onSeverityChange: (v: IpdIssueSeverity) => void;
  onProductCodeChange: (v: string) => void;
  onDueDateChange?: (v: string) => void;
  onDocLinksChange?: (links: WorkItemDocLink[]) => void;
  onReproStepsChange: (v: string) => void;
  onOwnerChange: (v: Person) => void;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export function IssueCreateDrawer({
  open,
  fixedProjectId,
  availableProjects,
  projectId,
  title,
  sourceType,
  choices = issueChoices(sourceType),
  priority, onPriorityChange,
  severity,
  productCode,
  dueDate = '',
  docLinks = [],
  reproSteps,
  owner,
  busy,
  errorMsg,
  onProjectIdChange,
  onTitleChange,
  onSourceTypeChange,
  onSeverityChange,
  onProductCodeChange,
  onDueDateChange,
  onDocLinksChange,
  onReproStepsChange,
  onOwnerChange,
  onClose,
  onSubmit,
}: IssueCreateDrawerProps) {
  const sources = useDictionary('issue_source');
  return (
    <RightDrawer
      open={open}
      title="登记研发问题 / 缺陷"
      subtitle="统一录入硬件试产、软研缺陷、客诉与项目风险"
      drawerKey="issue-create"
      onClose={onClose}
    >
      <form onSubmit={onSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {errorMsg ? (
          <div
            role="alert"
            data-drawer-error="issue-create"
            style={{
              padding: '10px 12px',
              border: NEUTRAL_BORDER,
              borderRadius: 8,
              background: 'var(--cs-danger-bg)',
              color: IPD_OPS_TOKENS.danger,
              fontSize: 12.5,
            }}
          >
            {errorMsg}
          </div>
        ) : null}

        <FormSection title="问题信息" columns={2}>
          {!fixedProjectId ? (
            <FormField label="所属研发项目" span={2} required>
              {availableProjects.length > 0 ? (
                <RdSelect
                  aria-label="问题所属项目"
                  value={projectId}
                  onValueChange={(nextValue) => onProjectIdChange(nextValue)}
                  style={{ ...INPUT_STYLE, width: '100%' }}
                  required
                  options={[
                    { value: '', label: '请选择所属项目' },
                    ...availableProjects.map((p) => ({
                      value: p.projectId,
                      label: formatProjectDisplayName(p.projectId, p.projectName),
                    })),
                  ]}
                />
              ) : (
                <input
                  type="text"
                  aria-label="问题所属项目"
                  placeholder="输入所属研发项目 ID…"
                  value={projectId}
                  onChange={(e) => onProjectIdChange(e.target.value)}
                  style={{ ...INPUT_STYLE, width: '100%' }}
                  required
                />
              )}
            </FormField>
          ) : null}

          <FormField label="问题标题" span={2} required>
            <input
              type="text"
              aria-label="问题标题"
              value={title}
              onChange={(e) => onTitleChange(e.target.value)}
              style={{ ...INPUT_STYLE, width: '100%' }}
              required
            />
          </FormField>
          <FormField label="来源分类">
            <RdSelect
              aria-label="问题来源"
              value={sourceType}
              onValueChange={(nextValue) => onSourceTypeChange(nextValue as IpdIssueSourceType)}
              style={{ ...INPUT_STYLE, width: '100%' }}
              options={sources.choices(IPD_ISSUE_SOURCE_TYPES.filter((s) => s !== 'risk').map((s) => ({
                value: s,
                label: s === 'hardware_dvt' ? '研发问题' : IPD_ISSUE_SOURCE_LABELS[s],
              }))).filter(item => item.value !== 'risk')}
            />
          </FormField>
          <FormField label="优先级">
            <RdSelect
              aria-label="问题优先级"
              value={priority}
              options={choices.priorities.map(value => ({ value, label: value }))}
              onValueChange={v => onPriorityChange(v as IpdIssuePriority)}
              style={{ ...INPUT_STYLE, width: '100%' }}
            />
          </FormField>
          <FormField label="严重等级">
            <RdSelect
              aria-label="严重等级"
              value={severity}
              onValueChange={(nextValue) => onSeverityChange(nextValue as IpdIssueSeverity)}
              style={{ ...INPUT_STYLE, width: '100%' }}
              options={choices.severities.map((sev) => ({ value: sev, label: IPD_ISSUE_SEVERITY_LABELS[sev] }))}
            />
          </FormField>
          <FormField label="产品编码">
            <input
              type="text"
              value={productCode}
              onChange={(e) => onProductCodeChange(e.target.value)}
              placeholder="如 7001001369"
              style={{ ...INPUT_STYLE, width: '100%' }}
            />
          </FormField>
          {onDueDateChange ? (
            <FormField label="截止日期" hint="截止前 3 天自动提醒项目经理与负责人" span={2}>
              <Input
                type="date"
                aria-label="问题截止日期"
                value={dueDate}
                onChange={(e) => onDueDateChange(e.target.value)}
                style={{ ...INPUT_STYLE, width: '100%' }}
              />
            </FormField>
          ) : null}
        </FormSection>

        <FormSection title="跟进与现象" columns={2}>
          <FormField label="责任人" hint="创建或变更责任人后将自动发送飞书通知" span={2}>
            <ResponsiblePersonPicker
              label="问题责任人"
              value={owner}
              onChange={onOwnerChange}
              disabled={busy || sourceType === 'customer_complaint'}
            />
          </FormField>
          <FormField label="复现步骤 / 现象" span={2}>
            <Textarea
              rows={3}
              value={reproSteps}
              onChange={(e) => onReproStepsChange(e.target.value)}
              style={TEXTAREA_STYLE}
            />
          </FormField>
        </FormSection>
        {onDocLinksChange ? (
          <WorkItemAttachmentsSection
            entityType="issue"
            docLinks={docLinks}
            attachmentIds={[]}
            onDocLinksChange={onDocLinksChange}
            allowAttachments={false}
            readOnly={busy}
            title="文档链接"
            hint="创建问题后可在详情抽屉继续上传图片附件"
          />
        ) : null}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" style={SECONDARY_BTN_STYLE} onClick={dismissOverlayFromButton}>
            取消
          </button>
          <button type="submit" disabled={busy} style={PRIMARY_BTN_STYLE}>
            {busy ? '提交中…' : '确认登记'}
          </button>
        </div>
      </form>
    </RightDrawer>
  );
}

export interface IssueDetailDrawerProps {
  projectOptions?: IssueProjectOption[];
  allowSyncedMove?: boolean;
  ownerChanged?: boolean;
  title: string;
  onTitleChange: (value: string) => void;
  readOnly?: boolean;
  issue: IpdIssueRecord | null;
  projectName?: string;
  rootCause: string;
  reproSteps: string;
  priority: IpdIssuePriority;
  onPriorityChange: (value: IpdIssuePriority) => void;
  severity: IpdIssueSeverity;
  dueDate?: string;
  docLinks?: WorkItemDocLink[];
  attachmentIds?: string[];
  owner: Person;
  busy: boolean;
  errorMsg: string | null;
  isVersionConflict: boolean;
  onRootCauseChange: (v: string) => void;
  onReproStepsChange: (v: string) => void;
  onSeverityChange: (v: IpdIssueSeverity) => void;
  onDueDateChange?: (v: string) => void;
  onDocLinksChange?: (links: WorkItemDocLink[]) => void;
  onAttachmentIdsChange?: (ids: string[]) => void;
  onOwnerChange: (v: Person) => void;
  onSave: (nextStatus?: IpdIssueStatus, projectId?: string) => void;
  onDelete?: () => void;
  onEscalateEcr: () => void;
  onReload: () => void;
  onClose: () => void;
  onDerived?: (result: IpdDeriveResult) => void;
  onLinksLoaded?: (response: IpdWorkItemLinksResponse) => void;
  onNavigatePath?: (path: string) => void;
}

export function IssueDetailDrawer({
  title, onTitleChange,
  readOnly = false,
  allowSyncedMove = !readOnly,
  projectOptions = [],
  issue,
  projectName,
  rootCause,
  reproSteps,
  priority, onPriorityChange,
  severity,
  dueDate,
  docLinks,
  attachmentIds,
  owner,
  busy,
  errorMsg,
  isVersionConflict,
  onRootCauseChange,
  onReproStepsChange,
  onSeverityChange,
  onDueDateChange,
  onDocLinksChange,
  onAttachmentIdsChange,
  onOwnerChange,
  onSave,
  onDelete, onEscalateEcr,
  ownerChanged,
  onReload,
  onClose,
  onDerived,
  onLinksLoaded,
  onNavigatePath,
}: IssueDetailDrawerProps) {
  const sources = useDictionary('issue_source');
  const isMeegle = issue?.sourceSystem === 'meegle';
  const complaint = isMeegle && issue.externalItemType === '11';
  const allowP3 = !isMeegle || issue.externalItemType === '06';
  const [target, setTarget] = React.useState('');
  React.useEffect(() => setTarget(''), [issue]);
  const canMove = allowSyncedMove && isMeegle && !complaint && issue.sourceType !== 'customer_complaint';
  const moving = canMove && !!target && target !== issue.projectId;
  const locked = readOnly || moving || (isMeegle && !issue.writebackEnabled);
  const canEditWorkbench = Boolean(issue) && !readOnly && !moving && !complaint && issue?.sourceType !== 'customer_complaint';
  const currentDueDate = dueDate ?? issue?.dueDate ?? '';
  const currentDocLinks = docLinks ?? issue?.docLinks ?? [];
  const currentAttachmentIds = attachmentIds ?? issue?.attachmentIds ?? [];
  const workbenchChanged = Boolean(issue) && (
    currentDueDate !== (issue?.dueDate ?? '') ||
    JSON.stringify(currentDocLinks) !== JSON.stringify(issue?.docLinks ?? []) ||
    JSON.stringify(currentAttachmentIds) !== JSON.stringify(issue?.attachmentIds ?? [])
  );
  const otherEdits = issue && (title !== issue.title || reproSteps !== issue.reproSteps ||
    rootCause !== issue.rootCause || priority !== (issue.priority ?? 'P1') || severity !== issue.severity);
  return (
    <RightDrawer
      open={Boolean(issue)}
      title={issue ? `${issue.issueCode} · ${issue.title}` : '问题详情'}
      subtitle={
        issue
          ? `${sources.label(issue.sourceType, IPD_ISSUE_SOURCE_LABELS[issue.sourceType])} · 项目 ${formatProjectDisplayName(issue.projectId, projectName)} · v${issue.lockVersion}`
          : undefined
      }
      drawerKey="issue-detail"
      onClose={onClose}
    >
      {issue ? (
        <>
          {errorMsg ? (
            <div
              role="alert"
              data-drawer-error="issue-detail"
              style={{
                padding: '10px 12px',
                border: NEUTRAL_BORDER,
                borderRadius: 8,
                background: 'var(--cs-danger-bg)',
                color: IPD_OPS_TOKENS.danger,
                fontSize: 12.5,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <span>{errorMsg}</span>
              {isVersionConflict ? (
                <button
                  type="button"
                  data-action="reload-latest-issue"
                  onClick={onReload}
                  style={{ ...SECONDARY_BTN_STYLE, height: 28, fontSize: 12, flexShrink: 0 }}
                >
                  刷新最新
                </button>
              ) : null}
            </div>
          ) : null}

          {isMeegle && locked ? (
            <div
              data-meegle-readonly-notice="true"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '8px 10px',
                border: NEUTRAL_BORDER,
                borderRadius: 6,
                background: IPD_OPS_TOKENS.surfaceMuted,
                color: IPD_OPS_TOKENS.textSecondary,
                fontSize: 12,
              }}
            >
              <Lock size={13} aria-hidden />
              <span>{canMove ? '所属项目仅保存在工作台。' : '该问题同步自飞书项目，仅支持只读查看。'}</span>
            </div>
          ) : null}

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <SemanticPill
              label={IPD_ISSUE_STATUS_LABELS[issue.status]}
              tone={ISSUE_STATUS_TONE[issue.status]}
            />
            <SemanticPill
              label={IPD_ISSUE_SEVERITY_LABELS[issue.severity]}
              tone={SEVERITY_TONE[issue.severity]}
            />
            {issue.dueDate ? (
              <SemanticPill label={`截止 ${issue.dueDate}`} tone="warning" />
            ) : null}
            {issue.linkedEcrNo ? (
              <SemanticPill label={`已关联 ${issue.linkedEcrNo}`} tone="info" />
            ) : null}
          </div>

          <div
            style={{
              padding: 12,
              border: NEUTRAL_BORDER,
              borderRadius: 8,
              background: IPD_OPS_TOKENS.surfaceMuted,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <div>
              <div style={{ fontWeight: 500, fontSize: 12.5 }}>PLM 工程变更联动</div>
              <div style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>
                {issue.linkedEcrNo
                  ? `已关联工程变更单 ${issue.linkedEcrNo}`
                  : '涉及物料/设计更改时，可一键生成 ECR 变更单'}
              </div>
            </div>
            <button
              type="button"
              data-action="escalate-ecr"
              disabled={isMeegle || locked || busy || Boolean(issue.linkedEcrNo) || issue.status === 'closed'}
              onClick={onEscalateEcr}
              style={{
                ...SECONDARY_BTN_STYLE,
                opacity: isMeegle || locked || busy || Boolean(issue.linkedEcrNo) || issue.status === 'closed' ? 0.5 : 1,
              }}
            >
              <ArrowUpRight size={14} />
              {issue.linkedEcrNo ? '已转 ECR' : '转 ECR 变更'}
            </button>
          </div>

          <FormSection title="基本信息" columns={2}>
            {isMeegle && !complaint && issue.sourceType !== 'customer_complaint' && (
              <FormField
                label="所属项目"
                span={2}
                hint={otherEdits ? '请先保存其他字段，再更改所属项目。' : undefined}
              >
                <RdSelect
                  aria-label="问题所属项目"
                  disabled={!canMove || busy || !!otherEdits}
                  value={target || issue.projectId}
                  onValueChange={setTarget}
                  style={{ ...INPUT_STYLE, width: '100%' }}
                  options={projectOptions.map(p => ({
                    value: p.projectId, label: formatProjectDisplayName(p.projectId, p.projectName),
                  }))}
                />
              </FormField>
            )}
            <FormField label="问题标题" span={2}>
              <input
                aria-label="详情标题"
                style={{ ...INPUT_STYLE, width: '100%' }}
                disabled={locked || complaint || !canEdit(issue, 'title')}
                value={title}
                maxLength={240}
                onChange={e => onTitleChange(e.target.value)}
              />
            </FormField>
            <FormField label="优先级">
              <RdSelect
                aria-label="问题优先级"
                value={priority}
                disabled={locked || !canEdit(issue, 'priority')}
                options={fieldOptions(issue, 'priority', allowP3 ? IPD_ISSUE_PRIORITIES : IPD_TASK_PRIORITIES, priority)}
                onValueChange={v => onPriorityChange(v as IpdIssuePriority)}
                style={{ ...INPUT_STYLE, width: '100%' }}
              />
            </FormField>
            <FormField label="严重等级">
              <RdSelect
                aria-label="详情严重等级"
                disabled={locked || complaint || !canEdit(issue, 'severity')}
                value={severity}
                onValueChange={(nextValue) => onSeverityChange(nextValue as IpdIssueSeverity)}
                style={{ ...INPUT_STYLE, width: '100%' }}
                options={fieldOptions(issue, 'severity', IPD_ISSUE_SEVERITIES, severity, IPD_ISSUE_SEVERITY_LABELS)}
              />
            </FormField>
            <FormField label="责任人" hint="创建或变更责任人后将自动发送飞书通知">
              <ResponsiblePersonPicker
                label="详情责任人"
                disabled={readOnly || complaint || busy}
                value={owner}
                onChange={onOwnerChange}
              />
            </FormField>
            <FormField label="截止日期" hint="截止前 3 天自动提醒项目经理与负责人">
              <Input
                type="date"
                aria-label="详情截止日期"
                disabled={!canEditWorkbench || busy || !onDueDateChange}
                value={currentDueDate}
                onChange={(e) => onDueDateChange?.(e.target.value)}
                style={{ ...INPUT_STYLE, width: '100%' }}
              />
            </FormField>
          </FormSection>

          <FormSection title="定位与根因" columns={2}>
            <FormField label="复现步骤" span={2}>
              <Textarea
                aria-label="详情复现步骤"
                disabled={locked || complaint || !canEdit(issue, 'repro_steps')}
                rows={3}
                value={reproSteps}
                onChange={(e) => onReproStepsChange(e.target.value)}
                style={TEXTAREA_STYLE}
              />
            </FormField>
            <FormField label="根因分析" hint="Root Cause，关闭 S0/S1 问题必填" span={2}>
              <Textarea
                aria-label="详情根因分析"
                disabled={locked || complaint}
                rows={4}
                placeholder="填写 8D 根因分析与定位结论…"
                value={rootCause}
                onChange={(e) => onRootCauseChange(e.target.value)}
                style={TEXTAREA_STYLE}
              />
            </FormField>
          </FormSection>

          <WorkItemAttachmentsSection
            entityType="issue"
            entityId={issue.id}
            docLinks={currentDocLinks}
            attachmentIds={currentAttachmentIds}
            onDocLinksChange={(links) => onDocLinksChange?.(links)}
            onAttachmentIdsChange={(ids) => onAttachmentIdsChange?.(ids)}
            readOnly={!canEditWorkbench || busy || !onDocLinksChange}
            allowAttachments={Boolean(onAttachmentIdsChange)}
          />

          {!locked && !isMeegle && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>流转至下一状态</span>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {(IPD_ISSUE_ALLOWED_TRANSITIONS[issue.status] ?? []).map((nextSt) => (
                  <button
                    key={nextSt}
                    type="button"
                    disabled={busy}
                    data-transition-target={nextSt}
                    onClick={() => onSave(nextSt)}
                    style={SECONDARY_BTN_STYLE}
                  >
                    流转至「{IPD_ISSUE_STATUS_LABELS[nextSt]}」
                  </button>
                ))}
              </div>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
            <button type="button" style={SECONDARY_BTN_STYLE} onClick={dismissOverlayFromButton}>
              关闭
            </button>
            {!locked && !isMeegle && !issue.externalWorkItemId && onDelete &&
              <DeleteRecordButton key={issue.id} kind="问题" title={issue.title} busy={busy} onDelete={onDelete} />}
            {(moving || !locked || (canEditWorkbench && (ownerChanged || workbenchChanged))) && (
              <button
                type="button"
                disabled={busy}
                data-action="save-issue-detail"
                style={PRIMARY_BTN_STYLE}
                onClick={() => onSave(undefined, moving ? target : undefined)}
              >
                {busy ? '保存中…' : moving ? '保存所属项目' : locked ? (workbenchChanged ? '保存本地变更' : '保存责任人') : '保存根因与信息'}
              </button>
            )}
          </div>
          <div style={{ marginTop: 10 }}>
            <WorkItemLinksSection
              source={{
                entityType: 'issue',
                id: issue.id,
                lockVersion: issue.lockVersion,
                projectId: issue.projectId,
                projectLabel: formatProjectDisplayName(issue.projectId, projectName),
                code: issue.issueCode,
                title: issue.title,
                description: issue.reproSteps,
                stageName: issue.stageName ?? '',
                assignee: {
                  name: issue.ownerName,
                  userId: issue.ownerUserId,
                  departmentName: issue.ownerDepartmentName,
                },
                severity: issue.severity,
                priority: issue.priority,
                isComplaint: issue.sourceType === 'customer_complaint',
              }}
              status={issue.status}
              readOnly={readOnly}
              onDerived={onDerived}
              onLinksLoaded={onLinksLoaded}
              onNavigatePath={onNavigatePath}
            />
          </div>
          <div style={{ marginTop: 10 }}>
            <WorkItemHistorySection
              entityType="issue"
              entityId={issue.id}
              refreshKey={issue.lockVersion}
            />
          </div>
          <div style={{ marginTop: 10 }} data-drawer-comments="issue">
            <EntityCommentThread
              entityType="issue"
              entityId={String(issue.id)}
              entityTitle={issue.title}
              projectId={issue.projectId}
            />
          </div>
          <div
            data-drawer-sync-meta="issue"
            style={{
              marginTop: 12,
              padding: '8px 10px',
              borderTop: NEUTRAL_BORDER,
              fontSize: 11.5,
              color: IPD_OPS_TOKENS.textSecondary,
              display: 'flex',
              flexWrap: 'wrap',
              gap: '4px 12px',
            }}
          >
            <span>问题编号：{issue.issueCode}</span>
            <span>同步来源：{issue.sourceSystem === 'meegle'
              ? (issue.writebackEnabled ? '飞书同步' : '飞书只读')
              : '本地登记'}</span>
          </div>
        </>
      ) : null}
    </RightDrawer>
  );
}
