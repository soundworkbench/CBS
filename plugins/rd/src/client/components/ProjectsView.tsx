import { StandaloneHeading } from './WorkbenchPage';
import { TabList } from '../ui/TabList';
import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import type { RdProject, RoadmapItem } from '../../shared/types.js';
import { Badge, Button } from '@soundworkbench/workbench-kit/patterns';
import { attachDragPan, createRoadmapTimeline, LINES, placeRoadmapCards } from '../lib/ipd.js';
import { deferPanel } from '../deferPanel';

const ProjectsListPanel = deferPanel(() => import('./ProjectsListPanel.js').then(m => m.ProjectsListPanel));

const CARD_WIDTH = 196;
const CARD_GAP = 10;
const LANE_LABEL_WIDTH = 108;

interface ProjectsViewProps {
  today?: string;
  roadmap: RoadmapItem[];
  projects: RdProject[];
  projTab: 'roadmap' | 'list';
  rmLevel: 'ALL' | '公司级';
  ovLine: string;
  ovTpl: 'PDP' | 'ALL';
  ovStatus: 'open' | 'done';
  ovShowTest: boolean;
  isMobileCompact: boolean;
  selectedRmId: string | null;
  onChangeProjTab: (tab: 'roadmap' | 'list') => void;
  onChangeRmLevel: (level: 'ALL' | '公司级') => void;
  onSelectRoadmapItem: (item: RoadmapItem) => void;
  onChangeOvTpl: (tpl: 'PDP' | 'ALL') => void;
  onChangeOvStatus: (st: 'open' | 'done') => void;
  onChangeOvLine: (line: string) => void;
  onChangeOvShowTest: (show: boolean) => void;
  onClickProjectRow: (project: RdProject) => void;
  onOpenCreateProject?: () => void;
}

const stages = ['概念/立项', '计划', '开发', '验证', '发布'] as const;
const stageColors = ['var(--muted-foreground)', 'var(--chart-1)', 'var(--primary)', 'var(--chart-5)', 'var(--chart-2)'];

function phase(stage: string) {
  if (/发布|上市|量产|结项|GA/i.test(stage)) return 4;
  if (/验证|测试|试产|DVT|PVT/i.test(stage)) return 3;
  if (/开发|设计|研制|EVT/i.test(stage)) return 2;
  if (/计划|规划/.test(stage)) return 1;
  return 0;
}

function switcher<T extends string>(label: string, choices: readonly T[], value: T, change: (choice: T) => void) {
  return <div role="group" aria-label={label} className="rm-switch bg-muted rounded-full">
    {choices.map(choice => <Button key={choice} size="sm" variant="ghost"
      aria-pressed={value === choice} onClick={() => change(choice)}>{choice}</Button>)}
  </div>;
}

function status(item: RoadmapItem) {
  return item.od > 0 ? <Badge variant="destructive">延期 {item.od} 天</Badge> : <Badge>{item.st}</Badge>;
}

function details(item: RoadmapItem) {
  return `${item.n} · ${item.start || '开始日未填'} 至 ${item.rel || '待排期'} · ${item.st}阶段 · 负责人 ${item.owner || '待分配'}`;
}

export function ProjectsView(props: ProjectsViewProps) {
  const {
    roadmap, projects, projTab, rmLevel, ovLine, ovTpl, ovStatus, ovShowTest, selectedRmId,
    onChangeProjTab, onChangeRmLevel, onSelectRoadmapItem, onChangeOvTpl, onChangeOvStatus,
    onChangeOvLine, onChangeOvShowTest, onClickProjectRow, onOpenCreateProject,
  } = props;
  const createAction = onOpenCreateProject && (
    <Button className={projTab === 'list' ? 'cs-btn--primary' : undefined}
      data-ipd-create-project="true" onClick={onOpenCreateProject}>+ 新建原生项目</Button>
  );
  const tabsId = useId();
  const rmScrollRef = useRef<HTMLDivElement>(null);
  const anchor = useRef<{ origin: number; zoom: string }>();
  const [zoom, setZoom] = useState<'月视图' | '季视图'>('月视图');
  const [choice, setChoice] = useState<'时间轴甘特' | '阶段看板'>();
  const [expanded, setExpanded] = useState(false);
  const now = new Date();
  const today = props.today || new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())).toISOString().slice(0, 10);
  const items = roadmap.filter(item => rmLevel === 'ALL' || item.lv === '公司级');
  const timeline = createRoadmapTimeline(today, items.flatMap(item => item.rel ? [item.rel] : []), zoom === '季视图');
  const scheduled = (item: RoadmapItem): item is RoadmapItem & { rel: string } =>
    !!item.rel && Number.isFinite(timeline.position(item.rel));
  const dated = items.filter(scheduled).sort((a, b) => a.rel.localeCompare(b.rel));
  const undated = items.filter(item => !scheduled(item));
  const emptySchedule = !dated.length && !!undated.length;
  const mode = choice ?? (emptySchedule ? '阶段看板' : '时间轴甘特');
  const lines = [...new Set([...LINES, ...items.map(item => item.ln)])];
  const lanes = lines.map(line => ({ line, cards: dated.filter(item => item.ln === line) })).filter(lane => lane.cards.length);
  const goToToday = () => {
    const el = rmScrollRef.current;
    if (!el) return;
    el.scrollLeft = Math.max(0, timeline.todayLeft - (el.clientWidth - LANE_LABEL_WIDTH) / 2);
    anchor.current = { origin: timeline.origin + el.scrollLeft, zoom };
  };
  useLayoutEffect(() => {
    const el = rmScrollRef.current;
    if (!el) return;
    if (anchor.current?.zoom === zoom) el.scrollLeft = anchor.current.origin - timeline.origin;
    else goToToday();
    return attachDragPan(el);
  }, [projTab, mode, zoom, timeline.origin, timeline.todayLeft, emptySchedule]);

  const target = (item: RoadmapItem) => ({
    'data-rm-id': item.id,
    'aria-pressed': selectedRmId === item.id,
    title: details(item),
    onClick: () => onSelectRoadmapItem(item),
  });

  return (
    <>
      <StandaloneHeading title="研发项目" />
      <TabList aria-label="研发项目视图" data-variant="pill">
        {(['roadmap', 'list'] as const).map(tab => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={projTab === tab}
            id={`${tabsId}-${tab}`}
            aria-controls={`${tabsId}-panel`}
            data-ptab={tab}
            onMouseEnter={tab === 'list' ? () => void ProjectsListPanel.preload().catch(() => {}) : undefined}
            onClick={() => onChangeProjTab(tab)}
          >
            {tab === 'roadmap' ? '发布路线图' : '项目清单'}
          </button>
        ))}
      </TabList>

      <section className="cs-sheet-panel border-border" role="tabpanel" id={`${tabsId}-panel`} aria-labelledby={`${tabsId}-${projTab}`}>
        {projTab === 'roadmap' ? <>
          <div className="rd-project-tools rd-project-toolbar">
            <div role="group" aria-label="项目范围" className="rm-switch bg-muted rounded-full">
              {(['ALL', '公司级'] as const).map(level => <Button size="sm" variant="ghost" key={level}
                data-rmlv={level} aria-pressed={rmLevel === level}
                onClick={() => { setChoice(undefined); setExpanded(false); onChangeRmLevel(level); }}>
                {level === 'ALL' ? `全部 ${roadmap.length}` : '公司级重点'}
              </Button>)}
            </div>
            {switcher('路线图视图', ['时间轴甘特', '阶段看板'], mode, setChoice)}
            {mode === '时间轴甘特' && !!dated.length && <>
              {switcher('时间轴缩放', ['月视图', '季视图'], zoom, setZoom)}
              <Button size="sm" variant="outline" onClick={goToToday}>回到今天</Button>
            </>}
            {createAction}
          </div>
          {emptySchedule && <p className="rm-note text-muted-foreground" role="status">
            当前筛选的 {items.length} 款项目均未排期，可在阶段看板查看进度。
          </p>}
          {mode === '阶段看板' && items.length > 0 ? (
            <div className="rm-board" aria-label="阶段看板" role="region">
              {stages.map((stage, index) => {
                const cards = items.filter(item => phase(item.st) === index);
                return <section key={stage} aria-label={stage}>
                  <h3><i style={{ background: stageColors[index] }} />{stage}<Badge>{cards.length}</Badge></h3>
                  {cards.map(item => <Button variant="outline" key={item.id} className="rm-card bg-card" {...target(item)}>
                    <strong>{item.lv === '公司级' && '★ '}{item.n}</strong>
                    <span><Badge variant="outline">{item.ln}</Badge>{item.od > 0 && status(item)}</span>
                    <span className="text-muted-foreground">负责人 {item.owner || '待分配'}</span>
                    <span>{scheduled(item) ? item.rel : '待排期'} · {item.st}</span>
                  </Button>)}
                </section>;
              })}
            </div>
          ) : !emptySchedule && (
            <div className="rm-scroll" id="rmScroll" ref={rmScrollRef} role="region" tabIndex={0}
              aria-label="发布路线图横向时间轴" onScroll={event => {
                anchor.current = { origin: timeline.origin + event.currentTarget.scrollLeft, zoom };
              }}>
              <div className="rm-canvas" style={{ width: dated.length ? LANE_LABEL_WIDTH + timeline.width + CARD_WIDTH : '100%', minWidth: '100%' }}>
                {!items.length ? <p className="rm-note">当前筛选下暂无项目</p> : <>
                  <div className="rm-axis-row">
                    <div className="rm-axis-corner">产研线</div>
                    <div className="rm-axis-months" style={{ gridTemplateColumns: timeline.months.map(m => `${m.width}px`).join(' ') }}>
                      {timeline.months.map(m => <div key={m.label} className={`rm-month${m.current ? ' is-now' : ''}`}>{m.label}</div>)}
                    </div>
                  </div>
                  {lanes.map(({ line, cards }, index) => {
                    const { placed, rowCount } = placeRoadmapCards(cards, item => timeline.position(item.rel), CARD_WIDTH, CARD_GAP);
                    const top = index === 0 ? 26 : 10;
                    return <div className="rm-lane" key={line}>
                      <div className="rm-lane-lbl"><span className="rm-lane-name">{line}</span>{cards.length} 款</div>
                      <div className="rm-track" style={{ height: top + rowCount * 52, background: 'none' }}>
                        {timeline.months.slice(1).map(m => <i key={m.label} className="rm-gridline" style={{ left: m.left }} />)}
                        <div className="rm-today-line" style={{ left: timeline.todayLeft }} />
                        {index === 0 && <div className="rm-today-tag" style={{ left: timeline.todayLeft }}>今天 {today.slice(5)}</div>}
                        {placed.map(({ item, left, row }) => <Button key={item.id} variant="outline" className="rm-event"
                          {...target(item)} style={{ left, top: top + row * 52, width: CARD_WIDTH,
                            borderColor: stageColors[phase(item.st)] }}>
                          <span><strong>{item.n}</strong><small>{item.rel}</small></span>{status(item)}
                        </Button>)}
                      </div>
                    </div>;
                  })}
                </>}
              </div>
            </div>
          )}
          {mode === '时间轴甘特' && !!dated.length && lines.length > lanes.length &&
            <div className="rm-note text-muted-foreground">{lines.length - lanes.length} 条产研线暂无排期</div>}
          {!!undated.length && <div className="rm-pending">
            <Button variant="ghost" aria-expanded={expanded} aria-controls={tabsId + '-pending'} onClick={() => setExpanded(!expanded)}>
              <span aria-hidden="true">{expanded ? '▾' : '▸'}</span>待排期项目（{undated.length} 款）
            </Button>
            <div id={tabsId + '-pending'} hidden={!expanded}>
              {expanded && undated.map(item => <Button key={item.id} variant="ghost" className="rm-row" {...target(item)}>
                <strong>{item.n}</strong><span>{item.ln}</span><Badge>{item.st}</Badge>
                <span>查看排期</span>
              </Button>)}
            </div>
          </div>}
        </> : (
          <ProjectsListPanel
            createAction={createAction}
            projects={projects}
            projTab={projTab}
            ovLine={ovLine}
            ovTpl={ovTpl}
            ovStatus={ovStatus}
            ovShowTest={ovShowTest}
            onChangeOvTpl={onChangeOvTpl}
            onChangeOvStatus={onChangeOvStatus}
            onChangeOvLine={onChangeOvLine}
            onChangeOvShowTest={onChangeOvShowTest}
            onClickProjectRow={onClickProjectRow}
          />
        )}
      </section>
    </>
  );
}
