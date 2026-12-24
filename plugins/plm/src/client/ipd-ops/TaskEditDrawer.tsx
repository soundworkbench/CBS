import { useDictionary } from '../admin-config/runtime';
import { readTaskText, TaskTextFields } from './TaskTextFields';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import { TaskRole } from './TaskRole';
import { assigneeFields, ResponsiblePersonPicker, type Person } from './ResponsiblePersonPicker';
import { FormField, FormSection } from '@soundworkbench/workbench-kit';
import { Button } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import { dismissOverlayFromButton } from '../ui/overlayStack';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Lock } from 'lucide-react';
import {
  IPD_TASK_PRIORITIES,
  IPD_TASK_PRIORITY_LABELS,
  IPD_TASK_STATUSES,
  IPD_TASK_STATUS_LABELS,
  IPD_TASK_TYPES,
  IPD_TASK_TYPE_LABELS,
  type IpdDeriveResult,
  type IpdLinkEntityType,
  type IpdTaskPriority,
  type IpdTaskRecord,
  type IpdTaskStatus,
  type IpdTaskType,
  type IpdTaskUpdateInput,
  type IpdWorkItemLinksResponse,
  type WorkItemDocLink,
} from '../../shared/ipd-ops/index';
import { isUnlinkedProjectId } from '../ui/formatFileSize';
import { EntityCommentThread } from '../collab-ops/index';
import {
  DeleteRecordButton,
  INPUT_STYLE,
  IPD_OPS_TOKENS,
  NEUTRAL_BORDER,
  PRIMARY_BTN_STYLE,
  RightDrawer,
  SECONDARY_BTN_STYLE,
} from './sharedStyles';
import { WorkItemAttachmentsSection } from './WorkItemAttachmentsSection';
import { WorkItemHistorySection } from './WorkItemHistorySection';
import { WorkItemLinksSection } from './WorkItemLinksSection';

export interface TaskEditDrawerProps {
  task: IpdTaskRecord | null;
  readOnly?: boolean;
  projectName?: string;
  projectOptions?: { projectId: string; projectName?: string }[];
  allTasks: IpdTaskRecord[];
  submitting: boolean;
  errorMsg?: string | null;
  isVersionConflict?: boolean;
  onReload?: () => void;
  onDelete?: () => void;
  onClose: () => void;
  onSave: (taskId: number, input: IpdTaskUpdateInput) => Promise<void>;
  onDerived?: (result: IpdDeriveResult) => void;
  onLinksLoaded?: (response: IpdWorkItemLinksResponse) => void;
  onNavigatePath?: (path: string) => void;
}

function collectDescendantIds(allTasks: IpdTaskRecord[], rootId: number): Set<number> {
  const descendants = new Set<number>([rootId]);
  let added = true;
  while (added) {
    added = false;
    for (const item of allTasks) {
      if (
        item.parentTaskId !== null &&
        descendants.has(item.parentTaskId) &&
        !descendants.has(item.id)
      ) {
        descendants.add(item.id);
        added = true;
      }
    }
  }
  return descendants;
}

export interface TaskEditDrawerBodyProps {
  task: IpdTaskRecord;
  readOnly?: boolean;
  projectName?: string;
  projectOptions?: { projectId: string; projectName?: string }[];
  allTasks: IpdTaskRecord[];
  submitting: boolean;
  errorMsg?: string | null;
  isVersionConflict?: boolean;
  bridgeDrawerKey?: string;
  onDirtyChange?: (dirty: boolean) => void;
  onReload?: () => void;
  onDelete?: () => void;
  onClose?: () => void;
  onSave: (taskId: number, input: IpdTaskUpdateInput) => Promise<void>;
  onDerived?: (result: IpdDeriveResult) => void;
  onLinksLoaded?: (response: IpdWorkItemLinksResponse) => void;
  onNavigatePath?: (path: string) => void;
}

function taskControlValue(el: Element): string {
  if (el instanceof HTMLInputElement) {
    return el.type === 'checkbox' || el.type === 'radio' ? String(el.checked) : el.value;
  }
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
    return el.value;
  }
  return el.getAttribute('aria-valuetext') ?? el.textContent?.trim() ?? '';
}

function TaskDrawerBridge({
  drawerKey,
  onDirtyChange,
}: {
  drawerKey: string;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const markerRef = useRef<HTMLSpanElement | null>(null);

  useLayoutEffect(() => {
    const drawerEl = markerRef.current?.closest<HTMLElement>('[role="dialog"]');
    if (!drawerEl) return;
    drawerEl.setAttribute('data-ipd-ops-drawer', drawerKey);
    const selector = 'input:not([type="hidden"]), textarea, select:not([aria-hidden="true"]), [data-rd-select-trigger]';
    const initialValues = new Map<Element, string>();
    const changedInputs = new Set<Element>();
    let changedUnknown = false;

    for (const input of drawerEl.querySelectorAll(selector)) {
      if (input.closest('[role="dialog"]') === drawerEl) {
        initialValues.set(input, taskControlValue(input));
      }
    }
    onDirtyChange?.(false);

    const rememberControl = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element) || target.closest('[role="dialog"]') !== drawerEl) return;
      if (target.matches(selector) && !initialValues.has(target)) {
        initialValues.set(target, taskControlValue(target));
      }
    };
    const markChanged = (event: Event) => {
      if (!(event.target instanceof Element) || event.target.closest('[role="dialog"]') !== drawerEl) return;
      let source: Element = event.target;
      if (source instanceof HTMLSelectElement && source.getAttribute('aria-hidden') === 'true') {
        if (!event.bubbles) return;
        source = source.closest('.sw-select')?.querySelector('[data-rd-select-trigger]') ?? source;
      }
      const baseline = initialValues.get(source);
      if (baseline === undefined) changedUnknown = true;
      else if (baseline === taskControlValue(source)) changedInputs.delete(source);
      else changedInputs.add(source);
      onDirtyChange?.(changedUnknown || changedInputs.size > 0);
    };
    const handleEscapeCapture = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      const target = event.target instanceof Element ? event.target : drawerEl.ownerDocument.activeElement;
      if (!(target instanceof Element) || target.closest('[role="dialog"]') !== drawerEl) return;
      const expandedCombobox = target.closest('[role="combobox"][aria-expanded="true"]:not([data-state="open"])');
      if (expandedCombobox && drawerEl.contains(expandedCombobox)) {
        event.preventDefault();
      }
    };
    const win = drawerEl.ownerDocument.defaultView;
    win?.addEventListener('keydown', handleEscapeCapture, true);
    drawerEl.addEventListener('focusin', rememberControl, true);
    drawerEl.addEventListener('input', markChanged, true);
    drawerEl.addEventListener('change', markChanged, true);
    return () => {
      win?.removeEventListener('keydown', handleEscapeCapture, true);
      drawerEl.removeEventListener('focusin', rememberControl, true);
      drawerEl.removeEventListener('input', markChanged, true);
      drawerEl.removeEventListener('change', markChanged, true);
      onDirtyChange?.(false);
    };
  }, [drawerKey, onDirtyChange]);

  return <span ref={markerRef} hidden aria-hidden="true" />;
}

export function TaskEditDrawerBody({
  task,
  readOnly = false,
  projectName,
  projectOptions = [],
  allTasks,
  submitting,
  errorMsg,
  isVersionConflict = false,
  bridgeDrawerKey,
  onDirtyChange,
  onReload,
  onClose,
  onDelete,
  onSave,
  onDerived,
  onLinksLoaded,
  onNavigatePath,
}: TaskEditDrawerBodyProps) {
  const types = useDictionary('task_type');
  const [title, setTitle] = useState(task.title);
  const [projectId, setProjectId] = useState(task.projectId);
  const [parentId, setParentId] = useState(task.parentTaskId ? String(task.parentTaskId) : '');
  const [phase, setPhase] = useState(task.phase);
  const [taskType, setTaskType] = useState<IpdTaskType>(task.taskType);
  const [priority, setPriority] = useState<IpdTaskPriority>(task.priority);
  const [status, setStatus] = useState<IpdTaskStatus>(task.status);
  const [role, setRole] = useState(task.ownerRole ?? '');
  const [assignee, setAssignee] = useState<Person | null>(null);
  const [plannedStart, setPlannedStart] = useState(task.plannedStart ?? '');
  const [plannedEnd, setPlannedEnd] = useState(task.plannedEnd ?? '');
  const [progressDocLinks, setProgressDocLinks] = useState<WorkItemDocLink[]>([]);
  const [progressAttachmentIds, setProgressAttachmentIds] = useState<string[]>([]);
  const [progressAttachError, setProgressAttachError] = useState<string | null>(null);
  const [overdueDismissed, setOverdueDismissed] = useState(false);
  const [externalDeriveTarget, setExternalDeriveTarget] = useState<IpdLinkEntityType | null>(null);

  useEffect(() => {
    setTitle(task.title);
    setProjectId(task.projectId);
    setParentId(task.parentTaskId ? String(task.parentTaskId) : '');
    setPhase(task.phase);
    setTaskType(task.taskType);
    setPriority(task.priority);
    setStatus(task.status);
    setRole(task.ownerRole ?? '');
    setAssignee(null);
    setPlannedStart(task.plannedStart ?? '');
    setPlannedEnd(task.plannedEnd ?? '');
    setProgressDocLinks([]);
    setProgressAttachmentIds([]);
    setProgressAttachError(null);
  }, [task]);

  useEffect(() => {
    setOverdueDismissed(false);
    setExternalDeriveTarget(null);
  }, [task.id]);

  const showOverdueNotice =
    !overdueDismissed &&
    typeof task.overdueDays === 'number' &&
    task.overdueDays > 0 &&
    task.status !== 'done' &&
    task.status !== 'cancelled';
  const canDeriveFromTask = !readOnly && Boolean(task.projectId && !isUnlinkedProjectId(task.projectId));
  const projectLabel = formatProjectDisplayName(task.projectId, projectName);

  // P2-11: Only allow same-project non-descendant tasks as parent options.
  const eligibleParents = useMemo(() => {
    const excluded = collectDescendantIds(allTasks, task.id);
    return allTasks.filter((t) => t.projectId === projectId && !excluded.has(t.id));
  }, [allTasks, task, projectId]);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (readOnly) return;
    const textPatch = readTaskText(e.currentTarget, task);
    const hasProgressExtras = progressDocLinks.length > 0 || progressAttachmentIds.length > 0;
    let extraProgressPatch: Partial<IpdTaskUpdateInput> = {};
    if (hasProgressExtras) {
      const rawProgress = String(new FormData(e.currentTarget).get('progress') ?? '').trim();
      if (!rawProgress) {
        setProgressAttachError('请先填写任务进展内容，再随进展保存文档链接或图片附件');
        return;
      }
      setProgressAttachError(null);
      extraProgressPatch = {
        progress: rawProgress,
        ...(progressDocLinks.length > 0 && { docLinks: progressDocLinks }),
        ...(progressAttachmentIds.length > 0 && { attachmentIds: progressAttachmentIds }),
      };
    } else {
      setProgressAttachError(null);
    }
    await onSave(task.id, {
      ...(projectId && projectId !== task.projectId && { projectId }),
      title: title.trim(),
      ...textPatch,
      ...extraProgressPatch,
      parentTaskId: parentId ? Number(parentId) : null,
      phase: phase.trim() || '开发',
      taskType,
      priority,
      status,
      ...(role !== task.ownerRole && { ownerRole: role }),
      ...(assignee && assigneeFields(assignee)),
      plannedStart: plannedStart || null,
      plannedEnd: plannedEnd || null,
      lockVersion: task.lockVersion,
    });
  };

  return (
    <>
      {bridgeDrawerKey ? <TaskDrawerBridge drawerKey={bridgeDrawerKey} onDirtyChange={onDirtyChange} /> : null}
      {showOverdueNotice ? (
        <div
          data-task-overdue-reminder="true"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            padding: '10px 12px',
            marginBottom: 10,
            border: NEUTRAL_BORDER,
            borderRadius: 8,
            background: IPD_OPS_TOKENS.surfaceMuted,
            color: IPD_OPS_TOKENS.textPrimary,
            fontSize: 12.5,
            lineHeight: 1.5,
          }}
        >
          <span>
            该任务已超期 {task.overdueDays} 天，系统不会自动建单，请由负责人判断是否需要派生问题或风险
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {!readOnly ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                data-action="overdue-derive-issue"
                disabled={!canDeriveFromTask}
                onClick={() => setExternalDeriveTarget('issue')}
              >
                一键派生问题
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              data-action="dismiss-overdue-reminder"
              onClick={() => setOverdueDismissed(true)}
            >
              暂不派生（忽略本次提醒）
            </Button>
          </div>
        </div>
      ) : null}
      {task.sourceRiskId && <a href={`/plm/ipd/risks?riskId=${task.sourceRiskId}`}>查看来源风险</a>}
      {readOnly ? (
        <div
          data-task-readonly-hint="true"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            padding: '8px 10px',
            border: NEUTRAL_BORDER,
            borderRadius: 8,
            background: IPD_OPS_TOKENS.surfaceMuted,
            color: IPD_OPS_TOKENS.textSecondary,
            fontSize: 12,
            lineHeight: 1.5,
          }}
        >
          <Lock size={13} aria-hidden />
          <span>当前账号为只读权限，仅可查看任务详情。</span>
        </div>
      ) : null}
      {task.sourceSystem === 'meegle' ? (
        <div
          data-meegle-sync-hint="task"
          style={{
            padding: '8px 10px',
            marginBottom: 10,
            border: NEUTRAL_BORDER,
            borderRadius: 8,
            background: IPD_OPS_TOKENS.surfaceMuted,
            color: IPD_OPS_TOKENS.textSecondary,
            fontSize: 12,
            lineHeight: 1.5,
          }}
        >
          来自飞书项目同步：本地修改将在飞书增量同步时自动保留，不被覆盖。
        </div>
      ) : null}
      <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {errorMsg ? (
          <div
            role="alert"
            data-drawer-error="task"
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
            {isVersionConflict && onReload ? (
              <button
                type="button"
                data-action="reload-latest-task"
                onClick={onReload}
                style={{ ...SECONDARY_BTN_STYLE, height: 28, fontSize: 12, flexShrink: 0 }}
              >
                刷新最新
              </button>
            ) : null}
          </div>
        ) : null}

        <fieldset disabled={readOnly} style={{ border: 0, padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <FormSection title="基本信息" columns={2}>
            {task.sourceSystem === 'meegle' && (
              <FormField label="所属项目" span={2}>
                <RdSelect
                  aria-label="任务所属项目"
                  value={projectId}
                  disabled={readOnly || submitting}
                  onValueChange={next => { setProjectId(next); setParentId(''); }}
                  style={{ ...INPUT_STYLE, width: '100%' }}
                  options={projectOptions.map(p => ({
                    value: p.projectId, label: formatProjectDisplayName(p.projectId, p.projectName),
                  }))}
                />
              </FormField>
            )}
            <FormField label="任务标题" span={2} required>
              <input
                type="text"
                aria-label="编辑任务标题"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                style={{ ...INPUT_STYLE, width: '100%' }}
                required
              />
            </FormField>
            <FormField label="任务状态">
              <RdSelect
                aria-label="编辑任务状态"
                disabled={readOnly || submitting}
                value={status}
                onValueChange={(nextValue) => setStatus(nextValue as IpdTaskStatus)}
                style={{ ...INPUT_STYLE, width: '100%' }}
                options={IPD_TASK_STATUSES.map((st) => ({ value: st, label: IPD_TASK_STATUS_LABELS[st] }))}
              />
            </FormField>
            <FormField label="优先级">
              <RdSelect
                aria-label="编辑优先级"
                disabled={readOnly || submitting}
                value={priority}
                onValueChange={(nextValue) => setPriority(nextValue as IpdTaskPriority)}
                style={{ ...INPUT_STYLE, width: '100%' }}
                options={IPD_TASK_PRIORITIES.map((p) => ({ value: p, label: IPD_TASK_PRIORITY_LABELS[p] }))}
              />
            </FormField>
            <FormField label="任务类型">
              <RdSelect
                aria-label="编辑任务类型"
                disabled={readOnly || submitting}
                value={taskType}
                onValueChange={(nextValue) => setTaskType(nextValue as IpdTaskType)}
                style={{ ...INPUT_STYLE, width: '100%' }}
                options={types.choices(IPD_TASK_TYPES.map(value => ({ value, label: IPD_TASK_TYPE_LABELS[value] })), task.taskType)}
              />
            </FormField>
            <FormField label="所属阶段">
              <input
                type="text"
                aria-label="编辑所属阶段"
                value={phase}
                onChange={(e) => setPhase(e.target.value)}
                style={{ ...INPUT_STYLE, width: '100%' }}
              />
            </FormField>
            <FormField label="上级父任务" hint="仅限同项目且非子孙任务" span={2}>
              <RdSelect
                aria-label="编辑父任务"
                disabled={readOnly || submitting}
                value={parentId}
                onValueChange={(nextValue) => setParentId(nextValue)}
                style={{ ...INPUT_STYLE, width: '100%' }}
                options={[
                  { value: '', label: '无（顶级 WBS 任务）' },
                  ...eligibleParents.map((t) => ({ value: String(t.id), label: `${t.taskCode} · ${t.title}` })),
                ]}
              />
            </FormField>
          </FormSection>

          <FormSection title="执行与排期" columns={2}>
            <TaskRole value={role} onChange={setRole} disabled={readOnly || submitting} />
            <FormField label="执行人（责任人）" hint="保存或变更责任人后将自动发送飞书指派通知">
              <ResponsiblePersonPicker
                label="任务责任人"
                disabled={readOnly || submitting}
                onChange={setAssignee}
                value={assignee ?? { name: task.assigneeName, userId: task.assigneeUserId, departmentName: task.assigneeDepartmentName }}
              />
            </FormField>
            <FormField label="计划开始">
              <input
                type="date"
                aria-label="计划开始"
                value={plannedStart}
                onChange={(e) => setPlannedStart(e.target.value)}
                style={{ ...INPUT_STYLE, width: '100%' }}
              />
            </FormField>
            <FormField label="计划完成">
              <input
                type="date"
                aria-label="计划完成"
                value={plannedEnd}
                onChange={(e) => setPlannedEnd(e.target.value)}
                style={{ ...INPUT_STYLE, width: '100%' }}
              />
            </FormField>
          </FormSection>

          <FormSection title="描述与进展" columns={2}>
            <TaskTextFields key={task.id} task={task} />
          </FormSection>
        </fieldset>

        {progressAttachError ? (
          <div
            role="alert"
            data-task-progress-attach-error="true"
            style={{
              padding: '8px 10px',
              border: NEUTRAL_BORDER,
              borderRadius: 6,
              background: 'color-mix(in srgb, var(--destructive) 10%, var(--card))',
              color: IPD_OPS_TOKENS.danger,
              fontSize: 12,
            }}
          >
            {progressAttachError}
          </div>
        ) : null}

        <WorkItemAttachmentsSection
          entityType="task"
          entityId={task.id}
          docLinks={progressDocLinks}
          onDocLinksChange={setProgressDocLinks}
          attachmentIds={progressAttachmentIds}
          onAttachmentIdsChange={setProgressAttachmentIds}
          readOnly={readOnly}
          title="进展文档链接与图片附件"
          hint="填写任务进展后，可随本次进展一并保存文档链接与图片附件"
        />

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
          <button
            type="button"
            style={SECONDARY_BTN_STYLE}
            onClick={bridgeDrawerKey && onClose ? () => onClose() : dismissOverlayFromButton}
          >
            {readOnly ? '关闭' : '取消'}
          </button>
          {!readOnly && onDelete && !task.sourceRiskId && task.sourceSystem === 'native' && !task.externalWorkItemId &&
            <DeleteRecordButton key={task.id} kind="任务" title={task.title} busy={submitting} onDelete={onDelete} />}
          {!readOnly && (
            <button type="submit" disabled={submitting} style={PRIMARY_BTN_STYLE}>
              {submitting ? '保存中…' : '保存变更'}
            </button>
          )}
        </div>
      </form>
      <div style={{ marginTop: 12 }}>
        <WorkItemLinksSection
          source={{
            entityType: 'task',
            id: task.id,
            lockVersion: task.lockVersion,
            projectId: task.projectId,
            projectLabel,
            code: task.taskCode,
            title: task.title,
            description: task.description ?? undefined,
            stageName: task.phase,
            assignee: {
              name: task.assigneeName,
              userId: task.assigneeUserId,
              departmentName: task.assigneeDepartmentName,
            },
            priority: task.priority,
          }}
          status={task.status}
          readOnly={readOnly}
          externalDeriveTarget={externalDeriveTarget}
          onExternalDeriveHandled={() => setExternalDeriveTarget(null)}
          onDerived={onDerived}
          onLinksLoaded={onLinksLoaded}
          onNavigatePath={onNavigatePath}
        />
      </div>
      <div style={{ marginTop: 12 }}>
        <WorkItemHistorySection
          entityType="task"
          entityId={task.id}
          refreshKey={task.lockVersion}
        />
      </div>
      <div style={{ marginTop: 12 }} data-drawer-comments="task">
        <EntityCommentThread
          entityType="task"
          entityId={String(task.id)}
          entityTitle={task.title}
          projectId={task.projectId}
        />
      </div>
      <div
        data-drawer-sync-meta="task"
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
        <span>任务编号：{task.taskCode}</span>
        <span>同步来源：<span>{task.sourceSystem === 'meegle'
          ? (task.localEditedFields && task.localEditedFields.length > 0 ? '飞书同步 · 已编辑' : '飞书同步')
          : '本地创建'}</span></span>
      </div>
    </>
  );
}

export function TaskEditDrawer({
  task,
  readOnly = false,
  projectName,
  projectOptions = [],
  allTasks,
  submitting,
  errorMsg,
  isVersionConflict = false,
  onReload,
  onClose, onDelete,
  onSave,
  onDerived,
  onLinksLoaded,
  onNavigatePath,
}: TaskEditDrawerProps) {
  return (
    <RightDrawer
      open={Boolean(task)}
      title={task ? (readOnly ? `任务详情 ${task.taskCode}` : `编辑任务 ${task.taskCode}`) : '编辑任务'}
      subtitle={task ? `项目 ${formatProjectDisplayName(task.projectId, projectName)} · 乐观锁版本 v${task.lockVersion}` : undefined}
      drawerKey="task"
      onClose={onClose}
    >
      {task ? (
        <TaskEditDrawerBody
          task={task}
          readOnly={readOnly}
          projectName={projectName}
          projectOptions={projectOptions}
          allTasks={allTasks}
          submitting={submitting}
          errorMsg={errorMsg}
          isVersionConflict={isVersionConflict}
          onReload={onReload}
          onClose={onClose}
          onDelete={onDelete}
          onSave={onSave}
          onDerived={onDerived}
          onLinksLoaded={onLinksLoaded}
          onNavigatePath={onNavigatePath}
        />
      ) : null}
    </RightDrawer>
  );
}
