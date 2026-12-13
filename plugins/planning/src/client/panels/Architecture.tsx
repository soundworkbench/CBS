import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { DataTableToolbar, RouteTabs, type ToolbarProps } from '../ui/page';
import { WorkbenchPageHeader, Select, Label, EmptyState, Button, Switch } from '@soundworkbench/workbench-kit';
import { Card } from '../ui/cards';
import { ARCHITECTURE_VIEWS, NODE_KINDS, NODE_KIND_LABELS, PARENT_KIND, type NodeKind, type ResolvedNode } from '../../shared/legacy/architecture-version';
import type { CompanyArchitecture } from '../../shared/panels';
import { planningPath } from '../../shared/workbench';
import { DataState, useData } from '../api';
import { Chevron, VersionSwitcher, changeLabels, type ProductVersion } from './ProductVersions';

const route = planningPath + '/products/architecture';
const industryOrder = ['CI-consumer', 'CI-auto', 'CI-appliance', 'CI-industrial', 'CI-energy', 'CI-research', 'CI-environment', 'CI-security'];
const applicationOrder = ['A2', 'A1', 'A3', 'CA-structure-durability', 'A6', 'A7'];
const sharedKinds = new Set<NodeKind>(['industry_group', 'industry', 'application_group', 'application']);

type Node = ResolvedNode & { key: string; view: string; connections: string[] };
type Group = { key: string; label: string; head?: Node; nodes: Node[] };
type Layer = { id: string; label: string; groups: Group[] };

function architectureNodes(data: CompanyArchitecture, version: ProductVersion) {
  const nodes = new Map<string, Node>();
  for (const { view, architecture: { baseline, owner } } of data) {
    const source: ResolvedNode[] = version === 'baseline' ? baseline.map((node) => ({ ...node, change: null })) : owner.nodes;
    const scoped = (kind: string, id: string) => (sharedKinds.has(kind as NodeKind) ? '' : view + ':') + kind + ':' + id;
    for (const node of source) {
      if (version === 'owner' && node.change === 'removed') continue;
      const key = scoped(node.kind, node.id);
      const previous = nodes.get(key);
      const parentKind = PARENT_KIND[node.kind];
      const connections = [
        ...(previous?.connections ?? []),
        ...(node.parent && parentKind ? [scoped(parentKind, node.parent)] : []),
        ...node.platforms.map((platform) => scoped('platform', platform)),
        ...(node.links ?? []).map((link) => {
          const split = link.indexOf(':');
          return scoped(link.slice(0, split), link.slice(split + 1));
        }),
      ];
      const displayed = previous && (previous.change || !node.change) ? previous : node;
      nodes.set(key, { ...displayed, view, key, connections: [...new Set(connections)] });
    }
  }
  return [...nodes.values()];
}

function taxonomy(nodes: Node[], headKind: NodeKind, childKind: NodeKind, order: string[]): Group[] {
  const heads = nodes.filter(({ kind }) => kind === headKind).sort((a, b) => {
    const rank = (id: string) => order.includes(id) ? order.indexOf(id) : order.length;
    return rank(a.id) - rank(b.id);
  });
  return heads.map((head) => ({
    key: head.key, label: head.name, head,
    nodes: nodes.filter(({ kind, connections }) => kind === childKind && connections.includes(head.key)),
  }));
}

function architectureLayers(nodes: Node[], company: boolean): Layer[] {
  const families = nodes.filter(({ kind }) => kind === 'family');
  return [
    { id: 'industries', label: '行业', groups: taxonomy(nodes, 'industry_group', 'industry', industryOrder) },
    { id: 'applications', label: '应用', groups: taxonomy(nodes, 'application_group', 'application', applicationOrder) },
    {
      id: 'families', label: '产品类',
      groups: company ? ARCHITECTURE_VIEWS.map(({ view, label }) => ({
        key: view, label, nodes: families.filter((item) => item.view === view),
      })).filter(({ nodes: items }) => items.length) : families.map((head) => ({
        key: head.key, label: head.name, head,
        nodes: nodes.filter(({ kind, connections }) => kind === 'system' && connections.includes(head.key)),
      })),
    },
    {
      id: 'foundations', label: '技术底座',
      groups: (['platform', 'tech_platform', 'cbb'] as const).map((kind) => ({
        key: kind, label: NODE_KIND_LABELS[kind], nodes: nodes.filter((node) => node.kind === kind),
      })).filter(({ nodes: items }) => items.length),
    },
  ].filter(({ groups }) => groups.length);
}

const nodeLevels: NodeKind[][] = [
  ['industry_group'], ['industry'], ['application_group'], ['application'], ['family'], ['system', 'asset'],
  ['platform', 'tech_platform'], ['cbb', 'core_tech'],
];

function relatedNodes(nodes: Node[], selected: Node | undefined) {
  const related = new Set<string>();
  if (!selected) return { related, direct: [] };
  const byKey = new Map(nodes.map((node) => [node.key, node]));
  const neighbors = new Map<string, Set<string>>();
  for (const { key, connections } of nodes) {
    for (const target of connections) {
      if (!byKey.has(target) || target === key) continue;
      if (!neighbors.has(key)) neighbors.set(key, new Set());
      if (!neighbors.has(target)) neighbors.set(target, new Set());
      neighbors.get(key)!.add(target);
      neighbors.get(target)!.add(key);
    }
  }
  const level = (key: string) => nodeLevels.findIndex((kinds) => kinds.includes(byKey.get(key)!.kind));
  related.add(selected.key);
  for (const direction of [-1, 1]) {
    const visited = new Set([selected.key]);
    const pending = [selected.key];
    for (const current of pending) {
      for (const next of neighbors.get(current) ?? []) {
        if (visited.has(next) || (level(next) - level(current)) * direction < 0) continue;
        visited.add(next);
        pending.push(next);
        related.add(next);
      }
    }
  }
  return { related, direct: [...neighbors.get(selected.key) ?? []].map((key) => byKey.get(key)!) };
}

const previousLabels: Record<string, string> = {
  name: '名称', status: '状态', note: '备注', parent: '归属', platforms: '平台', links: '关联', estimate: '规模估算',
};

const funnelShape: Record<string, string> = {
  industries: 'M1 1H99L91 99H9Z',
  applications: 'M9 1H91L82 99H18Z',
  families: 'M18 1H82V99H18Z',
  foundations: 'M18 1H82L99 99H1Z',
};

function ArchitectureViewport({ controls, details, hasGraph, children }: React.PropsWithChildren<{
  controls: ToolbarProps; details: React.ReactNode; hasGraph: boolean;
}>) {
  const viewport = useRef<HTMLDivElement>(null);
  const graph = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number }>();
  const [fit, setFit] = useState(100);
  const [manualZoom, setZoom] = useState<number>();
  const [pan, setPan] = useState(false);
  const [dragging, setDragging] = useState(false);
  const zoom = manualZoom ?? fit;
  const fitGraph = useCallback(() => {
    const element = viewport.current;
    const board = graph.current;
    if (!element || !board?.offsetWidth || !board.offsetHeight) return;
    const style = getComputedStyle(element);
    const roomWidth = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const roomHeight = parseFloat(style.maxHeight) - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) - 2;
    const scale = Math.min((roomWidth + 1) / board.offsetWidth, (roomHeight + 1) / board.offsetHeight);
    if (Number.isFinite(scale)) setFit(Math.max(65, Math.min(100, Math.floor(scale * 100))));
  }, []);
  useLayoutEffect(() => {
    if (!hasGraph) return;
    fitGraph();
    window.addEventListener('resize', fitGraph);
    return () => window.removeEventListener('resize', fitGraph);
  }, [fitGraph, hasGraph]);
  useLayoutEffect(() => {
    const element = viewport.current;
    if (element) element.scrollLeft = (element.scrollWidth - element.clientWidth) / 2;
  }, [hasGraph, zoom]);
  return <>
    <DataTableToolbar {...controls}>
      {hasGraph && <div className="plan-waist-tools" role="group" aria-label="架构图平移与缩放">
        <Label className="plan-choice"><Switch checked={pan} onCheckedChange={setPan} />平移</Label>
        <Button size="sm" variant="ghost" type="button" aria-label="缩小架构图" disabled={zoom <= 65} onClick={() => setZoom(Math.max(65, zoom - 15))}>−</Button>
        <Button size="sm" variant="ghost" type="button" aria-label={`重置架构图缩放，当前 ${zoom}%`} title="适合窗口"
          onClick={() => { fitGraph(); setZoom(undefined); }}>{zoom}%</Button>
        <Button size="sm" variant="ghost" type="button" aria-label="放大架构图" disabled={zoom >= 145} onClick={() => setZoom(Math.min(145, zoom + 15))}>+</Button>
      </div>}
    </DataTableToolbar>
    {details}
    {hasGraph && <div className="plan-waist-viewport" ref={viewport} tabIndex={0} role="region" aria-label="细腰架构"
      data-pan={pan} data-dragging={dragging}
      onPointerDown={(event) => {
        if (!pan || event.button !== 0) return;
        const element = event.currentTarget;
        drag.current = { x: event.clientX, y: event.clientY, left: element.scrollLeft, top: element.scrollTop };
        element.setPointerCapture(event.pointerId);
        setDragging(true);
      }} onPointerMove={(event) => {
        if (!drag.current) return;
        const { x, y, left, top } = drag.current;
        event.currentTarget.scrollTo(left + x - event.clientX, top + y - event.clientY);
      }} onLostPointerCapture={() => { drag.current = undefined; setDragging(false); }}>
      <div className="plan-waist" ref={graph} data-zoom={zoom}>{children}</div>
    </div>}
  </>;
}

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
  const [expanded, setExpanded] = useState<string[]>([]);
  const nodes = useMemo(() => architectureNodes(data, version), [data, version]);
  const selected = nodes.find(({ key }) => key === selection);
  const { related, direct } = useMemo(() => relatedNodes(nodes, selected), [nodes, selected]);
  const filtered = kind !== '' || query.trim() !== '';
  const needle = query.trim().toLocaleLowerCase();
  const matches = (node: Node) => (!kind || node.kind === kind) &&
    (node.name.toLocaleLowerCase().includes(needle) || node.id.toLocaleLowerCase().includes(needle));
  const shown = filtered ? nodes.filter(matches) : nodes;
  const layers = filtered ? [] : architectureLayers(nodes, company);
  const previewCount = company ? 2 : 4;
  const counts = data.reduce((sum, item) => {
    const changes = item.architecture.owner.counts;
    return { added: sum.added + changes.added, changed: sum.changed + changes.changed, removed: sum.removed + changes.removed,
      stale: sum.stale + (changes.stale ?? 0) };
  }, { added: 0, changed: 0, removed: 0, stale: 0 });

  function nodeButton(node: Node, head = false) {
    return <Button size="sm" variant="ghost" type="button" className="plan-waist-node" key={node.key} data-head={head} data-change={version === 'changes' ? node.change : undefined}
      aria-pressed={node.key === selection} data-related={related.has(node.key)}
      onClick={() => select(node.key === selection ? '' : node.key)} title={node.note || node.name}>
      {node.name}{version === 'changes' && node.change && <small>{changeLabels[node.change]}</small>}
    </Button>;
  }

  const controls: ToolbarProps = {
    label: '筛选节点', value: query, onChange: setQuery, placeholder: '名称或编号',
    filters: <>
      <Select label="节点类型" value={kind} onValueChange={next => setKind(next)}
        options={[{ value: '', label: '全部节点类型' }, ...NODE_KINDS.map(item => ({ value: item, label: NODE_KIND_LABELS[item] }))]} />
      {selected && <Button size="sm" variant="ghost" onClick={() => select('')}>清除高亮</Button>}
    </>,
    onReset: kind ? () => setKind('') : undefined,
    summary: `匹配 ${shown.length} / ${nodes.length} 个节点`,
  };

  const details = selected && <Card title={selected.name} className="plan-architecture-detail">
      <dl className="plan-fields">
        <dt>类型</dt><dd>{NODE_KIND_LABELS[selected.kind]}</dd>
        <dt>编号</dt><dd>{selected.id}</dd>
        <dt>归属</dt><dd>{[selected.parent, ...selected.platforms].filter(Boolean)
          .map((id) => direct.find((node) => node.id === id)?.name ?? id).join('、') ||
          ARCHITECTURE_VIEWS.find(({ view }) => view === selected.view)?.label || '—'}</dd>
        <dt>直接关联</dt><dd>{direct.length} 项</dd>
        <dt>状态</dt><dd>{selected.status || '—'}</dd>
        <dt>备注</dt><dd>{selected.note || '—'}</dd>
        {selected.estimate && <><dt>规模估算</dt><dd>{selected.estimate.value} {selected.estimate.unit}</dd></>}
        {Object.entries(selected.was ?? {}).map(([key, value]) => <React.Fragment key={key}>
          <dt>原{previousLabels[key] ?? key}</dt><dd>{previousValue(value)}</dd>
        </React.Fragment>)}
      </dl>
    </Card>;
  return <VersionSwitcher version={version} counts={counts} comparison="变更对照" onChange={(value) => { select(''); setVersion(value); }}>
    <ArchitectureViewport controls={controls} details={details} hasGraph={layers.length > 0}>
      {layers.map((layer) => <section className="plan-waist-layer" data-layer={layer.id} key={layer.id}>
          <svg className="plan-waist-outline" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <path d={funnelShape[layer.id]} vectorEffect="non-scaling-stroke" />
          </svg>
          <h2>{layer.label}</h2>
          <div className="plan-waist-columns">
            {layer.groups.map(({ key, label, head, nodes: items }) => {
              const open = expanded.includes(key);
              const visible = open ? items : items.slice(0, previewCount);
              const extra = items.slice(previewCount).filter((node) => related.has(node.key));
              return <div className="plan-waist-group" key={key}>
                {head ? nodeButton(head, true) : <h3>{label}</h3>}
                {(open ? visible : [...visible, ...extra]).map((node) => nodeButton(node))}
                {items.length > previewCount && <Button size="sm" variant="ghost" className="plan-waist-more" type="button" aria-expanded={open}
                  aria-label={(open ? '收起' : '展开') + label} onClick={() =>
                    setExpanded((current) => open ? current.filter((id) => id !== key) : [...current, key])}>
                  <Chevron open={!open} />
                </Button>}
              </div>;
            })}
          </div>
        </section>)}
    </ArchitectureViewport>
    {!shown.length && <EmptyState title="没有符合条件的节点。" />}
    {filtered && !!shown.length && <div className="plan-waist-results" aria-label="筛选结果">{shown.map((node) => nodeButton(node))}</div>}
    {!filtered && nodes.some(({ kind: type }) => type === 'core_tech' || type === 'asset') &&
      <details className="plan-architecture-extra"><summary>核心技术与配套</summary>
        <div className="plan-waist-results">{nodes.filter(({ kind: type }) => type === 'core_tech' || type === 'asset').map((node) => nodeButton(node))}</div>
      </details>}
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
