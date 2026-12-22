import {
  BulkActionBar, Button, CollectionView, StatusPill, WorkbenchDataTable,
  type CollectionColumnOption, type CollectionDisplayMode, type CollectionFilterDef,
  type CollectionFilterOption, type CollectionFilterValues, type CollectionSort,
  type CollectionSortOption,
} from '@soundworkbench/workbench-kit';
import React from 'react';
import { verificationLabels, type CatalogFacet, type SpecFacet } from '../shared/catalog';
import { productPageSizes } from '../shared/landing-reads';
import { verifiedSpecCount } from '../shared/product-specs';
import { catalogParams, labeledOptions } from './catalog-ui';
import { display, useRead, type InsightsRow, type Page } from './api';
import { BrandMark, Detail, detailNavigation, ProductImage, RecordPreview, ResultState, rowTitle } from './components';

const PRODUCT_PAGE_SIZE = productPageSizes.gallery;
const hasCollectionError = (err: unknown): boolean => Boolean(typeof err === 'string' ? err.trim() : err);
const productSortOptions: CollectionSortOption<InsightsRow>[] = [
  { key: 'recommended', label: '推荐' },
  { key: 'recent', label: '最近更新' },
  { key: 'name', label: '型号名' },
];

function toFilterOptions(options: CatalogFacet[] = [], selected: readonly string[] = []): CollectionFilterOption[] {
  const choices: CollectionFilterOption[] = options.map(({ code, label, count }) => ({ value: code, label, count }));
  for (const code of selected) {
    if (!choices.some(item => item.value === code)) choices.push({ value: code, label: code, count: 0 });
  }
  return choices;
}

function sameList(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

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
  const [mode, setMode] = React.useState<CollectionDisplayMode>('cards');
  const [sort, setSort] = React.useState<CollectionSort | null>({ key: 'recommended', direction: 'desc' });
  const [searchInput, setSearchInput] = React.useState('');
  const [query, setQuery] = React.useState('');
  const [line, setLine] = React.useState<string[]>([]);
  const [family, setFamily] = React.useState<string[]>([]);
  const [company, setCompany] = React.useState(params.getAll('companyId').filter(Boolean));
  const [verified, setVerified] = React.useState<string[]>([]);
  const [specCode, setSpecCode] = React.useState('');
  const [specRange, setSpecRange] = React.useState<readonly string[]>([]);
  const [refresh, setRefresh] = React.useState(0);
  const [facets, setFacets] = React.useState<ProductFacets>();
  const [selected, setSelected] = React.useState<InsightsRow[]>([]);
  const [open, setOpen] = React.useState<{ row: InsightsRow; benchmark?: boolean }>();
  const [dismissed, setDismissed] = React.useState(false);
  const comparisonRef = React.useRef<HTMLElement>(null);

  React.useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === query) return;
    if (!trimmed) {
      setQuery('');
      return;
    }
    const timer = window.setTimeout(() => setQuery(trimmed), 250);
    return () => window.clearTimeout(timer);
  }, [searchInput, query]);

  const sourceId = params.get('sourceId');
  const sortKey = sort?.key && productSortOptions.some(option => option.key === sort.key) ? sort.key : 'recommended';
  const [rangeMin = '', rangeMax = ''] = specCode ? specRange : [];
  const result = useRead<ProductPage>('list', {
    collection: 'ins_products', catalog: '1', page, sort: sortKey, pageSize: PRODUCT_PAGE_SIZE,
    ...(query && { q: query }), ...catalogParams({ line, family, companyId: company, verification: verified }),
    ...(specCode && { spec: specCode }),
    ...(specCode && rangeMin && { min: rangeMin }), ...(specCode && rangeMax && { max: rangeMax }),
  }, refresh);

  React.useEffect(() => {
    if (result.value) setFacets(result.value.productFacets);
  }, [result.value]);

  const productFacets = result.value?.productFacets ?? facets;
  const specFacets = productFacets?.specs ?? [];
  const activeSpec = specCode ? specFacets.find(item => item.code === specCode) : undefined;
  const families = line.flatMap(code => productFacets?.familiesByLine?.[code] ?? []);
  const bookmarked = useRead<ProductPage>('list', sourceId ? { collection: 'ins_products', catalog: '1', sourceId } : null);
  const comparison = useRead<Page<InsightsRow>>('list', selected.length > 1 ? {
    collection: 'ins_products', compare: JSON.stringify(selected.map((row) => row.sourceId)),
  } : null);
  const detail = open?.row ?? (!dismissed ? bookmarked.value?.items[0] : undefined);
  const hasError = hasCollectionError(result.error);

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

  function handleFilterValuesChange(next: CollectionFilterValues) {
    const nextLine = [...(next.line ?? [])];
    const nextFamily = [...(next.family ?? [])];
    const nextCompany = [...(next.companyId ?? [])];
    const nextVerified = [...(next.verification ?? [])];
    const nextSpecList = [...(next.spec ?? [])];
    const nextSpec = nextSpecList.find(value => value !== specCode) ?? nextSpecList.at(-1) ?? '';
    const nextRange = [...(next.specRange ?? [])];

    if (!sameList(nextLine, line)) {
      setLine(nextLine);
      setFamily([]);
      setCompany([]);
      setSpecCode('');
      setSpecRange([]);
      setVerified(nextVerified);
    } else if (!sameList(nextFamily, family)) {
      setFamily(nextFamily);
      setCompany([]);
      setSpecCode('');
      setSpecRange([]);
      setVerified(nextVerified);
    } else if (nextSpec !== specCode) {
      setCompany(nextCompany);
      setVerified(nextVerified);
      setSpecCode(nextSpec);
      setSpecRange([]);
    } else {
      setCompany(nextCompany);
      setVerified(nextVerified);
      setSpecRange(specCode ? nextRange : []);
    }
    setPage(1);
  }

  const filterValues: Record<string, readonly string[]> = {};
  if (line.length) filterValues.line = line;
  if (family.length) filterValues.family = family;
  if (specCode) filterValues.spec = [specCode];
  if (specCode && specRange.length) filterValues.specRange = specRange;
  if (company.length) filterValues.companyId = company;
  if (verified.length) filterValues.verification = verified;

  const filterDefs: CollectionFilterDef<InsightsRow>[] = [
    {
      key: 'line',
      label: '产品线',
      pinned: true,
      options: toFilterOptions(productFacets?.lines, line),
    },
    ...(line.length ? [{
      key: 'family',
      label: '产品类',
      pinned: true,
      options: toFilterOptions(families, family),
    }] : []),
    {
      key: 'spec',
      label: '核心参数',
      pinned: true,
      searchable: true,
      options: toFilterOptions(specFacets, specCode ? [specCode] : []),
    },
    ...(specCode ? [{
      key: 'specRange',
      label: activeSpec ? `${activeSpec.label} 区间` : '参数区间',
      type: 'number' as const,
      pinned: true,
    }] : []),
    {
      key: 'companyId',
      label: '厂商',
      pinned: true,
      searchable: true,
      options: toFilterOptions(productFacets?.vendors, company),
    },
    {
      key: 'verification',
      label: '参数核验',
      pinned: true,
      options: toFilterOptions(labeledOptions({
        verified: verificationLabels.verified, partial: verificationLabels.partial, pending: verificationLabels.pending,
      }, productFacets?.verification), verified),
    },
  ];

  const columns: CollectionColumnOption<InsightsRow>[] = [
    { key: 'model', label: '型号', primary: true, locked: true, sortKey: 'name', render: row => rowTitle(row) },
    { key: 'vendor', label: '厂商', render: row => display(row.payload.companyName) },
    { key: 'line', label: '产品线', render: row => display(row.productLineLabel) },
    { key: 'family', label: '产品类', render: row => display(row.familyLabel ?? row.payload.familyName) },
    { key: 'verification', label: '参数核验', align: 'right', render: row => <span className="cry-ins-num">{verificationPill(row)}</span> },
    { key: 'image', label: '产品图', render: row => <ProductImage row={row} /> },
    { key: 'actions', label: '操作', render: productActions },
  ];

  return <div className="cry-ins-catalog">
    <ResultState {...bookmarked} empty={bookmarked.value?.items.length === 0} />
    <CollectionView<InsightsRow>
      label="产品库"
      manual
      items={result.value?.items ?? []}
      totalCount={result.value?.total}
      getItemId={(row) => row.sourceId}
      searchable
      searchPlaceholder="搜索型号、名称或厂商"
      search={searchInput}
      onSearchChange={(next) => {
        setSearchInput(next);
        setPage(1);
      }}
      filters={filterDefs}
      filterValues={filterValues}
      onFilterValuesChange={handleFilterValuesChange}
      sortOptions={productSortOptions}
      sort={sort}
      onSortChange={(next) => {
        setSort(next);
        setPage(1);
      }}
      columns={columns}
      modes={['cards', 'list']}
      displayMode={mode}
      onDisplayModeChange={setMode}
      pageSize={PRODUCT_PAGE_SIZE}
      offset={(page - 1) * PRODUCT_PAGE_SIZE}
      onPageChange={(nextOffset) => setPage(Math.floor(nextOffset / PRODUCT_PAGE_SIZE) + 1)}
      activeId={detail?.sourceId ?? null}
      onActiveIdChange={(id) => {
        if (!id) {
          setOpen(undefined);
          setDismissed(true);
          return;
        }
        const found = result.value?.items.find((item) => item.sourceId === id);
        if (found) setOpen({ row: found });
      }}
      loading={result.loading}
      loadingMessage="正在加载产品库…"
      error={hasError ? result.error : undefined}
      onRetry={() => setRefresh((value) => value + 1)}
      emptyTitle="暂无匹配记录"
      renderers={{
        cards: (items) => <div className="cry-ins-gallery">
          {items.map((row) => <article className="sw-card cry-ins-product-card" key={row.id}>
            <RecordPreview row={row} disabled={!!detail} open={() => setOpen({ row })}>
              <ProductImage row={row} size="card" />
              <span className="cry-ins-product-name"><small><BrandMark compact name={display(row.payload.companyName)} id={row.logoCompanyId} />{display(row.payload.companyName)}</small><strong>{rowTitle(row)}</strong></span>
            </RecordPreview>
            <div className="cry-ins-product-footer">
              {verificationPill(row)}
              {compareButton(row)}
            </div>
          </article>)}
        </div>,
      }}
    />
    {selected.length > 0 && <BulkActionBar selectedCount={selected.length} onClear={() => setSelected([])} drawerOpen={Boolean(detail)}>
      {selected.length < 2
        ? <span>再选 1 款即可对比</span>
        : <Button size="sm" onClick={() => comparisonRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })}>
          查看机型对比（{selected.length}）
        </Button>}
    </BulkActionBar>}
    {selected.length >= 2 && <section ref={comparisonRef} className="sw-card cry-ins-panel" aria-label="机型参数对比">
      <div className="cry-ins-panel-heading">
        <h2>机型参数对比</h2>
        <Button size="sm" variant="ghost" onClick={() => setSelected([])}>清空对比</Button>
      </div>
      <div className="sw-table-toolbar">
        {selected.map((row) => <Button size="sm" variant="outline" key={row.sourceId}
          onClick={() => setSelected((current) => current.filter((item) => item.sourceId !== row.sourceId))}
          aria-label={`移除 ${rowTitle(row)}`}>{rowTitle(row)} ×</Button>)}
      </div>
      <ResultState {...comparison} />
      {comparison.value && <WorkbenchDataTable label="机型参数对比" rows={compareParameters(comparison.value.items)}
        rowKey={entry => entry.key} selected={entry => entry.different} pagination={null}
        columns={[
          { key: 'parameter', header: '参数', cell: entry => <>{entry.label}{entry.condition && <small>{entry.condition}</small>}</> },
          ...comparison.value.items.map((row, index) => ({
            key: 'model-' + row.id, header: rowTitle(row),
            cell: (entry: ReturnType<typeof compareParameters>[number]) => <span className="cry-ins-num">{entry.values[index]}</span>,
          })),
        ]} />}
    </section>}
    {detail && <Detail row={detail} startAtAction={open?.benchmark} close={() => {
      setOpen(undefined); setDismissed(true);
    }} {...detailNavigation(result.value?.items, (item) => item.sourceId === detail.sourceId, (item) => setOpen({ row: item }))}>{compareButton(detail)}</Detail>}
  </div>;
}
