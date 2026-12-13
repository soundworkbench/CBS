import React, { lazy, Suspense, useState } from 'react';
import { WorkbenchPageHeader, RouteTabs } from '../ui/page';
import { Button } from '@soundworkbench/workbench-kit';
import { Card } from '../ui/cards';
import type { AnnualMaterial, TargetComparison } from '../../shared/panels';
import { annualLink, planningPath } from '../../shared/workbench';
import { DataState, useData } from '../api';
import { Dialog, DialogClose } from '../ui/dialog';
import { amount } from '../ui/grid';
import { OverviewControls, OverviewPanel } from './Overview';

const MaterialMarkdown = lazy(() => import('../ui/material-markdown'));

const tabs = [
  ['overview', '总览'], ['my', '我的'], ['comparison', '目标对照'], ['materials', '支撑资料'],
] as const;

function MyPlanning() {
  const load = useData('annualMy', undefined);
  return <DataState load={load}>{({ units, collaborations }) => <>
    <Card title="我负责的规划单元">
      {units.length ? <div className="plan-my-units">{units.map(({ unit, chapters }) => <section key={unit.id}>
        <h3><a href={annualLink(unit.id)}>{unit.name}</a></h3>
        {chapters.length ? <ul>{chapters.map(({ number, title, status }) => <li key={number}>
          <a href={annualLink(unit.id, number)}>{number} {title}</a> <small>{status}</small>
        </li>)}</ul> : <p className="plan-message" role="status" data-state="empty">暂无待办章节。</p>}
      </section>)}</div> : <p className="plan-message" role="status" data-state="empty">暂无本人负责的规划单元。</p>}
    </Card>
    <Card title="待协同">
      {collaborations.length ? <ul>{collaborations.map(({ unit, number, title, providers, status }) => <li key={unit.id + ':' + number}>
        <a href={annualLink(unit.id, number)}>{unit.name} · {number} {title}</a>
        <small> {providers.join('、')} · {status}</small>
      </li>)}</ul> : <p className="plan-message" role="status" data-state="empty">暂无待协同章节。</p>}
    </Card>
  </>}</DataState>;
}

function ComparisonValue({ value }: { value: TargetComparison['rows'][number]['company'] }) {
  return <>{amount(value?.amount)}{value?.prefill && <small> 预填</small>}</>;
}

function Comparison() {
  const load = useData('targetComparison', undefined);
  return <DataState load={load}>{({ lines, rows }) => <Card title="公司与产线收入目标">
    {rows.length ? <>
      <p className="plan-muted">单位为万元。差额按产线合计减公司目标计算。</p>
      <div className="plan-market-scroll" role="region" aria-label="达标与挑战目标对照" tabIndex={0}>
        <table className="plan-comparison-table">
          <thead><tr><th scope="col">年度</th><th scope="col">情景</th><th scope="col">公司目标</th>
            {lines.map(({ id, name }) => <th key={id} scope="col">{name}</th>)}
            <th scope="col">产线合计</th><th scope="col">差额</th></tr></thead>
          <tbody>{rows.map(({ year, tier, company, values, total, difference }) => <tr key={year + ':' + tier}>
            <th scope="row">{year}</th><td>{tier}</td><td><ComparisonValue value={company} /></td>
            {values.map((value, index) => <td key={lines[index].id}><ComparisonValue value={value} /></td>)}
            <td><ComparisonValue value={total} /></td>
            <td data-difference={difference && difference.amount !== 0 ? difference.amount < 0 ? 'shortfall' : 'surplus' : undefined}>
              {difference && difference.amount > 0 && '+'}<ComparisonValue value={difference} />
            </td>
          </tr>)}</tbody>
        </table>
      </div>
    </> : <p className="plan-message" role="status" data-state="empty">暂无收入目标。</p>}
  </Card>}</DataState>;
}

function MaterialDrawer({ material, container, close }: { material: AnnualMaterial; container: HTMLElement; close(): void }) {
  const load = useData('annualMaterial', { kind: material.kind, id: material.id });
  return <Dialog drawer container={container} title={material.title} onClose={close}>
    <DialogClose>关闭资料</DialogClose>
    <DataState load={load}>{(data) => 'markdown' in data
      ? <Suspense fallback={<p role="status">正在打开文档…</p>}><MaterialMarkdown markdown={data.markdown} /></Suspense>
      : <div className="plan-material-document">
        {(data.foundation.waist ?? []).map(({ layer, onsale, planned, note }, index) => <section key={layer + index}>
          <h3>{layer}</h3>
          <dl className="plan-fields">
            {([[ '在售', onsale ], [ '规划', planned ]] as const).map(([label, group]) => <React.Fragment key={label}>
              <dt>{label}</dt><dd>{group?.summary || '—'}{group?.items?.length ? <ul>{group.items.map(({ name, detail }, i) =>
                <li key={name + i}>{name}{detail && ' · ' + detail}</li>)}</ul> : null}</dd>
            </React.Fragment>)}
            <dt>备注</dt><dd>{note || '—'}</dd>
          </dl>
        </section>)}
        {data.foundation.competitors?.rows?.length ? <><h3>在位竞品</h3>
          <ul>{data.foundation.competitors.rows.map((row, index) => <li key={index}>
            {[row.name ?? row.companyName, row.relatedRevenue ?? row.relatedYi, row.note ?? row.basis]
              .filter((value) => typeof value === 'string' || typeof value === 'number').join(' · ') || '—'}
          </li>)}</ul></> : null}
      </div>}</DataState>
  </Dialog>;
}

function Materials({ container }: { container: HTMLElement }) {
  const load = useData('annualMaterials', undefined);
  const [selected, select] = useState<AnnualMaterial>();
  return <DataState load={load}>{(materials) => <>
    <Card title="家底与支撑文档">
      {materials.length ? <ul>{materials.map((material) => <li key={material.kind + ':' + material.id}>
        <Button variant="ghost" onClick={() => select(material)}>{material.title}</Button>
      </li>)}</ul> : <p className="plan-message" role="status" data-state="empty">暂无已迁入的支撑资料。</p>}
    </Card>
    {selected && <MaterialDrawer material={selected} container={container} close={() => select(undefined)} />}
  </>}</DataState>;
}

export function AnnualViews({ container, params, navigate }: { container: HTMLElement; params: URLSearchParams; navigate?(path: string): void }) {
  const tab = tabs.find(([key]) => params.get('tab') === key)?.[0] ?? 'overview';
  const overview = useData('overview', undefined, tab === 'overview');
  return <>
    <WorkbenchPageHeader title="年度计划" description="查看各单元的收入目标、章节进度和评审状态。"
      actions={tab === 'overview' && <OverviewControls load={overview} container={container} navigate={navigate} />} />
    <RouteTabs label="年度计划视图">
      {tabs.map(([key, label]) => {
        const href = key === 'overview' ? planningPath : planningPath + '?tab=' + key;
        return <a key={key} href={href} aria-current={key === tab ? 'page' : undefined}
          onClick={(event) => {
            if (!navigate || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            navigate(href);
          }}>{label}</a>;
      })}
    </RouteTabs>
    {tab === 'overview' && <OverviewPanel load={overview} />}
    {tab === 'my' && <MyPlanning />}
    {tab === 'comparison' && <Comparison />}
    {tab === 'materials' && <Materials container={container} />}
  </>;
}
