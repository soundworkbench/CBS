import React, { useLayoutEffect, useRef } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Button, StatusPill, Collapsible, CollapsibleContent, CollapsibleTrigger, WorkbenchHoverCard } from '@soundworkbench/workbench-kit/patterns';
import type { WorkflowNode } from '../../shared/types';
import { attachDragPan, createRoadmapTimeline } from '../lib/ipd';
import { period, reviewCode, reviewState, validDate, type OpenProject, type ProjectRow } from './projectModel';

const treeWidth = 240;
interface Props {
  rows: ProjectRow[];
  today?: string;
  level: number;
  quarter: boolean;
  expansion: Record<string, boolean>;
  setExpansion: (value: Record<string, boolean>) => void;
  locate: React.MutableRefObject<(() => void) | undefined>;
  open: OpenProject;
}

export function ProjectGantt({ rows, today, level, quarter, expansion, setExpansion, locate, open }: Props) {
  const scroll = useRef<HTMLDivElement>(null);
  const anchor = useRef<{ origin: number; quarter: boolean }>();
  const scheduled = rows.filter(row => validDate(row.end)).map(row => ({
    ...row,
    nodes: row.nodes.filter(node => node.wbsLinked !== false),
    groups: row.groups.map(group => {
      const children = group.children.filter(node => node.wbsLinked !== false);
      return { ...group, children, ...period(children) };
    }),
  }));
  const pending = rows.filter(row => !validDate(row.end));
  const now = new Date();
  const current = validDate(today) ? today : new Date(now.getTime() - now.getTimezoneOffset()*60000).toISOString().slice(0,10);
  const dates = scheduled.flatMap(row => [row.start, row.end,
    ...row.nodes.flatMap(n => [n.es, n.ef, n.as, n.af])]).filter(validDate);
  const timeline = createRoadmapTimeline(current, dates, quarter);
  const { origin, todayLeft } = timeline;
  useLayoutEffect(() => {
    const el = scroll.current;
    if (!el) return;
    locate.current = () => {
      el.scrollLeft = Math.max(0, todayLeft - (el.clientWidth - treeWidth) / 2);
      anchor.current = { origin: origin + el.scrollLeft, quarter };
    };
    if (anchor.current?.quarter === quarter) el.scrollLeft = anchor.current.origin - origin;
    else locate.current();
    const detach = attachDragPan(el);
    return () => { locate.current = undefined; detach(); };
  }, [origin, todayLeft, quarter, locate]);

  function line(row: ProjectRow, depth: number, key: string, name: string, nodes: WorkflowNode[],
    start?: string, end?: string | null, children?: React.ReactNode) {
    const expanded = expansion[key] ?? level > depth;
    const gates = depth === 2 ? nodes.filter(reviewCode) : [];
    const focus = gates[0] ?? nodes.find(n => n.s === 'doing') ?? nodes[0];
    const click = () => depth === 1 ? open(row.project) : open(row.project, 'review', focus?.k);
    const left = validDate(start) && (!end || start <= end) ? timeline.position(start) : end ? timeline.position(end) : 0;
    const width = Math.max(6, end ? timeline.position(end) - left : 0);
    const delay = depth === 1 ? row.delay : nodes.reduce((days,n) => n.s === 'finished' ? days : Math.max(days,n.dl),0);
    const label = [start, start === end ? null : end].filter(Boolean).join(' 至 ') || '待排期';
    const progress = depth === 1 ? row.project.rt : Math.round(nodes.filter(n => n.s === 'finished').length * 100 / nodes.length);
    const details = [name, label, row.stage + '阶段', '负责人 ' + (depth === 1 ? row.owner : focus?.rl || row.owner)].join(' · ');
    return <React.Fragment key={key}>
      <div className="rd-wbs-row" data-depth={depth}>
        <div className="rd-wbs-name" style={{ paddingInlineStart: 8 + (depth - 1) * 16 }}>
          {children && <Button size="sm" variant="ghost" className="rd-wbs-toggle" aria-label={(expanded ? '折叠 ' : '展开 ') + name}
            aria-expanded={expanded} onClick={() => setExpansion({ ...expansion, [key]: !expanded })}>
            {expanded ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
          </Button>}
          <button type="button" className="rd-row-link" onClick={click}>{name}</button>
        </div>
        <div className="rd-wbs-track">
          {start || end || gates.length ? <div className="rd-wbs-span" style={{ left }}>
            {(start || end) && <WorkbenchHoverCard trigger={<button type="button" className="rd-wbs-bar" style={{ width }}
              aria-label={name + ' 排期'} title={details} onClick={click}>
              <span style={{ width: Math.min(100, Math.max(0, progress)) + '%' }} />
            </button>}>
              <strong>{name}</strong><p>{details}</p>完成 {progress}% · {reviewState(nodes).label}
            </WorkbenchHoverCard>}
            {gates.map(g => <WorkbenchHoverCard key={g.k} trigger={
              <button type="button" className="rd-wbs-gate" aria-label={'评审 ' + g.n}
                onClick={() => open(row.project, 'review', g.k)}>
                <svg className="rd-wbs-gate-icon" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                  <polygon points="5,0.5 9.5,5 5,9.5 0.5,5" fill="currentColor" />
                </svg>
              </button>}>
              <strong>{g.n}</strong><p>{g.ef || '待排期'} · {reviewState([g]).label}</p>交付件 {g.rf}/{g.rc}
            </WorkbenchHoverCard>)}
            <span>{label}</span>{delay > 0 && <StatusPill tone="danger">延期 {delay} 天</StatusPill>}
          </div> : <Button size="sm" variant="ghost" onClick={click}>待排期</Button>}
        </div>
      </div>
      {expanded && children}
    </React.Fragment>;
  }

  return <>
    <div className="rm-scroll" id="rmScroll" ref={scroll} role="region" tabIndex={0} aria-label="项目甘特图"
      onScroll={e => { anchor.current = { origin: origin + e.currentTarget.scrollLeft, quarter }; }}>
      <div className="rm-canvas" style={{ width: treeWidth + timeline.width + 420, minWidth: '100%', position:'relative' }}>
        <div className="rm-axis-row" style={{ gridTemplateColumns: treeWidth + 'px 1fr' }}>
          <div className="rm-axis-corner">项目 / IPD 阶段 / 活动</div>
          <div className="rm-axis-months" style={{ gridTemplateColumns: timeline.months.map(m => m.width + 'px').join(' ') }}>
            {timeline.months.map(m => <div key={m.label} className={'rm-month' + (m.current ? ' is-now' : '')}>{m.label}</div>)}
          </div>
        </div>
        {timeline.months.map(m => <i key={m.label} className="rm-gridline" style={{ left: treeWidth + m.left }} />)}
        <i className="rm-gridline" style={{ left: treeWidth + todayLeft, borderColor: 'var(--primary)' }} />
        {scheduled.map(row => line(row, 1, JSON.stringify([row.project.id]), row.project.n, row.nodes, row.start, row.end,
          row.groups.some(g => g.children.length) ? row.groups.filter(g => g.children.length).map(group => {
            const tasks = group.children.filter(node => !reviewCode(node));
            return line(row, 2, JSON.stringify([row.project.id, group.stage]), group.stage, group.children, group.start, group.end,
              tasks.length ? tasks.map(n => {
                const span = period([n]);
                return line(row, 3, n.k, n.n + (n.rc ? ' · 交付件 ' + n.rf + '/' + n.rc : ''), [n], span.start, span.end);
              }) : null);
          }) : null))}
      </div>
    </div>
    {!scheduled.length && <p role="status" className="rm-note">{pending.length ? '当前筛选的项目均未排期' : '暂无项目'}</p>}
    {!!pending.length && <Collapsible className="rm-pending" defaultOpen={false}>
      <CollapsibleTrigger asChild><Button variant="ghost">待排期项目（{pending.length} 款）</Button></CollapsibleTrigger>
      <CollapsibleContent>{pending.map(({project:p}) => <Button key={p.id} className="rm-row" variant="ghost"
        onClick={() => open(p)}>{p.n} · {p.ln} · 查看排期</Button>)}</CollapsibleContent>
    </Collapsible>}
  </>;
}
