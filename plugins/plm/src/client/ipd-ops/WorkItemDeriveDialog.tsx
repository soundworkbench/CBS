import React, { useEffect, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  FormSection,
} from '@soundworkbench/workbench-kit';
import { Alert, Button, Input, Textarea } from '@soundworkbench/workbench-kit/patterns';
import {
  IPD_ISSUE_PRIORITIES,
  IPD_ISSUE_SEVERITIES,
  IPD_ISSUE_SEVERITY_LABELS,
  IPD_RISK_LEVELS,
  IPD_RISK_LEVEL_LABELS,
  IPD_TASK_PRIORITIES,
  IPD_TASK_PRIORITY_LABELS,
  type IpdDeriveIssueInput,
  type IpdDeriveResult,
  type IpdDeriveRiskInput,
  type IpdDeriveTaskInput,
  type IpdIssuePriority,
  type IpdIssueSeverity,
  type IpdLinkEntityType,
  type IpdRiskLevel,
  type IpdTaskPriority,
} from '../../shared/ipd-ops/index';
import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';
import { assigneeFields, ResponsiblePersonPicker, type Person } from './ResponsiblePersonPicker';
import {
  deriveIssueFromRiskApi,
  deriveIssueFromTaskApi,
  deriveRiskFromIssueApi,
  deriveTaskFromWorkItemApi,
} from './ipdOpsApi';
import { INPUT_STYLE, IPD_OPS_TOKENS, NEUTRAL_BORDER, TEXTAREA_STYLE } from './sharedStyles';

export type DeriveRouteKey = 'task:issue' | 'risk:issue' | 'issue:risk' | 'issue:task' | 'risk:task';

export interface WorkItemDeriveSource {
  entityType: IpdLinkEntityType;
  id: number;
  lockVersion: number;
  projectId: string;
  projectLabel: string;
  code: string;
  title: string;
  description?: string;
  stageName?: string;
  assignee: Person;
  severity?: IpdIssueSeverity;
  priority?: string;
  riskLevel?: IpdRiskLevel;
  dueDate?: string | null;
  isComplaint?: boolean;
}

export interface WorkItemDeriveDialogProps {
  open: boolean;
  source: WorkItemDeriveSource;
  targetType: IpdLinkEntityType;
  onOpenChange: (open: boolean) => void;
  onDerived: (result: IpdDeriveResult) => void;
}

const ROUTE_META: Record<
  DeriveRouteKey,
  {
    dialogTitle: string;
    notice: string;
    defaultTitle: (t: string) => string;
    defaultSummary: (code: string, title: string) => string;
    submitLabel: string;
  }
> = {
  'task:issue': {
    dialogTitle: '从研发任务派生问题',
    notice: '原任务将保留并自动标记为受阻、双方互挂双向链接',
    defaultTitle: (t) => `${t}受阻引发问题`,
    defaultSummary: (code, t) => `衍生自研发任务 ${code}（${t}）。当前任务进度受阻，需定位根因并整改闭环。`,
    submitLabel: '确认派生问题',
  },
  'risk:issue': {
    dialogTitle: '从项目风险派生问题',
    notice: '原风险将保留并自动标记为已触发、双方互挂双向链接',
    defaultTitle: (t) => `${t}已实际发生`,
    defaultSummary: (code, t) => `由项目风险触发 ${code}（${t}）。需制定应急处置与根因修复方案。`,
    submitLabel: '确认派生问题',
  },
  'issue:risk': {
    dialogTitle: '从问题缺陷派生风险',
    notice: '原问题继续闭环、双方互挂双向链接',
    defaultTitle: (t) => `${t}可能扩散或复发`,
    defaultSummary: (code, t) => `衍生自问题缺陷 ${code}（${t}）。评估扩散、复发或整改措施的影响，纳入风险跟踪。`,
    submitLabel: '确认派生风险',
  },
  'issue:task': {
    dialogTitle: '从问题缺陷派生任务',
    notice: '原问题继续闭环、双方互挂双向链接，派生任务进度将在问题详情实时汇总',
    defaultTitle: (t) => `落实应对措施：${t}`,
    defaultSummary: (code, t) => `衍生自问题缺陷 ${code}（${t}）。用于落实整改措施并反馈进度。`,
    submitLabel: '确认派生任务',
  },
  'risk:task': {
    dialogTitle: '从项目风险派生任务',
    notice: '原风险将保留继续跟踪、双方互挂双向链接，派生任务进度将在风险详情实时汇总',
    defaultTitle: (t) => `落实应对措施：${t}`,
    defaultSummary: (code, t) => `衍生自项目风险 ${code}（${t}）。用于落实缓解措施并反馈进度。`,
    submitLabel: '确认派生任务',
  },
};

const RISK_TO_SEVERITY: Record<IpdRiskLevel, IpdIssueSeverity> = {
  high: 'S1',
  medium: 'S2',
  low: 'S3',
};

const SEVERITY_TO_RISK: Record<IpdIssueSeverity, IpdRiskLevel> = {
  S0: 'high',
  S1: 'high',
  S2: 'medium',
  S3: 'low',
};

export function WorkItemDeriveDialog({
  open,
  source,
  targetType,
  onOpenChange,
  onDerived,
}: WorkItemDeriveDialogProps) {
  const routeKey = `${source.entityType}:${targetType}` as DeriveRouteKey;
  const meta = ROUTE_META[routeKey];

  const [title, setTitle] = useState('');
  const [stageName, setStageName] = useState('');
  const [stageEdited, setStageEdited] = useState(false);
  const [description, setDescription] = useState('');
  const [assignee, setAssignee] = useState<Person | null>(null);
  const [severity, setSeverity] = useState<IpdIssueSeverity>('S1');
  const [issuePriority, setIssuePriority] = useState<IpdIssuePriority>('P1');
  const [riskLevel, setRiskLevel] = useState<IpdRiskLevel>('medium');
  const [mitigationPlan, setMitigationPlan] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [taskPriority, setTaskPriority] = useState<IpdTaskPriority>('P1');
  const [plannedStart, setPlannedStart] = useState('');
  const [plannedEnd, setPlannedEnd] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !meta) return;
    const baseDetail = source.isComplaint ? '' : (source.description ?? '').trim();
    const summary = meta.defaultSummary(source.code, source.title);
    setTitle(meta.defaultTitle(source.title.slice(0, 200)));
    setStageName((source.stageName ?? '').trim());
    setStageEdited(false);
    setDescription([summary, baseDetail].filter(Boolean).join('\n\n').slice(0, 4000));
    setAssignee(null);
    setSeverity(source.entityType === 'risk' && source.riskLevel ? RISK_TO_SEVERITY[source.riskLevel] : 'S1');
    setIssuePriority(
      source.priority && (IPD_ISSUE_PRIORITIES as readonly string[]).includes(source.priority)
        ? (source.priority as IpdIssuePriority)
        : 'P1',
    );
    setRiskLevel(source.severity ? SEVERITY_TO_RISK[source.severity] : 'medium');
    setMitigationPlan('');
    setDueDate(source.dueDate ?? '');
    const mappedTaskPrio = source.priority === 'P3' ? 'P2' : source.priority;
    setTaskPriority(
      mappedTaskPrio && (IPD_TASK_PRIORITIES as readonly string[]).includes(mappedTaskPrio)
        ? (mappedTaskPrio as IpdTaskPriority)
        : 'P1',
    );
    setPlannedStart('');
    setPlannedEnd(source.dueDate ?? '');
    setErrorMsg(null);
  }, [open, meta, source]);

  if (!meta) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (submitting || !title.trim()) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const trimmedStage = stageName.trim();
      const base = {
        id: source.id,
        lockVersion: source.lockVersion,
        projectId: source.projectId,
        title: title.trim(),
        description: description.trim(),
        ...(trimmedStage && (targetType !== 'risk' || stageEdited) ? { stageName: trimmedStage } : {}),
        ...(assignee ? assigneeFields(assignee) : {}),
      };

      let result: IpdDeriveResult;
      if (source.entityType === 'task' && targetType === 'issue') {
        const payload: IpdDeriveIssueInput = { ...base, severity, priority: issuePriority };
        result = await deriveIssueFromTaskApi(payload);
      } else if (source.entityType === 'risk' && targetType === 'issue') {
        const payload: IpdDeriveIssueInput = { ...base, severity, priority: issuePriority };
        result = await deriveIssueFromRiskApi(payload);
      } else if (source.entityType === 'issue' && targetType === 'risk') {
        const payload: IpdDeriveRiskInput = {
          ...base,
          riskLevel,
          ...(mitigationPlan.trim() ? { mitigationPlan: mitigationPlan.trim() } : {}),
          ...(dueDate ? { dueDate } : {}),
        };
        result = await deriveRiskFromIssueApi(payload);
      } else {
        const payload: IpdDeriveTaskInput = {
          ...base,
          sourceType: source.entityType as 'issue' | 'risk',
          priority: taskPriority,
          ...(plannedStart ? { plannedStart } : {}),
          ...(plannedEnd ? { plannedEnd } : {}),
        };
        result = await deriveTaskFromWorkItemApi(payload);
      }

      onDerived(result);
      onOpenChange(false);
    } catch (err) {
      setErrorMsg(errorText(err, '派生关联单失败'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!submitting) onOpenChange(next); }}>
      <DialogContent
        data-derive-dialog={routeKey}
        style={{ maxWidth: 560, width: '92vw', maxHeight: '86vh', overflowY: 'auto' }}
      >
        <DialogHeader>
          <DialogTitle>{meta.dialogTitle}</DialogTitle>
          <DialogDescription>
            来源单据：{source.code} · {source.title}
          </DialogDescription>
        </DialogHeader>

        <div
          data-derive-notice={routeKey}
          style={{
            padding: '8px 12px',
            borderRadius: 8,
            border: NEUTRAL_BORDER,
            background: IPD_OPS_TOKENS.surfaceMuted,
            color: IPD_OPS_TOKENS.textPrimary,
            fontSize: 12.5,
            lineHeight: 1.5,
          }}
        >
          {meta.notice}
        </div>

        {errorMsg ? <Alert variant="destructive">{errorMsg}</Alert> : null}

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <FormSection title="派生单据信息" columns={2}>
            <FormField label="所属项目">
              <Input
                type="text"
                aria-label="派生所属项目"
                readOnly
                disabled
                value={source.projectLabel}
                style={{ ...INPUT_STYLE, width: '100%', opacity: 0.85 }}
              />
            </FormField>
            <FormField label="开发阶段">
              <Input
                type="text"
                aria-label="派生开发阶段"
                disabled={submitting}
                value={stageName}
                onChange={(e) => { setStageName(e.target.value); setStageEdited(true); }}
                placeholder="如 DVT、验证节点"
                style={{ ...INPUT_STYLE, width: '100%' }}
              />
            </FormField>
            <FormField label="负责人" span={2}>
              <ResponsiblePersonPicker
                label="派生负责人"
                disabled={submitting}
                value={assignee ?? source.assignee}
                onChange={setAssignee}
              />
            </FormField>
            <FormField label="标题" span={2} required>
              <Input
                type="text"
                aria-label="派生标题"
                required
                maxLength={240}
                disabled={submitting}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                style={{ ...INPUT_STYLE, width: '100%' }}
              />
            </FormField>

            {targetType === 'issue' ? (
              <>
                <FormField label="严重等级">
                  <RdSelect
                    aria-label="派生严重等级"
                    disabled={submitting}
                    value={severity}
                    onValueChange={(v) => setSeverity(v as IpdIssueSeverity)}
                    style={{ ...INPUT_STYLE, width: '100%' }}
                    options={IPD_ISSUE_SEVERITIES.map((s) => ({ value: s, label: IPD_ISSUE_SEVERITY_LABELS[s] }))}
                  />
                </FormField>
                <FormField label="优先级">
                  <RdSelect
                    aria-label="派生优先级"
                    disabled={submitting}
                    value={issuePriority}
                    onValueChange={(v) => setIssuePriority(v as IpdIssuePriority)}
                    style={{ ...INPUT_STYLE, width: '100%' }}
                    options={IPD_ISSUE_PRIORITIES.map((p) => ({ value: p, label: p }))}
                  />
                </FormField>
              </>
            ) : null}

            {targetType === 'risk' ? (
              <>
                <FormField label="风险等级">
                  <RdSelect
                    aria-label="派生风险等级"
                    disabled={submitting}
                    value={riskLevel}
                    onValueChange={(v) => setRiskLevel(v as IpdRiskLevel)}
                    style={{ ...INPUT_STYLE, width: '100%' }}
                    options={IPD_RISK_LEVELS.map((l) => ({ value: l, label: IPD_RISK_LEVEL_LABELS[l] }))}
                  />
                </FormField>
                <FormField label="截止日期">
                  <Input
                    type="date"
                    aria-label="派生截止日期"
                    disabled={submitting}
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    style={{ ...INPUT_STYLE, width: '100%' }}
                  />
                </FormField>
                <FormField label="缓解措施" span={2}>
                  <Textarea
                    rows={2}
                    aria-label="派生缓解措施"
                    disabled={submitting}
                    value={mitigationPlan}
                    onChange={(e) => setMitigationPlan(e.target.value)}
                    placeholder="填写初步缓解或预防计划…"
                    style={TEXTAREA_STYLE}
                  />
                </FormField>
              </>
            ) : null}

            {targetType === 'task' ? (
              <>
                <FormField label="优先级">
                  <RdSelect
                    aria-label="派生任务优先级"
                    disabled={submitting}
                    value={taskPriority}
                    onValueChange={(v) => setTaskPriority(v as IpdTaskPriority)}
                    style={{ ...INPUT_STYLE, width: '100%' }}
                    options={IPD_TASK_PRIORITIES.map((p) => ({ value: p, label: IPD_TASK_PRIORITY_LABELS[p] }))}
                  />
                </FormField>
                <FormField label="计划开始">
                  <Input
                    type="date"
                    aria-label="派生计划开始"
                    disabled={submitting}
                    value={plannedStart}
                    onChange={(e) => setPlannedStart(e.target.value)}
                    style={{ ...INPUT_STYLE, width: '100%' }}
                  />
                </FormField>
                <FormField label="计划完成" span={2}>
                  <Input
                    type="date"
                    aria-label="派生计划完成"
                    disabled={submitting}
                    value={plannedEnd}
                    onChange={(e) => setPlannedEnd(e.target.value)}
                    style={{ ...INPUT_STYLE, width: '100%' }}
                  />
                </FormField>
              </>
            ) : null}

            <FormField label="描述" span={2}>
              <Textarea
                rows={3}
                aria-label="派生描述"
                disabled={submitting}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                style={TEXTAREA_STYLE}
              />
            </FormField>
          </FormSection>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={submitting}
              onClick={() => onOpenChange(false)}
            >
              取消
            </Button>
            <Button
              type="submit"
              className="cs-btn--primary"
              data-action="confirm-derive"
              disabled={submitting}
            >
              {submitting ? '提交中…' : meta.submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
