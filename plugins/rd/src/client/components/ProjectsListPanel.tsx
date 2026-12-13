import { useListPage } from '../ui/useListPage';
import { Badge, Button, Switch, WorkbenchDataTable, WorkbenchDataTableToolbar, type WorkbenchColumn } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import React, { useMemo, useState } from 'react';
import type { SavedViewFilters, SavedViewRecord } from '../../shared/power-ux/index.js';
import type { RdProject } from '../../shared/types.js';
import { useHorizontalGlide } from '../hooks/useGliding.js';
import { LINES, PDP_STAGES } from '../lib/ipd.js';
import { SavedViewsBar } from '../power-ux/index.js';

export interface ProjectsListPanelProps {
  createAction?: React.ReactNode;
  projects: RdProject[];
  projTab: 'roadmap' | 'list';
  ovLine: string;
  ovTpl: 'PDP' | 'ALL';
  ovStatus: 'open' | 'done';
  ovShowTest: boolean;
  onChangeOvTpl: (tpl: 'PDP' | 'ALL') => void;
  onChangeOvStatus: (st: 'open' | 'done') => void;
  onChangeOvLine: (line: string) => void;
  onChangeOvShowTest: (show: boolean) => void;
  onClickProjectRow: (project: RdProject) => void;
}

export function isPdpProjectTemplate(project: RdProject): boolean {
  return (
    project.tpl === '产品开发流程' ||
    project.tpl.includes('产品开发') ||
    /PDP/i.test(project.tpl)
  );
}

export function ProjectsListPanel({
  projects,
  createAction,
  projTab,
  ovLine,
  ovTpl,
  ovStatus,
  ovShowTest,
  onChangeOvTpl,
  onChangeOvStatus,
  onChangeOvLine,
  onChangeOvShowTest,
  onClickProjectRow,
}: ProjectsListPanelProps) {
  const [query, setQuery] = useState('');
  const search = query.trim().toLowerCase();
  const [activeSavedViewId, setActiveSavedViewId] = useState<number | null>(null);
  const ovTplPill = useHorizontalGlide(`${projTab}:${ovTpl}`, '.cs-tab-pill[data-state="active"]');
  const ovStPill = useHorizontalGlide(`${projTab}:${ovStatus}`, '.cs-tab-pill[data-state="active"]');

  const projectSavedFilters = useMemo<SavedViewFilters>(
    () => ({
      ...(query.trim() && { q: query.trim() }),
      templateName: ovTpl,
      status: ovStatus,
      lineName: ovLine,
      isTest: ovShowTest,
    }),
    [ovTpl, ovStatus, ovLine, ovShowTest, query],
  );

  const handleApplyProjectView = (view: SavedViewRecord | null) => {
    setActiveSavedViewId(view?.id ?? null);
    setQuery(typeof view?.filters.q === 'string' ? view.filters.q : '');
    if (!view) {
      onChangeOvTpl('PDP');
      onChangeOvStatus('open');
      onChangeOvLine('ALL');
      onChangeOvShowTest(false);
      return;
    }
    const f = view.filters ?? {};
    if (f.templateName === 'PDP' || f.templateName === 'ALL') onChangeOvTpl(f.templateName);
    if (f.status === 'open' || f.status === 'done') onChangeOvStatus(f.status);
    if (typeof f.lineName === 'string' && f.lineName) onChangeOvLine(f.lineName);
    if (typeof f.isTest === 'boolean') onChangeOvShowTest(f.isTest);
  };

  const { ordered, groups } = useMemo(() => {
    const filteredList = projects.filter((p) => {
      if (search && ![p.id, p.n, p.ln].some(value => value?.toLowerCase().includes(search))) return false;
      if (!ovShowTest && p.tst) return false;
      if (ovStatus === 'open' && p.fin) return false;
      if (ovStatus === 'done' && !p.fin) return false;
      if (ovTpl === 'PDP' && !isPdpProjectTemplate(p)) return false;
      if (ovLine !== 'ALL' && p.ln !== ovLine) return false;
      return true;
    });

    const groups = new Map<string, RdProject[]>();
    for (const p of filteredList) {
      const key = p.ln || '未分线';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(p);
    }
    const orderedGroups = [
      ...LINES.filter((l) => groups.has(l)),
      ...Array.from(groups.keys()).filter((l) => !(LINES as readonly string[]).includes(l)),
    ];

    const ordered = orderedGroups.flatMap(line =>
      groups.get(line)!.sort((a, b) => b.hasWf - a.hasWf || b.rt - a.rt));
    return { ordered, groups };
  }, [projects, search, ovShowTest, ovStatus, ovTpl, ovLine]);

  // Keep TanStack cell components mounted when the filter pills remeasure.
  const columns = useMemo<WorkbenchColumn<RdProject>[]>(() => [
    { key: 'n', header: '项目名称', cell: p => <>
      <div className="rd-project-tools">
        <Button variant="ghost" className="rd-project-name" data-open-proj={p.id}
          onClick={() => onClickProjectRow(p)}>
          {p.lv === '公司级' && <span className="rm-star" aria-hidden="true">★</span>}
          {p.n}
        </Button>
        <Badge variant="outline" data-project-source={p.source === 'native' ? 'native' : 'external'}>
          {p.source === 'native' ? '原生 IPD' : '外部同步(只读)'}
        </Badge>
      </div>
      {ovTpl === 'ALL' && <small>{p.tpl}</small>}
    </> },
    { key: 'ln', header: '产研线', cell: p => {
      const line = p.ln || '未分线';
      return <span className="rd-nowrap">{line}（{groups.get(line)?.length} 个）</span>;
    } },
    { key: 'st', header: '当前阶段', cell: p => <span className="rd-nowrap">{p.st}阶段</span> },
    { key: 'tpl', header: 'IPD 六阶段', cell: p => {
      if (!isPdpProjectTemplate(p)) return <span className="cs-muted">{p.tpl}</span>;
      const stage = (PDP_STAGES as readonly string[]).indexOf(p.st);
      return <span className="cs-mini-steps">{PDP_STAGES.map((name, i) =>
        <i key={name} className={`cs-mini-step ${p.fin || i < stage ? 'is-done' : i === stage ? 'is-cur' : ''}`} />
      )}</span>;
    } },
    { key: 'rel', header: '计划发布日', cell: p => !p.rel ? <span className="cs-muted">未填</span>
      : p.od > 0 ? <span className="cs-badge cs-badge--danger">
        <i className="cs-dot" />超 {p.od} 天（{p.rel.slice(5)}）
      </span> : <span className="rd-nowrap">{p.rel}</span> },
    { key: 'rt', header: '完成率', cell: p => `${p.rt}%` },
    { key: 'ws', header: '过程诊断', cell: p => {
      if (p.ws) return p.ws.delay > 0
        ? <span className="cs-badge cs-badge--danger"><i className="cs-dot" />延 {p.ws.delay} · 缺交付件 {p.ws.req_t - p.ws.req_f}</span>
        : <span className="cs-badge cs-badge--success"><i className="cs-dot" />正常</span>;
      return p.st === '立项' && p.rt >= 70
        ? <span className="cs-badge cs-badge--warning"><i className="cs-dot" />阶段与进度偏差</span>
        : <span className="cs-muted">—</span>;
    } },
  ], [groups, ovTpl, onClickProjectRow]);

  const { rows, pagination } = useListPage(ordered, '项目清单分页', JSON.stringify(projectSavedFilters));

  return (
    <div className="rd-project-list cs-enter" onClick={event => {
      const target = event.target as Element;
      if (!target.closest('button')) target.closest('tr')?.querySelector<HTMLButtonElement>('[data-open-proj]')?.click();
    }}>
      <WorkbenchDataTableToolbar
        search={{
          'aria-label': '搜索研发项目', placeholder: '搜索项目名称、编号或产研线…', value: query,
          onChange: event => setQuery(event.target.value),
        }}
        filters={<>
          <div className="rd-project-tools">
            <div className="cs-tabs-pill" ref={ovTplPill.containerRef}>
              {ovTplPill.rect.ready && (
                <i
                  className="cs-tab-pill-thumb"
                  aria-hidden="true"
                  style={{
                    transform: `translate3d(${ovTplPill.rect.left}px, 0, 0) scaleX(${ovTplPill.rect.width / 100})`,
                  }}
                />
              )}
              <button
                type="button"
                className="cs-tab-pill"
                data-ovtpl="PDP"
                data-state={ovTpl === 'PDP' ? 'active' : 'inactive'}
                onClick={() => onChangeOvTpl('PDP')}
              >
                产品开发流程
              </button>
              <button
                type="button"
                className="cs-tab-pill"
                data-ovtpl="ALL"
                data-state={ovTpl === 'ALL' ? 'active' : 'inactive'}
                onClick={() => onChangeOvTpl('ALL')}
              >
                全部 8 类
              </button>
            </div>

            <div className="cs-tabs-pill" ref={ovStPill.containerRef}>
              {ovStPill.rect.ready && (
                <i
                  className="cs-tab-pill-thumb"
                  aria-hidden="true"
                  style={{
                    transform: `translate3d(${ovStPill.rect.left}px, 0, 0) scaleX(${ovStPill.rect.width / 100})`,
                  }}
                />
              )}
              <button
                type="button"
                className="cs-tab-pill"
                data-ovst="open"
                data-state={ovStatus === 'open' ? 'active' : 'inactive'}
                onClick={() => onChangeOvStatus('open')}
              >
                在研中
              </button>
              <button
                type="button"
                className="cs-tab-pill"
                data-ovst="done"
                data-state={ovStatus === 'done' ? 'active' : 'inactive'}
                onClick={() => onChangeOvStatus('done')}
              >
                已完结
              </button>
            </div>

            <RdSelect
              className="cs-select"
              id="ovLineSel"
              aria-label="按产研线筛选"
              value={ovLine}
              onValueChange={(nextValue) => onChangeOvLine(nextValue)}
              options={[
                { value: 'ALL', label: '全部产研线' },
                ...LINES.map((l) => ({ value: l, label: l })),
              ]}
            />
          </div>

          <label className="cs-switch-wrap">
            <Switch
              id="chkShowTest"
              checked={ovShowTest}
              onCheckedChange={onChangeOvShowTest}
            />
            <span>显示测试项目</span>
          </label>
        </>}
        actions={<>
          <div data-projects-saved-views="true">
            <SavedViewsBar
              scope="projects"
              currentFilters={projectSavedFilters}
              activeViewId={activeSavedViewId}
              onApplyView={handleApplyProjectView}
            />
          </div>
          {createAction}
        </>}
        summary={`共 ${ordered.length} 个项目 · ${groups.size} 条产研线`}
        pagination={pagination}
      />
      <WorkbenchDataTable<RdProject>
        label="项目清单" rows={rows} rowKey={p => p.id} pagination={null}
        empty="当前筛选条件下暂无项目"
        columns={columns}
      />
    </div>
  );
}
