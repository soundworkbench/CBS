import { WorkbenchPageHeader, StatusPill, EmptyState, Button, Select } from '@soundworkbench/workbench-kit';
import React, { useState } from 'react';
import { DataTableToolbar, RouteTabs } from '../ui/page';
import { useColumns } from '../ui/ledger';
import { PlanningStatus } from '../ui/status';
import { useTreeExpansion } from '../ui/tree-controls';
import { Card } from '../ui/cards';
import { CbbTable } from '../ui/list';
import { CATALOG_LINES, type ResolvedProduct } from '../../shared/legacy/catalog-version';
import type { Catalog } from '../../shared/panels';
import { DataState, useData } from '../api';
import { Dialog, DialogClose } from '../ui/dialog';
import { planningPath } from '../../shared/workbench';

import { Chevron, VersionSummary, versionOptions, changeLabels, type ProductVersion } from './ProductVersions';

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
      <dt>状态</dt><dd><PlanningStatus value={product.status} /></dd>
      <dt>成熟度</dt><dd><PlanningStatus value={product.maturity} /></dd>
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
  const { branch, expand, controls } = useTreeExpansion();
  const root = branch('line', 0);
  const { visible, toggle } = useColumns([
    { key: 'name', label: '产品名称', locked: true }, { key: 'code', label: '型号编码' },
    { key: 'status', label: '状态' }, { key: 'maturity', label: '成熟度' },
  ]);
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
  function leaves(items: ResolvedProduct[]) {
    return <div className="plan-catalog-products">{items.map((item) => <Button size="sm" variant="ghost" type="button" key={item.id}
      className="plan-catalog-node plan-model" data-change={changeAttr(item.change)} aria-pressed={selection === item.id}
      aria-haspopup="dialog" onClick={() => select(item.id)}>
      <span>{item.name}{visible('code') && item.code && <small>{item.code}</small>}{mark(item.change)}</span>
      {visible('status') && <PlanningStatus value={item.status} />}
      {visible('maturity') && <PlanningStatus value={item.maturity} />}
    </Button>)}</div>;
  }

  return <>
    <DataTableToolbar label="筛选型号" value={query} onChange={value => { setQuery(value); expand(); }} placeholder="筛选型号名称或编号"
      filters={<Select<ProductVersion> label="版本" options={versionOptions('对照')} value={version} onValueChange={setVersion} />}
      summary={`${families.length} 个产品类 · ${products.length} 个型号`}>
      {controls}{toggle}
    </DataTableToolbar>
    <VersionSummary version={version} counts={data.counts} comparison="对照" />
    <section className="plan-catalog" aria-label="产品树">
      <div className="plan-catalog-headers" aria-hidden="true">
        <span>产品线 <Chevron open={false} /></span><span>产品类 <Chevron open={false} /></span>
        <span>产品系列 <Chevron open={false} /></span><span>产品</span>
      </div>
      <div className="plan-catalog-tree">
        <Button type="button" size="sm" variant="ghost" className="plan-catalog-root plan-catalog-node"
          aria-expanded={root.open} onClick={root.toggle}><Chevron open={root.open} />{label}产品线</Button>
        {root.open && <div className="plan-catalog-families">
          {!families.length && <EmptyState title="没有符合条件的型号。" />}
          {families.map((family) => {
            const familyKey = 'family:' + family.code;
            const { open, toggle: toggleFamily } = branch(familyKey, 1);
            const familyItems = products.filter((item) => item.family === family.code);
            const groups = series.filter((item) => item.family === family.code);
            const grouped = groups.map((group) => ({
              id: 'series:' + group.id, name: group.name, change: group.change,
              items: familyItems.filter(({ series: id }) => id === group.id),
            })).filter(({ name, items }) => !needle || items.length > 0 || match(name, needle));
            const direct = familyItems.filter((item) => !groups.some(({ id }) => id === item.series));
            if (direct.length) grouped.push({ id: 'direct:' + family.code, name: '未分系列', change: null, items: direct });
            return <div className="plan-catalog-family" key={family.code}>
              <Button size="sm" variant="ghost" type="button" className="plan-catalog-node plan-catalog-branch" aria-expanded={open}
                data-change={changeAttr(family.change)} onClick={toggleFamily}>
                <Chevron open={open} /><span>{family.name}</span>{mark(family.change)}
              </Button>
              {open && <div className="plan-catalog-series">
                {grouped.map((group) => {
                  const { open: show, toggle: toggleGroup } = branch(group.id, 2);
                  return <div key={group.id} className="plan-catalog-group">
                    <Button size="sm" variant="ghost" type="button" className="plan-catalog-node plan-catalog-branch" aria-expanded={show}
                      data-change={changeAttr(group.change)} onClick={toggleGroup}>
                      <Chevron open={show} /><span>{group.name}</span>{mark(group.change)}
                    </Button>
                    {show && <div className="plan-catalog-leaves">
                      {group.items.length ? leaves(group.items) : <EmptyState title="暂无产品" />}
                    </div>}
                  </div>;
                })}
              </div>}
            </div>;
          })}
        </div>}
      </div>
    </section>
    {selected && <ProductDetails key={selected.id} product={selected} container={container} close={() => select('')}
      family={source.families.find(({ code }) => code === selected.family)?.name}
      series={source.series.find(({ id }) => id === selected.series)?.name} />}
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

function CatalogPanel({ line, initial, container }: {
  line: typeof CATALOG_LINES[number]; initial: string; container: HTMLElement;
}) {
  const load = useData('catalog', { productLine: line.code });
  return <DataState load={load}>{(data) => data ?
    <CatalogTree key={line.code + ':' + initial} data={data} label={line.label} container={container} initial={initial} /> :
    <EmptyState title="该产品线尚未导入目录基线。" />}</DataState>;
}

export function ProductsPanel({ path, params, container, navigate }: {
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
    <RouteTabs label="产品目录与 CBB">
      <a href={catalogPath} aria-current={!shelf ? 'page' : undefined}>产品树</a>
      <a href={catalogPath + '/cbb'} aria-current={shelf ? 'page' : undefined}>CBB 货架</a>
    </RouteTabs>
    {shelf ? <CbbPanel key={cbbQuery} initial={cbbQuery} /> :
      container && <CatalogPanel line={line} initial={params.get('model') ?? ''} container={container} />}
  </>;
}
