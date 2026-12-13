import React, { useState } from 'react';
import { DataTableToolbar, WorkbenchPageHeader, RouteTabs } from '../ui/page';
import { Card, StatusBadge } from '../ui/cards';
import type { ColDef } from 'ag-grid-community';
import { CATALOG_LINES, type ResolvedProduct } from '../../shared/legacy/catalog-version';
import type { Catalog, CbbItem } from '../../shared/panels';
import { DataState, useData } from '../api';
import { Dialog, DialogClose } from '../ui/dialog';
import { amount, Grid } from '../ui/grid';
import { planningPath } from '../../shared/workbench';

import { Chevron, VersionSwitcher, changeLabels, type ProductVersion } from './ProductVersions';

const catalogPath = planningPath + '/products/catalog';
const match = (value: string | null | undefined, query: string) => value?.toLocaleLowerCase().includes(query);

function ProductDetails({ product, family, series, container, close }: {
  product: ResolvedProduct; family?: string; series?: string; container: HTMLElement; close(): void;
}) {
  const load = useData('productReference', { key: product.id, code: product.code ?? '' });
  return <Dialog drawer container={container} title={product.name} onClose={close}>
    <DialogClose>关闭型号详情</DialogClose>
    <dl className="plan-fields">
      <dt>型号编码</dt><dd>{product.code || '—'}</dd>
      <dt>目录编号</dt><dd>{product.id}</dd>
      <dt>产品类</dt><dd>{family ?? product.family ?? '—'}</dd>
      <dt>产品系列</dt><dd>{series ?? product.series ?? '—'}</dd>
      <dt>状态</dt><dd>{product.status || '—'}</dd>
      <dt>成熟度</dt><dd>{product.maturity || '—'}</dd>
      <dt>标签</dt><dd>{product.tags?.join('、') || '—'}</dd>
      <dt>备注</dt><dd>{product.note || '—'}</dd>
      {product.was?.name && <><dt>原名称</dt><dd>{product.was.name}</dd></>}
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
          <dt>研发产品树</dt><dd>{data.rdNodes.map(({ name, key }) => name || key).filter(Boolean).join('、') || '—'}</dd>
          <dt>关联 CBB</dt><dd>{data.cbb?.length ? <ul>{data.cbb.map(({ name, sap }) =>
            <li key={sap}><a href={catalogPath + '/cbb?q=' + encodeURIComponent(sap)}>{name} · {sap}</a></li>)}</ul> : '—'}</dd>
        </dl>
      </>;
    }}</DataState>
    <h3>竞品对标</h3>
    {product.counterparts?.length ? <ul>{product.counterparts.map(({ id, company, model, strength, position, status }) =>
      <li key={id}><strong>{company || '—'} · {model || '—'}</strong><br />{[strength, position, status].filter(Boolean).join(' · ') || '—'}</li>)}</ul>
      : <p className="plan-muted">—</p>}
  </Dialog>;
}

function CatalogTree({ data, initial, label, container }: {
  data: NonNullable<Catalog>; initial: string; label: string; container: HTMLElement;
}) {
  const [version, setVersion] = useState<ProductVersion>(() => data.baseline.products.some(({ id }) => id === initial) || !initial ? 'baseline' : 'owner');
  const [selection, select] = useState(initial);
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const source = version === 'baseline' ? data.baseline : data;
  const shown = <T extends { change: string | null }>(item: T) => version === 'changes' || item.change !== 'removed';
  const selected = source.products.find((item) => item.id === selection && shown(item));
  const needle = query.trim().toLocaleLowerCase();
  const products = source.products.filter((item) => shown(item) &&
    (match(item.name, needle) || match(item.code, needle) || match(item.id, needle)));
  const series = source.series.filter(shown);
  const families = source.families.filter((family) => shown(family) &&
    (!needle || match(family.name, needle) || products.some(({ family: key }) => key === family.code)));
  const mark = (change: ResolvedProduct['change']) => version === 'changes' && change && <small>{changeLabels[change]}</small>;
  const changeAttr = (change: ResolvedProduct['change']) => version === 'changes' ? change : undefined;
  function toggle(id: string) {
    setCollapsed((items) => items.includes(id) ? items.filter((key) => key !== id) : [...items, id]);
  }

  function leaves(items: ResolvedProduct[]) {
    return <div className="plan-catalog-products">{items.map((item) => <button type="button" key={item.id}
      className="plan-catalog-node" data-change={changeAttr(item.change)} aria-pressed={selection === item.id}
      aria-haspopup="dialog" onClick={() => select(item.id)}>
      <span>{item.name}{item.code && <small>{item.code}</small>}</span>{mark(item.change)}
    </button>)}</div>;
  }

  return <VersionSwitcher version={version} counts={data.counts} comparison="对照"
      onChange={setVersion}>
    <DataTableToolbar label="筛选型号" value={query} onChange={setQuery} placeholder="筛选型号名称或编号" />
    <section className="plan-catalog" aria-label="产品树">
      <div className="plan-catalog-headers" aria-hidden="true">
        <span>产品线 <Chevron open={false} /></span><span>产品类 <Chevron open={false} /></span>
        <span>产品系列 <Chevron open={false} /></span><span>产品</span>
      </div>
      <div className="plan-catalog-tree">
        <strong className="plan-catalog-root plan-catalog-node">{label}产品线</strong>
        <div className="plan-catalog-families">
          {!families.length && <p className="plan-message" role="status" data-state="empty">没有符合条件的型号。</p>}
          {families.map((family) => {
            const familyKey = 'family:' + family.code;
            const open = !!needle || !collapsed.includes(familyKey);
            const familyItems = products.filter((item) => item.family === family.code);
            const groups = series.filter((item) => item.family === family.code);
            const grouped = groups.map((group) => ({
              id: 'series:' + group.id, name: group.name, change: group.change,
              items: familyItems.filter(({ series: id }) => id === group.id),
            })).filter(({ name, items }) => !needle || items.length > 0 || match(name, needle));
            const direct = familyItems.filter((item) => !groups.some(({ id }) => id === item.series));
            if (direct.length) grouped.push({ id: 'direct:' + family.code, name: '未分系列', change: null, items: direct });
            return <div className="plan-catalog-family" key={family.code}>
              <button type="button" className="plan-catalog-node plan-catalog-branch" aria-expanded={open} disabled={!!needle}
                data-change={changeAttr(family.change)} onClick={() => toggle(familyKey)}>
                <Chevron open={open} /><span>{family.name}</span>{mark(family.change)}
              </button>
              {open && <div className="plan-catalog-series">
                {grouped.map((group) => {
                  const show = !!needle || !collapsed.includes(group.id);
                  return <div key={group.id} className="plan-catalog-group">
                    <button type="button" className="plan-catalog-node plan-catalog-branch" aria-expanded={show} disabled={!!needle}
                      data-change={changeAttr(group.change)} onClick={() => toggle(group.id)}>
                      <Chevron open={show} /><span>{group.name}</span>{mark(group.change)}
                    </button>
                    {show && <div className="plan-catalog-leaves">
                      {group.items.length ? leaves(group.items) : <p className="plan-message" role="status" data-state="empty">暂无产品</p>}
                    </div>}
                  </div>;
                })}
              </div>}
            </div>;
          })}
        </div>
      </div>
    </section>
    {selected && <ProductDetails key={selected.id} product={selected} container={container} close={() => select('')}
      family={source.families.find(({ code }) => code === selected.family)?.name}
      series={source.series.find(({ id }) => id === selected.series)?.name} />}
  </VersionSwitcher>;
}

const count = ({ value }: { value?: number | null }) => amount(value);
const cbbColumns: ColDef<CbbItem>[] = [
  { field: 'sap', headerName: 'SAP 料号', getQuickFilterText: ({ value, data }) => [value, data?.id].filter(Boolean).join(' ') },
  { field: 'name', headerName: '部件', minWidth: 250 },
  { field: 'category', headerName: '类别' },
  { field: 'grade', headerName: '复用等级' },
  { field: 'finished', headerName: '关联成品', filter: 'agNumberColumnFilter', valueFormatter: count },
  { field: 'boms', headerName: '关联 BOM', filter: 'agNumberColumnFilter', valueFormatter: count },
];

function CbbPanel({ initial }: { initial: string }) {
  const load = useData('cbb', undefined);
  const [filter, setFilter] = useState(initial);
  return <DataState load={load}>{(data) => <Card title="核心 CBB 货架" actions={
    <StatusBadge status={data.available ? 'online' : 'warning'}>{data.available ? 'SAP BOM' : '规划基线'}</StatusBadge>
  }>
    {!data.available && <p className="plan-muted">未能读取研发 SAP BOM。当前显示规划基线中的 CBB。</p>}
    <DataTableToolbar label="筛选料号、CBB 编号或部件" value={filter} onChange={setFilter} />
    <Grid columns={cbbColumns} rows={data.items} rowId={(row) => row.id + ':' + row.name} label="核心 CBB" filter={filter}
      height={data.items.length > 25 ? 510 : undefined} />
  </Card>}</DataState>;
}

function CatalogPanel({ params, container }: { params: URLSearchParams; container: HTMLElement }) {
  const { code, label } = CATALOG_LINES.find(({ code: value }) => value === params.get('line')) ?? CATALOG_LINES[0];
  const load = useData('catalog', { productLine: code });
  return <>
    <RouteTabs label="目录产品线">
      {CATALOG_LINES.map(({ code: value, label }) => <a key={value} href={catalogPath + '?line=' + value}
        aria-current={value === code ? 'page' : undefined}>{value} {label}</a>)}
    </RouteTabs>
    <DataState load={load}>{(data) => data ? <CatalogTree key={code + ':' + (params.get('model') ?? '')} data={data} label={label} container={container} initial={params.get('model') ?? ''} /> :
      <p className="plan-message" role="status" data-state="empty">该产品线尚未导入目录基线。</p>}</DataState>
  </>;
}

export function ProductsPanel({ path, params, container }: { path: string; params: URLSearchParams; container?: HTMLElement }) {
  const shelf = path === catalogPath + '/cbb';
  const cbbQuery = params.get('q') ?? '';
  return <>
    <WorkbenchPageHeader title="产品树与 CBB" description="按产品线查找型号，核对研发引用和部件信息。"
      actions={<a href="/planning/products/architecture">查看细腰架构</a>} />
    <RouteTabs label="产品目录与 CBB">
      <a href={catalogPath} aria-current={!shelf ? 'page' : undefined}>产品树</a>
      <a href={catalogPath + '/cbb'} aria-current={shelf ? 'page' : undefined}>CBB 货架</a>
    </RouteTabs>
    {shelf ? <CbbPanel key={cbbQuery} initial={cbbQuery} /> : container && <CatalogPanel params={params} container={container} />}
  </>;
}
