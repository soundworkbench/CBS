import React, { useEffect, useRef, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  FormSection,
  Input,
} from '@soundworkbench/workbench-kit';
import { Alert, Button, Textarea } from '@soundworkbench/workbench-kit/patterns';
import {
  IPD_ISSUE_PRIORITIES,
  IPD_ISSUE_SEVERITIES,
  IPD_ISSUE_SEVERITY_LABELS,
  IPD_RISK_LEVELS,
  IPD_RISK_LEVEL_LABELS,
  IPD_TASK_PRIORITIES,
  IPD_TASK_PRIORITY_LABELS,
  type IpdDeriveResult,
  type IpdIssuePriority,
  type IpdIssueSeverity,
  type IpdLinkEntityType,
  type IpdRiskLevel,
  type IpdTaskPriority,
} from '../../shared/ipd-ops/index';
import { errorText } from '../api/feedback';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import { RdSelect } from '../ui/RdSelect';
import {
  deriveIssueFromRiskApi,
  deriveIssueFromTaskApi,
  deriveRiskFromIssueApi,
  deriveTaskFromWorkItemApi,
} from './ipdOpsApi';
import { assigneeFields, ResponsiblePersonPicker, type Person } from './ResponsiblePersonPicker';
import { INPUT_STYLE, IPD_OPS_TOKENS, NEUTRAL_BORDER, TEXTAREA_STYLE } from './sharedStyles';

export interface DeriveSourceInfo {
  entityType: IpdLinkEntityType;
  id: number;
  code: string;
  title: string;
  status: string;
  lockVersion: number;
  projectId: string;
  projectName?: string;
  stageName?: string;
  description?: string;
  assigneeName?: string;
  assigneeUserId?: string | null;
  assigneeDepartmentName?: string;
  priority?: string;
  severity?: string;
  riskLevel?: string;
  dueDate?: string | null;
  isComplaint?: boolean;
}

export interface WorkItemDeriveModalProps {
  open: boolean;
  source: DeriveSourceInfo;
  targetType: IpdLinkEntityType | null;
  onClose: () => void;
  onDerived: (result: IpdDeriveResult) => void;
}

const ROUTE_META: Record<
  string,
  { modalTitle: string; hint: string; titleFn: (t: string) => string; descPrefix: (c: string, t: string) => string }
> = {
  'task:issue': {
    modalTitle: '从研发任务派生问题',
    hint: '原任务将保留并自动标记为受阻、双方互挂双向链接',
    titleFn: (t) => `${t}受阻引发问题`,
    descPrefix: (c, t) => `衍生自研发任务 ${c}（${t}）。当前任务进度受阻，需定位根因并整改闭环。`,
  },
  'risk:issue': {
    modalTitle: '从项目风险派生问题',
    hint: '原风险将保留并自动标记为已触发，双方互挂双向链接',
    titleFn: (t) => `${t}已实际发生`,
    descPrefix: (c, t) => `由项目风险触发 ${c}（${t}）。需制定应急处置与根因修复方案。`,
  },
  'issue:risk': {
    modalTitle: '从问题缺陷派生风险',
    hint: '原问题继续闭环，双方互挂双向链接',
    titleFn: (t) => `${t}可能扩散或复发`,
    descPrefix: (c, t) => `衍生自问题缺陷 ${c}（${t}）。评估扩散、复发或整改措施的影响，纳入风险跟踪。`,
  },
  'issue:task': {
    modalTitle: '从问题缺陷派生任务',
    hint: '原问题继续闭环，派生任务完成进度将实时汇总至原问题',
    titleFn: (t) => `落实应对措施：${t}`,
    descPrefix: (c, t) => `衍生自问题缺陷 ${c}（${t}）。用于落实整改措施并反馈进度。`,
  },
  'risk:task': {
    modalTitle: '从项目风险派生任务',
    hint: '原风险继续跟踪，派生任务完成进度将实时汇总至原风险',
    titleFn: (t) => `落实应对措施：${t}`,
    descPrefix: (c, t) => `衍生自项目风险 ${c}（${t}）。用于落实缓解措施并反馈进度。`,
  },
};

function defaultSeverityFromRisk(level?: string): IpdIssueSeverity {
  if (level === 'high') return 'S1';
  if (level === 'low') return 'S3';
  return 'S2';
}

function defaultRiskLevelFromSeverity(severity?: string): IpdRiskLevel {
  if (severity === 'S0' || severity === 'S1') return 'high';
  if (severity === 'S3') return 'low';
  return 'medium';
}

function defaultTaskPriority(priority?: string): IpdTaskPriority {
  if (priority === 'P0' || priority === 'P1' || priority === 'P2') return priority;
  return 'P2';
}

export function WorkItemDeriveModal({
  open,
  source,
  targetType,
  onClose,
  onDerived,
}: WorkItemDeriveModalProps) {
  const routeKey = targetType ? `${source.entityType}:${targetType}` : '';
  const meta = ROUTE_META[routeKey];

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [stageName, setStageName] = useState('');
  const [pickedPerson, setPickedPerson] = useState<Person | null>(null);
  const [severity, setSeverity] = useState<IpdIssueSeverity>('S1');
  const [issuePriority, setIssuePriority] = useState<IpdIssuePriority>('P1');
  const [issueSourceType, setIssueSourceType] = useState<'hardware_dvt' | 'software_bug'>('hardware_dvt');
  const [riskLevel, setRiskLevel] = useState<IpdRiskLevel>('medium');
  const [mitigationPlan, setMitigationPlan] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [taskPriority, setTaskPriority] = useState<IpdTaskPriority>('P1');
  const [plannedStart, setPlannedStart] = useState('');
  const [plannedEnd, setPlannedEnd] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const sourceRef = useRef(source);
  sourceRef.current = source;

  useEffect(() => {
    if (!open || !targetType) return;
    const s = sourceRef.current;
    const m = ROUTE_META[`${s.entityType}:${targetType}`];
    if (!m) return;
    const shortTitle = s.title.slice(0, 200);
    setTitle(m.titleFn(shortTitle));
    const detail = s.isComplaint ? '' : (s.description ?? '').trim();
    const prefix = m.descPrefix(s.code, s.title);
    setDescription([prefix, detail].filter(Boolean).join('\n\n').slice(0, 4000));
    setStageName((s.stageName ?? '').trim());
    setPickedPerson(null);
    setSeverity(s.entityType === 'risk' ? defaultSeverityFromRisk(s.riskLevel) : 'S1');
    setIssuePriority(
      s.priority && IPD_ISSUE_PRIORITIES.includes(s.priority as IpdIssuePriority)
        ? (s.priority as IpdIssuePriority)
        : 'P1',
    );
    setIssueSourceType('hardware_dvt');
    setRiskLevel(defaultRiskLevelFromSeverity(s.severity));
    setMitigationPlan('');
    setDueDate('');
    setTaskPriority(defaultTaskPriority(s.priority));
    setPlannedStart('');
    setPlannedEnd(s.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(s.dueDate) ? s.dueDate : '');
    setErrorMsg(null);
  }, [open, targetType, source.entityType, source.id]);

  if (!open || !targetType || !meta) return null;

  const projectDisplay = formatProjectDisplayName(source.projectId, source.projectName);
  const currentPerson: Person = pickedPerson ?? {
    name: source.assigneeName ?? '',
    userId: source.assigneeUserId,
    departmentName: source.assigneeDepartmentName,
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (submitting || !title.trim()) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const common = {
        id: source.id,
        lockVersion: source.lockVersion,
        projectId: source.projectId,
        title: title.trim(),
        description: description.trim(),
        ...(stageName.trim() ? { stageName: stageName.trim() } : {}),
        ...(pickedPerson ? assigneeFields(pickedPerson) : {}),
      };
      let result: IpdDeriveResult;
      if (source.entityType === 'task' && targetType === 'issue') {
        result = await deriveIssueFromTaskApi({
          ...common,
          severity,
          priority: issuePriority,
          sourceType: issueSourceType,
        });
      } else if (source.entityType === 'risk' && targetType === 'issue') {
        result = await deriveIssueFromRiskApi({
          ...common,
          severity,
          priority: issuePriority,
          sourceType: issueSourceType,
        });
      } else if (source.entityType === 'issue' && targetType === 'risk') {
        result = await deriveRiskFromIssueApi({
          ...common,
          riskLevel,
          ...(mitigationPlan.trim() ? { mitigationPlan: mitigationPlan.trim() } : {}),
          ...(dueDate ? { dueDate } : {}),
        });
      } else {
        result = await deriveTaskFromWorkItemApi({
          ...common,
          sourceType: source.entityType as 'issue' | 'risk',
          priority: taskPriority,
          ...(plannedStart ? { plannedStart } : {}),
          ...(plannedEnd ? { plannedEnd } : {}),
        });
      }
      onDerived(result);
      onClose();
    } catch (err) {
      setErrorMsg(errorText(err, '派生关联单据失败'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !submitting) onClose(); }}>
      <DialogContent
        data-derive-modal={routeKey}
        style={{ maxWidth: 560, maxHeight: '86vh', overflowY: 'auto' }}
      >
        <DialogHeader>
          <DialogTitle>{meta.modalTitle}</DialogTitle>
          <DialogDescription>
            来源单据：{source.code} · {source.title}
          </DialogDescription>
        </DialogHeader>

        <div
          data-derive-hint={routeKey}
          style={{
            padding: '8px 12px',
            border: NEUTRAL_BORDER,
            borderRadius: 6,
            background: IPD_OPS_TOKENS.surfaceMuted,
            color: IPD_OPS_TOKENS.textSecondary,
            fontSize: 12.5,
            lineHeight: 1.5,
          }}
        >
          {meta.hint}
        </div>

        {errorMsg ? <Alert variant="destructive">{errorMsg}</Alert> : null}

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <FormSection title="预填信息" columns={2}>
            <FormField label="所属项目">
              <Input
                type="text"
                aria-label="派生所属项目"
                value={projectDisplay}
                disabled
                style={{ ...INPUT_STYLE, width: '100%', opacity: 0.78 }}
              />
            </FormField>
            <FormField label={targetType === 'risk' ? '验证节点' : '开发阶段'}>
              <Input
                type="text"
                aria-label="派生阶段节点"
                value={stageName}
                disabled={submitting}
                onChange={(e) => setStageName(e.target.value)}
                placeholder="如 开发、DVT、试产"
                style={{ ...INPUT_STYLE, width: '100%' }}
              />
            </FormField>
            <FormField label="标题" span={2} required>
              <Input
                type="text"
                aria-label="派生标题"
                value={title}
                disabled={submitting}
                maxLength={240}
                required
                onChange={(e) => setTitle(e.target.value)}
                style={{ ...INPUT_STYLE, width: '100%' }}
              />
            </FormField>
            <FormField label="负责人" span={2}>
              <ResponsiblePersonPicker
                label="派生负责人"
                disabled={submitting}
                value={currentPerson}
                onChange={setPickedPerson}
              />
            </FormField>

            {targetType === 'issue' ? (
              <>
                <FormField label="来源分类">
                  <RdSelect
                    aria-label="派生问题来源"
                    disabled={submitting}
                    value={issueSourceType}
                    onValueChange={(v) => setIssueSourceType(v as 'hardware_dvt' | 'software_bug')}
                    style={{ ...INPUT_STYLE, width: '100%' }}
                    options={[
                      { value: 'hardware_dvt', label: '研发问题' },
                      { value: 'software_bug', label: '软研缺陷' },
                    ]}
                  />
                </FormField>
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
                <FormField label="优先级" span={2}>
                  <RdSelect
                    aria-label="派生问题优先级"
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
                    aria-label="派生风险截止日期"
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
                <FormField label="计划完成">
                  <Input
                    type="date"
                    aria-label="派生任务计划完成"
                    disabled={submitting}
                    value={plannedEnd}
                    onChange={(e) => setPlannedEnd(e.target.value)}
                    style={{ ...INPUT_STYLE, width: '100%' }}
                  />
                </FormField>
                <FormField label="计划开始" span={2}>
                  <Input
                    type="date"
                    aria-label="派生任务计划开始"
                    disabled={submitting}
                    value={plannedStart}
                    onChange={(e) => setPlannedStart(e.target.value)}
                    style={{ ...INPUT_STYLE, width: '100%' }}
                  />
                </FormField>
              </>
            ) : null}

            <FormField label="描述与上下文" span={2}>
              <Textarea
                rows={4}
                aria-label="派生描述"
                disabled={submitting}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                style={TEXTAREA_STYLE}
              />
            </FormField>
          </FormSection>

          <DialogFooter>
            <Button type="button" variant="outline" disabled={submitting} onClick={onClose}>
              取消
            </Button>
            <Button type="submit" className="cs-btn--primary" data-action="confirm-derive" disabled={submitting}>
              {submitting ? '提交中…' : '确认派生'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
