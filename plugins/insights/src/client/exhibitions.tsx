import { Badge, Button } from '@soundworkbench/workbench-kit';
import React from 'react';
import type { AgCartesianChartOptions } from 'ag-charts-community';
import { regionLabels, type CatalogFacet } from '../shared/catalog';
import { dateInBeijing, exhibitionCalendarFile, exhibitionDate, exhibitionMonth, exhibitionRegion } from '../shared/exhibitions';
import { countryLabel } from '../shared/localized-values';
import { stringValue } from '../shared/reader';
import { useRead, type InsightsRow } from './api';
import { Chart } from './chart';
import { CatalogToolbar, FacetChips, Segments } from './catalog-ui';
import { ActionIcon, Detail, detailLink, ExternalLink, ResultState, rowTitle, ShareButton } from './components';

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

function Participants({ row, filter }: { row: Exhibition; filter?(company: string): void }) {
  if (!row.participants.length) return null;
  return <div className="cry-ins-chips cry-ins-exhibition-participants" aria-label="参展公司">
    <span className="cry-ins-facet-label">参展</span>
    {row.participants.map(({ id, filterKey, name, followed }) => <React.Fragment key={filterKey}>
      {filter ? <Button size="sm" variant="outline" data-followed={followed} onClick={() => filter(filterKey)}>{name}</Button>
        : id ? <a href={detailLink('companies', id)} data-slot="badge" className="cry-ins-badge" data-tone={followed ? 'green' : undefined}>{name}</a>
        : <Badge className="cry-ins-badge">{name}</Badge>}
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

function ExhibitionCard({ row, open, filter }: { row: Exhibition; open(): void; filter(company: string): void }) {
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
      {row.hasFollowedCompany && <Badge className="cry-ins-badge" data-tone="green">有关注公司</Badge>}
    </header>
    <div className="cry-ins-exhibition-meta">
      <strong>{dateRange(start, end)}</strong>
      {payload.venue && <span>{stringValue(payload.venue)}</span>}{place && <span>{place}</span>}
    </div>
    <Participants row={row} filter={filter} />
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
  const [past, setPast] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [region, setRegion] = React.useState('');
  const [line, setLine] = React.useState('');
  const [company, setCompany] = React.useState('');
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

  const selected = result.value?.items.find((row) => row.sourceId === open);
  const filtered = React.useMemo(() => (result.value?.items ?? []).filter(({ payload, lines, participants }) =>
    (!region || exhibitionRegion(payload.country) === region) && (!line || lines.some(({ id }) => id === line)) &&
    (!company || participants.some(({ filterKey }) => filterKey === company)) &&
    (!query || [payload.nameEn, payload.nameZh, payload.shortName, payload.city, payload.venue]
      .some((value) => stringValue(value).toLowerCase().includes(query.toLowerCase())))), [result.value, region, line, company, query]);

  const dated = filtered.map((row) => ({ row, start: exhibitionDate(row.payload.startDate),
    end: exhibitionDate(row.payload.endDate) || exhibitionDate(row.payload.startDate) }));
  dated.sort((a, b) => (past ? b.start.localeCompare(a.start) : a.start.localeCompare(b.start)) || rowTitle(a.row).localeCompare(rowTitle(b.row)));
  const groups = new Map<string, Exhibition[]>();
  for (const { row, start, end } of dated) {
    if (past !== Boolean(end && end < day)) continue;
    const month = exhibitionMonth(start.slice(0, 7));
    const group = groups.get(month) ?? [];
    group.push(row);
    groups.set(month, group);
  }
  const all = result.value?.items ?? [];
  const shown = [...groups.values()].reduce((count, rows) => count + rows.length, 0);
  return <div className="cry-ins-calendar">
    <CatalogToolbar placeholder="搜索展会、城市或场馆" onSearch={setQuery}
      summary={result.value && `共 ${shown} 场 · ${groups.size} 个月`}
      filters={<Segments label="展会日期" value={past ? 'past' : 'upcoming'}
        options={[{ code: 'upcoming', label: '即将举办' }, { code: 'past', label: '往届' }]}
        onChange={(value) => setPast(value === 'past')} />} />
    <div className="cry-ins-catalog-columns">
      <section className="cry-ins-records" aria-label="展会日历">
        <ResultState {...result} empty={Boolean(result.value && !groups.size)} />
        {[...groups.entries()].map(([month, rows]) => <section className="cry-ins-records" key={month}>
          <h2 className="cry-ins-month">{month} · {rows.length} 场</h2>
          {rows.map((row) => <ExhibitionCard key={row.id} row={row} open={() => setOpen(row.sourceId)} filter={setCompany} />)}
        </section>)}
      </section>
      <aside className="cry-ins-records" aria-label="筛选展会与趋势">
        <section className="sw-card sw-form-card sw-form-grid cry-ins-panel">
          <h2>筛选展会</h2>
          <FacetChips label="地区" options={Object.entries(regionLabels).map(([code, label]) => ({ code, label, count: 0 }))} value={region} onChange={setRegion} />
          <FacetChips label="产品线" options={facets(all, (row) => row.lines)} value={line} onChange={setLine} />
          <FacetChips label="公司" options={facets(all, (row) => row.participants.map(({ filterKey, name }) => ({ id: filterKey, name })))} value={company} onChange={setCompany} limit={8} />
        </section>
        <ExhibitionTrend items={filtered} today={day} />
      </aside>
    </div>
    {selected && <Detail key={selected.id} row={selected} close={() => setOpen('')}>
      <Participants row={selected} /><CalendarActions row={selected} />
    </Detail>}
  </div>;
}
