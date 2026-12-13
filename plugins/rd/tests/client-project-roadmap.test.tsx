// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SCOPED_WORKBENCH_CSS } from '../src/client/styles/base.theme';
import { SCOPED_PLUGIN_OVERRIDES_CSS } from '../src/client/styles/overrides.theme';
import { ProjectsView } from '../src/client/components/ProjectsView';
import { createRoadmapTimeline, LINES, placeRoadmapCards } from '../src/client/lib/ipd';
import type { RdProject, RoadmapItem } from '../src/shared/types';

const project: RdProject = {
  id: 'QA-PROJECT-1', n: '发布核验项目', tpl: '产品开发流程',
  st: '开发', fin: 0, ln: LINES[0]!, lv: '公司级', rt: 15,
  up: '2031-02-10', tst: 0, hasWf: 0, ws: null, rel: '2031-03-01', od: 0, source: 'native',
};
const card: RoadmapItem = {
  id: project.id, n: project.n, sn: project.n, ln: project.ln, lv: project.lv, st: project.st,
  rel: project.rel, rt: 15, doing: [], pvt: null, dvt: null, dlv: null, od: 0, left: 15, hasWf: 0,
};

function viewProps() {
  return {
    roadmap: [card],
    projects: [project],
    projTab: 'roadmap' as 'roadmap' | 'list',
    rmLevel: 'ALL' as 'ALL' | '公司级',
    ovLine: 'ALL',
    ovTpl: 'PDP' as const,
    ovStatus: 'open' as const,
    ovShowTest: false,
    isMobileCompact: false,
    selectedRmId: null,
    onChangeProjTab: vi.fn(),
    onChangeRmLevel: vi.fn(),
    onSelectRoadmapItem: vi.fn(),
    onChangeOvTpl: vi.fn(),
    onChangeOvStatus: vi.fn(),
    onChangeOvLine: vi.fn(),
    onChangeOvShowTest: vi.fn(),
    onClickProjectRow: vi.fn(),
  };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('project roadmap and list', () => {
  it('uses one standard pill tablist outside the project card with no line indicator', () => {
    const props = viewProps();
    const { container } = render(<ProjectsView {...props} />);
    const tabs = screen.getByRole('tablist', { name: '研发项目视图' });
    expect(tabs.matches('.sw-tabs[data-slot="tabs-list"][data-variant="pill"]')).toBe(true);
    expect(tabs.closest('.cs-sheet-panel')).toBeNull();
    expect(container.querySelector('.cs-tab-line-ink, .cs-tab-line, .cs-tabs-line')).toBeNull();
    expect(SCOPED_WORKBENCH_CSS + SCOPED_PLUGIN_OVERRIDES_CSS).not.toMatch(/cs-tabs?-line/);
    const triggers = screen.getAllByRole('tab');
    expect(triggers.map(tab => tab.textContent)).toEqual(['发布路线图', '项目清单']);
    const panel = screen.getByRole('tabpanel', { name: '发布路线图' });
    expect(panel.contains(container.querySelector('#rmScroll'))).toBe(true);
    for (const trigger of triggers) {
      expect(trigger.dataset.slot).toBe('tabs-trigger');
      expect(trigger.getAttribute('aria-controls')).toBe(panel.id);
    }
    fireEvent.keyDown(triggers[1], { key: 'Enter' });
    expect(props.onChangeProjTab).toHaveBeenCalledExactlyOnceWith('list');
  });

  it('aligns unequal months and distant cards to the same date scale and packs by the rendered width', () => {
    const timeline = createRoadmapTimeline('2032-02-29', ['2030-12-30', '2033-01-01']);
    expect(timeline.months.find((month) => month.current)).toMatchObject({ label: '2032/02', width: 116 });
    expect(timeline.months.find((month) => month.label === '2033/01')?.left).toBe(timeline.position('2033-01-01'));
    expect(timeline.todayLeft).toBe(timeline.position('2032-02-29'));
    expect(timeline.position('2030-12-30')).toBeGreaterThan(0);
    const dates = ['2032-02-01', '2032-02-02', '2032-04-01'];
    expect(placeRoadmapCards(dates, timeline.position, 216, 10).placed.map(({ row }) => row)).toEqual([0, 1, 0]);
  });

  it('centers today once, preserves the date anchor across filters and refresh, and returns with a button', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2031, 1, 17, 12));
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900);
    const props = viewProps();
    const { container, rerender } = render(<ProjectsView {...props} />);
    const scroll = container.querySelector<HTMLElement>('#rmScroll')!;
    const initial = scroll.scrollLeft;
    expect(initial).toBeGreaterThan(0);
    expect(container.querySelector('.rm-month.is-now')?.textContent.trim()).toBe('2031/02');
    scroll.scrollLeft = 215;
    fireEvent.scroll(scroll);
    rerender(<ProjectsView {...props} rmLevel="公司级" />);
    expect(scroll.scrollLeft).toBe(215);
    const older = { ...card, id: 'QA-OLDER', rel: '2030-01-03' };
    rerender(<ProjectsView {...props} roadmap={[card, older]} />);
    expect(scroll.scrollLeft).toBeGreaterThan(215);
    const button = screen.getByRole('button', { name: '回到今天' });
    button.focus();
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    const extended = createRoadmapTimeline('2031-02-17', [card.rel!, older.rel]);
    expect(scroll.scrollLeft).toBe(extended.todayLeft - (900 - 108) / 2);
  });

  it('searches across project pages and keeps create in the single toolbar', async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(new Response(JSON.stringify({ data: { items: [] } })));
    const projects = Array.from({ length: 21 }, (_, index) => ({
      ...project, id: `QA-${index}`, n: `项目 ${index}`,
    }));
    const create = vi.fn();
    const { container } = render(
      <ProjectsView {...viewProps()} projects={projects} projTab="list" onOpenCreateProject={create} />,
    );
    const search = await screen.findByRole('searchbox', { name: '搜索研发项目' });
    const toolbar = search.closest('[data-slot="table-toolbar"]')!;
    expect(container.querySelectorAll('[data-slot="table-toolbar"]')).toHaveLength(1);
    expect(toolbar.querySelector('[data-slot="table-toolbar-footer"]')?.textContent).toContain('21 个项目');
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    expect(screen.getByRole('button', { name: '项目 20' })).toBeTruthy();
    fireEvent.change(search, { target: { value: 'qa-0' } });
    expect(screen.getByRole('button', { name: '项目 0' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '项目 20' })).toBeNull();
    fireEvent.click(toolbar.querySelector('.sw-table-actions [data-ipd-create-project]')!);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('opens projects via the focusable project name and the existing row target exactly once per activation', async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(new Response(JSON.stringify({ data: { items: [] } })));
    const props = viewProps();
    render(<ProjectsView {...props} projTab="list" />);
    const name = await screen.findByRole('button', { name: project.n });
    name.focus();
    expect(document.activeElement).toBe(name);
    fireEvent.click(name);
    expect(props.onClickProjectRow.mock.calls).toEqual([[project]]);
    fireEvent.click(name.closest('tr')!);
    expect(props.onClickProjectRow.mock.calls).toEqual([[project], [project]]);
  });
});

it('switches between packed release nodes and five stages while retaining the original drawer target', () => {
  const props = viewProps();
  const release = { ...card, ln: '新产研线', start: '2030-12-09', owner: '示例负责人', od: 3 };
  const pending = { ...card, id: 'pending', n: '计划项目', st: '计划', rel: null };
  const { container } = render(<ProjectsView {...props} roadmap={[release, pending]} today="2031-02-17" />);
  expect(container.querySelectorAll('.rm-lane')).toHaveLength(1);
  expect(container.querySelector('.rm-event')?.getAttribute('title')).toContain('2030-12-09 至 2031-03-01 · 开发阶段 · 负责人 示例负责人');
  fireEvent.click(screen.getByRole('button', { name: '季视图' }));
  expect(container.querySelector('.rm-month.is-now')?.textContent).toBe('2031 Q1');
  fireEvent.click(screen.getByRole('button', { name: '月视图' }));
  expect(container.querySelector('.rm-month.is-now')?.textContent).toBe('2031/02');
  fireEvent.click(container.querySelector('.rm-event')!);
  expect(props.onSelectRoadmapItem).toHaveBeenCalledWith(release);
  fireEvent.click(screen.getByRole('button', { name: '阶段看板' }));
  expect(container.querySelectorAll('.rm-board section')).toHaveLength(5);
  expect(screen.getByText('延期 3 天')).toBeTruthy();
  expect(screen.getByText('负责人 示例负责人')).toBeTruthy();
  expect(container.querySelector('[aria-label="计划"]')?.textContent).toContain(pending.n);
  fireEvent.click(screen.getByRole('button', { name: '时间轴甘特' }));
  expect(container.querySelectorAll('.rm-event')).toHaveLength(1);
});

it('opens the board for an unscheduled filter and collapses the scheduling list without empty lanes', () => {
  const props = viewProps();
  const pending = { ...card, rel: null };
  const { container } = render(<ProjectsView {...props} rmLevel="公司级"
    roadmap={[pending, { ...card, id: 'other', lv: '产品线级' }]} />);
  expect(screen.getByRole('status').textContent).toContain('均未排期');
  expect(container.querySelectorAll('.rm-card')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: '时间轴甘特' }));
  expect(container.querySelector('.rm-lane,.rm-scroll,.rm-row')).toBeNull();
  const toggle = screen.getByRole('button', { name: /待排期项目（1 款）/ });
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(container.querySelector('.rm-row')!);
  expect(props.onSelectRoadmapItem).toHaveBeenCalledExactlyOnceWith(pending);
  fireEvent.click(toggle);
  expect(container.querySelector('.rm-row')).toBeNull();
});
