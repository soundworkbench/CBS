import { EmptyState } from '@soundworkbench/workbench-kit';
import React, { useState } from 'react';
import { DataTableToolbar, Select, WorkbenchPageHeader } from '../ui/page';
import { StatusBadge } from '../ui/cards';
import type { TechStatus } from '../../shared/panels';
import { planningPath } from '../../shared/workbench';
import { DataState, useData } from '../api';

import organization from '../../shared/default-organization.json';
const tones: Record<TechStatus, string> = { 未掌握: 'red', 需迭代: 'yellow', 已成熟: 'green', 规划方向: 'gray' };
const shelf = planningPath + '/products/catalog/cbb';

export function TechTreePanel() {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const needle = query.trim().toLocaleLowerCase();
  const matches = (text: string) => text.toLocaleLowerCase().includes(needle);
  const tree = useData('techTree', undefined);
  const cbb = useData('cbb', undefined);
  return <>
    <WorkbenchPageHeader title="技术树" description="按领域查看技术掌握状态与规划方向。"
      actions={<a href={shelf}>查看 CBB 货架</a>} />
    <DataState load={tree}>{({ domains }) => {
      if (!domains.length) return <EmptyState title="暂无技术领域。" />;
      const filtered = domains.map(domain => ({
        ...domain, technologies: domain.technologies.filter(item =>
          (!status || (item.statuses.length ? item.statuses.some(value => value === status) : status === '待评价')) &&
          (matches(domain.name) || matches(item.name) || item.subtechnologies.some(child => matches(child.name)))),
      })).filter(domain => domain.technologies.length || (!status && matches(domain.name)));
      return <section className="plan-tech-tree" aria-label={organization.treeTitle}>
        <DataTableToolbar label="筛选技术" value={query} onChange={setQuery} placeholder="领域、技术或子技术"
          filters={<Select label="掌握状态" value={status} onValueChange={setStatus} options={[
            { value: '', label: '全部掌握状态' }, ...[...Object.keys(tones), '待评价'].map(value => ({ value, label: value })),
          ]} />}
          onReset={status ? () => setStatus('') : undefined}
          summary={`${filtered.length} 个领域 · ${filtered.reduce((sum, domain) => sum + domain.technologies.length, 0)} 项技术`} />
        {!filtered.length ? <EmptyState title="没有符合条件的技术。" /> : <>
          <div className="plan-tech-root"><strong>{organization.treeTitle}</strong><small>系统／体系技术</small></div>
          <div className="plan-tech-domains">
            {filtered.map(({ id, name, technologies }) => <section className="plan-tech-domain" key={id}>
              <h3>{name}</h3>
              <ul>{technologies.map((technology) => <li key={technology.id}>
                <strong>{technology.name}</strong>
                <div className="plan-tech-status">
                  {technology.statuses.length ? technology.statuses.map((status) =>
                    <span className="plan-pill" key={status} data-tone={tones[status]}>{status}</span>) :
                    <span className="plan-pill" data-tone="gray">待评价</span>}
                </div>
                {technology.subtechnologies.length > 0 && <details>
                  <summary>子技术（{technology.subtechnologies.length}）</summary>
                  <ul>{technology.subtechnologies.map((item) => <li key={item.id}>{item.name}</li>)}</ul>
                </details>}
              </li>)}</ul>
            </section>)}
          </div>
        </>}
      </section>;
    }}</DataState>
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
            <h2>CBB</h2><StatusBadge status={available ? 'online' : 'warning'}>{available ? 'SAP BOM' : '规划基线'}</StatusBadge>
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
