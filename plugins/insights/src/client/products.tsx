import { StatusPill, Button, Input, Label, Select, WorkbenchDataTable } from '@soundworkbench/workbench-kit';
import React from 'react';
import { verificationLabels, type CatalogFacet, type SpecFacet } from '../shared/catalog';
import { productPageSizes, productViews, type ProductView } from './grid-theme';
import { catalogParams, CatalogToolbar, Facet, labeledOptions, Segments, useCatalogColumns } from './catalog-ui';
import { verifiedSpecCount } from '../shared/product-specs';
import { display, useRead, type InsightsRow, type Page } from './api';
import { BrandMark, Detail, detailNavigation, pageControls, ProductImage, RecordPreview, ResultState, rowTitle } from './components';

function verification(row: InsightsRow) {
  const specs = row.payload.specs;
  if (Array.isArray(specs) && specs.length) {
    return `${verifiedSpecCount(specs)}/${specs.length} 项已核验`;
  }
  return row.payload.statusVerifiedAt ? '状态已核验' : '待核验';
}

function verificationPill(row: InsightsRow) {
  return <StatusPill tone={verifiedSpecCount(row.payload.specs) || row.payload.statusVerifiedAt ? 'ok' : 'quiet'}>
    {verification(row)}
  </StatusPill>;
}

export function compareParameters(rows: InsightsRow[]) {
  const byKey = new Map<string, { label: string; condition: string; values: Map<string, string> }>();
  for (const row of rows) {
    const specs = row.payload.specs;
    if (!Array.isArray(specs)) continue;
    for (const spec of specs) {
      if (!spec || typeof spec !== 'object' || Array.isArray(spec)) continue;
      const label = display(spec.label ?? spec.key);
      const condition = typeof spec.condition === 'string' ? spec.condition : '';
      const key = JSON.stringify([spec.key ?? label, condition]);
      const cell = [display(spec.value), typeof spec.unit === 'string' ? spec.unit : ''].filter(Boolean).join(' ');
      const entry = byKey.get(key) ?? { label, condition, values: new Map<string, string>() };
      const previous = entry.values.get(row.sourceId);
      entry.values.set(row.sourceId, previous && previous !== cell ? previous + ' / ' + cell : cell);
      byKey.set(key, entry);
    }
  }
  return [...byKey.entries()].map(([key, parameter]) => {
    const values = rows.map(({ sourceId }) => parameter.values.get(sourceId) ?? '—');
    return { key, label: parameter.label, condition: parameter.condition, values, different: new Set(values).size > 1 };
  });
}

interface ProductFacets {
  lines: CatalogFacet[];
  familiesByLine: Record<string, CatalogFacet[]>;
  vendors: CatalogFacet[];
  verification: CatalogFacet[];
  specs: SpecFacet[];
}
interface ProductPage extends Page<InsightsRow> { productFacets: ProductFacets }

export function Products({ params }: { params: URLSearchParams }) {
  const [page, setPage] = React.useState(1);
  const [sort, setSort] = React.useState('recommended');
  const [query, setQuery] = React.useState('');
  const [line, setLine] = React.useState<string[]>([]);
  const [family, setFamily] = React.useState<string[]>([]);
  const [company, setCompany] = React.useState(params.getAll('companyId').filter(Boolean));
  const [verified, setVerified] = React.useState<string[]>([]);
  const [spec, setSpec] = React.useState<SpecFacet>();
  const [range, setRange] = React.useState({ min: '', max: '' });
  const [view, setView] = React.useState<ProductView>('gallery');
  const [facets, setFacets] = React.useState<ProductFacets>();
  const [selected, setSelected] = React.useState<InsightsRow[]>([]);
  const [open, setOpen] = React.useState<{ row: InsightsRow; benchmark?: boolean }>();
  const sourceId = params.get('sourceId');
  const result = useRead<ProductPage>('list', {
    collection: 'ins_products', catalog: '1', page, sort, pageSize: productPageSizes[view],
    ...(query && { q: query }), ...catalogParams({ line, family, companyId: company, verification: verified }),
    ...(spec && { spec: spec.code }),
    ...(range.min && { min: range.min }), ...(range.max && { max: range.max }),
  });
  React.useEffect(() => {
    if (result.value) setFacets(result.value.productFacets);
  }, [result.value]);
  const productFacets = result.value?.productFacets ?? facets;
  const specFacets = productFacets?.specs ?? [];
  const families = line.flatMap(code => productFacets?.familiesByLine?.[code] ?? []);
  const bookmarked = useRead<ProductPage>('list', sourceId ? { collection: 'ins_products', catalog: '1', sourceId } : null);
  const [dismissed, setDismissed] = React.useState(false);
  const comparison = useRead<Page<InsightsRow>>('list', selected.length > 1 ? {
    collection: 'ins_products', compare: JSON.stringify(selected.map((row) => row.sourceId)),
  } : null);
  const detail = open?.row ?? (!dismissed ? bookmarked.value?.items[0] : undefined);

  function compareButton(row: InsightsRow) {
    const checked = selected.some((item) => item.sourceId === row.sourceId);
    return <Button size="sm" variant="outline" aria-pressed={checked} disabled={!checked && selected.length >= 6}
      onClick={() => setSelected((current) => current.some((item) => item.sourceId === row.sourceId)
        ? current.filter((item) => item.sourceId !== row.sourceId)
        : current.length < 6 ? [...current, row] : current)}>{checked ? '已加入' : '加入对比'}</Button>;
  }

  function productActions(row: InsightsRow) {
    return <span className="cry-ins-grid-actions">
      {compareButton(row)}
      <Button size="sm" variant="outline" onClick={() => setOpen({ row, benchmark: true })}>研发对标</Button>
    </span>;
  }

  function changeSpec(next?: SpecFacet) {
    setSpec(next); setRange({ min: '', max: '' }); setPage(1);
  }
  function changeFamily(next: string[]) {
    setFamily(next); setCompany([]); changeSpec();
  }
  function changeLine(next: string[]) {
    setLine(next); changeFamily([]);
  }
  const columns = useCatalogColumns<InsightsRow>([
    { key: 'model', header: '型号', cell: row => <RecordPreview row={row} disabled={!!detail} open={() => setOpen({ row })} /> },
    { key: 'vendor', header: '厂商', cell: row => display(row.payload.companyName) },
    { key: 'line', header: '产品线', cell: row => display(row.productLineLabel) },
    { key: 'verification', header: '核验状态', cell: verificationPill },
    { key: 'family', header: '产品族', cell: row => display(row.familyLabel ?? row.payload.familyName) },
    { key: 'image', header: '产品图', cell: row => <ProductImage row={row} /> },
    { key: 'actions', header: '操作', cell: productActions },
  ]);

  return <div className="cry-ins-catalog">
    <CatalogToolbar placeholder="搜索型号、名称或厂商" query={query} onSearch={value => { setQuery(value); setPage(1); }}
      active={!!(line.length || family.length || company.length || verified.length || spec)}
      onClear={() => { changeLine([]); setVerified([]); }}
      filters={<>
        <Facet label="产品线" options={productFacets?.lines} value={line} onChange={changeLine} />
        {!!line.length && <Facet label="产品类" options={families} value={family} onChange={changeFamily} />}
        <Facet label="核心参数" options={specFacets} value={spec ? [spec.code] : []}
          onChange={next => changeSpec(specFacets.find(item => item.code === next.at(-1)))} />
        <div role="group" aria-label="厂商">
          <Facet label="厂商" options={productFacets?.vendors} value={company} onChange={value => { setCompany(value); setPage(1); }} />
        </div>
        <Facet label="参数核验" options={labeledOptions({
          verified: verificationLabels.verified, partial: verificationLabels.partial, pending: verificationLabels.pending,
        }, productFacets?.verification)} value={verified} onChange={value => { setVerified(value); setPage(1); }} />
        <Label className="cry-ins-inline-label">排序<Select label="排序" value={sort} onValueChange={value => { setSort(value); setPage(1); }}
          options={[{ value: 'recommended', label: '推荐' }, { value: 'recent', label: '最近更新' }, { value: 'name', label: '型号名' }]} /></Label>
      </>}
      actions={<>{view === 'grid' && columns.toggle}<Segments label="产品库视图" value={view} options={productViews}
        onChange={value => { setView(value); setPage(1); }} /></>}
      {...pageControls(result.value, setPage, '款型号')} />
    {spec && <form className="sw-form-grid" aria-label={spec.label} key={spec.code} onSubmit={(event) => {
        event.preventDefault();
        const values = new FormData(event.currentTarget);
        const min = String(values.get('min') ?? '');
        const max = String(values.get('max') ?? '');
        const upper = event.currentTarget.elements.namedItem('max') as HTMLInputElement;
        upper.setCustomValidity(min && max && Number(min) > Number(max) ? '上限须大于或等于下限' : '');
        if (!event.currentTarget.reportValidity()) return;
        setRange({ min, max }); setPage(1);
      }}>
        <Label>下限<Input name="min" type="number" step="any" placeholder={String(spec.min)} defaultValue={range.min}
              onChange={(event) => (event.currentTarget.form?.elements.namedItem('max') as HTMLInputElement).setCustomValidity('')} /></Label>
        <Label>上限<Input name="max" type="number" step="any" placeholder={String(spec.max)} defaultValue={range.max}
              onChange={(event) => event.currentTarget.setCustomValidity('')} /></Label>
        <Button size="sm" variant="outline" type="submit">应用区间</Button>
    </form>}
    <ResultState {...result} empty={result.value?.total === 0} />
    <ResultState {...bookmarked} empty={bookmarked.value?.items.length === 0} />
    {result.value && result.value.items.length > 0 && <>
      {view === 'gallery' ? <div className="cry-ins-gallery">
        {result.value.items.map((row) => <article className="sw-card cry-ins-product-card" key={row.id}>
          <RecordPreview row={row} disabled={!!detail} open={() => setOpen({ row })}>
            <ProductImage row={row} size="card" />
            <span className="cry-ins-product-name"><small><BrandMark compact name={display(row.payload.companyName)} id={row.logoCompanyId} />{display(row.payload.companyName)}</small><strong>{rowTitle(row)}</strong></span>
          </RecordPreview>
          <div className="cry-ins-product-footer">{verificationPill(row)}</div>
        </article>)}
      </div> : <WorkbenchDataTable label="机型参数表" rows={result.value.items} rowKey={row => row.sourceId}
        pagination={null} columns={columns.visible} />}
    </>}
    <section className={selected.length ? 'sw-card cry-ins-panel' : 'sw-card cry-ins-panel cry-ins-comparison-empty'} aria-label="机型参数对比">
      <h2>机型参数对比</h2>
      {selected.length > 0 && <div className="sw-table-toolbar">
        {selected.map((row) => <Button size="sm" variant="outline" key={row.sourceId}
          onClick={() => setSelected((current) => current.filter((item) => item.sourceId !== row.sourceId))}
          aria-label={`移除 ${rowTitle(row)}`}>{rowTitle(row)} ×</Button>)}
      </div>}
      {selected.length < 2 && <p>加入 2–6 款机型查看参数差异。</p>}
      <ResultState {...comparison} />
      {comparison.value && <WorkbenchDataTable label="机型参数对比" rows={compareParameters(comparison.value.items)}
        rowKey={entry => entry.key} selected={entry => entry.different} pagination={null}
        columns={[
          { key: 'parameter', header: '参数', cell: entry => <>{entry.label}{entry.condition && <small>{entry.condition}</small>}</> },
          ...comparison.value.items.map((row, index) => ({
            key: 'model-' + row.id, header: rowTitle(row),
            cell: (entry: ReturnType<typeof compareParameters>[number]) => entry.values[index],
          })),
        ]} />}
    </section>
    {detail && <Detail row={detail} startAtAction={open?.benchmark} close={() => {
      setOpen(undefined); setDismissed(true);
    }} {...detailNavigation(result.value?.items, (item) => item.sourceId === detail.sourceId, (item) => setOpen({ row: item }))}>{compareButton(detail)}</Detail>}
  </div>;
}
