import { locked } from '../../shared/adminConfig';
import { useDictionary, useLedger } from '../admin-config/runtime';
import React, { useState } from 'react';
import { Star } from 'lucide-react';
import {
  Button, Checkbox, StatusPill, WorkbenchColumnToggle, WorkbenchDataTable, type WorkbenchColumn,
} from '@soundworkbench/workbench-kit/patterns';
import { flowStages, PROJECT_STAGES, reviewState, type OpenProject, type ProjectFlow, type ProjectRow } from './projectModel';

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
        if (key !== 'ai' && !key.startsWith('stage:')) common[key] = next[key] !== false;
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

export function useProjectColumns(
  all: ProjectRow[], open: OpenProject, visibility: Record<string, boolean>,
  onChange: (next: Record<string, boolean>) => void, flow: ProjectFlow = '全部',
) {
  const categoryConfig = useDictionary('project_category');
  const reviews = React.useMemo(() => reviewColumns(open, flow), [open, flow]);
  const productLine = ({ project }: ProjectRow) => project.ln || '未分线';
  const core: WorkbenchColumn<ProjectRow>[] = [
    { key: 'project', header: '项目', accessor: row => row.project.n, cell: ({ project: p }) =>
      <button type="button" className="rd-row-link" data-open-proj={p.id}
        data-company-priority={p.lv === '公司级' ? 'true' : undefined} onClick={() => open(p)}>
        {p.lv === '公司级' && <Star size={13} fill="currentColor" aria-hidden="true" />}{p.n}
      </button> },
    { key: 'productLine', header: '产品线', accessor: productLine, cell: row =>
      <span className="rd-product-line rd-col-nowrap">{productLine(row)}</span> },
    { key: 'category', header: '项目类别', accessor: row => row.category, cell: row =>
      <StatusPill tone={categoryConfig.tone(row.category) ?? categoryTone(row.category)}>{categoryConfig.label(row.category)}</StatusPill> },
    { key: 'stage', header: '阶段', accessor: row => row.stage, cell: row => <StatusPill tone="info">{row.stage}</StatusPill> },
    { key: 'owner', header: '负责人', cell: row => <span className="rd-col-nowrap">{row.owner}</span> },
    { key: 'date', header: '计划发布与延期', cell: row => <span className="rd-cell-inline rd-col-nowrap">
      <span>{row.end || '待排期'}</span>
      {row.delay > 0 && <StatusPill tone="danger">延期 {row.delay} 天</StatusPill>}
    </span> },
  ];
  const columns: WorkbenchColumn<ProjectRow>[] = [...core, ...reviews];
  if (flowStages(flow) === PROJECT_STAGES) columns.push({
    key: 'ai', header: '预审', cell: (row: ProjectRow) =>
      <Button size="sm" variant="ghost" className={row.risk === '延期阻塞' ? 'rd-ai-alert' : undefined}
        onClick={() => open(row.project, 'ai')}>AI 预审</Button>,
  });
  const toggle = <WorkbenchColumnToggle columns={columns.map(c => ({
    key: c.key, label: String(c.header), locked: locked.projects.includes(c.key),
  }))} visibility={visibility} onChange={onChange} presets={[
    { id: 'all', label: '全部列', visibility: {} },
    { id: 'compact', label: '精简评审', visibility: Object.fromEntries(reviews.map(c =>
      [c.key, all.some(row => (row.groupsByKey.get(c.stageKey)?.gates.length ?? 0) > 0)])) },
    { id: 'core', label: '核心台账', visibility: Object.fromEntries(reviews.map(c => [c.key, false])) },
  ]} />;
  const visible = columns.filter(c => visibility[c.key] !== false).map(column => {
    if (column.key === 'productLine') {
      return { ...column, header: <span className="rd-product-line">{column.header}</span> };
    }
    if (column.key.startsWith('stage:')) {
      return { ...column, header: <span className="rd-align-center" data-stage-header={column.key}>{column.header}</span> };
    }
    return column;
  });
  return { toggle, columns: visible };
}

export function ProjectsListPanel({ rows, filtered, columns, selected, setSelected }: {
  selected: Set<string>;
  setSelected: (next: Set<string>) => void;
  rows: ProjectRow[];
  filtered: ProjectRow[];
  columns: WorkbenchColumn<ProjectRow>[];
}) {
  const [notice, setNotice] = useState('');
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
  return <div className="rd-project-list" onClick={event => {
    const target = event.target as Element;
    if (!target.closest('button,input,td:first-child')) target.closest('tr')?.querySelector<HTMLButtonElement>('[data-open-proj]')?.click();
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
      <span role="status">{notice}</span>
    </div>}
    <WorkbenchDataTable<ProjectRow> label="项目清单" rows={rows} rowKey={row => row.project.id} pagination={null}
      selected={row => selected.has(row.project.id)} empty="当前筛选条件下暂无项目"
      columns={[{
        key: 'select', header: <span onClick={e => e.stopPropagation()}><Checkbox aria-label="全选本页" disabled={!rows.length}
          checked={!!rows.length && rows.every(r => selected.has(r.project.id))}
          onCheckedChange={checked => toggle(rows, checked === true)} /></span>,
        cell: row => <span onClick={e => e.stopPropagation()}><Checkbox aria-label={'选择 ' + row.project.n} checked={selected.has(row.project.id)}
          onCheckedChange={checked => toggle([row], checked === true)} /></span>,
      }, ...columns]} />
  </div>;
}
