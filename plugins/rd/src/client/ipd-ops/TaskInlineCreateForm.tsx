import { useDictionary } from '../admin-config/runtime';
import { TaskTextFields } from './TaskTextFields';
import { dismissOverlayFromButton } from '../ui/overlayStack';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import { ResponsiblePersonPicker, type Person } from './ResponsiblePersonPicker';
import { TaskRole } from './TaskRole';
import { RdSelect } from '../ui/RdSelect';
import React from 'react';
import {
  IPD_TASK_PRIORITIES,
  IPD_TASK_PRIORITY_LABELS,
  IPD_TASK_TYPES,
  IPD_TASK_TYPE_LABELS,
  type IpdTaskPriority,
  type IpdTaskRecord,
  type IpdTaskType,
} from '../../shared/ipd-ops/index';
import {
  RightDrawer,
  INPUT_STYLE,
  IPD_OPS_TOKENS,
  PRIMARY_BTN_STYLE,
  SECONDARY_BTN_STYLE,
} from './sharedStyles';

export interface TaskInlineCreateFormProps {
  projectId?: string;
  availableProjects: Array<{ projectId: string; projectName?: string }>;
  inlineParentTask: IpdTaskRecord | null;
  inlineProjectId: string;
  inlineTitle: string;
  inlineType: IpdTaskType;
  inlinePriority: IpdTaskPriority;
  inlinePhase: string;
  inlineOwner: Person;
  role: string;
  onRoleChange: (role: string) => void;
  submitting: boolean;
  onProjectIdChange: (val: string) => void;
  onTitleChange: (val: string) => void;
  onTypeChange: (val: IpdTaskType) => void;
  onPriorityChange: (val: IpdTaskPriority) => void;
  onPhaseChange: (val: string) => void;
  onOwnerChange: (val: Person) => void;
  onCancel: () => void;
  errorMsg?: string | null;
  onSubmit: (e: React.FormEvent<HTMLFormElement>) => void;
}

export function TaskInlineCreateForm({
  projectId,
  availableProjects,
  inlineParentTask,
  inlineProjectId,
  inlineTitle,
  inlineType,
  inlinePriority,
  inlinePhase,
  inlineOwner, role, onRoleChange,
  submitting,
  onProjectIdChange,
  onTitleChange,
  onTypeChange,
  onPriorityChange,
  onPhaseChange,
  onOwnerChange,
  errorMsg,
  onCancel,
  onSubmit,
}: TaskInlineCreateFormProps) {
  const types = useDictionary('task_type');
  return (
    <RightDrawer open drawerKey="task-create" title={inlineParentTask ? '新建子任务' : '新建任务'} onClose={onCancel}>
      <form
        onSubmit={onSubmit}
        data-ipd-ops-inline-create="task"
        style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
      >
        {errorMsg && <div role="alert" style={{ color: IPD_OPS_TOKENS.danger }}>{errorMsg}</div>}
        <div>
          {inlineParentTask ? (
            <span
              data-inherited-project={inlineParentTask.projectId}
              style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}
            >
              为父任务 <strong>{inlineParentTask.title}</strong> 添加子任务（所属项目：
              <strong>{formatProjectDisplayName(inlineParentTask.projectId, availableProjects.find(p => p.projectId === inlineParentTask.projectId)?.projectName)}</strong>）
            </span>
          ) : !projectId ? (
            availableProjects.length > 0 ? (
              <RdSelect
                aria-label="新任务所属项目"
                value={inlineProjectId}
                onValueChange={(nextValue) => onProjectIdChange(nextValue)}
                style={INPUT_STYLE}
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
                aria-label="新任务所属项目"
                placeholder="输入所属项目 ID…"
                value={inlineProjectId}
                onChange={(e) => onProjectIdChange(e.target.value)}
                style={INPUT_STYLE}
                required
              />
            )
          ) : null}
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
            gap: 10,
            alignItems: 'center',
          }}
        >
          <input
            type="text"
            aria-label="新任务标题"
            placeholder={
              inlineParentTask
                ? `为 ${inlineParentTask.taskCode} 添加子任务标题…`
                : '输入新研发任务标题…'
            }
            value={inlineTitle}
            onChange={(e) => onTitleChange(e.target.value)}
            style={{ ...INPUT_STYLE, gridColumn: '1 / -1', width: '100%' }}
            required
          />
          <RdSelect
            aria-label="新任务类型"
            value={inlineType}
            onValueChange={(nextValue) => onTypeChange(nextValue as IpdTaskType)}
            style={INPUT_STYLE}
            options={types.choices(IPD_TASK_TYPES.map(value => ({ value, label: IPD_TASK_TYPE_LABELS[value] })))}
          />
          <RdSelect
            aria-label="新任务优先级"
            value={inlinePriority}
            onValueChange={(nextValue) => onPriorityChange(nextValue as IpdTaskPriority)}
            style={INPUT_STYLE}
            options={IPD_TASK_PRIORITIES.map((p) => ({ value: p, label: IPD_TASK_PRIORITY_LABELS[p] }))}
          />
          <input
            type="text"
            aria-label="新任务阶段"
            placeholder="阶段（如 DVT）"
            value={inlinePhase}
            onChange={(e) => onPhaseChange(e.target.value)}
            style={INPUT_STYLE}
          />
        </div>
        <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit,minmax(min(180px,100%),1fr))' }}>
          <TaskRole value={role} onChange={onRoleChange} disabled={submitting} />
          <div>执行人（责任人）
            <ResponsiblePersonPicker label="新任务责任人" value={inlineOwner} onChange={onOwnerChange}
              placeholder="选择执行人" disabled={submitting} />
          </div>
        </div>
        <TaskTextFields />
        <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
          <button type="submit" disabled={submitting} style={PRIMARY_BTN_STYLE}>
            {submitting ? '创建中…' : '创建'}
          </button>
          <button type="button" style={SECONDARY_BTN_STYLE} onClick={dismissOverlayFromButton}>
            取消
          </button>
        </div>
      </form>
    </RightDrawer>
  );
}
