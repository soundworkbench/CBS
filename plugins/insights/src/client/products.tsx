import { Select } from '@soundworkbench/workbench-kit';
import React from 'react';
import {
  ClientSideRowModelModule, LocaleModule, ModuleRegistry, TextFilterModule, type ColDef,
  type GetRowIdParams, type ICellRendererParams,
} from 'ag-grid-community';
import { AgGridReact } from 'ag-grid-react';
import { verificationLabels, type CatalogFacet, type SpecFacet } from '../shared/catalog';
import { CatalogSearch, FacetChips, Segments } from './catalog-ui';
import { verifiedSpecCount } from '../shared/product-specs';
import { display, useRead, type InsightsRow, type Page } from './api';
import { BrandMark, Detail, Pager, ProductImage, ResultState, rowTitle, Visualization } from './components';
import { gridTheme } from './grid-theme';

ModuleRegistry.registerModules([ClientSideRowModelModule, LocaleModule, TextFilterModule]);

const localeText = {
  noRowsToShow: '暂无机型', filterOoo: '筛选…', contains: '包含', notContains: '不包含',
  equals: '等于', notEqual: '不等于', startsWith: '开头是', endsWith: '结尾是', blank: '空白', notBlank: '非空',
  andCondition: '且', orCondition: '或', blankValue: '空白',
};
const defaultColDef: ColDef<InsightsRow> = { sortable: true, filter: 'agTextColumnFilter', resizable: true, width: 145 };
const getRowId = ({ data }: GetRowIdParams<InsightsRow>) => data.sourceId;

function verification(row: InsightsRow) {
  const specs = row.payload.specs;
  if (Array.isArray(specs) && specs.length) {
    return `${verifiedSpecCount(specs)}/${specs.length} 项已核验`;
  }
  return row.payload.statusVerifiedAt ? '状态已核验' : '待核验';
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
  const [line, setLine] = React.useState('');
  const [family, setFamily] = React.useState('');
  const [company, setCompany] = React.useState(params.get('companyId') ?? '');
  const [verified, setVerified] = React.useState('');
  const [spec, setSpec] = React.useState<SpecFacet>();
  const [range, setRange] = React.useState({ min: '', max: '' });
  const [view, setView] = React.useState<'gallery' | 'grid'>('gallery');
  const [facets, setFacets] = React.useState<ProductFacets>();
  const [selected, setSelected] = React.useState<InsightsRow[]>([]);
  const [open, setOpen] = React.useState<{ row: InsightsRow; benchmark?: boolean }>();
  const sourceId = params.get('sourceId');
  const result = useRead<ProductPage>('list', {
    collection: 'ins_products', catalog: '1', page, sort, pageSize: view === 'gallery' ? 20 : 50,
    ...(query && { q: query }), ...(line && { line }), ...(family && { family }), ...(company && { companyId: company }),
    ...(verified && { verification: verified }), ...(spec && { spec: spec.code }),
    ...(range.min && { min: range.min }), ...(range.max && { max: range.max }),
  });
  React.useEffect(() => {
    if (result.value) setFacets(result.value.productFacets);
  }, [result.value]);
  const productFacets = result.value?.productFacets ?? facets;
  const specFacets = result.value?.productFacets.specs ?? [];
  const bookmarked = useRead<ProductPage>('list', sourceId ? { collection: 'ins_products', catalog: '1', sourceId } : null);
  const [dismissed, setDismissed] = React.useState(false);
  const comparison = useRead<Page<InsightsRow>>('list', selected.length > 1 ? {
    collection: 'ins_products', compare: JSON.stringify(selected.map((row) => row.sourceId)),
  } : null);
  const detail = open?.row ?? (!dismissed ? bookmarked.value?.items[0] : undefined);

  function compareButton(row: InsightsRow) {
    const checked = selected.some((item) => item.sourceId === row.sourceId);
    return <button data-slot="button" type="button" aria-pressed={checked} disabled={!checked && selected.length >= 6}
      onClick={() => setSelected((current) => current.some((item) => item.sourceId === row.sourceId)
        ? current.filter((item) => item.sourceId !== row.sourceId)
        : current.length < 6 ? [...current, row] : current)}>{checked ? '已加入' : '加入对比'}</button>;
  }

  function productActions(row: InsightsRow) {
    return <span className="cry-ins-grid-actions">
      {compareButton(row)}
      <button data-slot="button" type="button" onClick={() => setOpen({ row, benchmark: true })}>研发对标</button>
    </span>;
  }

  const columns: ColDef<InsightsRow>[] = [
    { colId: 'model', headerName: '型号', pinned: 'left', lockPinned: true, minWidth: 155, valueGetter: ({ data }) => data && rowTitle(data),
      cellRenderer: ({ data }: ICellRendererParams<InsightsRow>) => data &&
        <button data-slot="button" className="cry-ins-link-button" type="button" onClick={() => setOpen({ row: data })}>{rowTitle(data)}</button> },
    { colId: 'vendor', headerName: '厂商', pinned: 'left', lockPinned: true, minWidth: 140, valueGetter: ({ data }) => display(data?.payload.companyName) },
    { colId: 'line', headerName: '产品线', pinned: 'left', lockPinned: true, minWidth: 120, valueGetter: ({ data }) => display(data?.productLineLabel) },
    { colId: 'verification', headerName: '核验状态', pinned: 'left', lockPinned: true, minWidth: 130, valueGetter: ({ data }) => data && verification(data) },
    { colId: 'family', headerName: '产品族', valueGetter: ({ data }) => display(data?.familyLabel ?? data?.payload.familyName) },
    { colId: 'image', headerName: '产品图', sortable: false, filter: false, width: 100,
      cellRenderer: ({ data }: ICellRendererParams<InsightsRow>) => data && <ProductImage key={data.sourceId} row={data} /> },
    { colId: 'actions', headerName: '操作', sortable: false, filter: false, minWidth: 225,
      cellRenderer: ({ data }: ICellRendererParams<InsightsRow>) => data && productActions(data) },
  ];

  return <div className="sw-data-table cry-ins-catalog">
    <div className="sw-table-toolbar">
      <Segments label="产品库视图" value={view} options={[{ code: 'gallery', label: '画廊' }, { code: 'grid', label: '表格' }]}
        onChange={(value) => { setView(value); setPage(1); }} />
      <CatalogSearch placeholder="搜索型号、名称或厂商" onSearch={(value) => { setQuery(value); setPage(1); }} />
      <label data-slot="label" className="cry-ins-inline-label">排序<Select label="排序" value={sort} onValueChange={(value) => { setSort(value); setPage(1); }}
          options={[{ value: 'recommended', label: '推荐' }, { value: 'recent', label: '最近更新' }, { value: 'name', label: '型号名' }]} /></label>
      {result.value && <span className="cry-ins-record-meta" role="status"><strong>{result.value.total.toLocaleString('zh-CN')}</strong> 款型号</span>}
    </div>
    <section className="sw-card sw-form-card sw-form-grid cry-ins-panel cry-ins-product-facets" aria-label="筛选对标机型">
      <FacetChips label="产品线" options={productFacets?.lines ?? []} value={line} limit={12} onChange={(value) => {
        setLine(value); setFamily(''); setCompany(''); setSpec(undefined); setRange({ min: '', max: '' }); setPage(1);
      }} />
      {line && <FacetChips label="产品类" options={productFacets?.familiesByLine?.[line] ?? []} value={family} limit={10} onChange={(value) => {
        setFamily(value); setCompany(''); setSpec(undefined); setRange({ min: '', max: '' }); setPage(1);
      }} />}
      <FacetChips label="核心参数" options={specFacets} value={spec?.code ?? ''} limit={5} onChange={(value) => {
        setSpec(specFacets.find(({ code }) => code === value)); setRange({ min: '', max: '' }); setPage(1);
      }} />
      <FacetChips label="厂商" options={productFacets?.vendors ?? []} value={company} counts onChange={(value) => { setCompany(value); setPage(1); }} />
      <FacetChips label="参数核验" options={['verified', 'partial', 'pending'].map((code) =>
        ({ code, label: verificationLabels[code], count: 0 }))} value={verified}
        onChange={(value) => { setVerified(value); setPage(1); }} />
      {spec && <form className="sw-form-grid" key={spec.code} onSubmit={(event) => {
        event.preventDefault();
        const values = new FormData(event.currentTarget);
        const min = String(values.get('min') ?? '');
        const max = String(values.get('max') ?? '');
        const upper = event.currentTarget.elements.namedItem('max') as HTMLInputElement;
        upper.setCustomValidity(min && max && Number(min) > Number(max) ? '上限须大于或等于下限' : '');
        if (!event.currentTarget.reportValidity()) return;
        setRange({ min, max }); setPage(1);
      }}>
        <label data-slot="label">下限<input data-slot="input" name="min" type="number" step="any" placeholder={String(spec.min)} defaultValue={range.min}
              onChange={(event) => (event.currentTarget.form?.elements.namedItem('max') as HTMLInputElement).setCustomValidity('')} /></label>
        <label data-slot="label">上限<input data-slot="input" name="max" type="number" step="any" placeholder={String(spec.max)} defaultValue={range.max}
              onChange={(event) => event.currentTarget.setCustomValidity('')} /></label>
        <button data-slot="button" type="submit">应用区间</button>
      </form>}
    </section>
    <ResultState {...result} empty={result.value?.total === 0} />
    <ResultState error={bookmarked.error} />
    {result.value && <>
      {view === 'gallery' ? <div className="cry-ins-gallery">
        {result.value.items.map((row) => <article className="sw-card cry-ins-product-card" key={row.id}>
          <button data-slot="button" type="button" className="cry-ins-product-open" aria-label={`查看 ${rowTitle(row)} 参数`} onClick={() => setOpen({ row })}>
            <ProductImage row={row} size="card" />
            <span className="cry-ins-product-name"><small><BrandMark compact name={display(row.payload.companyName)} id={row.logoCompanyId} />{display(row.payload.companyName)}</small><strong>{rowTitle(row)}</strong></span>
          </button>
          <div className="cry-ins-product-footer">
            <span data-slot="badge" className="cry-ins-badge" data-tone={verifiedSpecCount(row.payload.specs) ? 'green' : undefined}>{verification(row)}</span>
          </div>
        </article>)}
      </div> : <Visualization>{(container) => <div className="cry-ins-grid">
        <AgGridReact<InsightsRow> rowData={result.value?.items ?? []} rowHeight={48} columnDefs={columns} theme={gridTheme}
          localeText={localeText} themeStyleContainer={container} popupParent={container}
          getRowId={getRowId} defaultColDef={defaultColDef} />
      </div>}</Visualization>}
      <Pager page={result.value} setPage={setPage} />
    </>}
    <section className={selected.length ? 'sw-card sw-data-table cry-ins-panel' : 'sw-card cry-ins-panel cry-ins-comparison-empty'} aria-label="机型参数对比">
      <h2>机型参数对比</h2>
      {selected.length > 0 && <div className="sw-table-toolbar">
        {selected.map((row) => <button data-slot="button" type="button" key={row.sourceId}
          onClick={() => setSelected((current) => current.filter((item) => item.sourceId !== row.sourceId))}
          aria-label={`移除 ${rowTitle(row)}`}>{rowTitle(row)} ×</button>)}
      </div>}
      {selected.length < 2 && <p>加入 2–6 款机型查看参数差异。</p>}
      <ResultState {...comparison} />
      {comparison.value && <div className="sw-table-frame cry-ins-table-scroll">
        <table className="cry-ins-table">
          <thead><tr><th scope="col">参数</th>{comparison.value.items.map((row) => <th scope="col" key={row.id}>{rowTitle(row)}</th>)}</tr></thead>
          <tbody>{compareParameters(comparison.value.items).map((entry) => <tr key={entry.key} className={entry.different ? 'cry-ins-difference' : ''}>
            <th scope="row">{entry.label}{entry.condition && <small>{entry.condition}</small>}</th>
            {entry.values.map((value, index) => <td key={comparison.value?.items[index].id}>{value}</td>)}
          </tr>)}</tbody>
        </table>
      </div>}
    </section>
    {detail && <Detail key={detail.id} row={detail} startAtAction={open?.benchmark} close={() => {
      setOpen(undefined); setDismissed(true);
    }}>{compareButton(detail)}</Detail>}
  </div>;
}
