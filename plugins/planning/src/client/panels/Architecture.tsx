import React, { useMemo, useState } from 'react';
import { DataTableToolbar, RouteTabs, type ToolbarProps } from '../ui/page';
import {
  WorkbenchPageHeader, Badge, EmptyState, Button, WorkbenchFacetedFilter, WorkbenchHoverCard,
  Sheet, SheetContent, SheetPortal, SheetHeader, SheetTitle, SheetClose, Tabs, TabsList, TabsTrigger, TabsContent,
} from '@soundworkbench/workbench-kit';
import { PlanningStatus } from '../ui/status';
import { ARCHITECTURE_VIEWS, NODE_KINDS, NODE_KIND_LABELS, PARENT_KIND, type NodeField, type NodeKind } from '../../shared/legacy/architecture-version';
import {
  architectureGraph, architectureLayers, isSharedKind, nodeLevel, REUSE_KINDS,
  type ArchitectureLayer, type Node,
} from '../../shared/architecture-graph';
import type { CompanyArchitecture } from '../../shared/panels';
import { planningPath } from '../../shared/workbench';
import { DataState, useData } from '../api';
import { ProductWorkbenchLink, VersionSummary, versionOptions, changeLabels, type ProductVersion } from './ProductVersions';

const route = planningPath + '/products/architecture';
const lineLabel = (node: Node) => ARCHITECTURE_VIEWS.find(item => item.view === node.view)?.label ?? node.view;
const isPlatform = (node: Node) => REUSE_KINDS.includes(node.kind);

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
  const shared = isSharedKind(node.kind);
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

function TrapezoidConnector({ from, to }: { from: number; to: number }) {
  const topLeft = (100 - from) / 2;
  const topRight = 100 - topLeft;
  const bottomLeft = (100 - to) / 2;
  const bottomRight = 100 - bottomLeft;
  const points = `${topLeft},0 ${topRight},0 ${bottomRight},22 ${bottomLeft},22`;
  return <div className="plan-waist-connector" data-from={from} data-to={to} aria-hidden="true">
    <span className="plan-waist-connector-rail" />
    <div className="plan-waist-connector-track">
      <svg className="plan-waist-trapezoid" viewBox="0 0 100 22" preserveAspectRatio="none">
        <polygon points={points} className="plan-waist-trapezoid-fill" />
        <line x1={topLeft} y1={0} x2={bottomLeft} y2={22} className="plan-waist-trapezoid-edge" vectorEffect="non-scaling-stroke" />
        <line x1={topRight} y1={0} x2={bottomRight} y2={22} className="plan-waist-trapezoid-edge" vectorEffect="non-scaling-stroke" />
      </svg>
      <svg className="plan-waist-arrow" width="12" height="8" viewBox="0 0 12 8">
        <path d="M2 1.5L6 6L10 1.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  </div>;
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
  const layers = useMemo(() => architectureLayers(company), [company]);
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
    board.current?.querySelectorAll<HTMLElement>('.plan-waist-subgrid-scroll').forEach(list => {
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
    return {
      added: sum.added + changes.added,
      changed: sum.changed + changes.changed,
      removed: sum.removed + changes.removed,
      stale: sum.stale + (changes.stale ?? 0),
    };
  }, { added: 0, changed: 0, removed: 0, stale: 0 });

  type NodeVariant = 'group' | 'sub' | 'family' | 'product' | 'waist' | 'flow' | 'reuse';

  function nodeButton(node: Node, variant: NodeVariant = 'flow') {
    const products = reuse.get(node);
    const change = version === 'changes' && node.change ? changeLabels[node.change] : '';
    const isPlanned = node.status.trim() === '规划中';
    const supportCount = node.productCount !== undefined || products ? (node.productCount ?? products?.length ?? 0) : null;
    const isRelated = related ? related.has(node) : undefined;
    const isDimmed = related ? !related.has(node) : false;
    const showLine = company && variant === 'waist';
    const showReuseMeta = variant === 'reuse';

    const trigger = <Button variant="ghost" type="button"
      className={`plan-waist-node plan-waist-node--${variant}`}
      aria-haspopup="dialog"
      data-kind={node.kind}
      data-change={version === 'changes' ? node.change ?? undefined : undefined}
      aria-label={[node.name, change].filter(Boolean).join(' ')}
      aria-pressed={node === selected}
      data-related={isRelated}
      data-dimmed={isDimmed ? 'true' : undefined}
      onClick={event => {
        event.stopPropagation();
        select(node.key);
        setDetailsOpen(true);
      }}>
      <span className="plan-node-main">
        <span className="plan-node-name">{node.name}</span>
        {isPlanned && <PlanningStatus value={node.status} />}
        {change && <strong className="plan-node-change">{change}</strong>}
      </span>
      {(showReuseMeta || showLine || supportCount !== null) && <span className="plan-node-meta">
        {showReuseMeta && <>
          {company && !isSharedKind(node.kind) && lineLabel(node) + ' · '}
          {NODE_KIND_LABELS[node.kind]}
        </>}
        {showLine && <span>{lineLabel(node)}</span>}
        {supportCount !== null && <Badge variant="secondary">支撑 {supportCount} 款</Badge>}
      </span>}
    </Button>;
    return <WorkbenchHoverCard key={node.key} trigger={trigger} disabled={detailsOpen && !!selected}>
      <NodePreview node={node} graph={graph} />
    </WorkbenchHoverCard>;
  }

  function renderGroupedLayer(layerNodes: Node[], groupKind: NodeKind, itemKind: NodeKind) {
    const groups = layerNodes.filter(node => node.kind === groupKind);
    const items = layerNodes.filter(node => node.kind === itemKind);
    if (!groups.length && !items.length) return <p className="plan-muted plan-waist-empty">暂无匹配节点</p>;

    const groupedIds = new Set(groups.map(group => group.id));
    const orphans = items.filter(item => !item.parent || !groupedIds.has(item.parent));

    if (!groups.length) {
      return <div className={`plan-waist-subgrid${orphans.length > 4 ? ' plan-waist-subgrid-scroll' : ''}`}
        data-scrollable={orphans.length > 4 ? 'true' : undefined}>
        {orphans.map(item => nodeButton(item, 'sub'))}
      </div>;
    }

    const colCount = groups.length + (orphans.length ? 1 : 0);
    return <div className="plan-waist-columns" style={{ gridTemplateColumns: `repeat(${colCount}, minmax(0, 1fr))` }}>
      {groups.map(group => {
        const children = items.filter(item => item.parent === group.id);
        const scrollable = children.length > 4;
        return <div className="plan-waist-col" key={group.key}>
          <div className="plan-waist-col-head">{nodeButton(group, 'group')}</div>
          {children.length > 0 && <div className={`plan-waist-subgrid${scrollable ? ' plan-waist-subgrid-scroll' : ''}`}
            data-scrollable={scrollable ? 'true' : undefined}>
            {children.map(child => nodeButton(child, 'sub'))}
          </div>}
        </div>;
      })}
      {orphans.length > 0 && <div className="plan-waist-col" key="__orphans">
        <div className={`plan-waist-subgrid${orphans.length > 4 ? ' plan-waist-subgrid-scroll' : ''}`}
          data-scrollable={orphans.length > 4 ? 'true' : undefined}>
          {orphans.map(item => nodeButton(item, 'sub'))}
        </div>
      </div>}
    </div>;
  }

  function renderProductLayer(layerNodes: Node[]) {
    if (!layerNodes.length) return <p className="plan-muted plan-waist-empty">暂无匹配节点</p>;
    if (company) {
      const byView = new Map<string, Node[]>();
      for (const node of layerNodes) {
        const bucket = byView.get(node.view) ?? [];
        bucket.push(node);
        byView.set(node.view, bucket);
      }
      return <div className="plan-waist-product-cards">
        {[...byView.entries()].map(([view, viewNodes]) => {
          const families = viewNodes.filter(node => node.kind === 'family');
          const children = viewNodes.filter(node => node.kind === 'system' || node.kind === 'asset');
          const familyIds = new Set(families.map(family => family.id));
          const orphans = children.filter(child => !child.parent || !familyIds.has(child.parent));
          const label = ARCHITECTURE_VIEWS.find(item => item.view === view)?.label ?? view;
          return <div className="plan-waist-product-card" key={view} data-group-view={view}>
            <div className="plan-waist-card-title">{label}</div>
            <div className="plan-waist-family-stack">
              {families.map(family => {
                const members = children.filter(child => child.parent === family.id);
                return <div className="plan-waist-family-group" key={family.key}>
                  {nodeButton(family, 'family')}
                  {members.length > 0 && <div className="plan-waist-product-items">
                    {members.map(member => nodeButton(member, 'product'))}
                  </div>}
                </div>;
              })}
              {orphans.length > 0 && <div className="plan-waist-product-items">
                {orphans.map(member => nodeButton(member, 'product'))}
              </div>}
            </div>
          </div>;
        })}
      </div>;
    }

    const families = layerNodes.filter(node => node.kind === 'family');
    const children = layerNodes.filter(node => node.kind === 'system' || node.kind === 'asset');
    const familyIds = new Set(families.map(family => family.id));
    const orphans = children.filter(child => !child.parent || !familyIds.has(child.parent));

    return <div className="plan-waist-product-cards">
      {families.map(family => {
        const members = children.filter(child => child.parent === family.id);
        return <div className="plan-waist-product-card" key={family.key}>
          <div className="plan-waist-card-head">{nodeButton(family, 'family')}</div>
          {members.length > 0 && <div className="plan-waist-product-items">
            {members.map(member => nodeButton(member, 'product'))}
          </div>}
        </div>;
      })}
      {orphans.length > 0 && <div className="plan-waist-product-card" key="__orphans">
        <div className="plan-waist-product-items">
          {orphans.map(member => nodeButton(member, 'product'))}
        </div>
      </div>}
    </div>;
  }

  function renderLayerBody(layer: ArchitectureLayer) {
    const layerNodes = layer.kinds.flatMap(kind => visible.filter(node => node.kind === kind));
    if (layer.id === 'industry') return renderGroupedLayer(layerNodes, 'industry_group', 'industry');
    if (layer.id === 'application') return renderGroupedLayer(layerNodes, 'application_group', 'application');
    if (layer.id === 'product') return renderProductLayer(layerNodes);
    if (layer.id === 'waist') {
      if (!layerNodes.length) return <p className="plan-muted plan-waist-empty">暂无匹配节点</p>;
      return <div className="plan-waist-grid">{layerNodes.map(node => nodeButton(node, 'waist'))}</div>;
    }
    if (!layerNodes.length) return <p className="plan-muted plan-waist-empty">暂无匹配节点</p>;
    return <div className="plan-waist-flow">{layerNodes.map(node => nodeButton(node, 'flow'))}</div>;
  }

  const controls: ToolbarProps = {
    label: '筛选节点', value: query, onChange: value => { setQuery(value); select(''); }, placeholder: '名称或编号',
    filters: <>
      <TabsList aria-label="版本">
        {versions.map(({ value, label }) => <TabsTrigger value={value} key={value}>{label}</TabsTrigger>)}
      </TabsList>
      <WorkbenchFacetedFilter title="节点类型" value={kinds} onChange={next => { setKinds(next); select(''); }}
        options={NODE_KINDS.filter(item => !ranking || REUSE_KINDS.includes(item)).map(value =>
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
              {layers.map(({ id, label, kinds: layerKinds }) => {
                const chain = nodes.filter(item => related?.has(item) && layerKinds.includes(item.kind));
                return <React.Fragment key={id}>
                  <dt>{label}</dt>
                  <dd>{chain.length ? chain.map(item =>
                    <div key={item.key}>{item.name} · {item.id}{company && !isSharedKind(item.kind) && ' · ' + lineLabel(item)}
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
        {['细腰图', '复用排行'].map((label, index) => <Button type="button" key={label} size="sm" variant="ghost"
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
            {nodeButton(node, 'reuse')}
            <progress value={products.length} max={maximum} aria-label={node.name + '支撑产品数'} />
            <span>{products.map(item => item.name).join('、') || '暂无关联整机'}</span>
          </li>;
        })}</ol> :
        <div ref={board} className="plan-waist" role="region" aria-label="细腰架构" tabIndex={0}
          onClick={event => {
            if (selected && !(event.target as HTMLElement).closest('button')) select('');
          }}>
          <div className="plan-waist-stage">
            {layers.map((layer, index) => <React.Fragment key={layer.id}>
              <section className="plan-waist-layer" data-layer={layer.id}
                data-waist={layer.waist ? 'true' : undefined} aria-label={layer.label}>
                <h2 className="plan-waist-label" title={layer.title}>{layer.label}</h2>
                <div className="plan-waist-track">
                  <div className="plan-waist-box" style={{ width: `${layer.width}%` }} data-width={layer.width}>
                    {renderLayerBody(layer)}
                  </div>
                </div>
              </section>
              {index < layers.length - 1 && <TrapezoidConnector from={layer.width} to={layers[index + 1].width} />}
            </React.Fragment>)}
          </div>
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
