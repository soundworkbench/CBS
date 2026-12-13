import React, { useMemo, useState } from 'react';
import { DataTableToolbar, RouteTabs, type ToolbarProps } from '../ui/page';
import { WorkbenchPageHeader, Select, Badge, EmptyState, Button } from '@soundworkbench/workbench-kit';
import { Card } from '../ui/cards';
import { ARCHITECTURE_VIEWS, NODE_KINDS, NODE_KIND_LABELS } from '../../shared/legacy/architecture-version';
import { architectureGraph, columns, type Node } from '../../shared/architecture-graph';
import type { CompanyArchitecture } from '../../shared/panels';
import { planningPath } from '../../shared/workbench';
import { DataState, useData } from '../api';
import { VersionSwitcher, changeLabels, type ProductVersion } from './ProductVersions';

const route = planningPath + '/products/architecture';
const lineLabel = (node: Node) => ARCHITECTURE_VIEWS.find(item => item.view === node.view)?.label;
const isPlatform = (node: Node) => columns[2].kinds.includes(node.kind);

const previousLabels: Record<string, string> = {
  name: '名称', status: '状态', note: '备注', parent: '归属', platforms: '平台', links: '关联', estimate: '规模估算',
};

function previousValue(value: unknown) {
  if (Array.isArray(value)) return value.join('、') || '—';
  if (value && typeof value === 'object' && 'value' in value && 'unit' in value) return value.value + ' ' + value.unit;
  return value == null || value === '' ? '—' : String(value);
}

function ArchitectureContent({ data, company }: { data: CompanyArchitecture; company: boolean }) {
  const [version, setVersion] = useState<ProductVersion>('baseline');
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('');
  const [selection, select] = useState('');
  const [ranking, setRanking] = useState(false);
  const graph = useMemo(() => architectureGraph(data, version), [data, version]);
  const { nodes } = graph;
  const selected = nodes.find(({ key }) => key === selection);
  const related = useMemo(() => selected && graph.trace(selected), [graph, selected]);
  const direct = selected ? graph.direct.get(selected.key)! : [];
  const reuse = useMemo(() => new Map(nodes.filter(isPlatform).map(node => [node, graph.products(node)])), [graph, nodes]);
  const needle = query.trim().toLocaleLowerCase();
  const matches = (node: Node) => (!kind || node.kind === kind) &&
    (node.name.toLocaleLowerCase().includes(needle) || node.id.toLocaleLowerCase().includes(needle));
  const candidates = ranking ? [...reuse.keys()] : nodes;
  const shown = candidates.filter(matches);
  const visible = !ranking && related ? nodes.filter(node => related.has(node) || matches(node)) : shown;
  const ranked = ranking ? [...shown].sort((a, b) => reuse.get(b)!.length - reuse.get(a)!.length) : [];
  const maximum = Math.max(1, ...ranked.map(node => reuse.get(node)!.length));
  const board = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    if (!selected) return;
    board.current?.querySelectorAll<HTMLElement>('.plan-waist-list').forEach(list => {
      const target = list.querySelector<HTMLElement>('[aria-pressed="true"]') ??
        list.querySelector<HTMLElement>('[data-related="true"]');
      if (!target) return;
      const box = list.getBoundingClientRect();
      const item = target.getBoundingClientRect();
      if (item.top < box.top || item.bottom > box.bottom) list.scrollTop += item.top - box.top - 8;
    });
  }, [selected]);
  const counts = data.reduce((sum, item) => {
    const changes = item.architecture.owner.counts;
    return { added: sum.added + changes.added, changed: sum.changed + changes.changed, removed: sum.removed + changes.removed,
      stale: sum.stale + (changes.stale ?? 0) };
  }, { added: 0, changed: 0, removed: 0, stale: 0 });

  function nodeButton(node: Node) {
    const products = reuse.get(node);
    const change = version === 'changes' && node.change ? changeLabels[node.change] : '';
    return <Button variant="ghost" type="button" className="plan-waist-node" key={node.key}
      data-change={version === 'changes' ? node.change : undefined} aria-label={[node.name, change].filter(Boolean).join(' ')}
      aria-pressed={node === selected} data-related={related?.has(node)}
      onClick={() => select(node === selected ? '' : node.key)} title={[node.name, node.note].filter(Boolean).join(' · ')}>
      <span className="plan-node-name">{node.name}</span>
      <span className="plan-node-meta">
        {company && node.kind !== 'industry' && node.kind !== 'application' && !node.kind.endsWith('_group') && lineLabel(node) + ' · '}
        {NODE_KIND_LABELS[node.kind]}{change && <strong>{change}</strong>}
        {products && <Badge variant="secondary">支撑 {products.length} 款</Badge>}
      </span>
    </Button>;
  }

  const controls: ToolbarProps = {
    label: '筛选节点', value: query, onChange: value => { setQuery(value); select(''); }, placeholder: '名称或编号',
    filters: <>
      <Select label="节点类型" value={kind} onValueChange={next => { setKind(next); select(''); }}
        options={[{ value: '', label: '全部节点类型' }, ...NODE_KINDS.filter(item => !ranking || columns[2].kinds.includes(item)).map(item => ({ value: item, label: NODE_KIND_LABELS[item] }))]} />
      {selected && <Button size="sm" variant="ghost" onClick={() => select('')}>清除高亮</Button>}
    </>,
    onReset: kind ? () => setKind('') : undefined,
    summary: `匹配 ${shown.length} / ${candidates.length} 个节点`,
  };

  const details = selected && <Card title={selected.name} className="plan-architecture-detail"
    actions={<Button type="button" variant="ghost" size="sm" onClick={() => select('')}>关闭详情</Button>}>
      <dl className="plan-fields">
        <dt>类型</dt><dd>{NODE_KIND_LABELS[selected.kind]}</dd>
        <dt>编号</dt><dd>{selected.id}</dd>
        <dt>归属</dt><dd>{[selected.parent, ...selected.platforms].filter(Boolean)
          .map((id) => direct.find((node) => node.id === id)?.name ?? id).join('、') ||
          ARCHITECTURE_VIEWS.find(({ view }) => view === selected.view)?.label || '—'}</dd>
        <dt>直接关联</dt><dd>{direct.map(item => item.name).join('、') || '—'}</dd>
        {reuse.has(selected) && <><dt>关联产品</dt><dd>{reuse.get(selected)!.map(item => item.name).join('、') || '—'}</dd></>}
        <dt>状态</dt><dd>{selected.status || '—'}</dd>
        <dt>备注</dt><dd>{selected.note || '—'}</dd>
        {selected.estimate && <><dt>规模估算</dt><dd>{selected.estimate.value} {selected.estimate.unit}</dd></>}
        {Object.entries(selected.was ?? {}).map(([key, value]) => <React.Fragment key={key}>
          <dt>原{previousLabels[key] ?? key}</dt><dd>{previousValue(value)}</dd>
        </React.Fragment>)}
      </dl>
    </Card>;
  return <VersionSwitcher version={version} counts={counts} comparison="变更对照" onChange={(value) => { select(''); setVersion(value); }}>
    <DataTableToolbar {...controls}>
      <div className="plan-waist-toggle" role="group" aria-label="架构展示方式">
        {['四栏联动', '复用排行'].map((label, index) => <Button type="button" key={label} size="sm" variant="ghost"
          aria-pressed={ranking === Boolean(index)} onClick={() => {
            setRanking(Boolean(index)); setKind(''); select('');
          }}>{label}</Button>)}
      </div>
    </DataTableToolbar>
    {!shown.length ? <EmptyState title="没有符合条件的节点。" /> : ranking ?
      <ol className="plan-reuse" aria-label="复用排行">{ranked.map(node => {
        const products = reuse.get(node)!;
        return <li key={node.key}>
          {nodeButton(node)}
          <progress value={products.length} max={maximum} aria-label={node.name + '支撑产品数'} />
          <span>{products.map(item => item.name).join('、') || '暂无关联整机'}</span>
        </li>;
      })}</ol> :
      <div ref={board} className="plan-waist" role="region" aria-label="细腰架构" tabIndex={0}>
        {columns.map(({ label, kinds }) => {
          const items = kinds.flatMap(kind => visible.filter(node => node.kind === kind));
          return <section className="plan-waist-column" key={label} aria-label={label}>
            <h2>{label}<Badge variant="outline">{items.length}</Badge></h2>
            <div className="plan-waist-list">
              {items.map(nodeButton)}
              {!items.length && <p className="plan-muted">暂无匹配节点</p>}
            </div>
          </section>;
        })}
      </div>}
    {details}
  </VersionSwitcher>;
}

export function ArchitecturePanel({ path }: { path: string }) {
  const selected = ARCHITECTURE_VIEWS.find(({ view }) => path === route + '/' + view)?.view;
  const line = useData('architecture', { view: selected ?? '' }, !!selected);
  const company = useData('companyArchitecture', undefined, !selected);
  return <>
    <WorkbenchPageHeader title="细腰架构" description="查看公司与各产品线的架构层级、节点关联和版本变更。"
      actions={<a href="/planning/products/catalog">查看产品树</a>} />
    <RouteTabs label="细腰架构视图">
      <a href={route} aria-current={!selected ? 'page' : undefined}>公司</a>
      {ARCHITECTURE_VIEWS.map(({ view, label }) => <a key={view} aria-current={view === selected ? 'page' : undefined}
        href={route + '/' + view}>{label}</a>)}
    </RouteTabs>
    {selected ? <DataState load={line}>{(data) => data ? <ArchitectureContent key={selected} data={[{ view: selected, architecture: data }]} company={false} /> :
      <EmptyState title="该视图尚未导入细腰架构基线。" />}</DataState> :
      <DataState load={company}>{(data) => data.length ? <ArchitectureContent key="company" data={data} company /> :
        <EmptyState title="尚未导入公司细腰架构基线。" />}</DataState>}
  </>;
}
