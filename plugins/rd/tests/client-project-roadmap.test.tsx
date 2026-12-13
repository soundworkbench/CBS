// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
