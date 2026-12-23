import {
  BulkActionBar, Button, CollectionView, StatusPill, WorkbenchDataTable,
  type CollectionColumnOption, type CollectionDisplayMode, type CollectionFilterDef,
  type CollectionFilterOption, type CollectionFilterValues, type CollectionSort,
  type CollectionSortOption,
} from '@soundworkbench/workbench-kit';
import React from 'react';
import type { Json, JsonObject } from '../server/sync/contracts';
import { records, specNumber, verificationLabels, type CatalogFacet, type SpecFacet } from '../shared/catalog';
import { productPageSizes } from '../shared/landing-reads';
import { verifiedSpecCount } from '../shared/product-specs';
import { externalLink, normalized, stringValue } from '../shared/reader';
import { catalogParams, labeledOptions, Segments } from './catalog-ui';
import { display, useLocation, useRead, type InsightsRow, type Page } from './api';
import { ActionIcon, BrandMark, Detail, detailNavigation, ExternalLink, ProductImage, RecordPreview, ResultState, rowTitle } from './components';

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

function formatSpecValue(value: JsonObject): { text: string; unit: string } {
  const min = specNumber(value.min);
  const max = specNumber(value.max);
  const range = min !== null && max !== null ? `${min}–${max}`
    : min !== null ? `${value.minInclusive === false ? '> ' : '≥ '}${min}`
      : max !== null ? `${value.maxInclusive === false ? '< ' : '≤ '}${max}` : undefined;
  const raw = range ?? display(value.value);
  const unit = stringValue(value.unit).trim();
  if (!raw || raw === '—') return { text: '', unit: '' };
  return { text: [raw, unit].filter(Boolean).join(' '), unit };
}

function canonicalSpecDisplay(spec: JsonObject): { text: string; unit: string } {
  const norm = spec.normalized;
  if (norm && typeof norm === 'object' && !Array.isArray(norm)) {
    const formatted = formatSpecValue(norm);
    if (formatted.text) return formatted;
  } else if (typeof norm === 'string' || typeof norm === 'number') {
    const raw = display(norm);
    if (raw && raw !== '—') {
      const unit = stringValue(spec.unit).trim();
      return { text: [raw, unit].filter(Boolean).join(' '), unit };
    }
  }
  return formatSpecValue(spec);
}

function specConfigLabel(spec: JsonObject): string {
  for (const key of ['config', 'configuration', 'variant', 'mode'] as const) {
    const value = stringValue(spec[key]).trim();
    if (value) return value;
  }
  return '';
}

function specSources(spec: JsonObject): string[] {
  const candidates = [spec.sourceUrl, ...(Array.isArray(spec.sourceUrls) ? spec.sourceUrls : [])];
  return [...new Set(candidates.flatMap((value) => {
    const link = externalLink(value);
    return link ? [link] : [];
  }))];
}

export function productDistinctName(row: InsightsRow): string {
  const titleNorm = normalized(rowTitle(row));
  for (const key of ['name', 'nameZh', 'nameEn'] as const) {
    const candidate = stringValue(row.payload[key]).trim();
    if (!candidate) continue;
    const candidateNorm = normalized(candidate);
    if (candidateNorm && candidateNorm !== titleNorm) return candidate;
  }
  return '';
}

export function pickVerifiedCardSpecs(specs: Json | undefined, limit = 3): { key: string; label: string; value: string }[] {
  const entries = records(specs);
  if (!entries.length) return [];
  const grouped = new Map<string, { label: string; units: Set<string>; configs: Set<string>; conflict: boolean; values: string[] }>();
  for (const spec of entries) {
    const label = display(spec.label ?? spec.key);
    const key = stringValue(spec.key).trim() || label;
    if (!key || label === '—') continue;
    const bucket = grouped.get(key) ?? { label, units: new Set(), configs: new Set(), conflict: false, values: [] };
    if (spec.verification === 'conflict') {
      bucket.conflict = true;
      grouped.set(key, bucket);
      continue;
    }
    if (spec.verification !== 'verified') {
      grouped.set(key, bucket);
      continue;
    }
    const { text, unit } = canonicalSpecDisplay(spec);
    if (!text) continue;
    if (unit) bucket.units.add(unit.toLowerCase());
    const condition = stringValue(spec.condition).trim();
    const config = specConfigLabel(spec);
    if (condition || config) bucket.configs.add(`${condition}|${config}`);
    if (!bucket.values.includes(text)) bucket.values.push(text);
    grouped.set(key, bucket);
  }
  const picked: { key: string; label: string; value: string }[] = [];
  for (const [key, bucket] of grouped) {
    if (picked.length >= limit) break;
    if (bucket.conflict || bucket.units.size > 1 || bucket.configs.size > 1 || bucket.values.length !== 1) continue;
    picked.push({ key, label: bucket.label, value: bucket.values[0] });
  }
  return picked;
}

export function compareParameters(rows: InsightsRow[]) {
  const byKey = new Map<string, {
    specKey: string;
    label: string;
    condition: string;
    config: string;
    values: Map<string, string>;
    units: Set<string>;
    verifications: Set<string>;
    sources: Set<string>;
  }>();
  const variantsBySpecKey = new Map<string, Set<string>>();

  for (const row of rows) {
    const specs = records(row.payload.specs);
    for (const spec of specs) {
      const label = display(spec.label ?? spec.key);
      const specKey = stringValue(spec.key).trim() || label;
      const condition = stringValue(spec.condition).trim();
      const config = specConfigLabel(spec);
      const key = JSON.stringify([specKey, condition, config]);
      const formatted = formatSpecValue(spec);
      const cell = formatted.text || [display(spec.value), stringValue(spec.unit).trim()].filter(Boolean).join(' ');
      const entry = byKey.get(key) ?? {
        specKey, label, condition, config,
        values: new Map<string, string>(),
        units: new Set<string>(),
        verifications: new Set<string>(),
        sources: new Set<string>(),
      };
      const previous = entry.values.get(row.sourceId);
      entry.values.set(row.sourceId, previous && previous !== cell ? previous + ' / ' + cell : cell);
      if (formatted.unit) entry.units.add(formatted.unit.toLowerCase());
      const status = stringValue(spec.verification).trim();
      if (status) entry.verifications.add(status);
      for (const link of specSources(spec)) entry.sources.add(link);
      byKey.set(key, entry);

      const variantSet = variantsBySpecKey.get(specKey) ?? new Set<string>();
      variantSet.add(`${condition}|${config}`);
      variantsBySpecKey.set(specKey, variantSet);
    }
  }

  return [...byKey.entries()].map(([key, parameter]) => {
    const values = rows.map(({ sourceId }) => parameter.values.get(sourceId) ?? '—');
    const unitMismatch = parameter.units.size > 1;
    const hasConflict = parameter.verifications.has('conflict');
    const hasUnverified = [...parameter.verifications].some((status) => status !== 'verified');
    const allVerified = parameter.verifications.size > 0 && !hasUnverified;
    const conditionSplit = (variantsBySpecKey.get(parameter.specKey)?.size ?? 0) > 1;
    const notes: string[] = [];
    if (parameter.condition) notes.push(`条件：${parameter.condition}`);
    if (parameter.config) notes.push(`配置：${parameter.config}`);
    if (unitMismatch) notes.push('单位不一致，未自动换算');
    if (hasConflict) notes.push('存在冲突值');
    else if (hasUnverified) notes.push('含待核验项');
    else if (allVerified) notes.push('已核验');
    if (conditionSplit) notes.push('同参数存在不同条件/配置');
    return {
      key,
      label: parameter.label,
      condition: parameter.condition,
      config: parameter.config,
      values,
      different: new Set(values).size > 1,
      unitMismatch,
      hasConflict,
      hasUnverified,
      conditionSplit,
      comparable: !unitMismatch && !hasConflict,
      notes,
      sources: [...parameter.sources],
    };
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
  const { navigate } = useLocation();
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
  const [onlyDiff, setOnlyDiff] = React.useState(false);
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

  const productNewsHref = React.useMemo(() => {
    const next = new URLSearchParams({ category: 'product' });
    if (company[0]) next.set('companyId', company[0]);
    const back = new URLSearchParams();
    for (const id of company) back.append('companyId', id);
    next.set('from', '/insights/products' + (back.toString() ? '?' + back.toString() : ''));
    return '/insights/news?' + next.toString();
  }, [company]);

  const comparedRows = React.useMemo(
    () => (comparison.value ? compareParameters(comparison.value.items) : []),
    [comparison.value],
  );
  const diffCount = React.useMemo(
    () => comparedRows.filter((entry) => entry.different).length,
    [comparedRows],
  );
  const visibleComparedRows = React.useMemo(
    () => (onlyDiff ? comparedRows.filter((entry) => entry.different) : comparedRows),
    [comparedRows, onlyDiff],
  );
  const hasComparisonCaveat = React.useMemo(
    () => comparedRows.some((entry) => entry.unitMismatch || entry.hasConflict || entry.hasUnverified || entry.conditionSplit)
      || Boolean(comparison.value?.items.some((row) => {
        const scope = stringValue(row.payload.scope).trim();
        return Boolean(scope && scope !== 'comparable');
      })),
    [comparedRows, comparison.value],
  );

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
      actions={<Segments
        label="产品库与动态"
        value="catalog"
        options={[{ code: 'catalog', label: '产品库' }, { code: 'news', label: '动态' }]}
        onChange={(next) => {
          if (next === 'news') navigate(productNewsHref);
        }}
      />}
      renderers={{
        cards: (items) => <div className="cry-ins-gallery">
          {items.map((row) => {
            const distinctName = productDistinctName(row);
            const cardSpecs = pickVerifiedCardSpecs(row.payload.specs, 3);
            return <article className="sw-card cry-ins-product-card" key={row.id}>
              <RecordPreview row={row} disabled={!!detail} open={() => setOpen({ row })}>
                <ProductImage row={row} size="card" />
                <span className="cry-ins-product-name">
                  <small><BrandMark compact name={display(row.payload.companyName)} id={row.logoCompanyId} />{display(row.payload.companyName)}</small>
                  <strong>{rowTitle(row)}</strong>
                  {distinctName && <span className="cry-ins-product-subtitle">{distinctName}</span>}
                </span>
              </RecordPreview>
              {cardSpecs.length > 0 && <dl className="cry-ins-product-specs" aria-label="已核验核心规格">
                {cardSpecs.map((spec) => (
                  <div key={spec.key}>
                    <dt>{spec.label}</dt>
                    <dd className="cry-ins-num">{spec.value}</dd>
                  </div>
                ))}
              </dl>}
              <div className="cry-ins-product-footer">
                {verificationPill(row)}
                {compareButton(row)}
              </div>
            </article>;
          })}
        </div>,
      }}
    />
    {selected.length > 0 && <BulkActionBar selectedCount={selected.length} onClear={() => { setSelected([]); setOnlyDiff(false); }} drawerOpen={Boolean(detail)}>
      {selected.length < 2
        ? <span>再选 1 款即可对比</span>
        : <Button size="sm" onClick={() => comparisonRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })}>
          查看机型对比（{selected.length}）
        </Button>}
    </BulkActionBar>}
    {selected.length >= 2 && <section ref={comparisonRef} className="sw-card cry-ins-panel" aria-label="机型参数对比">
      <div className="cry-ins-panel-heading">
        <h2>机型参数对比</h2>
        <div className="cry-ins-toolbar">
          <Button size="sm" variant="outline" aria-pressed={onlyDiff} onClick={() => setOnlyDiff((value) => !value)}>
            仅看差异行（{diffCount}）
          </Button>
          <Button size="sm" variant="ghost" onClick={() => { setSelected([]); setOnlyDiff(false); }}>清空对比</Button>
        </div>
      </div>
      <div className="sw-table-toolbar">
        {selected.map((row) => <span key={row.sourceId} className="cry-ins-compare-model-chip">
          <Button size="sm" variant="outline"
            onClick={() => setSelected((current) => current.filter((item) => item.sourceId !== row.sourceId))}
            aria-label={`移除 ${rowTitle(row)}`}>{rowTitle(row)} ×</Button>
          <ExternalLink value={row.payload.officialUrl ?? row.payload.url}>官网 <ActionIcon kind="open" /></ExternalLink>
        </span>)}
      </div>
      {hasComparisonCaveat && <p className="cry-ins-compare-note">
        核验说明：条件、配置或单位不一致的参数按原值展示，不跨单位自动换算；请结合核验状态与公开来源判断可比性。
      </p>}
      <ResultState {...comparison} />
      {comparison.value && <WorkbenchDataTable label="机型参数对比" rows={visibleComparedRows}
        rowKey={entry => entry.key} selected={entry => entry.different} pagination={null}
        empty={onlyDiff ? '当前所选机型暂无差异参数' : '暂无可对比参数'}
        columns={[
          {
            key: 'parameter',
            header: '参数',
            cell: (entry) => <>
              {entry.label}
              {entry.notes.length > 0 && <small className="cry-ins-compare-meta">{entry.notes.join(' · ')}</small>}
            </>,
          },
          ...comparison.value.items.map((row, index) => ({
            key: 'model-' + row.id, header: rowTitle(row),
            cell: (entry: ReturnType<typeof compareParameters>[number]) => <span className="cry-ins-num">{entry.values[index]}</span>,
          })),
          {
            key: 'sources',
            header: '公开来源',
            cell: (entry) => entry.sources.length ? <span className="cry-ins-compare-sources">
              {entry.sources.map((source, index) => (
                <React.Fragment key={source}>
                  <ExternalLink value={source}>来源 {index + 1} <ActionIcon kind="open" /></ExternalLink>{' '}
                </React.Fragment>
              ))}
            </span> : '—',
          },
        ]} />}
    </section>}
    {detail && <Detail row={detail} startAtAction={open?.benchmark} close={() => {
      setOpen(undefined); setDismissed(true);
    }} {...detailNavigation(result.value?.items, (item) => item.sourceId === detail.sourceId, (item) => setOpen({ row: item }))}>{compareButton(detail)}</Detail>}
  </div>;
}
