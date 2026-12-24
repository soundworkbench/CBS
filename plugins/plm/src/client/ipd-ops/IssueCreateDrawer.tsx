import React from 'react';
import { FormField, FormSection, Input } from '@soundworkbench/workbench-kit';
import { Textarea } from '@soundworkbench/workbench-kit/patterns';
import {
  IPD_ISSUE_PRIORITIES,
  IPD_ISSUE_SEVERITIES,
  IPD_ISSUE_SEVERITY_LABELS,
  IPD_ISSUE_SOURCE_LABELS,
  IPD_ISSUE_SOURCE_TYPES,
  IPD_TASK_PRIORITIES,
  type IpdIssuePriority,
  type IpdIssueSeverity,
  type IpdIssueSourceType,
} from '../../shared/ipd-ops/index';
import { useDictionary } from '../admin-config/runtime';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import { dismissOverlayFromButton } from '../ui/overlayStack';
import { RdSelect } from '../ui/RdSelect';
import { ResponsiblePersonPicker, type Person } from './ResponsiblePersonPicker';
import {
  INPUT_STYLE,
  IPD_OPS_TOKENS,
  NEUTRAL_BORDER,
  PRIMARY_BTN_STYLE,
  RightDrawer,
  SECONDARY_BTN_STYLE,
  TEXTAREA_STYLE,
} from './sharedStyles';

export interface IssueProjectOption {
  productLine?: string;
  projectId: string;
  projectName?: string;
}

export function issueChoices(source: IpdIssueSourceType, options?: Record<string, string[]>) {
  const priorities = source === 'hardware_dvt' ? IPD_TASK_PRIORITIES : IPD_ISSUE_PRIORITIES;
  return {
    priorities: priorities.filter((value) => !options?.priority || options.priority.includes(value)),
    severities: IPD_ISSUE_SEVERITIES.filter((value) => !options?.severity || options.severity.includes(value)),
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
  reproSteps: string;
  owner: Person;
  busy: boolean;
  errorMsg: string | null;
  onProjectIdChange: (v: string) => void;
  onTitleChange: (v: string) => void;
  onSourceTypeChange: (v: IpdIssueSourceType) => void;
  onSeverityChange: (v: IpdIssueSeverity) => void;
  onProductCodeChange: (v: string) => void;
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
  priority,
  onPriorityChange,
  severity,
  productCode,
  reproSteps,
  owner,
  busy,
  errorMsg,
  onProjectIdChange,
  onTitleChange,
  onSourceTypeChange,
  onSeverityChange,
  onProductCodeChange,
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
              background: 'color-mix(in srgb, var(--destructive) 10%, var(--card))',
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
                <Input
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
            <Input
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
              }))).filter((item) => item.value !== 'risk')}
            />
          </FormField>
          <FormField label="优先级">
            <RdSelect
              aria-label="问题优先级"
              value={priority}
              options={choices.priorities.map((value) => ({ value, label: value }))}
              onValueChange={(v) => onPriorityChange(v as IpdIssuePriority)}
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
            <Input
              type="text"
              value={productCode}
              onChange={(e) => onProductCodeChange(e.target.value)}
              placeholder="如 7001001369"
              style={{ ...INPUT_STYLE, width: '100%' }}
            />
          </FormField>
        </FormSection>

        <FormSection title="跟进与现象" columns={2}>
          <FormField label="责任人" span={2}>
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
