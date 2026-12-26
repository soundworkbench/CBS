import React, { useMemo, useState } from 'react';
import { DataTableToolbar, type ToolbarProps } from '../ui/page';
import {
  WorkbenchPageHeader, Badge, EmptyState, Button, Select, WorkbenchFacetedFilter, WorkbenchHoverCard,
  DetailDrawer,
} from '@soundworkbench/workbench-kit';
import { PlanningStatus } from '../ui/status';
import { ARCHITECTURE_VIEWS, NODE_KINDS, NODE_KIND_LABELS, PARENT_KIND, type NodeField, type NodeKind } from '../../shared/legacy/architecture-version';
import {
  architectureGraph, architectureLayers, compareArchitectureViews, isBottomSharedKind, isSharedKind, nodeLevel, REUSE_KINDS,
  type ArchitectureLayer, type Node,
} from '../../shared/architecture-graph';
import type { CompanyArchitecture } from '../../shared/panels';
import { planningPath } from '../../shared/workbench';
import { DataState, Loading, useData } from '../api';
import { ProductWorkbenchLink, VersionSummary, versionOptions, changeLabels, type ProductVersion } from './ProductVersions';

const route = planningPath + '/products/architecture';
const COMPANY_SCOPE = '__company__';
const LINE_SELECTION_PREFIX = '__line__:';
type View = { view: string; label: string };
const isPlatform = (node: Node) => REUSE_KINDS.includes(node.kind);
const supportCountOf = (node: Node, products?: Node[]) => Math.max(node.productCount ?? 0, products?.length ?? 0);
const companyDiagramKinds = new Set<NodeKind>([
  'industry_group', 'industry', 'application_group', 'application', 'family', 'cbb', 'tech_platform', 'core_tech',
]);

const previousLabels: Record<string, string> = {
  name: '名称', status: '状态', note: '备注', parent: '归属', platforms: '平台', links: '关联', estimate: '规模估算',
};

function previousValue(value: unknown) {
  if (Array.isArray(value)) return value.join('、') || '—';
  if (value && typeof value === 'object' && 'value' in value && 'unit' in value) return value.value + ' ' + value.unit;
  return value == null || value === '' ? '—' : String(value);
}

function ownership(node: Node, direct: Node[], labels: string) {
  const parent = node.parent && (direct.find(item => item.kind === PARENT_KIND[node.kind] && item.id === node.parent)?.name ?? node.parent);
  const platforms = node.platforms.map(id => direct.find(item => item.kind === 'platform' && item.id === id)?.name ?? id);
  const shared = isSharedKind(node.kind);
  const owner = shared || (isBottomSharedKind(node.kind) && !node.views.length && !node.view) ? '公司' : labels;
  return [owner, node.domainName, parent, ...platforms].filter(Boolean).join(' · ') || '—';
}

function NodePreview({ node, graph, labels }: { node: Node; graph: ReturnType<typeof architectureGraph>; labels: string }) {
  const links = [...graph.trace(node)].filter(item => item !== node);
  const upstream = links.filter(item => nodeLevel(item) < nodeLevel(node)).length;
  const downstream = links.filter(item => nodeLevel(item) > nodeLevel(node)).length;
  const peers = links.length - upstream - downstream;
  const showSupport = isPlatform(node) || node.productCount !== undefined;
  const supported = showSupport ? supportCountOf(node, isPlatform(node) ? graph.products(node) : undefined) : null;
  return <>
    <strong>{node.name}</strong>
    <div>归属 · {ownership(node, graph.direct.get(node.key) ?? [], labels)}</div>
    <div>上游 {upstream} · 下游 {downstream}{peers > 0 && ' · 同级 ' + peers}</div>
    {supported !== null && <div>支撑产品 · {supported} 款</div>}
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

function ArchitectureContent({ data, company, container, views }: {
  data: CompanyArchitecture; company: boolean; container?: HTMLElement; views: View[];
}) {
  const [version, setVersion] = useState<ProductVersion>('baseline');
  const [query, setQuery] = useState('');
  const [kinds, setKinds] = useState<string[]>([]);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [selection, select] = useState('');
  const [ranking, setRanking] = useState(false);
  const techTreeLoad = useData('techTree', undefined, company);
  const techTree = company ? techTreeLoad.data : undefined;
  const viewOrder = useMemo(() => new Map(views.map(({ view }, index) => [view, index])), [views]);
  const labels = useMemo(() => new Map(views.map(({ view, label }) => [view, label])), [views]);
  const viewLabel = (view: string) => labels.get(view) ?? view;
  const lineLabels = (node: Node) => (node.views.length ? node.views : [node.view]).map(viewLabel).join('、');
  const layers = useMemo(() => architectureLayers(company), [company]);
  const graph = useMemo(
    () => architectureGraph(data, version, { company, techTree, viewOrder }),
    [data, version, company, techTree, viewOrder],
  );
  const { nodes } = graph;
  const productLines = useMemo(() => data.map(({ view }) => ({ view, label: labels.get(view) ?? view }))
    .sort((a, b) => compareArchitectureViews(a.view, b.view, viewOrder)), [data, labels, viewOrder]);
  const reuse = useMemo(() => new Map(nodes.filter(isPlatform).map(node => [node, graph.products(node)])), [graph, nodes]);
  const allowedKinds = useMemo(
    () => NODE_KINDS.filter(item => ranking ? REUSE_KINDS.includes(item) : (!company || companyDiagramKinds.has(item))),
    [company, ranking],
  );
  const activeKinds = useMemo(
    () => kinds.filter(kind => allowedKinds.includes(kind as NodeKind)),
    [kinds, allowedKinds],
  );
  const candidates = useMemo(
    () => (ranking
      ? [...reuse.keys()]
      : company
        ? nodes.filter(node => companyDiagramKinds.has(node.kind))
        : nodes),
    [ranking, reuse, company, nodes],
  );
  const selectedLine = !ranking && company && selection.startsWith(LINE_SELECTION_PREFIX)
    ? selection.slice(LINE_SELECTION_PREFIX.length)
    : '';
  const selectedLineInfo = selectedLine ? productLines.find(item => item.view === selectedLine) : undefined;
  const selected = selectedLine ? undefined : candidates.find(({ key }) => key === selection);

  React.useEffect(() => {
    if (selection && !selected && !selectedLineInfo) {
      select('');
      setDetailsOpen(false);
    }
  }, [selection, selected, selectedLineInfo]);

  const related = useMemo(() => {
    if (selected) return graph.trace(selected);
    if (!selectedLine) return undefined;
    const set = new Set<Node>();
    for (const node of nodes) {
      if (!isSharedKind(node.kind) && !isBottomSharedKind(node.kind) && node.view === selectedLine) {
        for (const item of graph.trace(node)) set.add(item);
      }
    }
    for (const node of nodes) {
      if (isBottomSharedKind(node.kind) && node.views.includes(selectedLine)) set.add(node);
    }
    return set;
  }, [graph, nodes, selected, selectedLine]);
  const lineRelated = (view: string): boolean | undefined => {
    if (!related) return undefined;
    if (selectedLine) return selectedLine === view;
    return [...related].some(node =>
      !isSharedKind(node.kind) && !isBottomSharedKind(node.kind) && node.view === view,
    ) || (!!selected && isBottomSharedKind(selected.kind) && selected.views.includes(view));
  };
  const direct = selected ? (graph.direct.get(selected.key) ?? []) : [];
  const needle = query.trim().toLocaleLowerCase();
  const matches = (node: Node) => (!activeKinds.length || activeKinds.includes(node.kind)) &&
    (node.name.toLocaleLowerCase().includes(needle) || node.id.toLocaleLowerCase().includes(needle));
  const shown = candidates.filter(matches);
  const visible = !ranking && related ? candidates.filter(node => related.has(node) || matches(node)) : shown;
  const matchedLines = company && !ranking
    ? productLines.filter(line => !activeKinds.length && (!needle ||
      line.label.toLocaleLowerCase().includes(needle) || line.view.toLocaleLowerCase().includes(needle)))
    : [];
  const visibleLines = company && !ranking
    ? (related ? productLines.filter(line => lineRelated(line.view) || matchedLines.includes(line)) : matchedLines)
    : [];
  const hasMatches = shown.length > 0 || visibleLines.length > 0;
  const ranked = ranking ? [...shown].sort((a, b) => supportCountOf(b, reuse.get(b)) - supportCountOf(a, reuse.get(a))) : [];
  const maximum = Math.max(1, ...ranked.map(node => supportCountOf(node, reuse.get(node))));
  const board = React.useRef<HTMLDivElement>(null);

  React.useLayoutEffect(() => {
    if (!selected && !selectedLine) return;
    board.current?.querySelectorAll<HTMLElement>('.plan-waist-subgrid-scroll, .plan-waist-product-items-scroll').forEach(list => {
      const target = list.querySelector<HTMLElement>('[aria-pressed="true"]') ??
        list.querySelector<HTMLElement>('[data-related="true"]');
      if (!target) return;
      const box = list.getBoundingClientRect();
      const item = target.getBoundingClientRect();
      if (item.top < box.top || item.bottom > box.bottom) list.scrollTop += item.top - box.top - 8;
    });
  }, [selected, selectedLine]);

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
    const isPlanned = node.status.trim() === '规划中' || node.status.trim() === '规划方向';
    const supportCount = node.productCount !== undefined || products ? supportCountOf(node, products) : null;
    const showSupportBadge = variant === 'reuse' && supportCount !== null;
    const isRelated = related ? related.has(node) : undefined;
    const isDimmed = related ? !related.has(node) : false;
    const showReuseMeta = variant === 'reuse';
    const nodeLines = lineLabels(node);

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
      {(showReuseMeta || showSupportBadge) && <span className="plan-node-meta">
        {showReuseMeta && <>
          {company && !isSharedKind(node.kind) && nodeLines && nodeLines + ' · '}
          {NODE_KIND_LABELS[node.kind]}
        </>}
        {showSupportBadge && <Badge variant="secondary">支撑 {supportCount} 款</Badge>}
      </span>}
    </Button>;
    return <WorkbenchHoverCard key={node.key} trigger={trigger} disabled={detailsOpen && !!(selected || selectedLine)}>
      <NodePreview node={node} graph={graph} labels={nodeLines} />
    </WorkbenchHoverCard>;
  }

  function lineWaistButton(line: { view: string; label: string }) {
    const isRelated = lineRelated(line.view);
    const isDimmed = isRelated === false;
    const familyCount = nodes.filter(node => node.kind === 'family' && node.view === line.view).length;
    const platformCount = nodes.filter(node => node.kind === 'platform' && node.view === line.view).length;
    const trigger = <Button variant="ghost" type="button"
      className="plan-waist-node plan-waist-node--waist plan-waist-node--line"
      aria-haspopup="dialog"
      data-kind="line"
      data-view={line.view}
      aria-label={line.label}
      aria-pressed={selectedLine === line.view}
      data-related={isRelated}
      data-dimmed={isDimmed ? 'true' : undefined}
      onClick={event => {
        event.stopPropagation();
        select(LINE_SELECTION_PREFIX + line.view);
        setDetailsOpen(true);
      }}>
      <span className="plan-node-main">
        <span className="plan-node-name">{line.label}</span>
      </span>
    </Button>;
    return <WorkbenchHoverCard key={LINE_SELECTION_PREFIX + line.view} trigger={trigger} disabled={detailsOpen && !!(selected || selectedLine)}>
      <strong>{line.label}</strong>
      <div>产品族 {familyCount} · 产品平台 {platformCount}</div>
      <div>点击高亮产线链路并查看详情</div>
    </WorkbenchHoverCard>;
  }

  function renderGroupedLayer(layerNodes: Node[], groupKind: NodeKind, itemKind: NodeKind, layerId: 'industry' | 'application') {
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

    const columnsClass = company
      ? `plan-waist-columns plan-waist-columns--company-${layerId}`
      : 'plan-waist-columns';

    return <div className={columnsClass}>
      {groups.map(group => {
        const children = items.filter(item => item.parent === group.id);
        const scrollable = children.length > 4;
        return <div className="plan-waist-col plan-waist-group" key={group.key}>
          <div className="plan-waist-col-head">{nodeButton(group, 'group')}</div>
          {children.length > 0 && <div className={`plan-waist-subgrid${scrollable ? ' plan-waist-subgrid-scroll' : ''}`}
            data-scrollable={scrollable ? 'true' : undefined}>
            {children.map(child => nodeButton(child, 'sub'))}
          </div>}
        </div>;
      })}
      {orphans.length > 0 && <div className="plan-waist-col plan-waist-group" key="__orphans">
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
      const familiesOnly = layerNodes.filter(node => node.kind === 'family');
      if (!familiesOnly.length) return <p className="plan-muted plan-waist-empty">暂无匹配节点</p>;
      const byView = new Map<string, Node[]>();
      for (const { view } of productLines) {
        const bucket = familiesOnly.filter(node => node.view === view);
        if (bucket.length) byView.set(view, bucket);
      }
      for (const node of familiesOnly) {
        if (!byView.has(node.view)) byView.set(node.view, familiesOnly.filter(item => item.view === node.view));
      }
      const columns = [...byView.entries()];
      return <div className="plan-waist-product-cards plan-waist-product-cards--company"
        style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}>
        {columns.map(([view, families]) => (
          <div className="plan-waist-product-card" key={view} data-group-view={view}>
            <div className="plan-waist-card-title">{viewLabel(view)}</div>
            <div className="plan-waist-family-stack">
              {families.map(family => nodeButton(family, 'family'))}
            </div>
          </div>
        ))}
      </div>;
    }

    const families = layerNodes.filter(node => node.kind === 'family');
    const children = layerNodes.filter(node => node.kind === 'system' || node.kind === 'asset');
    const familyIds = new Set(families.map(family => family.id));
    const orphans = children.filter(child => !child.parent || !familyIds.has(child.parent));

    return <div className="plan-waist-product-cards">
      {families.map(family => {
        const members = children.filter(child => child.parent === family.id);
        const scrollable = members.length > 12;
        return <div className="plan-waist-product-card" key={family.key}>
          <div className="plan-waist-card-head">{nodeButton(family, 'family')}</div>
          {members.length > 0 && <div className={`plan-waist-product-items${scrollable ? ' plan-waist-product-items-scroll' : ''}`}
            data-scrollable={scrollable ? 'true' : undefined}>
            {members.map(member => nodeButton(member, 'product'))}
          </div>}
        </div>;
      })}
      {orphans.length > 0 && <div className="plan-waist-product-card" key="__orphans">
        <div className={`plan-waist-product-items${orphans.length > 12 ? ' plan-waist-product-items-scroll' : ''}`}
          data-scrollable={orphans.length > 12 ? 'true' : undefined}>
          {orphans.map(member => nodeButton(member, 'product'))}
        </div>
      </div>}
    </div>;
  }

  function renderCbbLayer(layerNodes: Node[]) {
    if (!layerNodes.length) return <p className="plan-muted plan-waist-empty">暂无匹配节点</p>;
    if (!company) return <div className="plan-waist-flow">{layerNodes.map(node => nodeButton(node, 'flow'))}</div>;
    const byView = new Map<string, Node[]>();
    for (const { view } of productLines) {
      const bucket = layerNodes.filter(node => node.view === view);
      if (bucket.length) byView.set(view, bucket);
    }
    for (const node of layerNodes) {
      if (!byView.has(node.view)) byView.set(node.view, layerNodes.filter(item => item.view === node.view));
    }
    const columns = [...byView.entries()];
    return <div className="plan-waist-product-cards plan-waist-product-cards--company"
      style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}>
      {columns.map(([view, items]) => (
        <div className="plan-waist-product-card" key={view} data-group-view={view}>
          <div className="plan-waist-card-title">{viewLabel(view)}</div>
          <div className="plan-waist-family-stack">
            {items.map(item => nodeButton(item, 'flow'))}
          </div>
        </div>
      ))}
    </div>;
  }

  function renderCoreTechLayer(layerNodes: Node[]) {
    if (!layerNodes.length) return <p className="plan-muted plan-waist-empty">暂无匹配节点</p>;
    const domains = company && techTree?.domains?.some(domain => domain.technologies.length > 0)
      ? techTree.domains
      : [];
    if (!domains.length) return <div className="plan-waist-flow">{layerNodes.map(node => nodeButton(node, 'flow'))}</div>;
    const domainGroups = domains
      .map(domain => ({
        id: domain.id,
        name: domain.name,
        items: layerNodes.filter(node => node.domainId === domain.id),
      }))
      .filter(group => group.items.length > 0);
    if (!domainGroups.length) return <div className="plan-waist-flow">{layerNodes.map(node => nodeButton(node, 'flow'))}</div>;
    return <div className="plan-waist-product-cards plan-waist-product-cards--company plan-waist-domain-cards"
      style={{ gridTemplateColumns: `repeat(${domainGroups.length}, minmax(0, 1fr))` }}>
      {domainGroups.map(domain => (
        <div className="plan-waist-product-card plan-waist-domain-card" key={domain.id} data-domain-id={domain.id}>
          <div className="plan-waist-card-title">{domain.name}</div>
          <div className="plan-waist-family-stack">
            {domain.items.map(item => nodeButton(item, 'flow'))}
          </div>
        </div>
      ))}
    </div>;
  }

  function renderLayerBody(layer: ArchitectureLayer) {
    if (layer.id === 'waist' && company) {
      if (!visibleLines.length) return <p className="plan-muted plan-waist-empty">暂无匹配节点</p>;
      return <div className="plan-waist-grid plan-waist-grid--lines"
        style={{ gridTemplateColumns: `repeat(${visibleLines.length}, minmax(0, 1fr))` }}>
        {visibleLines.map(lineWaistButton)}
      </div>;
    }
    const layerNodes = layer.kinds.flatMap(kind => visible.filter(node => node.kind === kind));
    if (layer.id === 'industry') return renderGroupedLayer(layerNodes, 'industry_group', 'industry', 'industry');
    if (layer.id === 'application') return renderGroupedLayer(layerNodes, 'application_group', 'application', 'application');
    if (layer.id === 'product') return renderProductLayer(layerNodes);
    if (layer.id === 'waist') {
      if (!layerNodes.length) return <p className="plan-muted plan-waist-empty">暂无匹配节点</p>;
      return <div className="plan-waist-grid">{layerNodes.map(node => nodeButton(node, 'waist'))}</div>;
    }
    if (layer.id === 'cbb') return renderCbbLayer(layerNodes);
    if (layer.id === 'core_tech') return renderCoreTechLayer(layerNodes);
    if (!layerNodes.length) return <p className="plan-muted plan-waist-empty">暂无匹配节点</p>;
    return <div className="plan-waist-flow">{layerNodes.map(node => nodeButton(node, 'flow'))}</div>;
  }

  const controls: ToolbarProps = {
    label: '筛选节点', value: query, onChange: value => { setQuery(value); select(''); }, placeholder: '名称或编号',
    filters: <>
      <Select
        label="版本"
        value={version}
        options={versions.map(({ value, label }) => ({ value, label }))}
        onValueChange={value => {
          const option = versions.find(item => item.value === value);
          if (option) setVersion(option.value);
        }}
      />
      <WorkbenchFacetedFilter title="节点类型" value={activeKinds} onChange={next => { setKinds(next); select(''); }}
        options={allowedKinds.map(value =>
          ({ value, label: NODE_KIND_LABELS[value], count: candidates.filter(node => node.kind === value).length }))} />
      {selectedLineInfo && <a className="plan-waist-line-link" href={route + '/' + selectedLineInfo.view}>
        进入{selectedLineInfo.label}视图
      </a>}
    </>,
    onReset: activeKinds.length ? () => setKinds([]) : undefined,
    summary: <>匹配 {shown.length} / {candidates.length} 个节点
      <VersionSummary version={version} counts={counts} comparison="变更对照" /></>,
  };

  const selectedSupportCount = selected && (reuse.has(selected) || selected.productCount !== undefined)
    ? supportCountOf(selected, reuse.get(selected))
    : null;

  const details = (selected || selectedLineInfo) && detailsOpen && <DetailDrawer
    open
    onOpenChange={setDetailsOpen}
    title={selected ? selected.name : selectedLineInfo!.label}
    code={selected ? selected.id : selectedLineInfo!.view}
    status={selected?.status ? <PlanningStatus value={selected.status} /> : undefined}
    closeLabel="关闭详情"
    size="md">
    {selected ? <>
              <dl className="plan-fields">
                <dt>类型</dt><dd>{NODE_KIND_LABELS[selected.kind]}</dd>
                <dt>编号</dt><dd>{selected.id}</dd>
                <dt>归属</dt><dd>{ownership(selected, direct, lineLabels(selected))}</dd>
                <dt>直接关联</dt><dd>{direct.map(item => item.name).join('、') || '—'}</dd>
                {selectedSupportCount !== null && <><dt>支撑产品</dt><dd>支撑 {selectedSupportCount} 款</dd></>}
                {reuse.has(selected) && <><dt>关联产品</dt><dd>{reuse.get(selected)!.map(item => item.name).join('、') || '—'}</dd></>}
                <dt>状态</dt><dd><PlanningStatus value={selected.status} /></dd>
                <dt>备注</dt><dd>{selected.note || '—'}</dd>
                {selected.estimate && <><dt>规模估算</dt><dd>{selected.estimate.value} {selected.estimate.unit}</dd></>}
              </dl>
              <h3>关联链路</h3>
              <dl className="plan-fields">
                {layers.map(({ id, label, kinds: layerKinds }) => {
                  if (id === 'waist' && company) {
                    const relatedLines = productLines.filter(line => lineRelated(line.view));
                    return <React.Fragment key={id}>
                      <dt>{label}</dt>
                      <dd>{relatedLines.length ? relatedLines.map(line =>
                        <div key={line.view}><a href={route + '/' + line.view}>{line.label}</a></div>) : '—'}</dd>
                    </React.Fragment>;
                  }
                  const chain = nodes.filter(item => related?.has(item) && layerKinds.includes(item.kind));
                  return <React.Fragment key={id}>
                    <dt>{label}</dt>
                    <dd>{chain.length ? chain.map(item =>
                      <div key={item.key}>{item.name} · {item.id}{company && !isSharedKind(item.kind) && lineLabels(item) && ' · ' + lineLabels(item)}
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
            </> : selectedLineInfo && <>
              <p><a className="plan-waist-line-link" href={route + '/' + selectedLineInfo.view}>进入{selectedLineInfo.label}视图</a></p>
              <dl className="plan-fields">
                <dt>类型</dt><dd>产品线</dd>
                <dt>视图标识</dt><dd>{selectedLineInfo.view}</dd>
                <dt>产品族</dt><dd>{nodes.filter(item => item.kind === 'family' && item.view === selectedLineInfo.view).map(item => item.name).join('、') || '—'}</dd>
                <dt>产品平台</dt><dd>{nodes.filter(item => item.kind === 'platform' && item.view === selectedLineInfo.view).map(item => item.name).join('、') || '—'}</dd>
              </dl>
              <h3>关联链路</h3>
              <dl className="plan-fields">
                {layers.filter(layer => layer.id !== 'waist').map(({ id, label, kinds: layerKinds }) => {
                  const chain = nodes.filter(item => related?.has(item) && layerKinds.includes(item.kind));
                  return <React.Fragment key={id}>
                    <dt>{label}</dt>
                    <dd>{chain.length ? chain.map(item =>
                      <div key={item.key}>{item.name} · {item.id}{!isSharedKind(item.kind) && lineLabels(item) && ' · ' + lineLabels(item)}
                        {item.change && ' · ' + changeLabels[item.change]}</div>) : '—'}</dd>
                  </React.Fragment>;
                })}
              </dl>
            </>}
  </DetailDrawer>;

  return <div className="plan-architecture">
    <DataTableToolbar {...controls}>
      <div className="plan-waist-toggle" role="group" aria-label="架构展示方式">
        {['细腰图', '复用排行'].map((label, index) => <Button type="button" key={label} size="sm" variant="ghost"
          aria-pressed={ranking === Boolean(index)} onClick={() => {
            setRanking(Boolean(index));
          }}>{label}</Button>)}
      </div>
    </DataTableToolbar>
    {!hasMatches ? <EmptyState title="没有符合条件的节点。" /> : ranking ?
      <ol className="plan-reuse" aria-label="复用排行">{ranked.map(node => {
        const products = reuse.get(node)!;
        const count = supportCountOf(node, products);
        return <li key={node.key}>
          {nodeButton(node, 'reuse')}
          <progress value={count} max={maximum} aria-label={node.name + '支撑产品数'} />
          <span>{products.map(item => item.name).join('、') || '暂无关联整机'}</span>
        </li>;
      })}</ol> :
      <div ref={board} className="plan-waist plan-waist-diagram" role="region" aria-label="细腰架构" tabIndex={0}
        onClick={event => {
          if ((selected || selectedLine) && !(event.target as HTMLElement).closest('button')) select('');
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
  </div>;
}

export function ArchitecturePanel({ path, container, navigate }: {
  path: string; container?: HTMLElement; navigate?(path: string): void;
}) {
  const { data: lines, loading } = useData('productLines', undefined);
  const views: View[] = lines?.length && lines.every(item => item.view && item.label) ? lines : ARCHITECTURE_VIEWS;
  const selected = views.find(({ view }) => path === route + '/' + view)?.view;
  const resolving = loading && path.startsWith(route + '/');
  const line = useData('architecture', { view: selected ?? '' }, !!selected && !resolving);
  const company = useData('companyArchitecture', undefined, !selected && !resolving);
  const scopeOptions = useMemo(() => [
    { value: COMPANY_SCOPE, label: '公司' },
    ...views.map(({ view, label }) => ({ value: view, label })),
  ], [views]);
  return <>
    <WorkbenchPageHeader title="细腰架构" description="查看公司与各产品线的架构层级、节点关联和版本变更。"
      actions={<>
        <Select
          label="架构范围"
          value={selected ?? COMPANY_SCOPE}
          options={scopeOptions}
          onValueChange={next => {
            const href = next === COMPANY_SCOPE ? route : route + '/' + next;
            if (navigate) navigate(href);
            else window.location.assign(href);
          }}
        />
        <a href={planningPath + '/products/catalog'}>查看产品树</a>
      </>} />
    <ProductWorkbenchLink />
    {resolving ? <Loading /> : selected ? <DataState load={line}>{(data) => data ? <ArchitectureContent views={views} container={container} key={selected} data={[{ view: selected, architecture: data }]} company={false} /> :
      <EmptyState title="该视图尚未导入细腰架构基线。" />}</DataState> :
      <DataState load={company}>{(data) => data.length ? <ArchitectureContent views={views} container={container} key="company" data={data} company /> :
        <EmptyState title="尚未导入公司细腰架构基线。" />}</DataState>}
  </>;
}
