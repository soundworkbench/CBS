import { useDictionary } from '../admin-config/runtime';
import { ResponsiblePersonPicker, type Person } from './ResponsiblePersonPicker';
import { canEdit, fieldOptions } from './writeback';
import { Textarea } from '@soundworkbench/workbench-kit/patterns';
import { FormField, FormSection, Input } from '@soundworkbench/workbench-kit';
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
  IPD_ISSUE_STATUS_LABELS,
  type IpdIssueRecord,
  type IpdIssueSeverity,
  type IpdIssueStatus,
  type IpdWorkItemLinksResponse,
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
import { WorkItemLinksSection } from './WorkItemLinksSection';
import { handleWorkItemLinkClick, safeInternalReturnPath } from './workItemNavigation';

export {
  issueChoices,
  IssueCreateDrawer,
  type IssueCreateDrawerProps,
  type IssueProjectOption,
} from './IssueCreateDrawer';
import type { IssueProjectOption } from './IssueCreateDrawer';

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
  owner: Person;
  busy: boolean;
  errorMsg: string | null;
  isVersionConflict: boolean;
  fromPath?: string;
  onNavigatePath?: (path: string) => void;
  onDerived?: (result: IpdDeriveResult) => void;
  onLinksLoaded?: (res: IpdWorkItemLinksResponse) => void;
  onRootCauseChange: (v: string) => void;
  onReproStepsChange: (v: string) => void;
  onSeverityChange: (v: IpdIssueSeverity) => void;
  onOwnerChange: (v: Person) => void;
  onSave: (nextStatus?: IpdIssueStatus, projectId?: string) => void;
  onDelete?: () => void;
  onEscalateEcr: () => void;
  onReload: () => void;
  onClose: () => void;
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
  owner,
  busy,
  errorMsg,
  isVersionConflict,
  fromPath,
  onNavigatePath,
  onDerived,
  onLinksLoaded,
  onRootCauseChange,
  onReproStepsChange,
  onSeverityChange,
  onOwnerChange,
  onSave,
  onDelete, onEscalateEcr,
  ownerChanged,
  onReload,
  onClose,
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
  const otherEdits = issue && (title !== issue.title || reproSteps !== issue.reproSteps ||
    rootCause !== issue.rootCause || priority !== (issue.priority ?? 'P1') || severity !== issue.severity);
  const safeReturn = safeInternalReturnPath(fromPath);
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
                  options={projectOptions.map((p) => ({
                    value: p.projectId, label: formatProjectDisplayName(p.projectId, p.projectName),
                  }))}
                />
              </FormField>
            )}
            <FormField label="问题标题" span={2}>
              <Input
                aria-label="详情标题"
                style={{ ...INPUT_STYLE, width: '100%' }}
                disabled={locked || complaint || !canEdit(issue, 'title')}
                value={title}
                maxLength={240}
                onChange={(e) => onTitleChange(e.target.value)}
              />
            </FormField>
            <FormField label="优先级">
              <RdSelect
                aria-label="问题优先级"
                value={priority}
                disabled={locked || !canEdit(issue, 'priority')}
                options={fieldOptions(issue, 'priority', allowP3 ? IPD_ISSUE_PRIORITIES : IPD_TASK_PRIORITIES, priority)}
                onValueChange={(v) => onPriorityChange(v as IpdIssuePriority)}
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
            <FormField label="责任人" span={2}>
              <ResponsiblePersonPicker
                label="详情责任人"
                disabled={readOnly || complaint || busy}
                value={owner}
                onChange={onOwnerChange}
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
            {(moving || !locked || (!readOnly && !complaint && ownerChanged)) && (
              <button
                type="button"
                disabled={busy}
                data-action="save-issue-detail"
                style={PRIMARY_BTN_STYLE}
                onClick={() => onSave(undefined, moving ? target : undefined)}
              >
                {busy ? '保存中…' : moving ? '保存所属项目' : locked ? '保存责任人' : '保存根因与信息'}
              </button>
            )}
          </div>

          <WorkItemLinksSection
            source={{
              entityType: 'issue',
              id: issue.id,
              code: issue.issueCode,
              title: issue.title,
              status: issue.status,
              lockVersion: issue.lockVersion,
              projectId: issue.projectId,
              projectName,
              stageName: issue.stageName ?? '',
              description: issue.reproSteps,
              assigneeName: issue.ownerName,
              assigneeUserId: issue.ownerUserId,
              assigneeDepartmentName: issue.ownerDepartmentName,
              priority: issue.priority,
              severity: issue.severity,
              isComplaint: issue.sourceType === 'customer_complaint',
            }}
            readOnly={readOnly}
            onDerived={onDerived}
            onNavigatePath={onNavigatePath}
            onLinksLoaded={onLinksLoaded}
          />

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
