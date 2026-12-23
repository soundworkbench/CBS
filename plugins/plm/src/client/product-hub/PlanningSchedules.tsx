import React, { useEffect, useState } from 'react';
import { StatusPill, Table, WorkbenchEmpty, WorkbenchError, WorkbenchLoading } from '@soundworkbench/workbench-kit/patterns';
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

const quarters = [1, 2, 3, 4];
const TEXT_COL_STYLE = { textAlign: 'left' } as const;
const NUM_COL_STYLE = { textAlign: 'right', fontVariantNumeric: 'tabular-nums' } as const;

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
  return <section className="rd-ph-card">
    <div className="rd-ph-card-head">
      <h2 className="rd-ph-card-title">专业组季度人力 · FTE</h2>
      <RdSelect aria-label="资源年度" value={year} options={[now-1,now,now+1].map(y => ({ value:y, label:String(y) }))}
        onValueChange={value => setYear(Number(value))} />
    </div>
    <p className="rd-ph-card-sub">需求 / 可用产能，按每人月 {DEFAULT_MONTHLY_HOURS_PER_FTE} 小时折算。任一月超过 105% 提示超载。</p>
    <PlanningRead key={year} load={load}>{data => <>
      {!!data.summary?.degradedSources?.length && <p role="alert">部分工时来源不可用，需求统计不完整。</p>}
      <Table aria-label="季度 FTE 负荷">
        <thead><tr><th style={TEXT_COL_STYLE}>专业组</th>{quarters.map(q => <th key={q} style={NUM_COL_STYLE}>Q{q}</th>)}</tr></thead>
        <tbody>{CAPACITY_DEPT_CODES.map(code => {
          const row = data.departments?.find(d => d.deptCode === code);
          return <tr key={code}><td role="rowheader" className="rd-col-nowrap" style={{ fontWeight: 500, textAlign: 'left' }}>{row?.deptName || CAPACITY_DEPT_META[code].name}</td>
            {quarters.map(q => {
              const { demand, capacity, pct, peaks } = quarterlyLoad(row?.cells ?? [], year, q);
              const overloaded = peaks.length > 0 || (pct != null && pct > 105);
              return <td key={q} style={NUM_COL_STYLE}>
                {demand == null ? '暂无排期' : demand.toFixed(1) + ' / ' + (capacity?.toFixed(1) ?? '待配预算')}
                {pct != null && <>
                  <div className="rd-load-track"><div style={{ width: Math.min(100, pct) + '%',
                    background: overloaded ? 'var(--destructive)' : pct >= 95 ? 'var(--rd-ph-warn)' : 'var(--primary)' }} /></div>
                  {pct.toFixed(1)}%
                </>}
                {overloaded && <StatusPill tone="danger">超载 {peaks.join('、')}</StatusPill>}
              </td>;
            })}
          </tr>;
        })}</tbody>
      </Table>
    </>}</PlanningRead>
  </section>;
}

function BaselineDrift({ api, baseline }: ApiProps & { baseline: ProjectScheduleBaselineSummary }) {
  const load = React.useCallback(() => api.compareBaseline(String(baseline.projectId), String(baseline.id)), [api, baseline]);
  return <PlanningRead load={load}>{data => !data.baseline || !data.nodes?.length ?
    <WorkbenchEmpty message="该基线暂无可对比的里程碑" /> :
    <Table aria-label="冻结基线与实时排期偏差">
      <thead><tr><th>里程碑</th><th>冻结日期</th><th>当前计划</th><th>实际完成</th><th style={NUM_COL_STYLE}>偏差（天）</th></tr></thead>
      <tbody>{data.nodes.map(node => <tr key={node.nodeKey}>
        <td role="rowheader" className="rd-col-nowrap" style={{ fontWeight: 500 }}>{node.nodeName}</td><td className="rd-col-nowrap">{node.baselinePlannedEnd ?? '未排期'}</td>
        <td className="rd-col-nowrap">{node.currentPlannedEnd ?? '未排期'}</td><td className="rd-col-nowrap">{node.actualEnd ?? '未完成'}</td>
        <td style={NUM_COL_STYLE}><StatusPill tone={node.slipDays == null ? 'neutral' : node.slipDays > 0 ? 'danger' : 'ok'}>
          {node.slipDays == null ? '不可比' : node.slipDays > 0 ? '延期 ' + node.slipDays + ' 天' :
            node.slipDays < 0 ? '提前 ' + -node.slipDays + ' 天' : '准时'}
          {node.varianceStatus === 'hidden_slip' && ' · 隐性延期'}
        </StatusPill></td>
      </tr>)}</tbody>
    </Table>
  }</PlanningRead>;
}

export function BaselineComparison({ api }: ApiProps) {
  const [selected, setSelected] = useState('');
  return <section className="rd-ph-card">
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

export function TechnologyRoadmap({ api }: ApiProps) {
  const load = React.useCallback(() => Promise.all([api.planningBundle(), api.techTrlList()]), [api]);
  return <PlanningRead load={load}>{([plan, trl]) => {
    const catalog = plan.sourceStatus === 'dev-fallback' ? [] : plan.techDomains ?? [];
    const byCode = new Map((trl.items ?? []).map(item => [item.techCode, item]));
    const matched = new Set<number>();
    function renderRow(key: string, domain: string, name: string, history: string[], row?: TechTrlAssessmentRecord) {
      const target = row && Math.max(row.effectiveNpiMinTrl ?? 0, row.targetTrlForNpi);
      const gap = row && target != null ? target - row.currentTrl : null;
      return <tr key={key}>
        <td className="rd-col-nowrap">{domain}</td><td role="rowheader" className="rd-col-nowrap" style={{ fontWeight: 500 }}>{name}</td><td>{history.join(' → ') || '暂无历史'}</td>
        <td>{row ? 'TRL ' + row.currentTrl + ' → ' + target : '待评估'}</td>
        <td>{gap == null ? '—' : gap > 0 ? <StatusPill tone="danger">缺口 {gap} 级</StatusPill> :
          row?.npiBlocked ? <StatusPill tone="warn">待补证据</StatusPill> : '已达标'}</td>
      </tr>;
    }
    const rows = domains.flatMap(([id, label, count]) => {
      const techs = catalog.find(d => d.id === id)?.techs ?? [];
      const result = techs.map(t => {
        const row = [t.id, ...(t.sourceIds ?? [])].map(code => byCode.get(code)).find(Boolean)
          ?? trl.items?.find(item => item.techName === t.name);
        if (row) matched.add(row.id);
        return renderRow(t.id, label, t.name, t.hist ?? [], row);
      });
      if (!catalog.some(d => d.techs?.length)) {
        for (let i = 1; i <= count; i++) result.push(renderRow(id + i, label, '待登记 ' + i, []));
      } else if (!result.length) result.push(renderRow(id, label, '待登记', []));
      return result;
    });
    return <section className="rd-ph-card">
      <h2 className="rd-ph-card-title">核心技术成熟度 · TRL</h2>
      <Table aria-label="技术路标">
        <thead><tr><th>技术域</th><th>核心技术</th><th>历次状态</th><th>当前 → 量产目标</th><th>风险</th></tr></thead>
        <tbody>{rows}{trl.items?.filter(item => !matched.has(item.id)).map(item =>
          renderRow('trl-' + item.id, '待归类', item.techName, [], item))}</tbody>
      </Table>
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
  const lines = CANONICAL_SPAN_LINES.filter(line => !selected.length || selected.includes(line.code));
  const plans = lines.map(line => {
    const entries = products.filter(p => productLine(p) === line.code).flatMap(p =>
      (p.id == null ? [] : versions.get(p.id) ?? []).map(v => ({
        product: p.product_code, version: v, quarter: releaseQuarter(v.launch_date || v.target_ga_date),
      })));
    return { line, entries };
  });
  const periods = new Set(plans.flatMap(plan => plan.entries.map(e => e.quarter)));
  const year = new Date().getFullYear();
  for (const q of quarters) periods.add(year + ' Q' + q);
  const columns = Array.from(periods).sort();
  return <section className="rd-ph-card">
    <h2 className="rd-ph-card-title">多代路标 · 季度上市计划</h2>
    <p className="rd-ph-card-sub">按产品版本主号归代，未标代次的版本保留原编号。延误按上市日与目标 GA 比较。</p>
    <Table aria-label="五条产品线季度路标">
      <thead><tr><th>产品线</th>{columns.map(c => <th key={c}>{c}</th>)}</tr></thead>
      <tbody>{plans.map(({ line, entries }) => <tr key={line.code}>
        <td role="rowheader" className="rd-col-nowrap" style={{ fontWeight: 500 }}>{line.label}<div className="rd-ph-card-sub">Gen1 / Gen2 / NextGen</div></td>
        {columns.map(c => <td key={c}>{entries.filter(e => e.quarter === c).map(({ product, version: v }) => {
          const major = /^(?:v|gen)?(\d+)(?:\D|$)/i.exec(v.version_code)?.[1];
          const gen = major === '1' ? 'Gen1' : major === '2' ? 'Gen2' :
            Number(major) > 2 || /^nextgen/i.test(v.version_code) ? 'NextGen' : '';
          const delayed = v.target_ga_date && (v.launch_date || new Date().toISOString().slice(0,10)) > v.target_ga_date;
          return <div key={v.id}>{product} · {gen} {v.version_code}
            {delayed && <StatusPill tone="danger">延期 · 原定 {releaseQuarter(v.target_ga_date)}</StatusPill>}
          </div>;
        })}{!entries.some(e => e.quarter === c) && '—'}</td>)}
      </tr>)}</tbody>
    </Table>
  </section>;
}
