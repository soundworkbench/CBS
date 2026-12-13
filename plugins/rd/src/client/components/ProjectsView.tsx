import { TabList } from '../ui/TabList';
import React, { useId, useLayoutEffect, useRef } from 'react';
import type { RdProject, RoadmapItem } from '../../shared/types.js';
import { useHorizontalGlide } from '../hooks/useGliding.js';
import { attachDragPan, createRoadmapTimeline, LINES, placeRoadmapCards } from '../lib/ipd.js';
import { deferPanel } from '../deferPanel';

const ProjectsListPanel = deferPanel(() => import('./ProjectsListPanel.js').then(m => m.ProjectsListPanel));

const CARD_WIDTH = 216;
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

export function ProjectsView(props: ProjectsViewProps) {
  const {
    roadmap,
    projects,
    projTab,
    rmLevel,
    ovLine,
    ovTpl,
    ovStatus,
    ovShowTest,
    isMobileCompact,
    selectedRmId,
    onChangeProjTab,
    onChangeRmLevel,
    onSelectRoadmapItem,
    onChangeOvTpl,
    onChangeOvStatus,
    onChangeOvLine,
    onChangeOvShowTest,
    onClickProjectRow,
    onOpenCreateProject,
  } = props;

  const tabsId = useId();
  const rmScrollRef = useRef<HTMLDivElement | null>(null);
  const lineTabs = useHorizontalGlide(projTab, '.cs-tab-line[data-state="active"]');
  const rmPill = useHorizontalGlide(`${projTab}:${rmLevel}`, '.cs-tab-pill[data-state="active"]');

  const anchorRef = useRef<number | null>(null);
  const now = new Date();
  const today = props.today || new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())).toISOString().slice(0, 10);
  const timeline = createRoadmapTimeline(today, roadmap.flatMap((item) => item.rel ? [item.rel] : []));
  const todayLabel = `今天 ${today.slice(5).replace('-', '/')}`;

  const goToToday = () => {
    const el = rmScrollRef.current;
    if (!el) return;
    el.scrollLeft = Math.max(0, timeline.todayLeft - (el.clientWidth - LANE_LABEL_WIDTH) / 2);
    anchorRef.current = timeline.origin + el.scrollLeft;
  };
  useLayoutEffect(() => {
    const el = rmScrollRef.current;
    if (!el) return;
    if (anchorRef.current === null) {
      el.scrollLeft = Math.max(0, timeline.todayLeft - (el.clientWidth - LANE_LABEL_WIDTH) / 2);
      anchorRef.current = timeline.origin + el.scrollLeft;
    } else {
      el.scrollLeft = anchorRef.current - timeline.origin;
    }
    return attachDragPan(el);
  }, [projTab, isMobileCompact, timeline.origin, timeline.todayLeft]);

  const items = roadmap.filter((x) => rmLevel === 'ALL' || x.lv === '公司级');
  const dated = items
    .filter((x): x is RoadmapItem & { rel: string } => Boolean(x.rel && Number.isFinite(timeline.position(x.rel))))
    .sort((a, b) => a.rel.localeCompare(b.rel));
  const undated = items.filter((x) => !x.rel || !Number.isFinite(timeline.position(x.rel)));

  return (
    <section className="cs-sheet-panel">
      <div className="cs-tabs-bar">
        <TabList aria-label="研发项目视图" className="cs-tabs-line" ref={lineTabs.containerRef}>
          <button
            type="button"
            className="cs-tab-line"
            role="tab"
            aria-selected={projTab === 'roadmap'}
            id={`${tabsId}-roadmap`}
            aria-controls={`${tabsId}-panel`}
            data-ptab="roadmap"
            data-state={projTab === 'roadmap' ? 'active' : 'inactive'}
            onClick={() => onChangeProjTab('roadmap')}
          >
            发布路线图
          </button>
          <button
            type="button"
            className="cs-tab-line"
            role="tab"
            aria-selected={projTab === 'list'}
            id={`${tabsId}-list`}
            aria-controls={`${tabsId}-panel`}
            onMouseEnter={() => void ProjectsListPanel.preload().catch(() => {})}
            data-ptab="list"
            data-state={projTab === 'list' ? 'active' : 'inactive'}
            onClick={() => onChangeProjTab('list')}
          >
            项目清单
          </button>
          {lineTabs.rect.ready && (
            <i
              className="cs-tab-line-ink"
              aria-hidden="true"
              style={{
                transform: `translate3d(${lineTabs.rect.left}px, 0, 0) scaleX(${lineTabs.rect.width / 100})`,
              }}
            />
          )}
        </TabList>

        <div className="rd-project-tools">
          {projTab === 'roadmap' && (
            <div className="cs-tabs-pill" ref={rmPill.containerRef}>
              {rmPill.rect.ready && (
                <i
                  className="cs-tab-pill-thumb"
                  aria-hidden="true"
                  style={{
                    transform: `translate3d(${rmPill.rect.left}px, 0, 0) scaleX(${rmPill.rect.width / 100})`,
                  }}
                />
              )}
              <button
                type="button"
                className="cs-tab-pill"
                data-rmlv="ALL"
                data-state={rmLevel === 'ALL' ? 'active' : 'inactive'}
                onClick={() => onChangeRmLevel('ALL')}
              >
                全部 <span aria-label={`${roadmap.length} 款`}>{roadmap.length}</span>
              </button>
              <button
                type="button"
                className="cs-tab-pill"
                data-rmlv="公司级"
                data-state={rmLevel === '公司级' ? 'active' : 'inactive'}
                onClick={() => onChangeRmLevel('公司级')}
              >
                公司级重点
              </button>
            </div>
          )}
          {projTab === 'roadmap' && !isMobileCompact && (
            <button type="button" className="cs-btn cs-btn--secondary" onClick={goToToday}>回到今天</button>
          )}
          {onOpenCreateProject && (
            <button
              type="button"
              className="cs-btn cs-btn--primary"
              data-ipd-create-project="true"
              onClick={onOpenCreateProject}
            >
              + 新建原生项目
            </button>
          )}
        </div>
      </div>

      <div role="tabpanel" id={`${tabsId}-panel`} aria-labelledby={`${tabsId}-${projTab}`}>
        {projTab === 'roadmap' ? (
          isMobileCompact ? (
            <div className="rm-m-wrap cs-enter">
              {(() => {
                const up = dated.filter((x) => x.od === 0);
                const od = dated.filter((x) => x.od > 0).sort((a, b) => b.od - a.od);
                const renderCard = (x: RoadmapItem, kind: 'up' | 'od' | 'un') => (
                  <button
                    key={x.id}
                    type="button"
                    className={`rm-m-card ${kind === 'od' ? 'is-overdue' : ''}`}
                    data-rm-id={x.id}
                    onClick={() => onSelectRoadmapItem(x)}
                  >
                    <div>
                      <span className="rm-m-name" title={x.n}>
                        {x.lv === '公司级' && <span className="rm-star">★</span>}
                        {x.sn}
                      </span>
                      <span className="rm-m-sub" title={x.n}>
                        {x.ln} · {x.st}阶段{x.pvt ? ` · PVT ${x.pvt.slice(5)}` : ''}
                      </span>
                    </div>
                    <div className="rm-m-right">
                      {kind === 'un' ? (
                        <span className="rm-m-delta">未填发布日</span>
                      ) : kind === 'od' ? (
                        <>
                          <span className="rm-m-date">超 {x.od} 天</span>
                          <span className="rm-m-delta">原定 {x.rel?.slice(5)}</span>
                        </>
                      ) : (
                        <>
                          <span className="rm-m-date">{x.rel?.slice(5)}</span>
                          <span className="rm-m-delta">{x.left ?? 0} 天后拟发</span>
                        </>
                      )}
                    </div>
                  </button>
                );
                return (
                  <>
                    <div className="rm-m-gtitle">即将发布（{up.length} 款）</div>
                    {up.map((x) => renderCard(x, 'up'))}
                    <div className="rm-m-gtitle is-danger">已超期未发（{od.length} 款）</div>
                    {od.map((x) => renderCard(x, 'od'))}
                    {undated.length > 0 && (
                      <>
                        <div className="rm-m-gtitle">未排发布日期（{undated.length} 款）</div>
                        {undated.map((x) => renderCard(x, 'un'))}
                      </>
                    )}
                  </>
                );
              })()}
            </div>
          ) : (
            <div className="cs-enter">
              <div className="rm-scroll" id="rmScroll" ref={rmScrollRef} role="region" tabIndex={0}
                aria-label="发布路线图横向时间轴" onScroll={(event) => {
                anchorRef.current = timeline.origin + event.currentTarget.scrollLeft;
              }}>
                <div className="rm-canvas" style={{ width: LANE_LABEL_WIDTH + timeline.width + CARD_WIDTH + CARD_GAP, minWidth: '100%' }}>
                  <div className="rm-axis-row">
                    <div className="rm-axis-corner">产研线</div>
                    <div className="rm-axis-months" style={{ gridTemplateColumns: timeline.months.map((month) => `${month.width}px`).join(' ') }}>
                      {timeline.months.map((month) => (
                        <div key={month.label} className={`rm-month ${month.current ? 'is-now' : ''}`}>
                          {month.label}
                        </div>
                      ))}
                    </div>
                  </div>

                  {LINES.map((lineName, lIdx) => {
                    const lItems = dated.filter((x) => x.ln === lineName);
                    const { placed, rowCount } = placeRoadmapCards(lItems, (x) => timeline.position(x.rel), CARD_WIDTH, CARD_GAP);
                    const rows = Math.max(1, rowCount);
                    const laneH = Math.max(70, 20 + rows * 46 + (lIdx === 0 ? 14 : 0));
                    const topBase = lIdx === 0 ? 24 : 13;

                    return (
                      <div className="rm-lane" key={lineName}>
                        <div className="rm-lane-lbl">
                          <span className="rm-lane-name">{lineName}</span>
                        </div>
                        <div className="rm-track" style={{ height: laneH, background: 'none' }}>
                          {timeline.months.slice(1).map((month) => (
                            <span key={month.label} aria-hidden="true" style={{
                              position: 'absolute', insetBlock: 0, left: month.left - 1, borderLeft: '1px solid var(--cs-divider)',
                            }} />
                          ))}
                          <div className="rm-today-line" style={{ left: timeline.todayLeft }} />
                          {lIdx === 0 && (
                            <div className="rm-today-tag" style={{ left: timeline.todayLeft }}>
                              {todayLabel}
                            </div>
                          )}
                          {placed.map(({ item: x, left, row }) => {
                            const cls = ['rm-item', x.od > 0 ? 'is-overdue' : 'is-upcoming'];
                            if (selectedRmId === x.id) cls.push('is-selected');
                            const dateLbl = x.od > 0 ? `超 ${x.od} 天` : x.rel.slice(5);
                            const subTxt = `${x.st}阶段${x.pvt ? ` · PVT ${x.pvt.slice(5)}` : ''}`;
                            return (
                              <button
                                key={x.id}
                                type="button"
                                className={cls.join(' ')}
                                data-rm-id={x.id}
                                style={{
                                  left,
                                  width: CARD_WIDTH,
                                  boxSizing: 'border-box',
                                  top: `${topBase + row * 46}px`,
                                }}
                                title={`${x.n} · 计划发布 ${x.rel}`}
                                onClick={() => onSelectRoadmapItem(x)}
                              >
                                <div className="rm-item-main">
                                  <span className="rm-item-name" title={x.n}>
                                    {x.lv === '公司级' && <span className="rm-star">★</span>}
                                    {x.sn}
                                  </span>
                                  <span className="rm-item-sub" title={subTxt}>
                                    {subTxt}
                                  </span>
                                </div>
                                <span className="rm-item-date rm-item-tag">
                                  <i className="cs-dot" />
                                  {dateLbl}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {undated.length > 0 && (
                <div className="rm-unsched">
                  <span className="rm-unsched-title">未排发布日期（{undated.length} 款）</span>
                  <div className="rm-unsched-list">
                    {undated.map((x) => (
                      <button
                        key={x.id}
                        type="button"
                        className="rm-unsched-btn"
                        data-rm-id={x.id}
                        onClick={() => onSelectRoadmapItem(x)}
                      >
                        {x.lv === '公司级' && <span className="rm-star">★</span>}
                        {x.n}
                        <span>
                          {x.ln} · {x.st}阶段
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )
        ) : (
          <ProjectsListPanel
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
      </div>
    </section>
  );
}
