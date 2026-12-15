import React, { useState } from 'react';
import { Star } from 'lucide-react';
import {
  Button, Checkbox, StatusPill, WorkbenchColumnToggle, WorkbenchDataTable, type WorkbenchColumn,
} from '@soundworkbench/workbench-kit/patterns';
import { reviewCode, reviewState, stages, type OpenProject, type ProjectRow } from './projectModel';

function reviewColumns(rows: ProjectRow[], open: OpenProject) {
  return stages.flatMap(stage => {
    const codes = new Set(rows.flatMap(row => row.groups.find(group => group.stage === stage)?.gates.map(reviewCode) ?? []));
    return Array.from(codes).sort((a,b) => a.localeCompare(b, 'en', { numeric: true })).map(code => ({
      key: stage + ':' + code,
      header: (stage === stages[0] ? '概念' : stage) + (code === '评审' ? '' : '·' + code),
      cell(row: ProjectRow) {
        const nodes = row.groups.find(group => group.stage === stage)?.gates.filter(n => reviewCode(n) === code);
        if (!nodes?.length) return <span className="text-muted-foreground">—</span>;
        const { tone, label } = reviewState(nodes);
        const target = nodes.find(n => reviewState([n]).tone === tone) ?? nodes.find(n => n.s !== 'finished') ?? nodes[0];
        return <StatusPill minWidth={72} className="rd-review" tone={tone}
          title={target.n} onClick={() => open(row.project, 'review', target.k)}>{label}</StatusPill>;
      },
    }));
  });
}

export function useProjectColumns(
  all: ProjectRow[], open: OpenProject, visibility: Record<string, boolean>,
  onChange: (next: Record<string, boolean>) => void,
) {
  const reviews = React.useMemo(() => reviewColumns(all, open), [all, open]);
  const productLine = ({ project }: ProjectRow) => project.ln || '未分线';
  const core: WorkbenchColumn<ProjectRow>[] = [
    { key: 'project', header: '项目', accessor: row => row.project.n, cell: ({ project: p }) =>
      <button type="button" className="rd-row-link" data-open-proj={p.id} onClick={() => open(p)}>
        {p.lv === '公司级' && <Star size={13} fill="currentColor" aria-hidden="true" />}{p.n}
      </button> },
    { key: 'productLine', header: '产品线', accessor: productLine, cell: productLine },
    { key: 'stage', header: '阶段', accessor: row => row.stage, cell: row => <StatusPill tone="info">{row.stage}</StatusPill> },
    { key: 'owner', header: '负责人', cell: row => row.owner },
    { key: 'date', header: '计划发布与延期', cell: row => <>
      {row.end || '待排期'}
      {row.delay > 0 && <StatusPill tone="danger">延期 {row.delay} 天</StatusPill>}
    </> },
  ];
  const columns = [...core, ...reviews, {
    key: 'ai', header: '预审', cell: (row: ProjectRow) =>
      <Button size="sm" variant="ghost" className={row.risk === '延期阻塞' ? 'rd-ai-alert' : undefined}
        onClick={() => open(row.project, 'ai')}>AI 预审</Button>,
  }];
  const toggle = <WorkbenchColumnToggle columns={columns.map(c => ({
    key: c.key, label: String(c.header), locked: c.key === 'project',
  }))} visibility={visibility} onChange={onChange} presets={[
    { id: 'all', label: '全部列', visibility: {} },
    { id: 'compact', label: '精简评审', visibility: Object.fromEntries(reviews.map(c =>
      [c.key, /DCP|TR[45]\b/i.test(c.header)])) },
    { id: 'core', label: '核心台账', visibility: Object.fromEntries(reviews.map(c => [c.key, false])) },
  ]} />;
  return { toggle, columns: columns.filter(c => visibility[c.key] !== false) };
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
