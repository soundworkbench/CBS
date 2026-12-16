import React, { useMemo, useState } from 'react';
import { DataTableToolbar, RouteTabs, type ToolbarProps } from '../ui/page';
import {
  WorkbenchPageHeader, Badge, EmptyState, Button, WorkbenchFacetedFilter, WorkbenchHoverCard,
  Sheet, SheetContent, SheetPortal, SheetHeader, SheetTitle, SheetClose, Tabs, TabsList, TabsTrigger, TabsContent,
} from '@soundworkbench/workbench-kit';
import { PlanningStatus } from '../ui/status';
import { ARCHITECTURE_VIEWS, NODE_KINDS, NODE_KIND_LABELS, PARENT_KIND, type NodeField } from '../../shared/legacy/architecture-version';
import { architectureGraph, columns, nodeLevel, type Node } from '../../shared/architecture-graph';
import type { CompanyArchitecture } from '../../shared/panels';
import { planningPath } from '../../shared/workbench';
import { DataState, useData } from '../api';
import { ProductWorkbenchLink, VersionSummary, versionOptions, changeLabels, type ProductVersion } from './ProductVersions';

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

function ownership(node: Node, direct: Node[]) {
  const parent = node.parent && (direct.find(item => item.kind === PARENT_KIND[node.kind] && item.id === node.parent)?.name ?? node.parent);
  const platforms = node.platforms.map(id => direct.find(item => item.kind === 'platform' && item.id === id)?.name ?? id);
  const shared = columns[0].kinds.includes(node.kind);
  return [shared ? '公司' : lineLabel(node), parent, ...platforms].filter(Boolean).join(' · ') || '—';
}

function NodePreview({ node, graph }: { node: Node; graph: ReturnType<typeof architectureGraph> }) {
  const links = [...graph.trace(node)].filter(item => item !== node);
  const upstream = links.filter(item => nodeLevel(item) < nodeLevel(node)).length;
  const downstream = links.filter(item => nodeLevel(item) > nodeLevel(node)).length;
  const peers = links.length - upstream - downstream;
  return <>
    <strong>{node.name}</strong>
    <div>归属 · {ownership(node, graph.direct.get(node.key)!)}</div>
    <div>上游 {upstream} · 下游 {downstream}{peers > 0 && ' · 同级 ' + peers}</div>
    {node.note && <div>{node.note}</div>}
  </>;
}

const versions = versionOptions('变更对照');

function ArchitectureContent({ data, company, container }: {
  data: CompanyArchitecture; company: boolean; container?: HTMLElement;
}) {
  const [version, setVersion] = useState<ProductVersion>('baseline');
  const [query, setQuery] = useState('');
  const [kinds, setKinds] = useState<string[]>([]);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [selection, select] = useState('');
  const [ranking, setRanking] = useState(false);
  const graph = useMemo(() => architectureGraph(data, version), [data, version]);
  const { nodes } = graph;
  const selected = nodes.find(({ key }) => key === selection);
  const related = useMemo(() => selected && graph.trace(selected), [graph, selected]);
  const direct = selected ? graph.direct.get(selected.key)! : [];
  const reuse = useMemo(() => new Map(nodes.filter(isPlatform).map(node => [node, graph.products(node)])), [graph, nodes]);
  const needle = query.trim().toLocaleLowerCase();
  const matches = (node: Node) => (!kinds.length || kinds.includes(node.kind)) &&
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
    const trigger = <Button variant="ghost" type="button" className="plan-waist-node" aria-haspopup="dialog"
      data-change={version === 'changes' ? node.change : undefined} aria-label={[node.name, change].filter(Boolean).join(' ')}
      aria-pressed={node === selected} data-related={related?.has(node)}
      onClick={() => { select(node.key); setDetailsOpen(true); }}>
      <span className="plan-node-name">{node.name}</span>
      <span className="plan-node-meta">
        {company && node.kind !== 'industry' && node.kind !== 'application' && !node.kind.endsWith('_group') && lineLabel(node) + ' · '}
        {NODE_KIND_LABELS[node.kind]}{change && <strong>{change}</strong>}
        {(node.productCount !== undefined || products) && <Badge variant="secondary">支撑 {node.productCount ?? products?.length} 款</Badge>}
      </span>
    </Button>;
    return <WorkbenchHoverCard key={node.key} trigger={trigger} disabled={detailsOpen && !!selected}>
      <NodePreview node={node} graph={graph} />
    </WorkbenchHoverCard>;
  }

  const controls: ToolbarProps = {
    label: '筛选节点', value: query, onChange: value => { setQuery(value); select(''); }, placeholder: '名称或编号',
    filters: <>
      <TabsList aria-label="版本">
        {versions.map(({ value, label }) => <TabsTrigger value={value} key={value}>{label}</TabsTrigger>)}
      </TabsList>
      <WorkbenchFacetedFilter title="节点类型" value={kinds} onChange={next => { setKinds(next); select(''); }}
        options={NODE_KINDS.filter(item => !ranking || columns[2].kinds.includes(item)).map(value =>
          ({ value, label: NODE_KIND_LABELS[value], count: candidates.filter(node => node.kind === value).length }))} />
      {selected && <Button size="sm" variant="ghost" onClick={() => select('')}>清除高亮</Button>}
    </>,
    onReset: kinds.length ? () => setKinds([]) : undefined,
    summary: <>匹配 {shown.length} / {candidates.length} 个节点
      <VersionSummary version={version} counts={counts} comparison="变更对照" /></>,
  };

  const details = selected && detailsOpen && <Sheet open onOpenChange={setDetailsOpen}>
    <SheetPortal container={container}>
      <div className="plan-modal-layer">
        <SheetContent side="right" className="plan-dialog plan-row-drawer" showCloseButton={false} aria-describedby={undefined}>
          <SheetHeader className="plan-dialog-heading plan-drawer-header">
            <SheetTitle>{selected.name}</SheetTitle>
            <SheetClose asChild><Button variant="ghost" size="sm">关闭详情</Button></SheetClose>
          </SheetHeader>
          <div className="plan-dialog-content">
            <dl className="plan-fields">
              <dt>类型</dt><dd>{NODE_KIND_LABELS[selected.kind]}</dd>
              <dt>编号</dt><dd>{selected.id}</dd>
              <dt>归属</dt><dd>{ownership(selected, direct)}</dd>
              <dt>直接关联</dt><dd>{direct.map(item => item.name).join('、') || '—'}</dd>
              {reuse.has(selected) && <><dt>关联产品</dt><dd>{reuse.get(selected)!.map(item => item.name).join('、') || '—'}</dd></>}
              <dt>状态</dt><dd><PlanningStatus value={selected.status} /></dd>
              <dt>备注</dt><dd>{selected.note || '—'}</dd>
              {selected.estimate && <><dt>规模估算</dt><dd>{selected.estimate.value} {selected.estimate.unit}</dd></>}
            </dl>
            <h3>关联链路</h3>
            <dl className="plan-fields">
              {columns.map(({ label, kinds }) => {
                const chain = nodes.filter(item => related?.has(item) && kinds.includes(item.kind));
                return <React.Fragment key={label}>
                  <dt>{label}</dt>
                  <dd>{chain.length ? chain.map(item =>
                    <div key={item.key}>{item.name} · {item.id}{company && !columns[0].kinds.includes(item.kind) && ' · ' + lineLabel(item)}
                      {item.change && ' · ' + changeLabels[item.change]}</div>) : '—'}</dd>
                </React.Fragment>;
              })}
            </dl>
            <h3>版本变更</h3>
            <p>{versions.find(item => item.value === version)?.label} · {selected.change ? changeLabels[selected.change] : version === 'baseline' ? '基线记录' : '无变更'}</p>
            {selected.was && <dl className="plan-fields">
              {Object.entries(selected.was).map(([key, value]) => <React.Fragment key={key}>
                <dt>原{previousLabels[key] ?? key}</dt><dd>{previousValue(value)} → {previousValue(selected[key as NodeField])}</dd>
              </React.Fragment>)}
            </dl>}
          </div>
        </SheetContent>
      </div>
    </SheetPortal>
  </Sheet>;
  return <Tabs className="plan-tab-view plan-architecture" value={version} onValueChange={value => {
    const option = versions.find(item => item.value === value);
    if (option) { select(''); setVersion(option.value); }
  }}>
    <DataTableToolbar {...controls}>
      <div className="plan-waist-toggle" role="group" aria-label="架构展示方式">
        {['四栏联动', '复用排行'].map((label, index) => <Button type="button" key={label} size="sm" variant="ghost"
          aria-pressed={ranking === Boolean(index)} onClick={() => {
            setRanking(Boolean(index)); setKinds([]); select('');
          }}>{label}</Button>)}
      </div>
    </DataTableToolbar>
    <TabsContent value={version}>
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
    </TabsContent>
  </Tabs>;
}

export function ArchitecturePanel({ path, container }: { path: string; container?: HTMLElement }) {
  const selected = ARCHITECTURE_VIEWS.find(({ view }) => path === route + '/' + view)?.view;
  const line = useData('architecture', { view: selected ?? '' }, !!selected);
  const company = useData('companyArchitecture', undefined, !selected);
  return <>
    <WorkbenchPageHeader title="细腰架构" description="查看公司与各产品线的架构层级、节点关联和版本变更。"
      actions={<>
        <RouteTabs label="细腰架构视图">
          <a href={route} aria-current={!selected ? 'page' : undefined}>公司</a>
          {ARCHITECTURE_VIEWS.map(({ view, label }) => <a key={view} aria-current={view === selected ? 'page' : undefined}
            href={route + '/' + view}>{label}</a>)}
        </RouteTabs>
        <a href="/planning/products/catalog">查看产品树</a>
      </>} />
    <ProductWorkbenchLink />
    {selected ? <DataState load={line}>{(data) => data ? <ArchitectureContent container={container} key={selected} data={[{ view: selected, architecture: data }]} company={false} /> :
      <EmptyState title="该视图尚未导入细腰架构基线。" />}</DataState> :
      <DataState load={company}>{(data) => data.length ? <ArchitectureContent container={container} key="company" data={data} company /> :
        <EmptyState title="尚未导入公司细腰架构基线。" />}</DataState>}
  </>;
}
