import {
  CollectionView, WorkbenchPageHeader, StatusPill, EmptyState, Select, PropertyGrid,
  type CollectionColumnOption, type CollectionFilterDef, type CollectionFilterValues,
  type CollectionSortOption, type HierarchyTreeColumn, type HierarchyTreeNode,
} from '@soundworkbench/workbench-kit';
import React, { useMemo, useState } from 'react';
import { RouteTabs } from '../ui/page';
import { PlanningStatus } from '../ui/status';
import { CbbTable } from '../ui/list';
import { CATALOG_LINES, CATALOG_MATURITIES, type ResolvedProduct } from '../../shared/legacy/catalog-version';
import type { Catalog } from '../../shared/panels';
import { DataState, Loading, useData } from '../api';
import { planningPath } from '../../shared/workbench';

import { ProductWorkbenchLink } from './ProductVersions';

const catalogPath = planningPath + '/products/catalog';
const PRODUCT_NODE_PREFIX = 'product:';
const toProductNodeId = (productId: string) => PRODUCT_NODE_PREFIX + productId;

type CatalogGroupNodeData = {
  kind: 'line' | 'family' | 'series';
  id: string;
};

type CatalogProductRecord = {
  kind: 'product';
  id: string;
  product: ResolvedProduct;
  familyCode: string;
  familyName: string;
  seriesId: string | null;
  seriesLabel?: string;
  seriesSearchName: string;
};

type CatalogNodeData = CatalogGroupNodeData | CatalogProductRecord;

function ProductDetailBody({ product, family, series }: {
  product: ResolvedProduct; family?: string; series?: string;
}) {
  const load = useData('productReference', { key: product.id, code: product.code ?? '' });
  return <>
    <PropertyGrid
      columns={2}
      items={[
        {
          id: 'code',
          label: '型号编码',
          value: product.code || undefined,
          mono: true,
          copyText: product.code || undefined,
        },
        { id: 'id', label: '目录编号', value: product.id, mono: true },
        { id: 'family', label: '产品类', value: family ?? product.family ?? undefined },
        { id: 'series', label: '产品系列', value: series ?? product.series ?? undefined },
        { id: 'status', label: '状态', value: <PlanningStatus value={product.status} /> },
        { id: 'maturity', label: '成熟度', value: <PlanningStatus value={product.maturity} /> },
        { id: 'tags', label: '标签', value: product.tags?.join('、') || undefined, span: 2 },
        { id: 'note', label: '备注', value: product.note || undefined, span: 2 },
      ]}
    />
    {product.specs?.length ? (
      <PropertyGrid
        title="核心规格"
        columns={2}
        items={product.specs.map(({ key, label, values }) => ({
          id: key,
          label,
          value: values.join(' / ') || undefined,
        }))}
      />
    ) : (
      <>
        <h3>核心规格</h3>
        <p className="plan-muted">—</p>
      </>
    )}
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
  </>;
}

const isActiveNode = <T extends { change?: string | null }>(item: T) => item.change !== 'removed';

const productSearchText = (item: CatalogNodeData) => {
  if (item.kind !== 'product') return '';
  const { product, familyCode, familyName, seriesSearchName } = item;
  return [product.name, product.code, product.id, familyName, familyCode, seriesSearchName].filter(Boolean).join(' ');
};

function CatalogTree({ data, initial, label }: {
  data: NonNullable<Catalog>; initial: string; label: string;
}) {
  const [search, setSearch] = useState('');
  const [filterValues, setFilterValues] = useState<CollectionFilterValues>({});

  const { productRecords, productByNodeId, validFamilies, treeNodes } = useMemo(() => {
    const activeFamilies = data.families.filter(isActiveNode);
    const activeSeries = data.series.filter(isActiveNode);
    const activeProducts = data.products.filter(isActiveNode);
    const seriesByFamily = new Map<string, typeof activeSeries>();
    for (const group of activeSeries) {
      const list = seriesByFamily.get(group.family) ?? [];
      list.push(group);
      seriesByFamily.set(group.family, list);
    }

    const records: CatalogProductRecord[] = [];
    const byNodeId = new Map<string, CatalogProductRecord>();
    const familiesWithProducts: typeof activeFamilies = [];
    const familyNodes: HierarchyTreeNode<CatalogNodeData>[] = [];

    const toProductTreeNode = (record: CatalogProductRecord): HierarchyTreeNode<CatalogNodeData> => ({
      id: record.id,
      title: record.product.name,
      data: record,
      diffStatus: record.product.change === 'added' || record.product.change === 'changed'
        ? record.product.change
        : undefined,
    });

    for (const family of activeFamilies) {
      const familyItems = activeProducts.filter((item) => item.family === family.code);
      if (!familyItems.length) continue;

      const familySeries = seriesByFamily.get(family.code) ?? [];
      const familySeriesIds = new Set(familySeries.map(({ id }) => id));
      const seriesChildren: HierarchyTreeNode<CatalogNodeData>[] = [];

      const createRecord = (product: ResolvedProduct, seriesLabel?: string): CatalogProductRecord => {
        const record: CatalogProductRecord = {
          kind: 'product',
          id: toProductNodeId(product.id),
          product,
          familyCode: family.code,
          familyName: family.name,
          seriesId: seriesLabel ? product.series : null,
          seriesLabel,
          seriesSearchName: seriesLabel ?? '未分系列',
        };
        records.push(record);
        byNodeId.set(record.id, record);
        return record;
      };

      for (const group of familySeries) {
        const groupProducts = familyItems.filter((item) => item.series === group.id);
        if (!groupProducts.length) continue;
        const seriesNodeId = 'series:' + group.id;
        seriesChildren.push({
          id: seriesNodeId,
          title: group.name,
          data: { kind: 'series', id: seriesNodeId },
          children: groupProducts.map((product) => toProductTreeNode(createRecord(product, group.name))),
        });
      }

      const directProducts = familyItems.filter((item) => !item.series || !familySeriesIds.has(item.series));
      if (directProducts.length) {
        const directNodeId = 'direct:' + family.code;
        seriesChildren.push({
          id: directNodeId,
          title: '未分系列',
          data: { kind: 'series', id: directNodeId },
          children: directProducts.map((product) => toProductTreeNode(createRecord(product))),
        });
      }

      if (!seriesChildren.length) continue;
      familiesWithProducts.push(family);
      const familyNodeId = 'family:' + family.code;
      familyNodes.push({
        id: familyNodeId,
        title: family.name,
        data: { kind: 'family', id: familyNodeId },
        children: seriesChildren,
      });
    }

    const lineNodeId = 'line:' + label;
    const roots: HierarchyTreeNode<CatalogNodeData>[] = familyNodes.length ? [{
      id: lineNodeId,
      title: label + '产品线',
      data: { kind: 'line', id: lineNodeId },
      children: familyNodes,
    }] : [];

    return {
      productRecords: records,
      productByNodeId: byNodeId,
      validFamilies: familiesWithProducts,
      treeNodes: roots,
    };
  }, [data, label]);

  const [activeId, setActiveId] = useState<string | null>(() => {
    if (!initial) return null;
    const candidate = toProductNodeId(initial);
    return productByNodeId.has(candidate) ? candidate : null;
  });

  const handleActiveIdChange = (nextId: string | null) => {
    if (nextId === null) {
      setActiveId(null);
      return;
    }
    if (productByNodeId.has(nextId)) {
      setActiveId(nextId);
    }
  };

  const filters = useMemo<CollectionFilterDef<CatalogNodeData>[]>(() => {
    const statusOptions = [...new Set(productRecords.map((item) => item.product.status).filter(Boolean))]
      .map((value) => ({ value, label: value }));
    const presentMaturities = new Set(productRecords.map((item) => item.product.maturity).filter((value): value is NonNullable<typeof value> => Boolean(value)));
    const orderedMaturities = [
      ...CATALOG_MATURITIES.filter((value) => presentMaturities.has(value)),
      ...[...presentMaturities].filter((value) => !(CATALOG_MATURITIES as readonly string[]).includes(value)),
    ];
    const maturityOptions = orderedMaturities.map((value) => ({ value, label: value }));

    return [
      {
        key: 'family',
        label: '产品类',
        pinned: true,
        options: validFamilies.map((family) => ({ value: family.code, label: family.name })),
        getValue: (item) => item.kind === 'product' ? item.familyCode : undefined,
      },
      {
        key: 'status',
        label: '状态',
        pinned: true,
        options: statusOptions,
        getValue: (item) => item.kind === 'product' ? item.product.status : undefined,
      },
      {
        key: 'maturity',
        label: '成熟度',
        pinned: true,
        options: maturityOptions,
        getValue: (item) => item.kind === 'product' ? item.product.maturity : undefined,
      },
    ];
  }, [productRecords, validFamilies]);

  const columns = useMemo<CollectionColumnOption<CatalogNodeData>[]>(() => [
    {
      key: 'name',
      label: '产品名称',
      primary: true,
      locked: true,
      render: (item) => item.kind === 'product' ? item.product.name : '—',
    },
    {
      key: 'code',
      label: '型号编码',
      render: (item) => item.kind === 'product' ? (item.product.code || '—') : '',
    },
    {
      key: 'status',
      label: '状态',
      render: (item) => item.kind === 'product' ? <PlanningStatus value={item.product.status} /> : null,
    },
    {
      key: 'maturity',
      label: '成熟度',
      render: (item) => item.kind === 'product' ? <PlanningStatus value={item.product.maturity} /> : null,
    },
  ], []);

  const treeColumns = useMemo<HierarchyTreeColumn<CatalogNodeData>[]>(() => [
    {
      key: 'code',
      label: '型号编码',
      render: (item) => item.kind === 'product' ? (item.product.code || '—') : '',
    },
    {
      key: 'status',
      label: '状态',
      render: (item) => item.kind === 'product' ? <PlanningStatus value={item.product.status} /> : null,
    },
    {
      key: 'maturity',
      label: '成熟度',
      render: (item) => item.kind === 'product' ? <PlanningStatus value={item.product.maturity} /> : null,
    },
  ], []);

  const sortOptions = useMemo<CollectionSortOption<CatalogNodeData>[]>(() => [
    { key: 'name', label: '产品名称', getValue: (item) => item.kind === 'product' ? item.product.name : undefined },
    { key: 'code', label: '型号编码', getValue: (item) => item.kind === 'product' ? item.product.code : undefined },
    { key: 'status', label: '状态', getValue: (item) => item.kind === 'product' ? item.product.status : undefined },
    { key: 'maturity', label: '成熟度', getValue: (item) => item.kind === 'product' ? item.product.maturity : undefined },
  ], []);

  const hasQuery = search.trim().length > 0 || Object.values(filterValues).some((selected) => selected.length > 0);
  const { matchedProductCount, matchedFamilyCount } = useMemo(() => {
    const query = search.trim().toLowerCase();
    const familyFilter = filterValues.family ?? [];
    const statusFilter = filterValues.status ?? [];
    const maturityFilter = filterValues.maturity ?? [];
    const matchedFamilies = new Set<string>();
    let count = 0;

    for (const item of productRecords) {
      if (query && !productSearchText(item).toLowerCase().includes(query)) continue;
      if (familyFilter.length && !familyFilter.includes(item.familyCode)) continue;
      if (statusFilter.length && (!item.product.status || !statusFilter.includes(item.product.status))) continue;
      if (maturityFilter.length && (!item.product.maturity || !maturityFilter.includes(item.product.maturity))) continue;
      count += 1;
      matchedFamilies.add(item.familyCode);
    }

    return { matchedProductCount: count, matchedFamilyCount: matchedFamilies.size };
  }, [productRecords, search, filterValues]);

  const summaryText = hasQuery
    ? `已匹配 ${matchedProductCount} / 共 ${productRecords.length} 个型号 · ${matchedFamilyCount} / ${validFamilies.length} 个产品类`
    : `共 ${validFamilies.length} 个产品类 · ${productRecords.length} 个型号`;

  return <section className="plan-catalog" aria-label="产品树">
    <CollectionView<CatalogNodeData>
      label="产品树"
      items={productRecords}
      getItemId={(item) => item.id}
      searchable
      searchPlaceholder="筛选型号名称、编码或产品类/系列"
      getSearchText={productSearchText}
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
        firstColumnLabel: '产品名称',
        nodes: treeNodes,
        columns: treeColumns,
        showCounts: true,
      }}
      activeId={activeId}
      onActiveIdChange={handleActiveIdChange}
      getDetailProps={(item) => {
        if (item.kind !== 'product') return { title: '' };
        const { product } = item;
        return {
          title: product.name,
          code: product.code || product.id,
          status: product.status ? <PlanningStatus value={product.status} /> : undefined,
          fullDetailHref: product.code ? '/plm/biz/products/' + encodeURIComponent(product.code) : undefined,
          fullDetailLabel: '查看产品详情',
          closeLabel: '关闭型号详情',
          size: 'md',
        };
      }}
      renderDetail={(item) => item.kind === 'product'
        ? <ProductDetailBody key={item.product.id} product={item.product} family={item.familyName} series={item.seriesLabel} />
        : null}
      emptyTitle="该产品线暂无有效型号。"
      footer={<div className="plan-catalog-summary" role="status" aria-live="polite">{summaryText}</div>}
    />
  </section>;
}

function CbbPanel({ initial }: { initial: string }) {
  const load = useData('cbb', undefined);
  return <DataState load={load}>{(data) => <section aria-label="核心 CBB 货架">
    {!data.available && <p className="plan-muted">未能读取研发 SAP BOM，当前显示规划基线中的 CBB。</p>}
    <CbbTable rows={data.items} initial={initial}
      actions={<StatusPill tone={data.available ? 'ok' : 'warn'}>{data.available ? 'SAP BOM' : '规划基线'}</StatusPill>} />
  </section>}</DataState>;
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
  const { data, loading } = useData('productLines', undefined, !shelf);
  const lines = data?.length ? data : CATALOG_LINES;
  const requested = params.get('line');
  const line = lines.find(({ code }) => code === requested)
    ?? lines.find(({ code }) => code.toLowerCase() === requested?.toLowerCase()) ?? lines[0];
  return <>
    <WorkbenchPageHeader title="产品树" description="按产品线查找型号，核对研发引用和部件信息。"
      actions={<>
        {!shelf && <Select label="目录产品线" value={line.code}
          options={lines.map(({ code, label }) => ({ value: code, label: code + ' ' + label }))}
          onValueChange={(code) => {
            const href = catalogPath + '?line=' + encodeURIComponent(code);
            if (navigate) navigate(href);
            else window.location.assign(href);
          }} />}
        <a href={planningPath + '/products/architecture'}>查看细腰架构</a>
      </>} />
    {!shelf && <ProductWorkbenchLink />}
    <RouteTabs label="产品目录与 CBB">
      <a href={catalogPath} aria-current={!shelf ? 'page' : undefined}>产品树</a>
      <a href={catalogPath + '/cbb'} aria-current={shelf ? 'page' : undefined}>CBB 货架</a>
    </RouteTabs>
    {shelf ? <CbbPanel key={cbbQuery} initial={cbbQuery} /> :
      loading ? <Loading /> : <CatalogPanel line={line} initial={params.get('model') ?? ''} />}
  </>;
}
