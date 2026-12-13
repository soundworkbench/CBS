import React, { useState } from 'react';
import { RouteTabs } from '../ui/page';
import { WorkbenchPageHeader, WorkbenchDataTable, EmptyState, Button } from '@soundworkbench/workbench-kit';
import { Card } from '../ui/cards';
import type { AnnualMaterial, TargetComparison } from '../../shared/panels';
import { annualLink, planningPath } from '../../shared/workbench';
import { DataState, useData } from '../api';
import { Dialog, DialogClose } from '../ui/dialog';
import { amount } from '../ui/grid';
import { OverviewControls, OverviewPanel } from './Overview';

import { MaterialMarkdown } from '../chunks';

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
        </li>)}</ul> : <EmptyState title="暂无待办章节。" />}
      </section>)}</div> : <EmptyState title="暂无本人负责的规划单元。" />}
    </Card>
    <Card title="待协同">
      {collaborations.length ? <WorkbenchDataTable label="待协同章节" searchPlaceholder="搜索待协同章节"
        facets={[{ key: 'status', label: '状态' }]} rows={collaborations} rowKey={row => row.unit.id + ':' + row.number}
        columns={[
          { key: 'title', header: '章节', accessor: row => row.unit.name + ' · ' + row.number + ' ' + row.title,
            cell: ({ unit, number, title }) => <a href={annualLink(unit.id, number)}>{unit.name} · {number} {title}</a> },
          { key: 'providers', header: '责任角色', accessor: row => row.providers.join('、'), cell: row => row.providers.join('、') },
          { key: 'status', header: '状态', cell: row => row.status },
        ]} /> : <EmptyState title="暂无待协同章节。" />}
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
      <div className="plan-numeric-table"><WorkbenchDataTable<TargetComparison['rows'][number]> label="达标与挑战目标对照" searchPlaceholder="搜索达标与挑战目标对照"
        facets={[{ key: 'tier', label: '情景' }]} rows={rows}
        rowKey={row => row.year + ':' + row.tier} columns={[
          { key: 'year', header: '年度', cell: row => row.year },
          { key: 'tier', header: '情景', cell: row => row.tier },
          { key: 'company', header: '公司目标', accessor: row => row.company?.amount, cell: row => <ComparisonValue value={row.company} /> },
          ...lines.map(({ id, name }, index) => ({ key: 'line-' + id, header: name,
            accessor: (row: TargetComparison['rows'][number]) => row.values[index]?.amount,
            cell: (row: TargetComparison['rows'][number]) => <ComparisonValue value={row.values[index]} /> })),
          { key: 'total', header: '产线合计', accessor: row => row.total?.amount, cell: row => <ComparisonValue value={row.total} /> },
          { key: 'difference', header: '差额', accessor: row => row.difference?.amount, cell: ({ difference }) =>
            <span data-difference={difference && difference.amount !== 0 ? difference.amount < 0 ? 'shortfall' : 'surplus' : undefined}>
              {difference && difference.amount > 0 && '+'}<ComparisonValue value={difference} />
            </span> },
        ]} /></div>
    </> : <EmptyState title="暂无收入目标。" />}
  </Card>}</DataState>;
}

function MaterialDrawer({ material, container, close }: { material: AnnualMaterial; container: HTMLElement; close(): void }) {
  const load = useData('annualMaterial', { kind: material.kind, id: material.id });
  return <Dialog drawer container={container} title={material.title} onClose={close}>
    <DialogClose>关闭资料</DialogClose>
    <DataState load={load}>{(data) => 'markdown' in data
      ? <MaterialMarkdown markdown={data.markdown} />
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

const materialKind = (row: AnnualMaterial) => row.kind === 'foundation' ? '家底' : '文档';

function Materials({ container }: { container: HTMLElement }) {
  const load = useData('annualMaterials', undefined);
  const [selected, select] = useState<AnnualMaterial>();
  return <DataState load={load}>{(materials) => <>
    <Card title="家底与支撑文档">
      {materials.length ? <WorkbenchDataTable label="支撑资料" searchPlaceholder="搜索支撑资料"
        facets={[{ key: 'kind', label: '类型' }]} rows={materials} rowKey={row => row.kind + ':' + row.id}
        columns={[
          { key: 'title', header: '资料名称', cell: row => <Button size="sm" variant="ghost" onClick={() => select(row)}>{row.title}</Button> },
          { key: 'kind', header: '类型', accessor: materialKind, cell: materialKind },
        ]} /> : <EmptyState title="暂无已迁入的支撑资料。" />}
    </Card>
    {selected && <MaterialDrawer material={selected} container={container} close={() => select(undefined)} />}
  </>}</DataState>;
}

export function AnnualViews({ inset = false, container, params, navigate }: { inset?: boolean; container: HTMLElement; params: URLSearchParams; navigate?(path: string): void }) {
  const tab = tabs.find(([key]) => params.get('tab') === key)?.[0] ?? 'overview';
  const overview = useData('overview', undefined, tab === 'overview');
  return <>
    <WorkbenchPageHeader title="年度计划" description="查看各单元的收入目标、章节进度和评审状态。"
      actions={tab === 'overview' && <OverviewControls load={overview} container={container} navigate={navigate} />} />
    {!inset && <RouteTabs label="年度计划视图">
      {tabs.map(([key, label]) => {
        const href = key === 'overview' ? planningPath : planningPath + '?tab=' + key;
        return <a key={key} href={href} aria-current={key === tab ? 'page' : undefined}
          onClick={(event) => {
            if (!navigate || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            navigate(href);
          }}>{label}</a>;
      })}
    </RouteTabs>}
    {tab === 'overview' && <OverviewPanel load={overview} />}
    {tab === 'my' && <MyPlanning />}
    {tab === 'comparison' && <Comparison />}
    {tab === 'materials' && <Materials container={container} />}
  </>;
}
