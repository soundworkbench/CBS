import {
  WorkbenchPageHeader, StatusPill, EmptyState, Select, DetailDrawer,
  HierarchyTreeTable, type HierarchyTreeColumn, type HierarchyTreeNode,
} from '@soundworkbench/workbench-kit';
import React, { useState } from 'react';
import { DataTableToolbar, RouteTabs } from '../ui/page';
import { useColumns } from '../ui/ledger';
import { PlanningStatus } from '../ui/status';
import { Card } from '../ui/cards';
import { CbbTable } from '../ui/list';
import { CATALOG_LINES, type ResolvedProduct } from '../../shared/legacy/catalog-version';
import type { Catalog } from '../../shared/panels';
import { DataState, useData } from '../api';
import { planningPath } from '../../shared/workbench';

import { ProductWorkbenchLink } from './ProductVersions';

const catalogPath = planningPath + '/products/catalog';
const match = (value: string | null | undefined, query: string) => value?.toLocaleLowerCase().includes(query);

type CatalogNodeData =
  | { kind: 'line' | 'family' | 'series' }
  | { kind: 'product'; product: ResolvedProduct };

function ProductDetails({ product, family, series, close }: {
  product: ResolvedProduct; family?: string; series?: string; close(): void;
}) {
  const load = useData('productReference', { key: product.id, code: product.code ?? '' });
  return <DetailDrawer open onOpenChange={(open) => { if (!open) close(); }}
    title={product.name}
    code={product.code || product.id}
    status={product.status ? <PlanningStatus value={product.status} /> : undefined}
    fullDetailHref={product.code ? '/plm/biz/products/' + encodeURIComponent(product.code) : undefined}
    fullDetailLabel="查看产品详情"
    closeLabel="关闭型号详情"
    size="md">
    <dl className="plan-fields">
      <dt>型号编码</dt><dd>{product.code || '—'}</dd>
      <dt>目录编号</dt><dd>{product.id}</dd>
      <dt>产品类</dt><dd>{family ?? product.family ?? '—'}</dd>
      <dt>产品系列</dt><dd>{series ?? product.series ?? '—'}</dd>
      <dt>状态</dt><dd><PlanningStatus value={product.status} /></dd>
      <dt>成熟度</dt><dd><PlanningStatus value={product.maturity} /></dd>
      <dt>标签</dt><dd>{product.tags?.join('、') || '—'}</dd>
      <dt>备注</dt><dd>{product.note || '—'}</dd>
    </dl>
    <h3>核心规格</h3>
    {product.specs?.length ? <dl className="plan-fields">{product.specs.map(({ key, label, values }) => <React.Fragment key={key}>
      <dt>{label}</dt><dd>{values.join(' / ') || '—'}</dd>
    </React.Fragment>)}</dl> : <p className="plan-muted">—</p>}
    <DataState load={load}>{(data) => {
      const sap = [...new Set([product.sap, ...data.models.map((model) => model.sap), ...data.rdNodes.map((node) => node.sap)].filter(Boolean))];
      return <>
        <h3>本体与研发关联</h3>
        <dl className="plan-fields">
          <dt>SAP 料号</dt><dd>{sap.join('、') || '—'}</dd>
          <dt>本体参考</dt><dd>{[data.urn, ...data.models.map(({ code }) => code)].filter(Boolean).join(' · ') || '—'}</dd>
          <dt>研发产品树</dt><dd>{data.rdNodes.map(({ name, key, versions }) => [name || key, ...versions ?? []].join(' · ')).filter(Boolean).join('、') || '—'}</dd>
          <dt>关联 CBB</dt><dd>{data.cbb?.length ? <ul>{data.cbb.map(({ name, sap }) =>
            <li key={sap}><a href={catalogPath + '/cbb?q=' + encodeURIComponent(sap)}>{name} · {sap}</a></li>)}</ul> : '—'}</dd>
        </dl>
      </>;
    }}</DataState>
    <h3>竞品对标</h3>
    {product.counterparts?.length ? <ul>{product.counterparts.map(({ id, company, model, strength, position, status }) =>
      <li key={id}><strong>{company || '—'} · {model || '—'}</strong><br />{[strength, position, status].filter(Boolean).join(' · ') || '—'}</li>)}</ul>
      : <p className="plan-muted">—</p>}
  </DetailDrawer>;
}

function CatalogTree({ data, initial, label }: {
  data: NonNullable<Catalog>; initial: string; label: string;
}) {
  const [selection, select] = useState(initial);
  const [query, setQuery] = useState('');
  const [resetKey, setResetKey] = useState(0);
  const { visible, toggle } = useColumns([
    { key: 'name', label: '产品名称', locked: true }, { key: 'code', label: '型号编码' },
    { key: 'status', label: '状态' }, { key: 'maturity', label: '成熟度' },
  ]);
  const shown = <T extends { change: string | null }>(item: T) => item.change !== 'removed';
  const selected = data.products.find((item) => item.id === selection && shown(item));
  const needle = query.trim().toLocaleLowerCase();
  const products = data.products.filter((item) => shown(item) &&
    (match(item.name, needle) || match(item.code, needle) || match(item.id, needle)));
  const series = data.series.filter(shown);
  const families = data.families.filter((family) => shown(family) &&
    (!needle || match(family.name, needle) || products.some(({ family: key }) => key === family.code)));

  const productNode = (item: ResolvedProduct): HierarchyTreeNode<CatalogNodeData> => ({
    id: item.id,
    title: item.name,
    data: { kind: 'product', product: item },
    diffStatus: item.change === 'added' || item.change === 'changed' ? item.change : undefined,
  });

  const treeNodes: HierarchyTreeNode<CatalogNodeData>[] = families.length ? [{
    id: 'line',
    title: label + '产品线',
    data: { kind: 'line' },
    children: families.map((family) => {
      const familyItems = products.filter((item) => item.family === family.code);
      const groups = series.filter((item) => item.family === family.code);
      const grouped = groups.map((group) => ({
        id: 'series:' + group.id, name: group.name,
        items: familyItems.filter(({ series: id }) => id === group.id),
      })).filter(({ name, items }) => !needle || items.length > 0 || match(name, needle));
      const direct = familyItems.filter((item) => !groups.some(({ id }) => id === item.series));
      if (direct.length) grouped.push({ id: 'direct:' + family.code, name: '未分系列', items: direct });
      return {
        id: 'family:' + family.code,
        title: family.name,
        data: { kind: 'family' as const },
        children: grouped.map((group) => ({
          id: group.id,
          title: group.name,
          data: { kind: 'series' as const },
          children: group.items.map(productNode),
        })),
      };
    }),
  }] : [];

  const allTreeColumns: HierarchyTreeColumn<CatalogNodeData>[] = [
    { key: 'code', label: '型号编码', render: (node) => node.kind === 'product' ? (node.product.code || '—') : '' },
    { key: 'status', label: '状态', render: (node) => node.kind === 'product' ? <PlanningStatus value={node.product.status} /> : null },
    { key: 'maturity', label: '成熟度', render: (node) => node.kind === 'product' ? <PlanningStatus value={node.product.maturity} /> : null },
  ];
  const treeColumns = allTreeColumns.filter((col) => visible(col.key));

  return <>
    <DataTableToolbar label="筛选型号" value={query} onChange={value => { setQuery(value); setResetKey(k => k + 1); }} placeholder="筛选型号名称或编号"
      summary={`${families.length} 个产品类 · ${products.length} 个型号`}>
      {toggle}
    </DataTableToolbar>
    <section className="plan-catalog" aria-label="产品树">
      {!families.length ? <EmptyState title="没有符合条件的型号。" /> :
        <HierarchyTreeTable
          key={resetKey}
          aria-label="产品树"
          firstColumnLabel="产品名称"
          nodes={treeNodes}
          columns={treeColumns}
          showCounts
          showModeToggle
          selectedId={selection || null}
          onSelect={(node) => { if (node.data.kind === 'product') select(node.data.product.id); }}
        />}
    </section>
    {selected && <ProductDetails key={selected.id} product={selected} close={() => select('')}
      family={data.families.find(({ code }) => code === selected.family)?.name}
      series={data.series.find(({ id }) => id === selected.series)?.name} />}
  </>;
}

function CbbPanel({ initial }: { initial: string }) {
  const load = useData('cbb', undefined);
  return <DataState load={load}>{(data) => <Card title="核心 CBB 货架">
    {!data.available && <p className="plan-muted">未能读取研发 SAP BOM。当前显示规划基线中的 CBB。</p>}
    <CbbTable rows={data.items} initial={initial}
      actions={<StatusPill tone={data.available ? 'ok' : 'warn'}>{data.available ? 'SAP BOM' : '规划基线'}</StatusPill>} />
  </Card>}</DataState>;
}

function CatalogPanel({ line, initial }: {
  line: typeof CATALOG_LINES[number]; initial: string;
}) {
  const load = useData('catalog', { productLine: line.code });
  return <DataState load={load}>{(data) => data ?
    <CatalogTree key={line.code + ':' + initial} data={data} label={line.label} initial={initial} /> :
    <EmptyState title="该产品线暂无产品。" />}</DataState>;
}

export function ProductsPanel({ path, params, navigate }: {
  path: string; params: URLSearchParams; container?: HTMLElement; navigate?(path: string): void;
}) {
  const shelf = path === catalogPath + '/cbb';
  const cbbQuery = params.get('q') ?? '';
  const line = CATALOG_LINES.find(({ code }) => code === params.get('line')) ?? CATALOG_LINES[0];
  return <>
    <WorkbenchPageHeader title="产品树" description="按产品线查找型号，核对研发引用和部件信息。"
      actions={<>
        {!shelf && <Select label="目录产品线" value={line.code}
          options={CATALOG_LINES.map(({ code, label }) => ({ value: code, label: code + ' ' + label }))}
          onValueChange={(code) => {
            const href = catalogPath + '?line=' + encodeURIComponent(code);
            if (navigate) navigate(href);
            else window.location.assign(href);
          }} />}
        <a href="/planning/products/architecture">查看细腰架构</a>
      </>} />
    {!shelf && <ProductWorkbenchLink />}
    <RouteTabs label="产品目录与 CBB">
      <a href={catalogPath} aria-current={!shelf ? 'page' : undefined}>产品树</a>
      <a href={catalogPath + '/cbb'} aria-current={shelf ? 'page' : undefined}>CBB 货架</a>
    </RouteTabs>
    {shelf ? <CbbPanel key={cbbQuery} initial={cbbQuery} /> :
      <CatalogPanel line={line} initial={params.get('model') ?? ''} />}
  </>;
}
