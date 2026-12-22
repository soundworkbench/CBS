import {
  CollectionView, WorkbenchPageHeader, StatusPill, EmptyState,
  type CollectionColumnOption, type CollectionFilterDef, type CollectionFilterValues,
  type CollectionSortOption, type HierarchyTreeColumn, type HierarchyTreeNode,
} from '@soundworkbench/workbench-kit';
import React, { useMemo, useState } from 'react';
import { amount } from '../ui/grid';
import { PlanningStatus } from '../ui/status';
import { ProductWorkbenchLink } from './ProductVersions';
import type { TechTree } from '../../shared/panels';
import { planningPath } from '../../shared/workbench';
import { DataState, useData } from '../api';

import organization from '../../shared/default-organization.json';

const statuses = ['未掌握', '需迭代', '已成熟', '规划方向', '待评价'] as const;
const shelf = planningPath + '/products/catalog/cbb';

type TechDomainGroupData = {
  kind: 'domain';
  id: string;
  domainId: string;
  domainName: string;
};

type TechRecordData = {
  kind: 'tech';
  id: string;
  techId: string;
  name: string;
  domainId: string;
  domainName: string;
  statuses: readonly string[];
  trl?: number;
  productCount?: number;
};

type SubtechRecordData = {
  kind: 'subtech';
  id: string;
  subtechId: string;
  name: string;
  techId: string;
  techName: string;
  domainId: string;
  domainName: string;
  statuses: readonly string[];
  productCount?: number;
};

type TechNodeData = TechDomainGroupData | TechRecordData | SubtechRecordData;

const techSearchText = (item: TechNodeData) => {
  if (item.kind === 'tech') {
    return [item.name, item.techId, item.domainName, item.domainId].filter(Boolean).join(' ');
  }
  if (item.kind === 'subtech') {
    return [item.name, item.subtechId, item.techName, item.techId, item.domainName, item.domainId].filter(Boolean).join(' ');
  }
  return [item.domainName, item.domainId].filter(Boolean).join(' ');
};

function TechnologyTable({ domains }: Pick<TechTree, 'domains'>) {
  const [search, setSearch] = useState('');
  const [filterValues, setFilterValues] = useState<CollectionFilterValues>({});

  const { records, treeNodes, totalTechCount } = useMemo(() => {
    const items: (TechRecordData | SubtechRecordData)[] = [];
    let techCount = 0;

    const nodes: HierarchyTreeNode<TechNodeData>[] = domains.map((domain) => {
      const domainNodeId = 'domain:' + domain.id;
      const children: HierarchyTreeNode<TechNodeData>[] = domain.technologies.map((tech) => {
        techCount += 1;
        const techNodeId = 'tech:' + domain.id + '/' + tech.id;
        const resolvedStatuses = tech.statuses.length ? tech.statuses : ['待评价'];
        const techRecord: TechRecordData = {
          kind: 'tech',
          id: techNodeId,
          techId: tech.id,
          name: tech.name,
          domainId: domain.id,
          domainName: domain.name,
          statuses: resolvedStatuses,
          trl: tech.trl,
          productCount: tech.productCount,
        };
        items.push(techRecord);

        const subtechNodes: HierarchyTreeNode<TechNodeData>[] | undefined = tech.subtechnologies.length
          ? tech.subtechnologies.map((child) => {
            const subtechNodeId = 'subtech:' + domain.id + '/' + tech.id + '/' + child.id;
            const subtechRecord: SubtechRecordData = {
              kind: 'subtech',
              id: subtechNodeId,
              subtechId: child.id,
              name: child.name,
              techId: tech.id,
              techName: tech.name,
              domainId: domain.id,
              domainName: domain.name,
              statuses: resolvedStatuses,
              productCount: child.productCount,
            };
            items.push(subtechRecord);
            return {
              id: subtechNodeId,
              title: child.name,
              data: subtechRecord,
            };
          })
          : undefined;

        return {
          id: techNodeId,
          title: tech.name,
          data: techRecord,
          children: subtechNodes,
        };
      });

      return {
        id: domainNodeId,
        title: domain.name,
        data: { kind: 'domain', id: domainNodeId, domainId: domain.id, domainName: domain.name },
        children,
      };
    });

    return { records: items, treeNodes: nodes, totalTechCount: techCount };
  }, [domains]);

  const filters = useMemo<CollectionFilterDef<TechNodeData>[]>(() => [
    {
      key: 'domain',
      label: '技术领域',
      pinned: true,
      options: domains.map((domain) => ({ value: domain.id, label: domain.name })),
      getValue: (item) => item.kind === 'domain' ? undefined : item.domainId,
    },
    {
      key: 'status',
      label: '掌握状态',
      pinned: true,
      options: statuses.map((value) => ({ value, label: value })),
      getValue: (item) => item.kind === 'domain' ? undefined : item.statuses,
    },
  ], [domains]);

  const columns = useMemo<CollectionColumnOption<TechNodeData>[]>(() => [
    {
      key: 'name',
      label: '技术领域 / 技术',
      primary: true,
      locked: true,
      render: (item) => item.kind === 'tech'
        ? item.name
        : item.kind === 'subtech'
          ? `${item.techName} / ${item.name}`
          : item.domainName,
    },
    {
      key: 'status',
      label: '掌握状态',
      render: (item) => item.kind === 'tech'
        ? <div className="plan-tech-status">
          {item.statuses.map((value) => <PlanningStatus key={value} value={value} />)}
        </div>
        : '—',
    },
    {
      key: 'trl',
      label: 'TRL',
      render: (item) => item.kind === 'tech' && item.trl != null
        ? <StatusPill tone="neutral">TRL {item.trl}</StatusPill>
        : '—',
    },
    {
      key: 'count',
      label: '关联产品数',
      align: 'right',
      render: (item) => item.kind === 'domain' ? '—' : amount(item.productCount),
    },
  ], []);

  const treeColumns = useMemo<HierarchyTreeColumn<TechNodeData>[]>(() => [
    {
      key: 'status',
      label: '掌握状态',
      render: (node) => node.kind === 'tech'
        ? <div className="plan-tech-status">
          {node.statuses.map((value) => <PlanningStatus key={value} value={value} />)}
        </div>
        : null,
    },
    {
      key: 'trl',
      label: 'TRL',
      render: (node) => node.kind === 'tech' && node.trl != null
        ? <StatusPill tone="neutral">TRL {node.trl}</StatusPill>
        : null,
    },
    {
      key: 'count',
      label: '关联产品数',
      value: (node) => node.kind === 'domain' ? undefined : node.productCount,
    },
  ], []);

  const sortOptions = useMemo<CollectionSortOption<TechNodeData>[]>(() => [
    { key: 'name', label: '技术名称', getValue: (item) => item.kind === 'domain' ? item.domainName : item.name },
    { key: 'trl', label: 'TRL', getValue: (item) => item.kind === 'tech' ? item.trl : undefined },
    { key: 'count', label: '关联产品数', getValue: (item) => item.kind === 'domain' ? undefined : item.productCount },
  ], []);

  const hasQuery = search.trim().length > 0 || Object.values(filterValues).some((selected) => selected.length > 0);
  const { matchedDomainCount, matchedTechCount } = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const domainFilter = filterValues.domain ?? [];
    const statusFilter = filterValues.status ?? [];
    const matchedDomains = new Set<string>();
    const matchedTechs = new Set<string>();

    for (const item of records) {
      if (needle && !techSearchText(item).toLowerCase().includes(needle)) continue;
      if (domainFilter.length && !domainFilter.includes(item.domainId)) continue;
      if (statusFilter.length && !item.statuses.some((value) => statusFilter.includes(value))) continue;
      matchedDomains.add(item.domainId);
      matchedTechs.add(item.domainId + '/' + item.techId);
    }

    return { matchedDomainCount: matchedDomains.size, matchedTechCount: matchedTechs.size };
  }, [records, search, filterValues]);

  const summaryText = hasQuery
    ? `已匹配 ${matchedDomainCount} / ${domains.length} 个领域 · ${matchedTechCount} / ${totalTechCount} 项技术`
    : `${domains.length} 个领域 · ${totalTechCount} 项技术`;

  return <section aria-label={organization.treeTitle}>
    <CollectionView<TechNodeData>
      label={organization.treeTitle}
      items={records}
      getItemId={(item) => item.id}
      searchable
      searchPlaceholder="领域、技术或子技术"
      getSearchText={techSearchText}
      search={search}
      onSearchChange={setSearch}
      filters={filters}
      filterValues={filterValues}
      onFilterValuesChange={setFilterValues}
      sortOptions={sortOptions}
      columns={columns}
      modes={['tree', 'list']}
      defaultDisplayMode="tree"
      tree={{
        firstColumnLabel: '技术领域 / 技术',
        nodes: treeNodes,
        columns: treeColumns,
        showCounts: true,
      }}
      emptyTitle="没有符合条件的技术。"
      footer={<div className="plan-catalog-summary" role="status" aria-live="polite">{summaryText}</div>}
    />
  </section>;
}

export function TechTreePanel() {
  const tree = useData('techTree', undefined);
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
    </div>
  </>;
}
