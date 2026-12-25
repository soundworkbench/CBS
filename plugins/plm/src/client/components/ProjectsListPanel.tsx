import { locked } from '../../shared/adminConfig';
import { useDictionary, useLedger } from '../admin-config/runtime';
import React, { useState } from 'react';
import { ProjectName, ProjectChoice, ProjectManager, type ProjectEditor } from './ProjectInlineEdit';
import { ArrowUpRight, Star, Trash2 } from 'lucide-react';
import { BatchDeleteProjectsDialog, RowDeleteProjectButton } from './BatchDeleteProjectsDialog';
import type { CollectionColumnOption, CollectionSort } from '@soundworkbench/workbench-kit';
import {
  Button, Checkbox, EmptyState, StatusPill, type WorkbenchColumn,
} from '@soundworkbench/workbench-kit/patterns';
import {
  ariaSort, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableSortButton,
} from '@soundworkbench/workbench-kit/table';
import { flowStages, PROJECT_STAGES, reviewState, supportsAiPrereviewFlow, type OpenProject, type ProjectFlow, type ProjectRow } from './projectModel';
import type { StageKey } from '../../shared/ipd/planCompletionRate';
import type { RdProject } from '../../shared/types';
import {
  getProjectStagesForTemplate, stageTemplateKey, formatPlanRate,
  resolveProjectGradeLabel,
  resolveStageDates,
  resolveWarningLevel,
  warningLevelMeta,
} from '../../shared/projectStages';

function reviewColumns(open: OpenProject, flow: ProjectFlow) {
  const stages = flowStages(flow);
  return stages.map(({ key: stageKey, label: stage }) => ({
    key: 'stage:' + stage,
    stageKey,
    header: stage,
    cell(row: ProjectRow) {
      const group = row.groupsByKey.get(stageKey);
      if (!group || (stages !== PROJECT_STAGES && !group.summary.total && group.summary.status !== 'not_applicable')) {
        return <span className="rd-review-empty" data-stage-na={stageKey} style={{ color: 'var(--muted-foreground)' }}>—</span>;
      }
      const { summary } = group;
      const applicable = (node: ProjectRow['nodes'][number]) => node.s !== 'skipped';
      const children = group.children.filter(applicable);
      const gates = group.gates.filter(applicable);
      const { label, tone, done, total } = summary;
      const matches = (node: ProjectRow['nodes'][number]) => reviewState([node]).tone === tone;
      const target = gates.find(matches) ?? children.find(matches)
        ?? gates.find(n => n.s !== 'finished') ?? children.find(n => n.s !== 'finished') ?? gates[0] ?? children[0];
      const title = [stage, '已完成 ' + done + '/' + total, target?.n].filter(Boolean).join(' · ');
      return <StatusPill minWidth={72} className="rd-review" tone={tone} title={title}
        onClick={target ? () => open(row.project, 'review', target.k) : undefined}>{label}</StatusPill>;
    },
  }));
}

// The admin ledger only knows the standard stages. Keep template columns in
// flow order and their visibility separate, even when labels overlap.
export function useProjectLedger(flow: ProjectFlow, external: Record<string, boolean> | undefined, clear: () => void) {
  const [preferences, setPreferences] = useState<Partial<Record<ProjectFlow, Record<string, boolean>>>>({});
  const ledger = useLedger('projects', external, reset => {
    if (reset) setPreferences({});
    clear();
  });
  const stages = flowStages(flow);
  if (stages === PROJECT_STAGES) return ledger;
  const stageKeys = stages.map(s => 'stage:' + s.label);
  const visibility = Object.fromEntries(stageKeys.map(key => [key, preferences[flow]?.[key] !== false]));
  return {
    ...ledger,
    visibility: { ...ledger.visibility, ...visibility },
    change(next: Record<string, boolean>) {
      setPreferences(prev => ({ ...prev, [flow]: Object.fromEntries(stageKeys.map(key => [key, next[key] !== false])) }));
      const common = { ...ledger.visibility };
      for (const key of Object.keys(common)) {
        if ((supportsAiPrereviewFlow(flow) || key !== 'ai') && !key.startsWith('stage:')) common[key] = next[key] !== false;
      }
      if (Object.keys(common).some(key => common[key] !== ledger.visibility[key])) ledger.change(common);
    },
    order(columns: WorkbenchColumn<ProjectRow>[]) {
      return [...ledger.order(columns.filter(c => !c.key.startsWith('stage:'))),
        ...columns.filter(c => c.key.startsWith('stage:'))];
    },
  };
}

function categoryTone(category: ProjectRow['category']): 'ok' | 'info' | 'warn' | 'quiet' {
  if (category === '已结项') return 'ok';
  if (category === '已暂停') return 'warn';
  if (category === '维护中') return 'quiet';
  return 'info';
}

export interface ProjectColumnsOptions {
  editor?: ProjectEditor;
  categories?: { value: string; label: string; disabled?: boolean }[];
  dateStage?: 'current' | StageKey;
  onOpenPlanAudit?: (project: RdProject) => void;
}

export function useProjectColumns(
  all: ProjectRow[], open: OpenProject, visibility: Record<string, boolean>,
  onChange: (next: Record<string, boolean>) => void, flow: ProjectFlow = '全部',
  options?: ProjectColumnsOptions,
) {
  const editor = options?.editor;
  const categoryConfig = useDictionary('project_category');
  const reviews = React.useMemo(() => reviewColumns(open, flow), [open, flow]);
  const productLine = ({ project }: ProjectRow) => project.ln || '未分线';
  const dateStage = options?.dateStage ?? 'current';
  const onOpenPlanAudit = options?.onOpenPlanAudit;
  const stageDatesFor = (row: ProjectRow) => {
    const targetKey = dateStage === 'current' ? row.stageKey : dateStage;
    const fallbackEnd = row.groupsByKey.get(targetKey as ProjectRow['stageKey'])?.end ?? null;
    return resolveStageDates(row.project, targetKey, fallbackEnd);
  };
  const core: WorkbenchColumn<ProjectRow>[] = [
    { key: 'project', header: '项目', accessor: row => row.project.n, cell: ({ project: p }) => {
      const priority = resolveProjectGradeLabel(p) === '公司级';
      const link = <button type="button" className="rd-row-link" data-open-proj={p.id}
        data-company-priority={priority ? 'true' : undefined} onClick={e => { e.stopPropagation(); open(p); }}>
        {priority && <Star size={13} fill="currentColor" aria-hidden="true" />}{p.n}
        <ArrowUpRight size={14} aria-hidden="true" />
      </button>;
      return editor ? <ProjectName key={p.lockVersion} project={p} disabled={editor.busy.has(p.id)}
        save={change => editor.save(p, change)}>{link}</ProjectName> : link;
    } },
    { key: 'productLine', header: '产品线', accessor: productLine, cell: row => {
      const text = <span className="rd-product-line rd-col-nowrap">{productLine(row)}</span>;
      if (!editor) return text;
      const { project } = row;
      const lines = project.ln ? editor.lineOptions : [{ value: '', label: '未分线', disabled: true }, ...editor.lineOptions];
      return <ProjectChoice label="产品线" value={project.ln || ''} options={lines} disabled={editor.busy.has(project.id)}
        onChoose={productLine => editor.save(project, { productLine })}>{text}</ProjectChoice>;
    } },
    { key: 'projectGrade', header: '项目等级', accessor: row => resolveProjectGradeLabel(row.project), cell: ({ project }) => {
      const grade = resolveProjectGradeLabel(project);
      const pill = <span data-project-grade={grade}>
        <StatusPill tone={grade === '公司级' ? 'warn' : 'quiet'}>{grade}</StatusPill>
      </span>;
      return editor ? <ProjectChoice label="项目等级" value={grade} disabled={editor.busy.has(project.id)}
        options={['公司级', '部门级'].map(value => ({ value, label: value }))}
        onChoose={value => editor.save(project, { isKeyProject: value === '公司级' })}>{pill}</ProjectChoice> : pill;
    } },
    { key: 'category', header: '项目状态', accessor: row => row.category, cell: ({ category, project }) => {
      const pill = <StatusPill tone={categoryConfig.tone(category) ?? categoryTone(category)}>{categoryConfig.label(category)}</StatusPill>;
      return editor ? <ProjectChoice label="项目状态" value={category} disabled={editor.busy.has(project.id)}
        options={options?.categories ?? []} onChoose={value => editor.save(project, { projectCategory: value as typeof category })}>
        {pill}</ProjectChoice> : pill;
    } },
    { key: 'stage', header: '阶段', accessor: row => row.stage, cell: ({ stage, project }) => {
      const pill = <StatusPill tone="info">{stage}</StatusPill>;
      return editor ? <ProjectChoice label="阶段" value={stage} disabled={editor.busy.has(project.id)}
        options={getProjectStagesForTemplate(stageTemplateKey(project)).map(({ label }) => ({ label, value: label }))}
        onChoose={stage => editor.save(project, { stage })}>{pill}</ProjectChoice> : pill;
    } },
    { key: 'owner', header: '负责人', cell: ({ project, owner }) => editor
      ? <ProjectManager value={owner} disabled={editor.busy.has(project.id)} save={change => editor.save(project, change)} />
      : <span className="rd-col-nowrap">{owner}</span> },
    {
      key: 'planCompletionRate',
      header: '计划完成率',
      align: 'right',
      accessor: row => row.project.planCompletionRate ?? -1,
      cell: row => {
        const text = formatPlanRate(row.project.planCompletionRate);
        return (
          <button
            type="button"
            className="rd-row-link rd-col-nowrap"
            data-plan-rate-trigger={row.project.id}
            style={{
              fontVariantNumeric: 'tabular-nums',
              justifyContent: 'flex-end',
              fontWeight: row.project.planCompletionRate != null ? 500 : 400,
              color: row.project.planCompletionRate != null ? 'var(--foreground)' : 'var(--muted-foreground)',
            }}
            onClick={(e) => {
              e.stopPropagation();
              onOpenPlanAudit?.(row.project);
            }}
          >
            {text}
          </button>
        );
      },
    },
    {
      key: 'warningLevel',
      header: '预警等级',
      accessor: row => resolveWarningLevel(row.project),
      cell: row => {
        const level = resolveWarningLevel(row.project);
        const info = warningLevelMeta(level);
        if (!info.tone) {
          return (
            <span
              className="rd-col-nowrap"
              data-warning-level={level}
              style={{ color: 'var(--muted-foreground)' }}
            >
              —
            </span>
          );
        }
        return (
          <span data-warning-level={level}>
            <StatusPill tone={info.tone}>
              {info.label}
            </StatusPill>
          </span>
        );
      },
    },
    {
      key: 'stagePlannedEnd',
      header: '阶段计划完成日',
      align: 'right',
      cell: row => {
        const { plannedEnd } = stageDatesFor(row);
        return (
          <span
            className="rd-col-nowrap"
            data-stage-planned-end={row.project.id}
            style={{
              fontVariantNumeric: 'tabular-nums',
              color: plannedEnd ? 'var(--foreground)' : 'var(--muted-foreground)',
            }}
          >
            {plannedEnd ?? '—'}
          </span>
        );
      },
    },
    {
      key: 'stageActualEnd',
      header: '阶段实际完成日',
      align: 'right',
      cell: row => {
        const { actualEnd } = stageDatesFor(row);
        return (
          <span
            className="rd-col-nowrap"
            data-stage-actual-end={row.project.id}
            style={{
              fontVariantNumeric: 'tabular-nums',
              color: actualEnd ? 'var(--foreground)' : 'var(--muted-foreground)',
            }}
          >
            {actualEnd ?? '—'}
          </span>
        );
      },
    },
    { key: 'date', header: '计划发布与延期', cell: row => <span className="rd-cell-inline rd-col-nowrap" style={{ fontVariantNumeric: 'tabular-nums' }}>
      <span>{row.end || '待排期'}</span>
      {row.delay > 0 && <StatusPill tone="danger">延期 {row.delay} 天</StatusPill>}
    </span> },
  ];
  const columns: WorkbenchColumn<ProjectRow>[] = [...core, ...reviews];
  if (supportsAiPrereviewFlow(flow)) columns.push({
    key: 'ai', header: '预审', cell: (row: ProjectRow) =>
      <Button size="sm" variant="ghost" className={row.risk === '延期阻塞' ? 'rd-ai-alert' : undefined}
        onClick={() => open(row.project, 'ai')}>AI 预审</Button>,
  });
  const allColumns: CollectionColumnOption<ProjectRow>[] = columns.map(c => ({
    key: c.key,
    label: String(c.header),
    primary: c.key === 'project',
    locked: c.key === 'project' || locked.projects.includes(c.key),
  }));
  const visible = columns.filter(c => visibility[c.key] !== false).map(column => {
    if (column.key === 'productLine') {
      return { ...column, header: <span className="rd-product-line">{column.header}</span> };
    }
    if (column.key.startsWith('stage:')) {
      return { ...column, header: <span className="rd-align-center" data-stage-header={column.key}>{column.header}</span> };
    }
    return column;
  });
  return { columns: visible, allColumns };
}

const BATCH_DELETE_LIMIT = 20;

export function ProjectsListPanel({
  rows,
  filtered,
  columns,
  selected,
  setSelected,
  sort,
  sortKeys,
  onSortChange,
  canDeleteProject = false,
  onProjectsChanged,
}: {
  selected: Set<string>;
  setSelected: (next: Set<string>) => void;
  rows: ProjectRow[];
  filtered: ProjectRow[];
  columns: WorkbenchColumn<ProjectRow>[];
  sort?: CollectionSort | null;
  sortKeys?: readonly string[];
  onSortChange?: (next: CollectionSort | null) => void;
  canDeleteProject?: boolean;
  onProjectsChanged?: () => Promise<void> | void;
}) {
  const [notice, setNotice] = useState('');
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false);
  const chosen = filtered.filter(row => selected.has(row.project.id));
  function toggle(targets: ProjectRow[], checked: boolean) {
    const next = new Set(selected);
    for (const { project } of targets) {
      if (checked) next.add(project.id);
      else next.delete(project.id);
    }
    setNotice('');
    setSelected(next);
  }
  function handleOpenBatchDelete() {
    if (!chosen.length) return;
    if (chosen.length > BATCH_DELETE_LIMIT) {
      setNotice(`单批最多删除 ${BATCH_DELETE_LIMIT} 个项目，当前已选 ${chosen.length} 个，请分批操作`);
      return;
    }
    setNotice('');
    setBatchDeleteOpen(true);
  }
  return <div className="rd-project-list" onClick={event => {
    const target = event.target as Element;
    if (target.closest('button,input,td:first-child,[data-inline-active]')) return;
    const edit = target.closest('td')?.querySelector<HTMLButtonElement>('.rd-inline-choice, .rd-inline-manager button');
    if (edit) edit.click();
    else target.closest('tr')?.querySelector<HTMLButtonElement>('[data-open-proj]')?.click();
  }}>
    {!!chosen.length && <div className="rd-project-tools" role="toolbar" aria-label="批量操作">
      已选 {chosen.length} 个项目
      <Button variant="outline" size="sm" onClick={() => toggle(filtered, true)}>选中全部筛选结果</Button>
      <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>取消选择</Button>
      <Button variant="ghost" size="sm" onClick={async () => {
        const data = chosen.map(({ project, owner, end, risk }) =>
          [project.id, project.n, project.ln, owner, end, risk].map(value => String(value ?? '').replace(/[\t\r\n]/g, ' ')).join('\t'));
        try {
          await navigator.clipboard.writeText(data.join('\n'));
          setNotice('已复制 ' + chosen.length + ' 个项目');
        } catch {
          setNotice('无法复制，请检查剪贴板权限');
        }
      }}>复制项目清单</Button>
      {canDeleteProject && (
        <Button
          variant="outline"
          size="sm"
          data-batch-delete-projects="true"
          style={{ color: 'var(--color-danger)', borderColor: 'var(--color-danger)' }}
          onClick={handleOpenBatchDelete}
        >
          <Trash2 size={14} aria-hidden="true" />
          移入回收站
        </Button>
      )}
      <span role="status">{notice}</span>
    </div>}
    <Table aria-label="项目清单">
        <TableHeader>
          <TableRow>
            <TableHead scope="col" className="rd-col-check">
              <span onClick={e => e.stopPropagation()}>
                <Checkbox
                  aria-label="全选本页"
                  disabled={!rows.length}
                  checked={!!rows.length && rows.every(r => selected.has(r.project.id))}
                  onCheckedChange={checked => toggle(rows, checked === true)}
                />
              </span>
            </TableHead>
            {columns.map(column => {
              const sortable = Boolean(onSortChange && sortKeys?.includes(column.key));
              const direction = sortable && sort?.key === column.key ? sort.direction : undefined;
              return (
                <TableHead key={column.key} scope="col" align={column.align} aria-sort={ariaSort(direction)}>
                  {sortable ? (
                    <TableSortButton
                      direction={direction}
                      onSort={next => onSortChange!(next ? { key: column.key, direction: next } : null)}
                    >
                      {column.header}
                    </TableSortButton>
                  ) : column.header}
                </TableHead>
              );
            })}
            {canDeleteProject && <TableHead scope="col" align="right">操作</TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length ? rows.map(row => (
            <TableRow key={row.project.id} data-selected={selected.has(row.project.id)}>
              <TableCell className="rd-col-check">
                <span onClick={e => e.stopPropagation()}>
                  <Checkbox
                    aria-label={'选择 ' + row.project.n}
                    checked={selected.has(row.project.id)}
                    onCheckedChange={checked => toggle([row], checked === true)}
                  />
                </span>
              </TableCell>
              {columns.map(column => (
                <TableCell key={column.key} align={column.align}>
                  {column.cell(row)}
                </TableCell>
              ))}
              {canDeleteProject && (
                <TableCell align="right">
                  <RowDeleteProjectButton
                    projectId={row.project.id}
                    name={row.project.n}
                    lockVersion={row.project.lockVersion ?? 1}
                    source={row.project.source}
                    onDeleted={async () => {
                      const next = new Set(selected);
                      next.delete(row.project.id);
                      setSelected(next);
                      setNotice(`已移入回收站：${row.project.n}`);
                      await onProjectsChanged?.();
                    }}
                  />
                </TableCell>
              )}
            </TableRow>
          )) : (
            <TableRow>
              <TableCell colSpan={columns.length + (canDeleteProject ? 2 : 1)} className="sw-table-empty">
                <EmptyState title="当前筛选条件下暂无项目" />
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
      {canDeleteProject && (
        <BatchDeleteProjectsDialog
          open={batchDeleteOpen}
          projects={chosen.map(row => row.project)}
          onOpenChange={setBatchDeleteOpen}
          onCompleted={async res => {
            if (res.deleted.length > 0) {
              const deletedIds = new Set(res.deleted.map(item => item.id));
              const next = new Set([...selected].filter(id => !deletedIds.has(id)));
              setSelected(next);
              await onProjectsChanged?.();
            }
            const summary = `已移入回收站 ${res.deleted.length} 项${res.failed.length > 0 ? `；被阻断 ${res.failed.length} 项` : ''}`;
            setNotice(summary);
          }}
        />
      )}
  </div>;
}
