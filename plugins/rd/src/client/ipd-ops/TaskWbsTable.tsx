import { Checkbox } from '@soundworkbench/workbench-kit/patterns';
import { ScrollableTable, Skeleton } from '../ui/WorkbenchDensity';
import React from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import {
  IPD_TASK_PRIORITY_LABELS,
  IPD_TASK_STATUS_LABELS,
  IPD_TASK_TYPE_LABELS,
  type IpdTaskPriority,
  type IpdTaskStatus,
  type IpdTaskTreeNode,
} from '../../shared/ipd-ops/index';
import {
  CARD_STYLE,
  IPD_OPS_TOKENS,
  NEUTRAL_BORDER,
  SECONDARY_BTN_STYLE,
  SemanticPill,
  TD_STYLE,
  TH_STYLE,
  type SemanticTone,
} from './sharedStyles';

const PRIORITY_TONE: Record<IpdTaskPriority, SemanticTone> = {
  P0: 'danger',
  P1: 'warning',
  P2: 'neutral',
};

const STATUS_TONE: Record<IpdTaskStatus, SemanticTone> = {
  todo: 'neutral',
  in_progress: 'info',
  blocked: 'danger',
  done: 'success',
  cancelled: 'neutral',
};

export interface TaskWbsTableProps {
  loading: boolean;
  visibleRows: IpdTaskTreeNode[];
  collapsedIds: Set<number>;
  selectedIds: Set<number>;
  projectOptions?: ReadonlyArray<{ projectId: string; projectName?: string }>;
  onToggleExpand: (taskId: number) => void;
  onToggleSelect: (taskId: number) => void;
  onToggleSelectAll: () => void;
  onAddSubtask: (node: IpdTaskTreeNode) => void;
  onEditTask: (node: IpdTaskTreeNode) => void;
}

export function TaskWbsTable({
  loading,
  visibleRows,
  collapsedIds,
  selectedIds,
  projectOptions = [],
  onToggleExpand,
  onToggleSelect,
  onToggleSelectAll,
  onAddSubtask,
  onEditTask,
}: TaskWbsTableProps) {
  const projectNames = new Map(projectOptions.map(({ projectId, projectName }) => [projectId, projectName]));
  const allVisibleSelected =
    visibleRows.length > 0 && visibleRows.every((r) => selectedIds.has(r.id));

  return (
    <ScrollableTable label="研发任务表" style={{ ...CARD_STYLE }}>
      <table style={{ width: '100%', borderCollapse: 'collapse' }} data-ipd-ops-table="tasks" aria-busy={loading}>
        <thead>
          <tr>
            <th style={{ ...TH_STYLE, width: 34, textAlign: 'center' }}>
              <Checkbox
                aria-label="全选研发任务"
                checked={allVisibleSelected}
                onCheckedChange={onToggleSelectAll}
              />
            </th>
            <th style={{ ...TH_STYLE, width: '38%' }}>任务编号 / WBS 层级标题</th>
            <th style={TH_STYLE}>类型 / 阶段</th>
            <th style={TH_STYLE}>优先级</th>
            <th style={TH_STYLE}>状态</th>
            <th style={TH_STYLE}>负责角色</th>
            <th style={TH_STYLE}>计划起止</th>
            <th style={TH_STYLE}>操作</th>
          </tr>
        </thead>
        <tbody>
          {loading && visibleRows.length === 0 ? (
            [0, 1, 2, 3].map((row) => (
              <tr key={row} aria-hidden="true">
                {[14, 210, 62, 42, 46, 66, 88, 44].map((width) => (
                  <td key={width} style={{ ...TD_STYLE, height: 49 }}><Skeleton width={width} /></td>
                ))}
              </tr>
            ))
          ) : visibleRows.length === 0 ? (
            <tr>
              <td colSpan={8} style={{ ...TD_STYLE, textAlign: 'center', color: IPD_OPS_TOKENS.textSecondary }}>
                暂无匹配的研发任务记录
              </td>
            </tr>
          ) : (
            visibleRows.map((node) => {
              const projectName = projectNames.get(node.projectId) || node.projectId;
              const hasChildren = node.children.length > 0;
              const isCollapsed = collapsedIds.has(node.id);
              const checked = selectedIds.has(node.id);
              return (
                <tr key={node.id} data-task-row={node.taskCode}>
                  <td style={{ ...TD_STYLE, textAlign: 'center' }}>
                    <Checkbox
                      aria-label={`选择任务 ${node.taskCode}`}
                      data-task-select={node.id}
                      checked={checked}
                      onCheckedChange={() => onToggleSelect(node.id)}
                    />
                  </td>
                  <td style={TD_STYLE}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, paddingLeft: node.depth * 20 }}>
                      {hasChildren ? (
                        <button
                          type="button"
                          aria-expanded={!isCollapsed}
                          aria-label={`${isCollapsed ? '展开' : '折叠'} ${projectName}：${node.title}（${node.taskCode}）`}
                          data-task-toggle={node.taskCode}
                          onClick={() => onToggleExpand(node.id)}
                          style={{
                            width: 22,
                            height: 22,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            border: NEUTRAL_BORDER,
                            borderRadius: 5,
                            background: IPD_OPS_TOKENS.surface,
                            color: IPD_OPS_TOKENS.textSecondary,
                            cursor: 'pointer',
                            flexShrink: 0,
                          }}
                        >
                          {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                        </button>
                      ) : (
                        <span style={{ width: 22, display: 'inline-block', flexShrink: 0 }} />
                      )}
                      <div style={{ minWidth: 0 }}>
                        <div title={node.title} style={{
                          fontWeight: 500, color: IPD_OPS_TOKENS.textPrimary, overflowWrap: 'anywhere',
                          display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 2, overflow: 'hidden',
                        }}>
                          {node.title}
                        </div>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 8,
                            flexWrap: 'wrap',
                            overflowWrap: 'anywhere',
                            fontSize: 11.5,
                            color: IPD_OPS_TOKENS.textSecondary,
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          <span>{node.taskCode}</span>
                          <span>{projectName}</span>
                          {hasChildren ? <span>{node.children.length} 项子任务</span> : null}
                          {node.rollupHint?.needsStatusSync && node.rollupHint.message ? (
                            <span data-rollup-hint="true" style={{ color: IPD_OPS_TOKENS.warning }}>
                              {node.rollupHint.message}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td style={TD_STYLE}>
                    <div style={{ fontSize: 12.5 }}>{IPD_TASK_TYPE_LABELS[node.taskType]}</div>
                    <div style={{ fontSize: 11.5, color: IPD_OPS_TOKENS.textSecondary }}>{node.phase}</div>
                  </td>
                  <td style={TD_STYLE}>
                    <SemanticPill
                      label={IPD_TASK_PRIORITY_LABELS[node.priority]}
                      tone={PRIORITY_TONE[node.priority]}
                    />
                  </td>
                  <td style={TD_STYLE}>
                    <SemanticPill
                      label={IPD_TASK_STATUS_LABELS[node.status]}
                      tone={STATUS_TONE[node.status]}
                    />
                  </td>
                  <td style={TD_STYLE}>
                    <div>{node.ownerRole}</div>
                    {node.assigneeName && node.assigneeName !== node.ownerRole ? (
                      <div style={{ fontSize: 11.5, color: IPD_OPS_TOKENS.textSecondary }}>
                        {node.assigneeName}
                      </div>
                    ) : null}
                  </td>
                  <td style={{ ...TD_STYLE, fontVariantNumeric: 'tabular-nums', fontSize: 12 }}>
                    {node.plannedStart || '—'} ~ {node.plannedEnd || '—'}
                  </td>
                  <td style={TD_STYLE}>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        data-add-subtask={node.taskCode}
                        style={{ ...SECONDARY_BTN_STYLE, height: 28, padding: '0 8px', fontSize: 12 }}
                        onClick={() => onAddSubtask(node)}
                      >
                        + 子任务
                      </button>
                      <button
                        type="button"
                        data-edit-task={node.taskCode}
                        style={{ ...SECONDARY_BTN_STYLE, height: 28, padding: '0 10px', fontSize: 12 }}
                        onClick={() => onEditTask(node)}
                      >
                        编辑
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </ScrollableTable>
  );
}
