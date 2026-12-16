import {
  WorkbenchFacetedFilter, WorkbenchPageHeader, StatusPill, EmptyState, Button, Table, TableHeader, TableBody, TableRow, TableHead, TableCell,
} from '@soundworkbench/workbench-kit';
import React, { useState } from 'react';
import { useColumns } from '../ui/ledger';
import { PlanningStatus } from '../ui/status';
import { useTreeExpansion } from '../ui/tree-controls';
import { Chevron, ProductWorkbenchLink } from './ProductVersions';
import { DataTableToolbar } from '../ui/page';
import type { TechStatus, TechTree } from '../../shared/panels';
import { planningPath } from '../../shared/workbench';
import { DataState, useData } from '../api';

import organization from '../../shared/default-organization.json';
const statuses = ['未掌握', '需迭代', '已成熟', '规划方向', '待评价'];
const columns = [
  { key: 'name', label: '技术领域 / 技术', locked: true },
  { key: 'status', label: '成熟度' },
  { key: 'count', label: '关联产品数' },
];
const shelf = planningPath + '/products/catalog/cbb';

type Branch = { id: string; name: string; productCount?: number; trl?: number; statuses?: TechStatus[] };
function TechnologyTable({ domains }: Pick<TechTree, 'domains'>) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<string[]>([]);
  const { branch: branchState, controls, expand } = useTreeExpansion();
  const { visible, toggle } = useColumns(columns);
  const needle = query.trim().toLocaleLowerCase();
  const matches = (item: Branch) => [item.name, item.id].some(text => text.toLocaleLowerCase().includes(needle));
  const filtered = domains.map(domain => ({
    ...domain, technologies: domain.technologies.flatMap(tech => {
      if (status.length && !(tech.statuses.length ? tech.statuses : ['待评价']).some(value => status.includes(value))) return [];
      if (matches(domain) || matches(tech)) return [tech];
      const children = tech.subtechnologies.filter(matches);
      return children.length ? [{ ...tech, subtechnologies: children }] : [];
    }),
  })).filter(domain => domain.technologies.length || (!status.length && matches(domain)));

  function row(branch: Branch, depth: number, key: string, hasChildren = false) {
    const { open, toggle } = branchState(key, depth + 1);
    return <TableRow key={key} data-depth={depth}>
      <TableCell>
        {hasChildren ? <Button type="button" variant="ghost" size="sm" className="plan-tech-branch"
          aria-expanded={open} aria-label={(open ? '收起' : '展开') + branch.name} onClick={toggle}><Chevron open={open} />{branch.name}</Button> : <span className="plan-tech-leaf">{branch.name}</span>}
      </TableCell>
      {visible('status') && <TableCell><div className="plan-tech-status">
        {branch.statuses?.length ? branch.statuses.map(value => <PlanningStatus key={value} value={value} />)
          : <PlanningStatus value={branch.statuses ? '待评价' : null} />}
        {branch.trl && <StatusPill tone="neutral">TRL {branch.trl}</StatusPill>}
      </div></TableCell>}
      {visible('count') && <TableCell className="plan-tech-count">{branch.productCount ?? '—'}</TableCell>}
    </TableRow>;
  }
  return <section className="plan-tech-tree" aria-label={organization.treeTitle}>
    <DataTableToolbar label="筛选技术" value={query} onChange={value => { setQuery(value); expand(); }}
      placeholder="领域、技术或子技术" filters={<WorkbenchFacetedFilter title="掌握状态" value={status}
        onChange={values => { setStatus(values); expand(); }} options={statuses.map(value => ({ value, label: value }))} />}
      onReset={status.length ? () => setStatus([]) : undefined}
      summary={`${filtered.length} 个领域 · ${filtered.reduce((sum, domain) => sum + domain.technologies.length, 0)} 项技术`}>
      {controls}{toggle}
    </DataTableToolbar>
    {!filtered.length ? <EmptyState title="没有符合条件的技术。" /> :
      <Table aria-label={organization.treeTitle} className="plan-tech-table">
        <TableHeader><TableRow>
          {columns.filter(col => visible(col.key)).map(col => <TableHead key={col.key}
            className={col.key === 'count' ? 'plan-tech-count' : undefined}>{col.label}</TableHead>)}
        </TableRow></TableHeader>
        <TableBody>{filtered.map(domain => <React.Fragment key={domain.id}>
          {row(domain, 0, domain.id, !!domain.technologies.length)}
          {branchState(domain.id, 1).open && domain.technologies.map(tech => {
            const key = domain.id + '/' + tech.id;
            return <React.Fragment key={key}>
              {row(tech, 1, key, !!tech.subtechnologies.length)}
              {branchState(key, 2).open && tech.subtechnologies.map(child => row(child, 2, key + '/' + child.id))}
            </React.Fragment>;
          })}
        </React.Fragment>)}</TableBody>
      </Table>}
  </section>;
}

export function TechTreePanel() {
  const tree = useData('techTree', undefined);
  const cbb = useData('cbb', undefined);
  return <>
    <WorkbenchPageHeader title="技术树" description="按领域查看技术掌握状态与规划方向。"
      actions={<a href={shelf}>查看 CBB 货架</a>} />
    <ProductWorkbenchLink tech />
    <DataState load={tree}>{({ domains }) => domains.length ? <TechnologyTable domains={domains} /> :
      <EmptyState title="暂无技术领域。" />}</DataState>
    <div className="plan-tech-foundations">
      <section>
        <h2>技术平台</h2>
        <DataState load={tree}>{({ platforms }) => <ul>{platforms.map(({ id, name, scope, technologies }) => <li key={id}>
          <details>
            <summary><strong>{name}</strong><small>{technologies.length} 项专业技术</small></summary>
            {scope && <p>{scope}</p>}
            {technologies.length > 0 && <p>{technologies.join('、')}</p>}
          </details>
        </li>)}</ul>}</DataState>
      </section>
      <section>
        <DataState load={cbb}>{({ available, items }) => <>
          <header className="plan-overview-heading">
            <h2>CBB</h2><StatusPill tone={available ? 'ok' : 'warn'}>{available ? 'SAP BOM' : '规划基线'}</StatusPill>
          </header>
          <ul>{items.slice(0, 7).map(({ id, name, sap, grade, finished, boms }) => <li key={id + ':' + name}>
            <a href={shelf + '?q=' + encodeURIComponent(sap ?? id)}><strong>{name}</strong></a>
            <small>{available ? `关联成品 ${finished ?? '—'} · BOM ${boms ?? '—'}` : grade}</small>
          </li>)}</ul>
          <p className="plan-muted">共 {items.length} 项</p>
        </>}</DataState>
      </section>
    </div>
  </>;
}
