import {
  Button, CollectionView, StatusPill,
  type CollectionFilterDef, type CollectionFilterOption, type CollectionFilterValues, type CollectionViewPreset,
} from '@soundworkbench/workbench-kit';
import React from 'react';
import type { AgCartesianChartOptions } from 'ag-charts-community';
import { regionLabels, type CatalogFacet } from '../shared/catalog';
import { dateInBeijing, exhibitionCalendarFile, exhibitionDate, exhibitionMonth, exhibitionRegion } from '../shared/exhibitions';
import { countryLabel } from '../shared/localized-values';
import { stringValue } from '../shared/reader';
import { useRead, type InsightsRow } from './api';
import { Chart } from './chart';
import { labeledOptions } from './catalog-ui';
import { ActionIcon, Detail, detailLink, detailNavigation, ExternalLink, rowTitle, ShareButton } from './components';

type Exhibition = InsightsRow & {
  participants: { id: string; filterKey: string; name: string; followed: boolean }[];
  lines: { id: string; name: string }[];
  hasFollowedCompany: boolean;
};
type MonthCount = { month: string; followed: number; other: number };

function monthCounts(items: Exhibition[], today: string) {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const months = new Map<string, MonthCount>();
  for (let i = 0; i < 12; i++) {
    const date = new Date(Date.UTC(year, month - 1 + i, 1)).toISOString().slice(0, 7);
    months.set(date, { month: exhibitionMonth(date), followed: 0, other: 0 });
  }
  for (const item of items) {
    const start = exhibitionDate(item.payload.startDate);
    const end = exhibitionDate(item.payload.endDate) || start;
    if (!start || end < today) continue;
    const entry = months.get((start < today ? today : start).slice(0, 7));
    if (entry) entry[item.hasFollowedCompany ? 'followed' : 'other']++;
  }
  return [...months.values()];
}

function ExhibitionTrend({ items, today }: { items: Exhibition[]; today: string }) {
  const options = React.useMemo<AgCartesianChartOptions<MonthCount>>(() => ({
    data: monthCounts(items, today),
    animation: { enabled: false },
    axes: {
      x: { type: 'category', label: { fontSize: 10, formatter: ({ value }) => String(value).split('年')[1] } },
      y: { type: 'number', min: 0, interval: { minSpacing: 32 }, label: { fontSize: 10 } },
    },
    series: [
      { type: 'bar', xKey: 'month', yKey: 'followed', yName: '有关注公司参展', stacked: true },
      { type: 'bar', xKey: 'month', yKey: 'other', yName: '其他展会', stacked: true },
    ],
    legend: { position: 'bottom', item: { label: { fontSize: 10 } } },
  }), [items, today]);
  return <section className="sw-card cry-ins-panel cry-ins-exhibition-trend">
    <h2>未来 12 个月展会</h2>
    <Chart label="未来 12 个月展会" options={options} />
    <ul className="cry-ins-sr-only">{options.data?.map(({ month, followed, other }) =>
      <li key={month}>{month}，有关注公司参展 {followed} 场，其他 {other} 场</li>)}</ul>
  </section>;
}

const shortDate = (day: string) => `${Number(day.slice(5, 7))}月${Number(day.slice(8, 10))}日`;

function dateRange(start: string, end: string) {
  if (!start) return '日期待核验';
  if (!end || end === start) return shortDate(start);
  const endLabel = end.slice(0, 4) === start.slice(0, 4) ? shortDate(end) : end.slice(0, 4) + '年' + shortDate(end);
  return shortDate(start) + '–' + endLabel;
}

const hasCollectionError = (err: unknown): boolean => Boolean(typeof err === 'string' ? err.trim() : err);

function toFilterOptions(options: CatalogFacet[] = [], selected: readonly string[] = []): CollectionFilterOption[] {
  const choices: CollectionFilterOption[] = options.map(({ code, label, count }) => ({ value: code, label, count }));
  for (const code of selected) {
    if (!choices.some(item => item.value === code)) choices.push({ value: code, label: code, count: 0 });
  }
  return choices;
}

function isPastExhibition(row: Exhibition, today: string): boolean {
  const start = exhibitionDate(row.payload.startDate);
  const end = exhibitionDate(row.payload.endDate) || start;
  return Boolean(end && end < today);
}

function exhibitionSearchText({ payload }: Exhibition): string {
  return [payload.nameEn, payload.nameZh, payload.shortName, payload.city, payload.venue].map(stringValue).join(' ');
}

function groupByMonth(items: readonly Exhibition[], descending: boolean): Map<string, Exhibition[]> {
  const dated = items.map((row) => ({
    row,
    start: exhibitionDate(row.payload.startDate),
  }));
  dated.sort((a, b) => (descending ? b.start.localeCompare(a.start) : a.start.localeCompare(b.start))
    || rowTitle(a.row).localeCompare(rowTitle(b.row)));
  const groups = new Map<string, Exhibition[]>();
  for (const { row, start } of dated) {
    const month = exhibitionMonth(start.slice(0, 7));
    const group = groups.get(month) ?? [];
    group.push(row);
    groups.set(month, group);
  }
  return groups;
}

function Participants({ row }: { row: Exhibition }) {
  if (!row.participants.length) return null;
  return <div className="cry-ins-chips cry-ins-exhibition-participants" aria-label="参展公司">
    <span className="cry-ins-facet-label">参展</span>
    {row.participants.map(({ id, filterKey, name, followed }) => <React.Fragment key={filterKey}>
      {id ? <a href={detailLink('companies', id)}><StatusPill tone={followed ? 'ok' : 'quiet'}>{name}</StatusPill></a>
        : <StatusPill tone="quiet">{name}</StatusPill>}
    </React.Fragment>)}
  </div>;
}

function CalendarActions({ row }: { row: Exhibition }) {
  const start = stringValue(row.payload.startDate);
  const end = stringValue(row.payload.endDate);
  const validStart = exhibitionDate(start);
  const validEnd = end.trim() ? exhibitionDate(end) : validStart;
  const location = [countryLabel(row.payload.country), row.payload.city, row.payload.venue].map(stringValue).filter(Boolean).join(' · ');
  function download() {
    const contents = exhibitionCalendarFile({
      id: row.sourceId, title: rowTitle(row), start, end, location, website: row.payload.website,
    });
    if (!contents) return;
    const url = URL.createObjectURL(new Blob([contents], { type: 'text/calendar;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = '展会日程.ics';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <div className="cry-ins-record-actions">
    <ExternalLink value={row.payload.website}>官网 <ActionIcon kind="open" /></ExternalLink>
    <Button size="sm" variant="outline" onClick={download} disabled={!validStart || !validEnd || validEnd < validStart}>加入日程</Button>
    <ShareButton row={row} />
  </div>;
}

function ExhibitionCard({ row, open }: { row: Exhibition; open(): void }) {
  const { payload } = row;
  const title = rowTitle(row);
  const abbreviation = stringValue(payload.shortName || payload.nameEn);
  const start = exhibitionDate(payload.startDate);
  const end = exhibitionDate(payload.endDate);
  const place = [countryLabel(payload.country), payload.city].map(stringValue).filter(Boolean).join(' · ');
  return <article className="sw-card cry-ins-panel cry-ins-exhibition-card">
    <header className="cry-ins-panel-heading">
      <div>
        {abbreviation && abbreviation !== title && <small>{abbreviation}</small>}
        <h3><Button variant="ghost" className="cry-ins-link-button" onClick={open}>{title}</Button></h3>
      </div>
      {row.hasFollowedCompany && <StatusPill tone="ok">有关注公司</StatusPill>}
    </header>
    <div className="cry-ins-exhibition-meta">
      <strong>{dateRange(start, end)}</strong>
      {payload.venue && <span>{stringValue(payload.venue)}</span>}{place && <span>{place}</span>}
    </div>
    <Participants row={row} />
    <CalendarActions row={row} />
  </article>;
}

function facets(items: Exhibition[], references: (row: Exhibition) => { id: string; name: string }[]): CatalogFacet[] {
  const groups = new Map<string, CatalogFacet>();
  for (const row of items) {
    for (const { id, name } of references(row)) {
      if (!id) continue;
      const choice = groups.get(id) ?? { code: id, label: name, count: 0 };
      choice.count++;
      groups.set(id, choice);
    }
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh-CN'));
}

export function Exhibitions({ sourceId }: { sourceId: string | null }) {
  const [day, setDay] = React.useState(() => dateInBeijing(Date.now()));
  const [refresh, setRefresh] = React.useState(0);
  const [viewScope, setViewScope] = React.useState<'upcoming' | 'past' | 'all'>('upcoming');
  const [query, setQuery] = React.useState('');
  const [filterValues, setFilterValues] = React.useState<CollectionFilterValues>({});
  const [open, setOpen] = React.useState(sourceId ?? '');
  const result = useRead<{ items: Exhibition[] }>('list', { collection: 'ins_exhibitions', report: 'exhibition_calendar' }, refresh);
  React.useEffect(() => {
    const refreshFollows = () => {
      setDay(dateInBeijing(Date.now()));
      setRefresh((value) => value + 1);
    };
    const timer = window.setInterval(() => setDay(dateInBeijing(Date.now())), 60_000);
    window.addEventListener('focus', refreshFollows);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', refreshFollows); };
  }, []);

  const all = result.value?.items ?? [];
  const selected = all.find((row) => row.sourceId === open);
  const region = filterValues.region ?? [];
  const line = filterValues.line ?? [];
  const company = filterValues.company ?? [];

  const filtered = React.useMemo(() => all.filter((row) => {
    const { payload, lines, participants } = row;
    return (!region.length || region.includes(exhibitionRegion(payload.country)))
      && (!line.length || lines.some(({ id }) => line.includes(id)))
      && (!company.length || participants.some(({ filterKey }) => company.includes(filterKey)))
      && (!query.trim() || exhibitionSearchText(row).toLowerCase().includes(query.trim().toLowerCase()));
  }), [all, region, line, company, query]);

  const scoped = React.useMemo(() => filtered.filter((row) =>
    viewScope === 'all' ? true : viewScope === 'past' ? isPastExhibition(row, day) : !isPastExhibition(row, day)),
  [filtered, viewScope, day]);

  const orderedItems = React.useMemo(() => [...groupByMonth(scoped, viewScope === 'past').values()].flat(), [scoped, viewScope]);
  const hasError = hasCollectionError(result.error);

  const views: CollectionViewPreset<Exhibition>[] = [
    { id: 'upcoming', label: '即将举办', matches: (row) => !isPastExhibition(row, day) },
    { id: 'past', label: '往届', matches: (row) => isPastExhibition(row, day) },
    { id: 'all', label: '全部' },
  ];

  const filterDefs: CollectionFilterDef<Exhibition>[] = [
    {
      key: 'region',
      label: '地区',
      pinned: true,
      options: toFilterOptions(labeledOptions(regionLabels,
        facets(all, row => [{ id: exhibitionRegion(row.payload.country), name: '' }])), region),
      getValue: (row) => exhibitionRegion(row.payload.country),
    },
    {
      key: 'line',
      label: '产品线',
      pinned: true,
      options: toFilterOptions(facets(all, row => row.lines), line),
      getValue: (row) => row.lines.map(({ id }) => id),
    },
    {
      key: 'company',
      label: '公司',
      pinned: true,
      options: toFilterOptions(facets(all, row => row.participants.map(({ filterKey, name }) => ({ id: filterKey, name }))), company),
      getValue: (row) => row.participants.map(({ filterKey }) => filterKey),
    },
  ];

  return <section className="cry-ins-calendar" aria-label="展会日历">
    <CollectionView<Exhibition>
      label="展会日历"
      items={all}
      getItemId={(row) => row.sourceId}
      views={views}
      defaultViewId="upcoming"
      onViewChange={(view) => {
        const scope = view.value.scope;
        if (scope === 'upcoming' || scope === 'past' || scope === 'all') setViewScope(scope);
      }}
      savedViews={[]}
      searchable
      searchPlaceholder="搜索展会、城市或场馆"
      getSearchText={exhibitionSearchText}
      search={query}
      onSearchChange={setQuery}
      filters={filterDefs}
      filterValues={filterValues}
      onFilterValuesChange={setFilterValues}
      modes={['cards']}
      contextBar={<ExhibitionTrend items={filtered} today={day} />}
      onClearAllFilters={() => {}}
      activeId={open || null}
      onActiveIdChange={(id) => setOpen(id ?? '')}
      loading={result.loading}
      loadingMessage="正在加载展会日历…"
      error={hasError ? result.error : undefined}
      onRetry={() => setRefresh((value) => value + 1)}
      emptyTitle="暂无匹配记录"
      renderers={{
        cards: (items) => {
          const groups = groupByMonth(items, viewScope === 'past');
          return <div className="cry-ins-records">
            {[...groups.entries()].map(([month, rows]) => <section className="cry-ins-records" key={month}>
              <h2 className="cry-ins-month">{month} · {rows.length} 场</h2>
              {rows.map(row => <ExhibitionCard key={row.id} row={row} open={() => setOpen(row.sourceId)} />)}
            </section>)}
          </div>;
        },
      }}
    />
    {selected && <Detail row={selected} close={() => setOpen('')}
      {...detailNavigation(orderedItems, (item) => item.sourceId === selected.sourceId, (item) => setOpen(item.sourceId))}>
      <Participants row={selected} /><CalendarActions row={selected} />
    </Detail>}
  </section>;
}
