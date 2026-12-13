import { errorText } from '../api/feedback';
import { Checkbox } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import { numericCell, ScrollableTable } from '../ui/WorkbenchDensity';
import React, { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import {
  MAX_COMPARED_PARTS, matchesCatalogFilters, PART_PROVIDERS, partKey, PROVIDER_LABELS, type ExternalPart,
  type PartProviderStatus, type PartSearchOptions, type PartSearchResult, type SelectablePart,
} from '../../shared/part-selector';
import { ExternalPartImportModal } from './ExternalPartImportModal';
import { formatTierPrices, operatingTemperature, PartCompareModal } from './PartCompareModal';
import { partDetailHash, partSelectorApi, type PartSelectorApi } from './partSelectorApi';
import { buttonStyle, partSelectorColors as c, partStyles as s } from './partSelectorStyles';
import { usePartComparison, type PartComparison } from './usePartComparison';

const PRESETS = ['电容', '放大器', 'MEMS', 'STM32'];

const STATE_LABEL: Record<PartProviderStatus['status'], string> = {
  idle: '待检索', live: '实时结果', cached: '24 小时热缓存', unconfigured: '凭据未配置', unavailable: '暂不可用',
};

const inFlight = new WeakMap<PartSelectorApi, Map<string, Promise<PartSearchResult>>>();

function requestSearch(api: PartSelectorApi, keyword: string, options: PartSearchOptions) {
  const requests = inFlight.get(api) ?? new Map<string, Promise<PartSearchResult>>();
  inFlight.set(api, requests);
  const key = JSON.stringify([keyword, options]);
  const existing = requests.get(key);
  if (existing) return existing;
  const request = api.search(keyword, options).finally(() => requests.delete(key));
  requests.set(key, request);
  return request;
}

function useSourceSearch(api: PartSelectorApi, keyword: string, options: PartSearchOptions, revision: number) {
  const [attempt, setAttempt] = useState(0);
  const request = useMemo(() => ({ api, keyword, options }), [api, keyword, options, revision, attempt]);
  const [result, setResult] = useState<PartSearchResult | null>(null);
  const [settled, setSettled] = useState<{ request: typeof request; error: string } | null>(null);

  useEffect(() => {
    let active = true;
    requestSearch(request.api, request.keyword, request.options).then((data) => {
      if (!active) return;
      setResult(data);
      setSettled({ request, error: '' });
    }, (cause: unknown) => {
      if (active) setSettled({ request, error: errorText(cause, '检索暂不可用') });
    });
    return () => { active = false; };
  }, [request]);

  return {
    result,
    busy: settled?.request !== request,
    error: settled?.request === request ? settled.error : '',
    retry: () => setAttempt((n) => n + 1),
  };
}

const EXTERNAL_OPTIONS = { source: 'external' } as const;

function Section({ title, count, busy, children }: { title: string; count: number; busy: boolean; children: ReactNode }) {
  return <section style={s.panel} aria-label={title} aria-busy={busy}>
    <div style={s.sectionHeader}><h3 style={s.sectionTitle}>{title}</h3><span style={s.pill}>{count}</span></div>
    {children}
  </section>;
}

function Header({ external }: { external: boolean }) {
  const columns = external
    ? ['对比', '来源', '品牌 / MPN 与关键参数', '封装 / 温区', '生命周期', '现货 / 交期', '公开目录参考价', '操作']
    : ['对比', 'SAP 料号', '型号与关键参数', '封装 / 温区', '生命周期', '优选 / 整机引用', '操作'];
  return <thead><tr>{columns.map((label) => <th key={label} scope="col" style={external && (label === '现货 / 交期' || label === '公开目录参考价') ? { ...s.th, ...numericCell } : s.th}>{label}</th>)}</tr></thead>;
}

export function DualSourceSelectorPanel({
  api = partSelectorApi, comparison, initialKeyword = '', targetSapCode, onOpenPart,
}: {
  api?: PartSelectorApi;
  comparison?: PartComparison;
  initialKeyword?: string;
  targetSapCode?: string;
  onOpenPart?: (sapCode: string) => void;
}) {
  const [search, setSearch] = useState({ keyword: initialKeyword.trim(), revision: 0 });
  const [input, setInput] = useState(initialKeyword);
  const [page, setPage] = useState(1);
  const [packageCode, setPackageCode] = useState('');
  const [activeOnly, setActiveOnly] = useState(false);
  const [minTemp, setMinTemp] = useState('');
  const [source, setSource] = useState('');
  const [comparing, setComparing] = useState(false);
  const [importing, setImporting] = useState<ExternalPart | null>(null);
  const compare = usePartComparison(comparison);

  const filters = useMemo(() => ({
    packageCode: packageCode || undefined,
    activeOnly,
    minTemp: minTemp ? Number(minTemp) : undefined,
  }), [packageCode, activeOnly, minTemp]);
  const companyOptions = useMemo(() => ({ source: 'company' as const, ...filters, page }), [filters, page]);
  const companySearch = useSourceSearch(api, search.keyword, companyOptions, search.revision);
  const externalSearch = useSourceSearch(api, search.keyword, EXTERNAL_OPTIONS, search.revision);

  function searchFor(keyword: string) {
    if (keyword === search.keyword && page === 1 && (companySearch.busy || externalSearch.busy)) return;
    setPage(1);
    setSearch((previous) => ({ keyword, revision: previous.revision + 1 }));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    searchFor(input.trim());
  }

  const company = companySearch.result?.company ?? [];
  const externalResult = externalSearch.busy || externalSearch.error ? null : externalSearch.result;
  const external = externalResult?.external.filter((part) =>
    (!source || source === part.provider) && matchesCatalogFilters(part, filters)) ?? [];
  const packageCodes = [...new Set([packageCode, ...company.map((part) => part.packageCode),
    ...(externalSearch.result?.external ?? []).map((part) => part.packageCode)].filter(Boolean))].sort();

  function check(part: SelectablePart) {
    return <Checkbox style={s.checkbox} aria-label={`对比 ${part.mpn || partKey(part)}`}
      checked={compare.selected(part)} disabled={compare.unavailable(part)} onCheckedChange={() => compare.toggle(part)} />;
  }

  function details(part: SelectablePart) {
    const model = [part.manufacturer, part.mpn].filter(Boolean).join(' ');
    const parameters = part.parameters.slice(0, 3).map(({ value }) => value).join(' · ');
    if (part.source === 'company') return <>
      <strong>{part.name || model || '—'}</strong>
      <div style={s.muted}>{[model === part.name ? '' : model, part.description, parameters].filter(Boolean).join(' · ')}</div>
    </>;
    return <>
      <strong>{model || '—'}</strong>
      <div style={s.muted}>{parameters || part.description}</div>
    </>;
  }

  function partLink(sapCode: string, label: string) {
    return <a href={partDetailHash(sapCode)} style={buttonStyle()} onClick={onOpenPart ? (event) => {
      if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
        event.preventDefault();
        onOpenPart(sapCode);
      }
    } : undefined}>{label}</a>;
  }

  return (
    <div style={s.shell}>
      <header style={s.pageHeader}>
        <h2 style={s.title}>器件选型</h2>
        <button type="button" style={buttonStyle(false, compare.parts.length < 2)} disabled={compare.parts.length < 2}
          onClick={() => setComparing(true)}>对比 {compare.parts.length}/{MAX_COMPARED_PARTS}</button>
      </header>
      <section style={{ ...s.panel, ...s.padded }} aria-label="双源检索">
        <form onSubmit={submit} style={{ display: 'flex', gap: 8 }}>
          <input type="search" placeholder="输入型号、参数或器件类型" aria-label="型号、参数或器件类型"
            value={input} maxLength={120} onChange={(event) => setInput(event.currentTarget.value)} style={{ ...s.field, flex: 1 }} />
          <button type="submit" style={buttonStyle(true)}>站内双源检索</button>
        </form>
        <div style={{ ...s.row, marginTop: 10 }}>{PRESETS.map((preset) =>
          <button key={preset} type="button" aria-pressed={search.keyword === preset} style={buttonStyle()}
            onClick={() => { setInput(preset); searchFor(preset); }}>{preset}</button>)}</div>
        <div style={{ ...s.row, marginTop: 10 }}>
          <RdSelect aria-label="封装" value={packageCode} onValueChange={(nextValue) => { setPackageCode(nextValue); setPage(1); }} style={s.field}
            options={[
              { value: '', label: '封装：全部' },
              ...packageCodes.map((code) => ({ value: code, label: code })),
            ]}
          />
          <RdSelect aria-label="温区" value={minTemp} onValueChange={(nextValue) => { setMinTemp(nextValue); setPage(1); }} style={s.field}
            options={[
              { value: '', label: '温区：全部' },
              { value: '85', label: '最高温度 ≥ 85°C' },
              { value: '125', label: '最高温度 ≥ 125°C' },
            ]}
          />
          <RdSelect aria-label="来源" value={source} onValueChange={(nextValue) => setSource(nextValue)} style={s.field}
            options={[
              { value: '', label: '来源：全部' },
              { value: 'company', label: '公司优选库' },
              ...PART_PROVIDERS.map((provider) => ({ value: provider, label: PROVIDER_LABELS[provider] })),
            ]}
          />
          <label style={s.row}><Checkbox style={s.checkbox} checked={activeOnly}
            onCheckedChange={(next) => { setActiveOnly(next === true); setPage(1); }} />仅在产 / 已发布</label>
          {(packageCode || minTemp || source || activeOnly) && <button type="button" style={buttonStyle()}
            onClick={() => { setPackageCode(''); setMinTemp(''); setSource(''); setActiveOnly(false); setPage(1); }}>重置筛选</button>}
        </div>
      </section>
        {(!source || source === 'company') && <Section title="公司优选库" count={companySearch.result?.companyTotal ?? 0} busy={companySearch.busy}>
          {companySearch.busy && <div role="status" style={s.notice}>{companySearch.result ? '正在检索公司库，暂显示上次结果…' : '正在检索公司库…'}</div>}
          {companySearch.error && <div role="alert" style={s.error}>
            {companySearch.error}{companySearch.result && '，暂显示上次结果'} <button type="button" style={buttonStyle()} onClick={companySearch.retry}>重试公司库</button>
          </div>}
          {company.length ? <ScrollableTable label="公司优选库结果" style={s.tableWrap}><table style={s.table}><Header external={false} />
            <tbody>{company.map((part) => <tr key={part.sapCode}>
              <td style={s.td}>{check(part)}</td><td style={{ ...s.td, ...s.mono }}>{part.sapCode}</td>
              <td style={s.td}>{details(part)}</td>
              <td style={s.td}>{part.packageCode || '—'}<div style={s.muted}>{operatingTemperature(part)}</div></td>
              <td style={s.td}>{part.lifecycle || '—'}</td>
              <td style={s.td}>{part.preferredGrade || '—'}<div style={s.muted}>{part.reuseCount} 台整机</div></td>
              <td style={s.td}>{partLink(part.sapCode, '物料详情')}</td>
            </tr>)}</tbody>
          </table></ScrollableTable> : !companySearch.busy && !companySearch.error && <div style={s.empty}>公司库无匹配物料</div>}
          {(page > 1 || companySearch.result?.companyHasMore) && <div style={{ ...s.row, padding: 12 }}>
            <button type="button" style={buttonStyle()} disabled={page === 1 || companySearch.busy}
              onClick={() => setPage((n) => n - 1)}>上一页</button>
            <span>第 {page} 页</span>
            <button type="button" style={buttonStyle()} disabled={!companySearch.result?.companyHasMore || companySearch.busy || Boolean(companySearch.error)}
              onClick={() => setPage((n) => n + 1)}>下一页</button>
          </div>}
        </Section>}
        {source !== 'company' && <Section title="外部器件库" count={external.length} busy={externalSearch.busy}>
          {externalSearch.busy && <div role="status" style={s.notice}>正在检索外部器件库…</div>}
          {externalSearch.error && <div role="alert" style={s.error}>{externalSearch.error}</div>}
          {(externalSearch.error || externalResult?.providers.some(({ status }) => status === 'unavailable')) &&
            <button type="button" style={{ ...buttonStyle(), margin: 12 }} onClick={externalSearch.retry}>重试外部库</button>}
          {externalResult && <div aria-label="外部接口状态" style={{ ...s.row, padding: '9px 12px' }}>
            {externalResult.providers.map((state) => <span key={state.provider} title={state.message}
              style={{ ...s.pill, ...(state.status === 'unconfigured' || state.status === 'unavailable' ? { background: c.cautionBg, color: c.caution } : {}) }}>
              {PROVIDER_LABELS[state.provider]} · {STATE_LABEL[state.status]}
            </span>)}
          </div>}
          {external.length ? <ScrollableTable label="公开目录结果" style={s.tableWrap}><table style={s.table}><Header external />
            <tbody>{external.map((part) => <tr key={partKey(part)}>
              <td style={s.td}>{check(part)}</td>
              <td style={s.td}>{PROVIDER_LABELS[part.provider]}<div style={s.muted}>{part.externalPartNo}</div></td>
              <td style={s.td}>{details(part)}</td>
              <td style={s.td}>{part.packageCode || '—'}<div style={s.muted}>{operatingTemperature(part)}</div></td>
              <td style={s.td}>{part.lifecycle || '—'}</td>
              <td style={{ ...s.td, ...numericCell }}>{part.stockQty ?? '—'}<div style={s.muted}>{part.leadTime}</div></td>
              <td style={{ ...s.td, ...numericCell }}>{formatTierPrices(part.publicTierPrices)}</td>
              <td style={s.td}><div style={s.row}>
                {part.datasheetUrl && <a href={part.datasheetUrl} style={buttonStyle()} target="_blank" rel="noreferrer noopener">规格书</a>}
                {externalResult?.canImport && <button type="button" style={buttonStyle(true)} onClick={() => setImporting(part)}>一键引入</button>}
              </div></td>
            </tr>)}</tbody>
          </table></ScrollableTable> : externalResult && <div style={s.empty}>{!search.keyword ? '输入型号或参数以查询外部器件' : '当前没有可显示的外部结果'}</div>}
        </Section>}
      {comparing && <PartCompareModal parts={compare.parts} onClose={() => setComparing(false)} />}
      {importing && <ExternalPartImportModal key={partKey(importing)} part={importing} api={api} initialSapCode={targetSapCode} onClose={() => setImporting(null)} />}
    </div>
  );
}
