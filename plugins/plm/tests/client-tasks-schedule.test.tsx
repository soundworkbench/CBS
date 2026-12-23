// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IpdTaskListResponse, IpdTaskRecord } from '../src/shared/ipd-ops/index';
import {
  buildProjectScheduleModel,
  TasksWbsView,
} from '../src/client/ipd-ops/TasksWbsView';

function makeTask(overrides: Partial<IpdTaskRecord>): IpdTaskRecord {
  return {
    id: 1,
    taskCode: 'TSK-1',
    parentTaskId: null,
    projectId: 'PRJ-ALPHA-1',
    phase: '开发',
    title: '原理图评审与定版',
    taskType: 'dev',
    priority: 'P1',
    status: 'in_progress',
    ownerRole: '硬件工程师',
    assigneeName: '研发成员 A',
    plannedStart: '2031-03-01',
    plannedEnd: '2031-03-15',
    actualEnd: null,
    estimatedHours: 40,
    loggedHours: 20,
    lockVersion: 1,
    createdAt: '2031-02-20T00:00:00.000Z',
    updatedAt: '2031-03-05T00:00:00.000Z',
    ...overrides,
  };
}

const sampleTasks: IpdTaskRecord[] = [
  makeTask({
    id: 1,
    taskCode: 'TSK-101',
    phase: '概念',
    title: '市场规格与立项评审',
    status: 'done',
    plannedStart: '2031-02-01',
    plannedEnd: '2031-02-15',
    estimatedHours: 16,
    loggedHours: 16,
  }),
  makeTask({
    id: 2,
    taskCode: 'TSK-102',
    phase: '开发',
    title: '声学腔体结构设计与打样',
    status: 'in_progress',
    plannedStart: '2031-02-16',
    plannedEnd: '2031-03-20',
    estimatedHours: 40,
    loggedHours: 30,
  }),
  makeTask({
    id: 3,
    taskCode: 'TSK-103',
    phase: '验证',
    title: 'DVT 环境可靠性摸底（未排期）',
    status: 'todo',
    plannedStart: null,
    plannedEnd: null,
    estimatedHours: null,
    loggedHours: null,
  }),
  makeTask({
    id: 4,
    taskCode: 'TSK-104',
    phase: '开发',
    title: '核心板电源纹波整改',
    status: 'blocked',
    plannedStart: '2031-03-10',
    plannedEnd: '2031-03-25',
    estimatedHours: null,
    loggedHours: null,
  }),
];

const initialTaskData: IpdTaskListResponse = {
  total: sampleTasks.length,
  summary: {
    total: sampleTasks.length,
    todo: 1,
    inProgress: 1,
    blocked: 1,
    done: 1,
    cancelled: 0,
  },
  flat: sampleTasks,
  tree: sampleTasks.map((t) => ({ ...t, depth: 0, children: [], rollupHint: null })),
};

beforeEach(() => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('TasksWbsView embedded 项目排期 timeline view', () => {
  it('groups tasks in canonical IPD phase order, computes real progress without mocking, and keeps null dates as 待排期', () => {
    const model = buildProjectScheduleModel(sampleTasks);

    expect(model.groups.map((g) => g.phase)).toEqual(['概念', '开发', '验证']);
    expect(model.totalCount).toBe(4);
    expect(model.scheduledCount).toBe(3);
    expect(model.unscheduledCount).toBe(1);
    expect(model.doneCount).toBe(1);
    expect(model.ticks).toHaveLength(5);
    expect(model.ticks[0]?.label).toBe('2031-02-01');
    expect(model.ticks[4]?.label).toBe('2031-03-25');

    const conceptBar = model.groups[0]!.tasks[0]!;
    expect(conceptBar.progressPct).toBe(100);
    expect(conceptBar.leftPct).toBe(0);

    const devScheduled = model.groups[1]!.tasks.find((b) => b.task.taskCode === 'TSK-102')!;
    expect(devScheduled.progressPct).toBe(75); // 30 / 40 real hours
    expect(devScheduled.dateLabel).toBe('2031-02-16 ~ 2031-03-20');

    const devBlockedNoEstimate = model.groups[1]!.tasks.find((b) => b.task.taskCode === 'TSK-104')!;
    expect(devBlockedNoEstimate.progressPct).toBeNull(); // ZERO fabricated progress

    const verifyUnscheduled = model.groups[2]!.tasks[0]!;
    expect(verifyUnscheduled.scheduled).toBe(false);
    expect(verifyUnscheduled.leftPct).toBeNull();
    expect(verifyUnscheduled.widthPct).toBeNull();
    expect(verifyUnscheduled.dateLabel).toBe('待排期');
  });

  it('handles all-unscheduled datasets cleanly without fabricating timeline dates', () => {
    const allNull = [
      makeTask({ id: 10, taskCode: 'TSK-NULL-1', phase: '试产', plannedStart: null, plannedEnd: null }),
    ];
    const model = buildProjectScheduleModel(allNull);
    expect(model.minDateMs).toBeNull();
    expect(model.maxDateMs).toBeNull();
    expect(model.ticks).toHaveLength(0);
    expect(model.unscheduledCount).toBe(1);
    expect(model.groups[0]!.tasks[0]!.dateLabel).toBe('待排期');
  });

  it('toggles between 列表 and 项目排期, renders phase bars & 待排期 pills, supports filtering, phase collapse and drawer edit', () => {
    const { container } = render(
      <div className="sw-workbench-root sw-rd-root">
        <TasksWbsView
          projectId="PRJ-ALPHA-1"
          projectOptions={[{ projectId: 'PRJ-ALPHA-1', projectName: '示例声学项目 A' }]}
          initialData={initialTaskData}
        />
      </div>,
    );

    // Default list mode renders table, not schedule view
    expect(container.querySelector('[data-tasks-view-toggle="true"]')).toBeTruthy();
    expect(container.querySelector('[data-tasks-schedule-view="true"]')).toBeNull();

    // Switch to 项目排期
    fireEvent.click(screen.getByRole('tab', { name: '项目排期' }));
    expect(container.querySelector('[data-tasks-schedule-view="true"]')).toBeTruthy();
    expect(container.querySelector('[data-schedule-range="true"]')?.textContent).toContain('2031-02-01 ~ 2031-03-25');

    // Verify phase groups & real bars + unscheduled pill
    expect(container.querySelector('[data-schedule-phase="概念"]')).toBeTruthy();
    expect(container.querySelector('[data-schedule-phase="开发"]')).toBeTruthy();
    expect(container.querySelector('[data-schedule-phase="验证"]')).toBeTruthy();

    const bar102 = container.querySelector<HTMLButtonElement>('[data-schedule-bar="TSK-102"]')!;
    expect(bar102).toBeTruthy();
    expect(bar102.querySelector('[data-schedule-progress="75"]')).toBeTruthy();

    const unscheduled103 = container.querySelector<HTMLButtonElement>('[data-schedule-unscheduled="TSK-103"]')!;
    expect(unscheduled103).toBeTruthy();
    expect(unscheduled103.textContent).toContain('待排期');

    // Collapse 开发 phase group -> hides TSK-102 and TSK-104 bars
    const devToggle = container.querySelector<HTMLButtonElement>('[data-schedule-phase-toggle="开发"]')!;
    fireEvent.click(devToggle);
    expect(devToggle.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('[data-schedule-bar="TSK-102"]')).toBeNull();
    fireEvent.click(devToggle);
    expect(devToggle.getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelector('[data-schedule-bar="TSK-102"]')).toBeTruthy();

    // Search filter narrows timeline rows
    const search = screen.getByRole('searchbox', { name: '搜索任务' });
    fireEvent.change(search, { target: { value: '纹波' } });
    expect(container.querySelector('[data-schedule-bar="TSK-104"]')).toBeTruthy();
    expect(container.querySelector('[data-schedule-bar="TSK-102"]')).toBeNull();
    fireEvent.change(search, { target: { value: '' } });

    // Clicking a scheduled bar in write mode opens TaskEditDrawer
    fireEvent.click(container.querySelector('[data-schedule-bar="TSK-102"]')!);
    const taskDrawer = document.querySelector('[data-ipd-ops-drawer="task"]');
    expect(taskDrawer).toBeTruthy();
    expect(taskDrawer?.textContent).toContain('编辑任务 TSK-102');
  });

  it('keeps schedule bars read-only when readOnly is true', () => {
    const { container } = render(
      <div className="sw-workbench-root sw-rd-root">
        <TasksWbsView
          readOnly
          projectId="PRJ-LEGACY-2"
          initialViewMode="schedule"
          initialData={initialTaskData}
        />
      </div>,
    );

    expect(container.querySelector('[data-tasks-schedule-view="true"]')).toBeTruthy();
    fireEvent.click(container.querySelector('[data-schedule-bar="TSK-102"]')!);
    expect(document.querySelector('[data-ipd-ops-drawer="task"]')).toBeNull();
  });
});
