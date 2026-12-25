import React, { useEffect, useMemo, useState } from 'react';
import {
  CollectionView,
  StatusPill,
  WorkbenchEmpty,
  WorkbenchError,
  WorkbenchLoading,
  type CollectionColumnOption,
} from '@soundworkbench/workbench-kit';
import {
  CAPACITY_DEPT_CODES, CAPACITY_DEPT_META, DEFAULT_MONTHLY_HOURS_PER_FTE,
  type CapacityHeatmapCell, type ProjectScheduleBaselineSummary,
} from '../../shared/capacity-baseline/types';
import type { RdProductRecord, RdProductVersionRecord } from '../../shared/product-workbench/types';
import type { TechTrlAssessmentRecord } from '../../shared/cbb-trl-score/types';
import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';
import { CANONICAL_SPAN_LINES, normalizeCanonicalLineCode } from '../plan-span';
import type { ProductHubApiClient } from './productHubApi';

type ApiProps = { api: ProductHubApiClient };

export function PlanningRead<T>({ load, children }: {
  load: () => Promise<T>; children: (data: T) => React.ReactNode;
}) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setError('');
    load().then(value => { if (active) setData(value); },
      err => { if (active) setError(errorText(err, '规划数据加载失败')); });
    return () => { active = false; };
  }, [load, attempt]);
  if (error) return <WorkbenchError message={error} retryLabel="重试" onRetry={() => setAttempt(n => n + 1)} />;
  if (!data) return <WorkbenchLoading message="正在加载规划数据…" />;
  return <>{children(data)}</>;
}

const quarters = [1, 2, 3, 4] as const;

type QuarterlyLoadResult = ReturnType<typeof quarterlyLoad>;

interface ResourceBalanceRow {
  deptCode: string;
  deptName: string;
  loads: readonly QuarterlyLoadResult[];
}

interface BaselineNodeRow {
  nodeKey: string;
  nodeName: string;
  baselinePlannedEnd?: string | null;
  currentPlannedEnd?: string | null;
  actualEnd?: string | null;
  slipDays?: number | null;
  varianceStatus?: string | null;
}

interface TechRoadmapRow {
  key: string;
  domain: string;
  name: string;
  historyText: string;
  trlProgress: string;
  gap: number | null;
  npiBlocked: boolean;
  riskText: string;
}

interface GenerationEntry {
  product: string;
  version: RdProductVersionRecord;
  quarter: string;
}

interface GenerationTimelineRow {
  lineCode: string;
  lineLabel: string;
  entries: GenerationEntry[];
}

const getResourceRowId = (row: ResourceBalanceRow) => row.deptCode;
const getBaselineNodeId = (row: BaselineNodeRow) => row.nodeKey;
const getTechRoadmapRowId = (row: TechRoadmapRow) => row.key;
const getGenerationRowId = (row: GenerationTimelineRow) => row.lineCode;

export function quarterlyLoad(cells: CapacityHeatmapCell[], year: number, quarter: number) {
  const months = [1, 2, 3].map(m => year + '-' + String(3 * (quarter - 1) + m).padStart(2, '0'));
  const rows = months.map(month => cells.find(c => c.yearMonth === month));
  const peaks = rows.filter(c => c?.isOverloaded).map(c => c!.yearMonth);
  if (rows.some(c => !c || !Number.isFinite(c.totalDemandHours))) return { peaks };
  const hours = rows.reduce((sum, c) => sum + c!.totalDemandHours, 0);
  const demand = hours / (3 * DEFAULT_MONTHLY_HOURS_PER_FTE);
  if (rows.some(c => !c!.budgetConfigured || !(c!.availableHours > 0))) return { demand, peaks };
  const available = rows.reduce((sum, c) => sum + c!.availableHours, 0);
  return { demand, capacity: available / (3 * DEFAULT_MONTHLY_HOURS_PER_FTE), pct: 100 * hours / available, peaks };
}

export function ResourceBalance({ api }: ApiProps) {
  const [year, setYear] = useState(new Date().getFullYear());
  const load = React.useCallback(() => api.capacityHeatmap(year + '-01'), [api, year]);
  const now = new Date().getFullYear();

  const columns = useMemo<CollectionColumnOption<ResourceBalanceRow>[]>(
    () => [
      {
        key: 'deptName',
        label: '专业组',
        primary: true,
        minWidth: 140,
        filter: 'text',
        filterValueGetter: (row) => row.deptName,
        render: (row) => (
          <span data-dept-rowheader={row.deptCode} className="rd-col-nowrap" style={{ fontWeight: 500 }}>
            {row.deptName}
          </span>
        ),
      },
      ...quarters.map<CollectionColumnOption<ResourceBalanceRow>>((q) => ({
        key: 'q' + q,
        label: 'Q' + q,
        align: 'right',
        minWidth: 140,
        filter: 'number',
        filterValueGetter: (row) => {
          const item = row.loads[q - 1];
          return item?.pct ?? item?.demand ?? null;
        },
        render: (row) => {
          const { demand, capacity, pct, peaks } = row.loads[q - 1]!;
          const overloaded = peaks.length > 0 || (pct != null && pct > 105);
          return (
            <div style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
              <div>{demand == null ? '暂无排期' : demand.toFixed(1) + ' / ' + (capacity?.toFixed(1) ?? '待配预算')}</div>
              {pct != null && (
                <>
                  <div className="rd-load-track">
                    <div
                      style={{
                        width: Math.min(100, pct) + '%',
                        background: overloaded
                          ? 'var(--destructive)'
                          : pct >= 95
                            ? 'var(--rd-ph-warn)'
                            : 'var(--primary)',
                      }}
                    />
                  </div>
                  <div>{pct.toFixed(1)}%</div>
                </>
              )}
              {overloaded && <StatusPill tone="danger">超载 {peaks.join('、')}</StatusPill>}
            </div>
          );
        },
      })),
    ],
    [],
  );

  return <section style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
    <div className="rd-ph-card-head">
      <h2 className="rd-ph-card-title">专业组季度人力 · FTE</h2>
      <RdSelect aria-label="资源年度" value={year} options={[now-1,now,now+1].map(y => ({ value:y, label:String(y) }))}
        onValueChange={value => setYear(Number(value))} />
    </div>
    <p className="rd-ph-card-sub">需求 / 可用产能，按每人月 {DEFAULT_MONTHLY_HOURS_PER_FTE} 小时折算。任一月超过 105% 提示超载。</p>
    <PlanningRead key={year} load={load}>{data => {
      const rows: ResourceBalanceRow[] = CAPACITY_DEPT_CODES.map(code => {
        const row = data.departments?.find(d => d.deptCode === code);
        return {
          deptCode: code,
          deptName: row?.deptName || CAPACITY_DEPT_META[code].name,
          loads: quarters.map(q => quarterlyLoad(row?.cells ?? [], year, q)),
        };
      });
      return <>
        {!!data.summary?.degradedSources?.length && <p role="alert">部分工时来源不可用，需求统计不完整。</p>}
        <CollectionView<ResourceBalanceRow>
          label="季度 FTE 负荷"
          items={rows}
          getItemId={getResourceRowId}
          columns={columns}
          searchable={false}
          tableEngine="grid"
          density="compact"
          exportable={{ fileName: `季度FTE负荷-${year}.csv` }}
        />
      </>;
    }}</PlanningRead>
  </section>;
}

const BASELINE_COLUMNS: CollectionColumnOption<BaselineNodeRow>[] = [
  {
    key: 'nodeName',
    label: '里程碑',
    primary: true,
    minWidth: 160,
    filter: 'text',
    filterValueGetter: (node) => node.nodeName,
    render: (node) => <span className="rd-col-nowrap" style={{ fontWeight: 500 }}>{node.nodeName}</span>,
  },
  {
    key: 'baselinePlannedEnd',
    label: '冻结日期',
    minWidth: 120,
    filter: 'text',
    filterValueGetter: (node) => node.baselinePlannedEnd ?? '未排期',
    render: (node) => <span className="rd-col-nowrap">{node.baselinePlannedEnd ?? '未排期'}</span>,
  },
  {
    key: 'currentPlannedEnd',
    label: '当前计划',
    minWidth: 120,
    filter: 'text',
    filterValueGetter: (node) => node.currentPlannedEnd ?? '未排期',
    render: (node) => <span className="rd-col-nowrap">{node.currentPlannedEnd ?? '未排期'}</span>,
  },
  {
    key: 'actualEnd',
    label: '实际完成',
    minWidth: 120,
    filter: 'text',
    filterValueGetter: (node) => node.actualEnd ?? '未完成',
    render: (node) => <span className="rd-col-nowrap">{node.actualEnd ?? '未完成'}</span>,
  },
  {
    key: 'slipDays',
    label: '偏差（天）',
    align: 'right',
    minWidth: 150,
    filter: 'number',
    filterValueGetter: (node) => node.slipDays ?? null,
    render: (node) => (
      <StatusPill tone={node.slipDays == null ? 'neutral' : node.slipDays > 0 ? 'danger' : 'ok'}>
        {node.slipDays == null
          ? '不可比'
          : node.slipDays > 0
            ? '延期 ' + node.slipDays + ' 天'
            : node.slipDays < 0
              ? '提前 ' + -node.slipDays + ' 天'
              : '准时'}
        {node.varianceStatus === 'hidden_slip' && ' · 隐性延期'}
      </StatusPill>
    ),
  },
];

function BaselineDrift({ api, baseline }: ApiProps & { baseline: ProjectScheduleBaselineSummary }) {
  const load = React.useCallback(() => api.compareBaseline(String(baseline.projectId), String(baseline.id)), [api, baseline]);
  return <PlanningRead load={load}>{data => !data.baseline || !data.nodes?.length ?
    <WorkbenchEmpty message="该基线暂无可对比的里程碑" /> :
    <CollectionView<BaselineNodeRow>
      label="冻结基线与实时排期偏差"
      items={data.nodes}
      getItemId={getBaselineNodeId}
      columns={BASELINE_COLUMNS}
      searchable={false}
      tableEngine="grid"
      density="compact"
      exportable={{ fileName: '冻结基线排期偏差.csv' }}
    />
  }</PlanningRead>;
}

export function BaselineComparison({ api }: ApiProps) {
  const [selected, setSelected] = useState('');
  return <section style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
    <h2 className="rd-ph-card-title">冻结基线与实时排期</h2>
    <PlanningRead load={api.scheduleBaselines}>{data => {
      const rows = data.items ?? [];
      const current = rows.find(r => String(r.id) === selected) ?? rows.find(r => r.isActive) ?? rows[0];
      if (!current) return <WorkbenchEmpty message="尚无冻结排期基线" />;
      return <>
        <RdSelect aria-label="项目与冻结版本" value={current.id} onValueChange={setSelected}
          options={rows.map(r => ({ value: r.id, label: [r.projectName, r.gateCode, r.baselineTag, r.frozenAt?.slice(0,10)].join(' · ') }))} />
        <BaselineDrift key={current.id} api={api} baseline={current} />
      </>;
    }}</PlanningRead>
  </section>;
}

// The catalog owns the names and history. Unassessed slots carry no TRL.
const domains = [
  ['TD-ACOUSTICS', '声学', 3], ['TD-ALGORITHM', '算法', 3],
  ['TD-CHIP', '芯片', 3], ['TD-OTHER', '其他', 2],
] as const;

const TECH_ROADMAP_COLUMNS: CollectionColumnOption<TechRoadmapRow>[] = [
  {
    key: 'domain',
    label: '技术域',
    minWidth: 100,
    filter: 'text',
    filterValueGetter: (row) => row.domain,
    render: (row) => <span className="rd-col-nowrap">{row.domain}</span>,
  },
  {
    key: 'name',
    label: '核心技术',
    primary: true,
    minWidth: 160,
    filter: 'text',
    filterValueGetter: (row) => row.name,
    render: (row) => <span className="rd-col-nowrap" style={{ fontWeight: 500 }}>{row.name}</span>,
  },
  {
    key: 'historyText',
    label: '历次状态',
    minWidth: 160,
    filter: 'text',
    filterValueGetter: (row) => row.historyText,
    render: (row) => row.historyText,
  },
  {
    key: 'trlProgress',
    label: '当前 → 量产目标',
    minWidth: 140,
    filter: 'text',
    filterValueGetter: (row) => row.trlProgress,
    render: (row) => row.trlProgress,
  },
  {
    key: 'riskText',
    label: '风险',
    minWidth: 120,
    filter: 'text',
    filterValueGetter: (row) => row.riskText,
    render: (row) =>
      row.gap == null ? (
        '—'
      ) : row.gap > 0 ? (
        <StatusPill tone="danger">缺口 {row.gap} 级</StatusPill>
      ) : row.npiBlocked ? (
        <StatusPill tone="warn">待补证据</StatusPill>
      ) : (
        '已达标'
      ),
  },
];

export function TechnologyRoadmap({ api }: ApiProps) {
  const load = React.useCallback(() => Promise.all([api.planningBundle(), api.techTrlList()]), [api]);
  return <PlanningRead load={load}>{([plan, trl]) => {
    const catalog = plan.sourceStatus === 'dev-fallback' ? [] : plan.techDomains ?? [];
    const byCode = new Map((trl.items ?? []).map(item => [item.techCode, item]));
    const matched = new Set<number>();
    function buildRow(key: string, domain: string, name: string, history: string[], row?: TechTrlAssessmentRecord): TechRoadmapRow {
      const target = row && Math.max(row.effectiveNpiMinTrl ?? 0, row.targetTrlForNpi);
      const gap = row && target != null ? target - row.currentTrl : null;
      const riskText = gap == null ? '—' : gap > 0 ? `缺口 ${gap} 级` : row?.npiBlocked ? '待补证据' : '已达标';
      return {
        key,
        domain,
        name,
        historyText: history.join(' → ') || '暂无历史',
        trlProgress: row ? 'TRL ' + row.currentTrl + ' → ' + target : '待评估',
        gap,
        npiBlocked: Boolean(row?.npiBlocked),
        riskText,
      };
    }
    const rows: TechRoadmapRow[] = [
      ...domains.flatMap(([id, label, count]) => {
        const techs = catalog.find(d => d.id === id)?.techs ?? [];
        const result = techs.map(t => {
          const row = [t.id, ...(t.sourceIds ?? [])].map(code => byCode.get(code)).find(Boolean)
            ?? trl.items?.find(item => item.techName === t.name);
          if (row) matched.add(row.id);
          return buildRow(t.id, label, t.name, t.hist ?? [], row);
        });
        if (!catalog.some(d => d.techs?.length)) {
          for (let i = 1; i <= count; i++) result.push(buildRow(id + i, label, '待登记 ' + i, []));
        } else if (!result.length) result.push(buildRow(id, label, '待登记', []));
        return result;
      }),
      ...(trl.items?.filter(item => !matched.has(item.id)).map(item =>
        buildRow('trl-' + item.id, '待归类', item.techName, [], item)) ?? []),
    ];
    return <section style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
      <h2 className="rd-ph-card-title">核心技术成熟度 · TRL</h2>
      <CollectionView<TechRoadmapRow>
        label="技术路标"
        items={rows}
        getItemId={getTechRoadmapRowId}
        columns={TECH_ROADMAP_COLUMNS}
        searchable={false}
        tableEngine="grid"
        density="compact"
        exportable={{ fileName: '技术路标-TRL.csv' }}
      />
    </section>;
  }}</PlanningRead>;
}

export function productLine(product: RdProductRecord) {
  return normalizeCanonicalLineCode(product.planning_line_code) ?? normalizeCanonicalLineCode(product.parent_line_name);
}

export function releaseQuarter(date?: string | null) {
  const parts = /^(\d{4})-(0[1-9]|1[0-2])/.exec(date ?? '');
  return parts ? parts[1] + ' Q' + Math.ceil(Number(parts[2]) / 3) : '待排期';
}

export function GenerationTimeline({ products, versions, selected }: {
  products: RdProductRecord[]; versions: Map<number, RdProductVersionRecord[]>; selected: string[];
}) {
  const { rows, periodColumns } = useMemo(() => {
    const lines = CANONICAL_SPAN_LINES.filter(line => !selected.length || selected.includes(line.code));
    const plans: GenerationTimelineRow[] = lines.map(line => {
      const entries = products.filter(p => productLine(p) === line.code).flatMap(p =>
        (p.id == null ? [] : versions.get(p.id) ?? []).map(v => ({
          product: p.product_code, version: v, quarter: releaseQuarter(v.launch_date || v.target_ga_date),
        })));
      return { lineCode: line.code, lineLabel: line.label, entries };
    });
    const periods = new Set(plans.flatMap(plan => plan.entries.map(e => e.quarter)));
    const year = new Date().getFullYear();
    for (const q of quarters) periods.add(year + ' Q' + q);
    return { rows: plans, periodColumns: Array.from(periods).sort() };
  }, [products, versions, selected]);

  const columns = useMemo<CollectionColumnOption<GenerationTimelineRow>[]>(
    () => [
      {
        key: 'lineLabel',
        label: '产品线',
        primary: true,
        minWidth: 160,
        filter: 'text',
        filterValueGetter: (row) => row.lineLabel,
        render: (row) => (
          <div className="rd-col-nowrap" style={{ fontWeight: 500 }}>
            {row.lineLabel}
            <div className="rd-ph-card-sub">Gen1 / Gen2 / NextGen</div>
          </div>
        ),
      },
      ...periodColumns.map<CollectionColumnOption<GenerationTimelineRow>>((c) => ({
        key: 'period_' + c,
        label: c,
        minWidth: 150,
        filter: 'text',
        filterValueGetter: (row) =>
          row.entries
            .filter((e) => e.quarter === c)
            .map(({ product, version: v }) => `${product} ${v.version_code}`)
            .join(', ') || '—',
        render: (row) => {
          const matched = row.entries.filter((e) => e.quarter === c);
          if (!matched.length) return '—';
          return (
            <div>
              {matched.map(({ product, version: v }) => {
                const major = /^(?:v|gen)?(\d+)(?:\D|$)/i.exec(v.version_code)?.[1];
                const gen = major === '1' ? 'Gen1' : major === '2' ? 'Gen2' :
                  Number(major) > 2 || /^nextgen/i.test(v.version_code) ? 'NextGen' : '';
                const delayed = v.target_ga_date && (v.launch_date || new Date().toISOString().slice(0, 10)) > v.target_ga_date;
                return (
                  <div key={v.id}>
                    {product} · {gen} {v.version_code}
                    {delayed && <StatusPill tone="danger">延期 · 原定 {releaseQuarter(v.target_ga_date)}</StatusPill>}
                  </div>
                );
              })}
            </div>
          );
        },
      })),
    ],
    [periodColumns],
  );

  return <section style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
    <h2 className="rd-ph-card-title">多代路标 · 季度上市计划</h2>
    <p className="rd-ph-card-sub">按产品版本主号归代，未标代次的版本保留原编号。延误按上市日与目标 GA 比较。</p>
    <CollectionView<GenerationTimelineRow>
      label="五条产品线季度路标"
      items={rows}
      getItemId={getGenerationRowId}
      columns={columns}
      searchable={false}
      tableEngine="grid"
      density="compact"
      exportable={{ fileName: '五条产品线季度路标.csv' }}
    />
  </section>;
}
