import {
  Select, WorkbenchPageHeader, Badge, EmptyState, Button, Table, TableHeader, TableBody, TableRow, TableHead, TableCell,
} from '@soundworkbench/workbench-kit';
import React, { useState } from 'react';
import { Chevron } from './ProductVersions';
import { DataTableToolbar } from '../ui/page';
import type { TechStatus, TechTree } from '../../shared/panels';
import { planningPath } from '../../shared/workbench';
import { DataState, useData } from '../api';

import organization from '../../shared/default-organization.json';
const tones: Record<TechStatus, string> = { 未掌握: 'danger', 需迭代: 'warning', 已成熟: 'success', 规划方向: 'neutral' };
const shelf = planningPath + '/products/catalog/cbb';

type Branch = { id: string; name: string; productCount?: number; statuses?: TechStatus[] };
function TechnologyTable({ domains }: Pick<TechTree, 'domains'>) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [closed, setClosed] = useState(new Set<string>());
  const needle = query.trim().toLocaleLowerCase();
  const matches = (item: Branch) => [item.name, item.id].some(text => text.toLocaleLowerCase().includes(needle));
  const filtered = domains.map(domain => ({
    ...domain, technologies: domain.technologies.flatMap(tech => {
      if (status && !(tech.statuses.length ? tech.statuses.some(value => status === value) : status === '待评价')) return [];
      if (matches(domain) || matches(tech)) return [tech];
      const children = tech.subtechnologies.filter(matches);
      return children.length ? [{ ...tech, subtechnologies: children }] : [];
    }),
  })).filter(domain => domain.technologies.length || (!status && matches(domain)));

  function row(branch: Branch, depth: number, key: string, hasChildren = false) {
    const open = !closed.has(key);
    return <TableRow key={key} data-depth={depth}>
      <TableCell>
        {hasChildren ? <Button type="button" variant="ghost" size="sm" className="plan-tech-branch"
          aria-expanded={open} aria-label={(open ? '收起' : '展开') + branch.name} onClick={() => {
            const next = new Set(closed);
            if (open) next.add(key); else next.delete(key);
            setClosed(next);
          }}><Chevron open={open} />{branch.name}</Button> : <span className="plan-tech-leaf">{branch.name}</span>}
      </TableCell>
      <TableCell><div className="plan-tech-status">
        {!branch.statuses ? '—' : branch.statuses.length ? branch.statuses.map(value =>
          <Badge key={value} variant={value === '未掌握' ? 'destructive' : 'outline'} data-tone={tones[value]}>{value}</Badge>) :
          <Badge variant="secondary">待评价</Badge>}
      </div></TableCell>
      <TableCell>{branch.productCount == null ? '—' : <Badge variant="secondary">{branch.productCount}</Badge>}</TableCell>
    </TableRow>;
  }
  return <section className="plan-tech-tree" aria-label={organization.treeTitle}>
    <DataTableToolbar label="筛选技术" value={query} onChange={value => { setQuery(value); setClosed(new Set()); }}
      placeholder="领域、技术或子技术" filters={<Select label="掌握状态" value={status}
        onValueChange={value => { setStatus(value); setClosed(new Set()); }} options={[
          { value: '', label: '全部掌握状态' }, ...[...Object.keys(tones), '待评价'].map(value => ({ value, label: value })),
        ]} />}
      onReset={status ? () => setStatus('') : undefined}
      summary={`${filtered.length} 个领域 · ${filtered.reduce((sum, domain) => sum + domain.technologies.length, 0)} 项技术`}>
      <Button type="button" size="sm" variant="outline" onClick={() => setClosed(new Set())}>全部展开</Button>
      <Button type="button" size="sm" variant="outline" onClick={() => setClosed(new Set(domains.flatMap(domain =>
        [domain.id, ...domain.technologies.map(tech => domain.id + '/' + tech.id)])))}>全部收起</Button>
    </DataTableToolbar>
    {!filtered.length ? <EmptyState title="没有符合条件的技术。" /> :
      <Table aria-label={organization.treeTitle} className="plan-tech-table">
        <TableHeader><TableRow>
          <TableHead>技术领域 / 技术</TableHead><TableHead>成熟度</TableHead><TableHead>关联产品数</TableHead>
        </TableRow></TableHeader>
        <TableBody>{filtered.map(domain => <React.Fragment key={domain.id}>
          {row(domain, 0, domain.id, !!domain.technologies.length)}
          {!closed.has(domain.id) && domain.technologies.map(tech => {
            const key = domain.id + '/' + tech.id;
            return <React.Fragment key={key}>
              {row(tech, 1, key, !!tech.subtechnologies.length)}
              {!closed.has(key) && tech.subtechnologies.map(child => row(child, 2, key + '/' + child.id))}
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
            <h2>CBB</h2><Badge variant="outline" data-tone={available ? 'online' : 'warning'}>{available ? 'SAP BOM' : '规划基线'}</Badge>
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
