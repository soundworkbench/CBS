import React, { useState } from 'react';
import { DataTableToolbar } from '../ui/page';
import { Select, EmptyState, Badge, WorkbenchStatCard } from '@soundworkbench/workbench-kit';
import { Blocks, BookOpen, CheckCircle2, ClipboardCheck } from 'lucide-react';
import type { AnnualStatus } from '../../shared/annual-review';
import type { OverviewUnit, WorkbenchApi } from '../../shared/panels';
import { annualLink } from '../../shared/workbench';
import { DataState, type Load } from '../api';
import { AnnualProgress } from '../ui/annual-progress';
import { AnnualReview, annualStatusLabels } from './AnnualReview';

const money = (value: number | null) => value == null ? '—' : value.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) + ' 万元';
const target = (unit: OverviewUnit, year: number, tier: '达标' | '挑战') =>
  unit.tiers.find((item) => item.year === year && item.tier === tier)?.amount ?? null;
function Progress({ unit }: { unit: OverviewUnit }) {
  return <AnnualProgress sections={unit.sections} label={unit.name + '板块进度'}
    href={(section) => annualLink(unit.id, section)} />;
}

function Heading({ unit, children }: { unit: OverviewUnit; children: React.ReactNode }) {
  return <header className="plan-overview-heading">
    <h2><a href={annualLink(unit.id)}>{children}</a></h2>
    <span>{unit.sections.filter(({ status }) => status === '已确认').length}/{unit.sections.length} 已确认</span>
  </header>;
}

function Target({ unit, year }: { unit: OverviewUnit; year: number }) {
  return <div><dt>{year} 达标</dt><dd><strong>{money(target(unit, year, '达标'))}</strong>
    <small>挑战 {money(target(unit, year, '挑战'))}</small></dd></div>;
}

function ReviewStatus({ status }: { status: AnnualStatus }) {
  return <Badge variant="outline" data-tone={status === 'locked' ? 'success' : status === 'in_review' ? 'warning' : 'neutral'}>
    {annualStatusLabels[status]}
  </Badge>;
}

type OverviewLoad = Load<WorkbenchApi['overview']['output']>;

export function OverviewControls({ load, container, navigate }: {
  load: OverviewLoad; container: HTMLElement; navigate?(path: string): void;
}) {
  if (!load.data) return null;
  const { company, lines, support = [] } = load.data;
  const units = [...(company ? [company] : []), ...lines, ...support];
  if (!units.length) return null;
  return <>
    <Select label="单元切换" value="" onValueChange={(next) => {
      if (!next) return;
      const href = annualLink(next);
      if (navigate) navigate(href);
      else window.location.assign(href);
    }}
        options={[{ value: '', label: '选择规划单元' }, ...units.map(unit => ({ value: unit.id, label: unit.name }))]} />
    {company && <AnnualReview line={company.id} container={container} onTransition={load.reload} compact />}
  </>;
}

export function OverviewPanel({ load }: { load: OverviewLoad }) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const needle = query.trim().toLocaleLowerCase();
  const matches = (unit: OverviewUnit) => (!status || unit.status === status) &&
    [unit.id, unit.name, unit.owner].some(value => value?.toLocaleLowerCase().includes(needle));
  return <DataState load={load}>{({ company, lines, support = [], years }) => {
    const year = years[0];
    const companyAmount = company ? target(company, year, '达标') : null;
    const lineAmounts = lines.map((line) => target(line, year, '达标'));
    const difference = companyAmount !== null && lineAmounts.length === 3 && lineAmounts.every((amount) => amount !== null)
      ? companyAmount - lineAmounts.reduce<number>((sum, amount) => sum + (amount ?? 0), 0) : null;
    if (!company && !lines.length && !support.length) return <EmptyState title="暂无可用的年度规划。" />;
    const units = [...(company ? [company] : []), ...lines, ...support];
    const sections = units.flatMap((unit) => unit.sections);
    const visible = units.filter(matches);
    const visibleLines = lines.filter(matches);
    const visibleSupport = support.filter(matches);
    return <div className="plan-overview space-y-6">
      <div className="plan-metrics">
        <WorkbenchStatCard className="border-border" icon={Blocks} label="规划单元" value={units.length} />
        <WorkbenchStatCard className="border-border" icon={BookOpen} label="规划章节" value={sections.length} />
        <WorkbenchStatCard className="border-border" icon={CheckCircle2} label="已确认章节"
          value={sections.filter(({ status }) => status === '已确认').length} />
        <WorkbenchStatCard className="border-border" icon={ClipboardCheck} label="评审中单元"
          value={units.filter(({ status }) => status === 'in_review').length} />
      </div>
      <DataTableToolbar label="筛选规划单元" value={query} onChange={setQuery} placeholder="单元名称、编号或负责人"
        filters={<Select label="年度评审状态" value={status} onValueChange={setStatus} options={[
          { value: '', label: '全部评审状态' }, ...Object.entries(annualStatusLabels).map(([value, label]) => ({ value, label })),
        ]} />}
        onReset={status ? () => setStatus('') : undefined}
        summary={`显示 ${visible.length} / ${units.length} 个规划单元`} />
      {!visible.length && <EmptyState title="没有符合条件的规划单元。" />}
      {company && matches(company) && <article className="plan-overview-card plan-company">
        <Heading unit={company}>公司规划</Heading>
        <dl className="plan-company-targets">{years.map((item) => <Target key={item} unit={company} year={item} />)}</dl>
        {difference !== null && Math.abs(difference) > 0.000001 &&
          <p className="plan-target-difference" role="status">三线合计差额 {money(difference)}</p>}
        <Progress unit={company} />
      </article>}
      {visibleLines.length > 0 && <div className="plan-overview-branches">
        {visibleLines.map(line => {
          const value = target(line, year, '达标');
          const share = value === null || companyAmount === null || companyAmount <= 0 ? null : value / companyAmount * 100;
          return <article className="plan-overview-card plan-overview-branch" key={line.id}>
            <Heading unit={line}>{line.name}</Heading>
            <dl className="plan-line-targets">
              <Target unit={line} year={year} />
              <div><dt>占公司</dt><dd>{share == null ? '—' : share.toLocaleString('zh-CN', { maximumFractionDigits: 1 }) + '%'}</dd></div>
              <div><dt>负责人</dt><dd>{line.owner || '—'}</dd></div>
            </dl>
            <Progress unit={line} />
            <footer><span>年度评审</span><ReviewStatus status={line.status} /></footer>
          </article>;
        })}
      </div>}
      {visibleSupport.length > 0 && <div className="plan-overview-branches">
        {visibleSupport.map((unit) => <article className="plan-overview-card plan-overview-branch" key={unit.id}>
          <Heading unit={unit}>{unit.name}</Heading>
          {unit.owner && <p className="plan-muted">负责人 · {unit.owner}</p>}
          <Progress unit={unit} />
          <footer><span>年度评审</span><ReviewStatus status={unit.status} /></footer>
        </article>)}
      </div>}
    </div>;
  }}</DataState>;
}
