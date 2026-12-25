// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectsWeeklyView } from '../src/client/components/ProjectsView';
import {
  WEEKLY_COL_WIDTHS_KEY,
  WEEKLY_MIN_COL_WIDTHS,
  WEEKLY_ROW_HEIGHT_KEY,
} from '../src/client/components/WeeklyBoardTable';
import { TasksWbsView, UnifiedIssuesView } from '../src/client/ipd-ops/index';
import { RisksView } from '../src/client/ipd-ops/RisksView';
import { cleanOwnerDisplayName, groupItemsByOwner } from '../src/client/ui/listGrouping';
import type {
  IpdIssueListResponse,
  IpdIssueRecord,
  IpdRiskListResponse,
  IpdRiskRecord,
  IpdTaskListResponse,
  IpdTaskRecord,
} from '../src/shared/ipd-ops/index';
import type { RdProject } from '../src/shared/types';
import { chooseOption } from './rd-select';

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

const PROJECT_OPTIONS = [
  { projectId: 'PRJ-A1', projectName: 'Alpha 一代', productLine: '声学产品线' },
  { projectId: 'PRJ-B2', projectName: 'Beta 二代', productLine: '视觉产品线' },
];

function makeTaskData(): IpdTaskListResponse {
  const t1: IpdTaskRecord = {
    id: 101,
    taskCode: 'TSK-101',
    parentTaskId: null,
    projectId: 'PRJ-A1',
    phase: '开发',
    title: '声学腔体仿真',
    taskType: 'dev',
    priority: 'P1',
    status: 'in_progress',
    ownerRole: '结构工程师',
    assigneeName: '张工',
    plannedStart: '2026-12-01',
    plannedEnd: '2026-12-20',
    actualEnd: null,
    lockVersion: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-10T00:00:00.000Z',
  };
  const t2: IpdTaskRecord = {
    id: 102,
    taskCode: 'TSK-102',
    parentTaskId: null,
    projectId: 'PRJ-B2',
    phase: '测试',
    title: '镜头标定验证',
    taskType: 'test_submit',
    priority: 'P0',
    status: 'todo',
    ownerRole: '测试工程师',
    assigneeName: '李工',
    plannedStart: '2026-12-03',
    plannedEnd: '2026-12-22',
    actualEnd: null,
    lockVersion: 1,
    createdAt: '2026-12-03T00:00:00.000Z',
    updatedAt: '2026-12-10T00:00:00.000Z',
  };
  return {
    total: 2,
    summary: { total: 2, todo: 1, inProgress: 1, blocked: 0, done: 0, cancelled: 0 },
    flat: [t1, t2],
    tree: [
      { ...t1, depth: 0, children: [], rollupHint: null },
      { ...t2, depth: 0, children: [], rollupHint: null },
    ],
  };
}

function makeRiskData(): IpdRiskListResponse {
  const r1: IpdRiskRecord = {
    id: 201,
    riskCode: 'RSK-201',
    projectId: 'PRJ-A1',
    title: '关键芯片交期波动',
    description: '供应链交期延长两周',
    riskLevel: 'high',
    mitigationPlan: '切换二供方案',
    ownerName: '张工',
    dueDate: '2026-12-25',
    status: 'mitigating',
    sourceSystem: 'native',
    externalWorkItemId: null,
    externalItemType: null,
    lockVersion: 1,
    syncedAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-10T00:00:00.000Z',
  };
  const r2: IpdRiskRecord = {
    id: 202,
    riskCode: 'RSK-202',
    projectId: 'PRJ-B2',
    title: '光学模组良率偏低',
    description: '试产良率未达标',
    riskLevel: 'medium',
    mitigationPlan: '优化装配夹具',
    ownerName: '李工',
    dueDate: '2026-12-28',
    status: 'monitoring',
    sourceSystem: 'meegle',
    externalWorkItemId: 'ext-202',
    externalItemType: 'risk',
    lockVersion: 2,
    syncedAt: '2026-12-10T00:00:00.000Z',
    createdAt: '2026-12-02T00:00:00.000Z',
    updatedAt: '2026-12-10T00:00:00.000Z',
  };
  return {
    total: 2,
    openCount: 2,
    highRiskCount: 1,
    facets: {
      byLevel: { high: 1, medium: 1, low: 0 },
      byStatus: { monitoring: 1, mitigating: 1, triggered: 0, closed: 0 },
      bySourceSystem: { native: 1, meegle: 1 },
    },
    items: [r1, r2],
  };
}

function makeIssueData(): IpdIssueListResponse {
  const i1: IpdIssueRecord = {
    id: 301,
    issueCode: 'ISS-301',
    projectId: 'PRJ-A1',
    productLine: '声学产品线',
    sourceType: 'hardware_dvt',
    severity: 'S1',
    status: 'open',
    productCode: 'PRD-A1',
    title: '低频底噪偏高',
    reproSteps: '静音环境录音复现',
    rootCause: '接地回路干扰',
    ownerName: '张工',
    linkedEcrNo: null,
    lockVersion: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-10T00:00:00.000Z',
  };
  const i2: IpdIssueRecord = {
    id: 302,
    issueCode: 'ISS-302',
    projectId: 'PRJ-B2',
    productLine: '视觉产品线',
    sourceType: 'software_bug',
    severity: 'S2',
    status: 'fixing',
    productCode: 'PRD-B2',
    title: '弱光对焦漂移',
    reproSteps: '暗室自动对焦',
    rootCause: '固件参数待调优',
    ownerName: '李工',
    linkedEcrNo: null,
    lockVersion: 1,
    createdAt: '2026-12-02T00:00:00.000Z',
    updatedAt: '2026-12-10T00:00:00.000Z',
  };
  return {
    total: 2,
    openCount: 2,
    criticalOpenCount: 1,
    countsBySource: { hardware_dvt: 1, software_bug: 1, customer_complaint: 0, risk: 0 },
    countsBySeverity: { S0: 0, S1: 1, S2: 1, S3: 0 },
    items: [i1, i2],
  };
}

const WEEKLY_PROJECTS: RdProject[] = [
  {
    id: 'PRJ-A1',
    n: 'Alpha 一代',
    tpl: '产品开发流程',
    st: '开发',
    fin: 0,
    ln: '声学产品线',
    lv: '公司级',
    rt: 30,
    up: '2026-12-18',
    tst: 0,
    hasWf: 0,
    ws: null,
    rel: null,
    od: 0,
    source: 'meegle',
    lpdtRoleCode: '张工',
    weekly: {
      completed: '第一行完成情况\n第二行补充说明',
      nextPlan: '下周联调',
      risks: '无阻塞',
      required: true,
    },
    lockVersion: 2,
  },
  {
    id: 'PRJ-B2',
    n: 'Beta 二代',
    tpl: '产品开发流程',
    st: '验证',
    fin: 0,
    ln: '视觉产品线',
    lv: '公司级',
    rt: 60,
    up: '2026-12-18',
    tst: 0,
    hasWf: 0,
    ws: null,
    rel: null,
    od: 0,
    source: 'meegle',
    lpdtRoleCode: '李工',
    weekly: {
      completed: '完成光学标定',
      nextPlan: '准备试产评审',
      risks: '物料待齐套',
      required: false,
    },
    lockVersion: 2,
  },
];

describe('研发任务 / 项目风险 / 问题缺陷列表分组', () => {
  it('研发任务支持按产品线、项目、负责人分组并折叠展开，保留抽屉交互', async () => {
    render(
      <TasksWbsView
        initialData={makeTaskData()}
        projectOptions={PROJECT_OPTIONS}
        userRoles={['rd_manager']}
      />,
    );
    const groupSelect = screen.getByRole('combobox', { name: '分组' });

    await chooseOption(groupSelect, 'productLine');
    expect(document.querySelector('[data-list-group-header="声学产品线"]')).toBeTruthy();
    expect(document.querySelector('[data-list-group-header="视觉产品线"]')).toBeTruthy();

    fireEvent.click(document.querySelector('[data-group-toggle="声学产品线"]')!);
    expect(screen.queryByText('声学腔体仿真')).toBeNull();
    expect(screen.getByText('镜头标定验证')).toBeTruthy();

    fireEvent.click(document.querySelector('[data-group-toggle="声学产品线"]')!);
    expect(screen.getByText('声学腔体仿真')).toBeTruthy();

    await chooseOption(groupSelect, 'project');
    expect(document.querySelector('[data-list-group-header="Alpha 一代"]')).toBeTruthy();
    expect(document.querySelector('[data-list-group-header="Beta 二代"]')).toBeTruthy();

    await chooseOption(groupSelect, 'owner');
    expect(document.querySelector('[data-list-group-header="张工"]')).toBeTruthy();
    expect(document.querySelector('[data-list-group-header="李工"]')).toBeTruthy();

    fireEvent.click(screen.getByText('声学腔体仿真'));
    expect(screen.getAllByText(/TSK-101/).length).toBeGreaterThan(0);
  });

  it('项目风险支持按产品线、项目、负责人分组并折叠展开，保留抽屉交互', async () => {
    render(
      <RisksView
        initialData={makeRiskData()}
        projectOptions={PROJECT_OPTIONS}
      />,
    );
    const groupSelect = screen.getByRole('combobox', { name: '分组' });

    await chooseOption(groupSelect, 'productLine');
    expect(document.querySelector('[data-list-group-header="声学产品线"]')).toBeTruthy();
    expect(document.querySelector('[data-list-group-header="视觉产品线"]')).toBeTruthy();

    fireEvent.click(document.querySelector('[data-group-toggle="视觉产品线"]')!);
    expect(screen.queryByText('光学模组良率偏低')).toBeNull();
    expect(screen.getByText('关键芯片交期波动')).toBeTruthy();

    await chooseOption(groupSelect, 'project');
    expect(document.querySelector('[data-list-group-header="Alpha 一代"]')).toBeTruthy();
    expect(document.querySelector('[data-list-group-header="Beta 二代"]')).toBeTruthy();

    await chooseOption(groupSelect, 'owner');
    expect(document.querySelector('[data-list-group-header="张工"]')).toBeTruthy();
    expect(document.querySelector('[data-list-group-header="李工"]')).toBeTruthy();

    fireEvent.click(screen.getByText('关键芯片交期波动'));
    expect(screen.getAllByText('RSK-201 · 风险详情').length).toBeGreaterThan(0);
  });

  it('问题缺陷支持按产品线、项目、负责人分组并折叠展开，保留抽屉交互', async () => {
    render(
      <UnifiedIssuesView
        initialData={makeIssueData()}
        projectOptions={PROJECT_OPTIONS}
      />,
    );
    const groupSelect = screen.getByRole('combobox', { name: '分组' });

    await chooseOption(groupSelect, 'productLine');
    expect(document.querySelector('[data-list-group-header="声学产品线"]')).toBeTruthy();
    expect(document.querySelector('[data-list-group-header="视觉产品线"]')).toBeTruthy();

    fireEvent.click(document.querySelector('[data-group-toggle="声学产品线"]')!);
    expect(screen.queryByText('低频底噪偏高')).toBeNull();
    expect(screen.getByText('弱光对焦漂移')).toBeTruthy();

    await chooseOption(groupSelect, 'project');
    expect(document.querySelector('[data-list-group-header="Alpha 一代"]')).toBeTruthy();
    expect(document.querySelector('[data-list-group-header="Beta 二代"]')).toBeTruthy();

    await chooseOption(groupSelect, 'owner');
    expect(document.querySelector('[data-list-group-header="张工"]')).toBeTruthy();
    expect(document.querySelector('[data-list-group-header="李工"]')).toBeTruthy();

    fireEvent.click(screen.getByText('弱光对焦漂移'));
    expect(screen.getAllByText(/ISS-302/).length).toBeGreaterThan(0);
  });

  it('研发任务按负责人分组时，同一人的多形态字段（userId/空格/全半角/括号工号/大小写/owner回退）归一化到单一分组', async () => {
    const baseTask: IpdTaskRecord = {
      id: 1,
      taskCode: 'TSK-201',
      parentTaskId: null,
      projectId: 'PRJ-A1',
      phase: '开发',
      title: '任务 1',
      taskType: 'dev',
      priority: 'P1',
      status: 'in_progress',
      ownerRole: '研发工程师',
      assigneeName: '张祎杨',
      assigneeUserId: 'u-100',
      plannedStart: '2026-12-01',
      plannedEnd: '2026-12-20',
      actualEnd: null,
      lockVersion: 1,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-10T00:00:00.000Z',
    };
    const t1: IpdTaskRecord = { ...baseTask, id: 501, taskCode: 'TSK-501', title: '任务A-标准账号' };
    const t2: IpdTaskRecord = {
      ...baseTask,
      id: 502,
      taskCode: 'TSK-502',
      title: '任务B-无userId含全角空格与工号',
      assigneeUserId: null,
      assigneeName: ' 张\u3000祎杨 (E001) ',
    };
    const t3: IpdTaskRecord = {
      ...baseTask,
      id: 503,
      taskCode: 'TSK-503',
      title: '任务C-仅大写userId',
      assigneeUserId: 'U-100',
      assigneeName: '',
    };
    const t4 = {
      ...baseTask,
      id: 504,
      taskCode: 'TSK-504',
      title: '任务D-来自ownerName回退',
      assigneeUserId: null,
      assigneeName: '',
      ownerName: '张 祎 杨（声学研发部）',
    } as IpdTaskRecord;
    const t5: IpdTaskRecord = {
      ...baseTask,
      id: 505,
      taskCode: 'TSK-505',
      title: '任务E-英文名标准',
      assigneeUserId: null,
      assigneeName: 'Alice Chen',
    };
    const t6: IpdTaskRecord = {
      ...baseTask,
      id: 506,
      taskCode: 'TSK-506',
      title: '任务F-英文名小写多空格带工号',
      assigneeUserId: null,
      assigneeName: '  alice   chen - E009 ',
    };
    const t7: IpdTaskRecord = {
      ...baseTask,
      id: 507,
      taskCode: 'TSK-507',
      title: '任务G-仅历史岗位待分配',
      assigneeUserId: null,
      assigneeName: '结构工程师',
    };

    const flat = [t1, t2, t3, t4, t5, t6, t7];
    render(
      <TasksWbsView
        initialData={{
          total: flat.length,
          summary: { total: flat.length, todo: 0, inProgress: flat.length, blocked: 0, done: 0, cancelled: 0 },
          flat,
          tree: flat.map((t) => ({ ...t, depth: 0, children: [], rollupHint: null })),
        }}
        projectOptions={PROJECT_OPTIONS}
        userRoles={['rd_manager']}
      />,
    );

    const groupSelect = screen.getByRole('combobox', { name: '分组' });
    await chooseOption(groupSelect, 'owner');

    const headers = Array.from(document.querySelectorAll('[data-list-group-header]'));
    expect(headers).toHaveLength(3);

    const zyyHeader = document.querySelector('[data-list-group-header="张祎杨"]');
    expect(zyyHeader).toBeTruthy();
    expect(zyyHeader?.querySelector('[data-group-count]')?.getAttribute('data-group-count')).toBe('4');

    const aliceHeader = document.querySelector('[data-list-group-header="Alice Chen"]');
    expect(aliceHeader).toBeTruthy();
    expect(aliceHeader?.querySelector('[data-group-count]')?.getAttribute('data-group-count')).toBe('2');

    const unassignedHeader = document.querySelector('[data-list-group-header="待分配"]');
    expect(unassignedHeader).toBeTruthy();
    expect(unassignedHeader?.querySelector('[data-group-count]')?.getAttribute('data-group-count')).toBe('1');
  });

  it('cleanOwnerDisplayName 与 groupItemsByOwner 正确处理去重、零宽字符及同名不同 userId 隔离', () => {
    expect(cleanOwnerDisplayName('张祎杨、张祎杨(E01)')).toBe('张祎杨');
    expect(cleanOwnerDisplayName('\u200B张\u3000祎杨【研发】')).toBe('张祎杨');
    expect(cleanOwnerDisplayName('研发工程师（声学）')).toBe('');

    const groups = groupItemsByOwner(
      [
        { id: 1, uid: 'u-1', name: '张工' },
        { id: 2, uid: 'u-2', name: '张工' },
        { id: 3, uid: 'u-1', name: '张 工 (E01)' },
      ],
      (item) => ({ userId: item.uid, name: item.name }),
      '待分配',
    );
    expect(groups).toHaveLength(2);
    expect(groups[0]!.items.map((x) => x.id)).toEqual([1, 3]);
    expect(groups[1]!.items.map((x) => x.id)).toEqual([2]);
    expect(groups[0]!.key).not.toBe(groups[1]!.key);
  });
});

describe('周会看板分组、行高切换与列宽调整', () => {
  function renderWeekly() {
    return render(
      <ProjectsWeeklyView
        projects={WEEKLY_PROJECTS}
        roadmap={[]}
        rmLevel="ALL"
        ovTpl="ALL"
        ovShowTest={false}
        canWrite={false}
        onClickProjectRow={vi.fn()}
        onChangeOvTpl={vi.fn()}
        onChangeRmLevel={vi.fn()}
        onChangeOvShowTest={vi.fn()}
      />,
    );
  }

  it('支持按产品线与负责人分组并折叠展开', async () => {
    renderWeekly();
    const groupSelect = screen.getByRole('combobox', { name: '分组' });

    await chooseOption(groupSelect, 'productLine');
    expect(document.querySelector('[data-list-group-header="声学产品线"]')).toBeTruthy();
    expect(document.querySelector('[data-list-group-header="视觉产品线"]')).toBeTruthy();

    fireEvent.click(document.querySelector('[data-group-toggle="声学产品线"]')!);
    expect(screen.queryByRole('button', { name: 'Alpha 一代' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Beta 二代' })).toBeTruthy();

    await chooseOption(groupSelect, 'owner');
    expect(document.querySelector('[data-list-group-header="张工"]')).toBeTruthy();
    expect(document.querySelector('[data-list-group-header="李工"]')).toBeTruthy();
  });

  it('默认自适应换行行高不截断，支持切换紧凑/舒适并持久化至 localStorage', async () => {
    renderWeekly();
    const tableWrap = document.querySelector('[data-weekly-table="true"]');
    expect(tableWrap?.getAttribute('data-weekly-row-height')).toBe('auto');
    const textCell = await waitFor(() => {
      const el = document.querySelector('[data-weekly-text-cell="completed"]');
      expect(el).toBeTruthy();
      return el!;
    });
    expect(textCell.className).not.toContain('rd-cell-clamp-2');

    const rowHeightSelect = screen.getByRole('combobox', { name: '行高' });
    await chooseOption(rowHeightSelect, 'compact');
    expect(document.querySelector('[data-weekly-table="true"]')?.getAttribute('data-weekly-row-height')).toBe('compact');
    await waitFor(() => {
      expect(document.querySelector('[data-weekly-text-cell="completed"]')?.className).toContain('rd-cell-clamp-2');
    });
    expect(localStorage.getItem(WEEKLY_ROW_HEIGHT_KEY)).toBe('compact');

    await chooseOption(rowHeightSelect, 'comfortable');
    expect(localStorage.getItem(WEEKLY_ROW_HEIGHT_KEY)).toBe('comfortable');

    cleanup();
    renderWeekly();
    expect(document.querySelector('[data-weekly-table="true"]')?.getAttribute('data-weekly-row-height')).toBe('comfortable');
  });

  it('支持列头拖拽调整列宽（含最小列宽限制）、持久化至 localStorage 与重置列宽', async () => {
    renderWeekly();
    const resetBtn = screen.getByRole('button', { name: '重置列宽' }) as HTMLButtonElement;
    expect(resetBtn.disabled).toBe(true);

    // Switch to grouped mode to verify pointer-based resize handle clamping & persistence
    const groupSelect = screen.getByRole('combobox', { name: '分组' });
    await chooseOption(groupSelect, 'productLine');

    const handle = document.querySelector('[data-col-resize-handle="completed"]') as HTMLElement;
    expect(handle).toBeTruthy();

    // Drag wider: default 240 + 80 = 320
    fireEvent(handle, new MouseEvent('pointerdown', { bubbles: true, clientX: 200 }));
    fireEvent(window, new MouseEvent('pointermove', { bubbles: true, clientX: 280 }));
    fireEvent(window, new MouseEvent('pointerup', { bubbles: true }));

    expect(resetBtn.disabled).toBe(false);
    const saved = JSON.parse(localStorage.getItem(WEEKLY_COL_WIDTHS_KEY) || '{}');
    expect(saved.completed).toBe(320);

    // Drag way narrower: clamped to minWidth
    fireEvent(handle, new MouseEvent('pointerdown', { bubbles: true, clientX: 300 }));
    fireEvent(window, new MouseEvent('pointermove', { bubbles: true, clientX: 0 }));
    fireEvent(window, new MouseEvent('pointerup', { bubbles: true }));

    const clamped = JSON.parse(localStorage.getItem(WEEKLY_COL_WIDTHS_KEY) || '{}');
    expect(clamped.completed).toBe(WEEKLY_MIN_COL_WIDTHS.completed);

    // Survives remount in default AG Grid mode & resets cleanly
    cleanup();
    renderWeekly();
    await waitFor(() => {
      expect(document.querySelector('[data-slot="collection-grid-list"] [role="columnheader"][col-id="completed"]')).toBeTruthy();
    });
    expect((screen.getByRole('button', { name: '重置列宽' }) as HTMLButtonElement).disabled).toBe(false);

    // Reset clears widths & localStorage
    fireEvent.click(screen.getByRole('button', { name: '重置列宽' }));
    expect(localStorage.getItem(WEEKLY_COL_WIDTHS_KEY)).toBeNull();
    expect((screen.getByRole('button', { name: '重置列宽' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('1440px 视口列宽预算收紧：前序最小列宽总和留足余量且操作列保障编辑周会完整可见', async () => {
    render(
      <ProjectsWeeklyView
        projects={WEEKLY_PROJECTS}
        roadmap={[]}
        rmLevel="ALL"
        ovTpl="ALL"
        ovShowTest={false}
        canWrite
        onClickProjectRow={vi.fn()}
        onChangeOvTpl={vi.fn()}
        onChangeRmLevel={vi.fn()}
        onChangeOvShowTest={vi.fn()}
      />,
    );
    const totalMinWidth = Object.values(WEEKLY_MIN_COL_WIDTHS).reduce((sum, w) => sum + w, 0);
    expect(totalMinWidth).toBeLessThanOrEqual(920);
    expect(WEEKLY_MIN_COL_WIDTHS.actions).toBeGreaterThanOrEqual(148);
    const completedCell = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[data-weekly-text-cell="completed"]');
      expect(el).toBeTruthy();
      return el!;
    });
    expect(parseInt(completedCell.style.minWidth, 10)).toBeLessThanOrEqual(120);
    expect(document.querySelector('[role="columnheader"][col-id="actions"]')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: '编辑周会' }).length).toBe(2);
  });
});
