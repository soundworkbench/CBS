// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectMeetingsView } from '../src/client/components/ProjectsView';
import { STANDUP_LINE_STORAGE_KEY, type StandupBoardData } from '../src/client/components/standup/standupTypes';
import { setIpdApiClient } from '../src/client/ipd/ipdEngineApi';
import type { RdProject } from '../src/shared/types';
import { chooseOption } from './rd-select';

const weeklyProject: RdProject = {
  id: 'P1',
  n: '声学主机一代',
  tpl: '产品开发流程',
  st: '开发',
  fin: 0,
  ln: '核心线',
  lv: '公司级',
  rt: 45,
  up: '2026-12-20',
  tst: 0,
  hasWf: 0,
  ws: null,
  rel: null,
  od: 0,
  source: 'native',
  weekly: { completed: '完成首版联调', nextPlan: '准备 DVT', risks: '关键物料紧缺', required: true },
  lockVersion: 2,
};

function createBoard(overrides: Partial<StandupBoardData> = {}): StandupBoardData {
  return {
    today: '2026-12-26',
    lineCode: 'AUDIO',
    productLines: [
      { code: 'AUDIO', label: '声学产线', projectCount: 2 },
      { code: 'IOT', label: '智能硬件线', projectCount: 1 },
    ],
    settings: {
      weekStart: '2026-12-21',
      focusItems: ['确保 DVT 准时转产'],
      pinnedProjectIds: [],
      excludedProjectIds: [],
      lockVersion: 1,
    },
    candidates: [
      { projectId: 'P1', projectName: '声学主机一代', managedStatus: 'default' },
      { projectId: 'P2', projectName: '配件底座常规迭代', managedStatus: 'default' },
    ],
    projects: [
      {
        projectId: 'P1',
        projectName: '声学主机一代',
        managedStatus: 'default',
        stages: [
          { key: 'concept', stage: '概念', status: 'finished', total: 2, done: 2 },
          { key: 'dev', stage: '开发', status: 'in_progress', total: 4, done: 2 },
        ],
        items: [
          {
            entityType: 'task',
            entityId: '101',
            projectId: 'P1',
            lockVersion: 2,
            title: '主控板电源纹波排查',
            status: 'blocked',
            ownerName: '张工',
            dueDate: '2026-12-24',
            overdue: true,
            priority: 'P0',
            severity: '',
            riskLevel: '',
            isMustTalk: false,
            passedToday: false,
            isClosed: false,
            focusReasons: ['逾期', '阻塞'],
          },
          {
            entityType: 'issue',
            entityId: '202',
            projectId: 'P1',
            lockVersion: 3,
            title: '低温启动偶发复位',
            status: 'fixing',
            ownerName: '李工',
            dueDate: '2026-12-26',
            overdue: false,
            priority: 'P1',
            severity: 'S1',
            riskLevel: '',
            isMustTalk: false,
            passedToday: false,
            isClosed: false,
            focusReasons: ['今日到期', '严重问题'],
          },
        ],
        health: 'red',
        planCompletionRate: 78,
        warningLevel: 'level1',
        focusReasons: ['逾期', '阻塞'],
        collapsed: false,
      },
      {
        projectId: 'P2',
        projectName: '配件底座常规迭代',
        managedStatus: 'default',
        stages: [{ key: 'dev', stage: '开发', status: 'in_progress', total: 2, done: 1 }],
        items: [
          {
            entityType: 'task',
            entityId: '303',
            projectId: 'P2',
            lockVersion: 1,
            title: '包装彩盒打样跟进',
            status: 'in_progress',
            ownerName: '王工',
            dueDate: '2026-12-30',
            overdue: false,
            priority: 'P2',
            severity: '',
            riskLevel: '',
            isMustTalk: false,
            passedToday: false,
            isClosed: false,
            focusReasons: [],
          },
        ],
        health: 'green',
        planCompletionRate: 100,
        warningLevel: 'none',
        focusReasons: [],
        collapsed: true,
      },
    ],
    kpis: { projects: 2, red: 1, overdue: 1, mustTalk: 0, passed: 0, pending: 2 },
    people: [
      { ownerName: '张工', total: 1, mustTalk: 0, overdue: 1, pending: 1 },
      { ownerName: '李工', total: 1, mustTalk: 0, overdue: 0, pending: 1 },
    ],
    capabilities: { canWrite: true, canManageStandup: true },
    ...overrides,
  };
}

function renderMeetings() {
  return render(
    <ProjectMeetingsView
      projects={[weeklyProject]}
      canWrite
      roadmap={[]}
      rmLevel="ALL"
      ovTpl="ALL"
      ovShowTest={false}
      onClickProjectRow={vi.fn()}
      onWeeklySaved={vi.fn()}
      onChangeOvTpl={vi.fn()}
      onChangeRmLevel={vi.fn()}
      onChangeOvShowTest={vi.fn()}
    />,
  );
}

afterEach(() => {
  cleanup();
  setIpdApiClient(null);
  localStorage.clear();
});

describe('项目例会（产线早会 + 项目周会）', () => {
  it('默认展示产线早会，切到项目周会原样保留周会看板', async () => {
    const request = vi.fn().mockResolvedValue({ data: createBoard() });
    setIpdApiClient({ request } as any);

    renderMeetings();

    expect(screen.getByRole('tab', { name: '产线早会' }).getAttribute('aria-selected')).toBe('true');
    expect(await screen.findByText('主控板电源纹波排查')).toBeTruthy();
    expect(screen.getByText('同步自 IPD 流程')).toBeTruthy();
    expect(document.querySelector('table')).toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: '项目周会' }));
    expect(screen.getByRole('heading', { name: '项目周会' })).toBeTruthy();
    expect(await screen.findByText('关键物料紧缺')).toBeTruthy();
  });

  it('支持切换产品线并持久化默认产线', async () => {
    const request = vi.fn().mockImplementation(async (cfg: { url: string; params?: { lineCode?: string } }) => {
      if (cfg.params?.lineCode === 'IOT') {
        return {
          data: createBoard({
            lineCode: 'IOT',
            projects: [],
            kpis: { projects: 0, red: 0, overdue: 0, mustTalk: 0, passed: 0, pending: 0 },
            people: [],
          }),
        };
      }
      return { data: createBoard() };
    });
    setIpdApiClient({ request } as any);

    renderMeetings();
    await screen.findByText('主控板电源纹波排查');

    await chooseOption(screen.getByRole('combobox', { name: '切换产品线' }), 'IOT');
    await waitFor(() => {
      expect(request).toHaveBeenCalledWith(expect.objectContaining({
        url: 'plmWorkbench:ipdStandupBoardGet',
        params: { lineCode: 'IOT' },
      }));
    });
    expect(localStorage.getItem(STANDUP_LINE_STORAGE_KEY)).toBe('IOT');
  });

  it('勾已过沉底、点星标必聊置顶、按人点名筛选', async () => {
    const request = vi.fn().mockImplementation(async (cfg: { url: string; data?: Record<string, unknown> }) => {
      if (cfg.url === 'plmWorkbench:ipdStandupBoardGet') return { data: createBoard() };
      if (cfg.url === 'plmWorkbench:ipdStandupItemMark') {
        return {
          data: {
            entityType: cfg.data?.entityType,
            entityId: cfg.data?.entityId,
            projectId: cfg.data?.projectId,
            isMustTalk: cfg.data?.isMustTalk ?? false,
            passedToday: cfg.data?.passedToday ?? false,
          },
        };
      }
      return { data: {} };
    });
    setIpdApiClient({ request } as any);

    renderMeetings();
    await screen.findByText('主控板电源纹波排查');

    // Star the second item -> must move to top
    fireEvent.click(screen.getByRole('button', { name: '标为必聊：低温启动偶发复位' }));
    await waitFor(() => {
      const rows = screen.getAllByRole('listitem');
      expect(rows[0].getAttribute('data-standup-item')).toBe('issue:202');
      expect(rows[0].getAttribute('data-must-talk')).toBe('true');
    });

    // Mark the top item as passed -> must sink to bottom
    fireEvent.click(screen.getByRole('button', { name: '标记已过：低温启动偶发复位' }));
    await waitFor(() => {
      const rows = screen.getAllByRole('listitem');
      expect(rows[rows.length - 1].getAttribute('data-standup-item')).toBe('issue:202');
      expect(rows[rows.length - 1].getAttribute('data-passed')).toBe('true');
    });

    // People roll-call filter
    const peopleBar = document.querySelector('[data-standup-people-bar="true"]') as HTMLElement;
    fireEvent.click(within(peopleBar).getByRole('button', { name: /张工/ }));
    await waitFor(() => {
      expect(screen.getByText('主控板电源纹波排查')).toBeTruthy();
      expect(screen.queryByText('低温启动偶发复位')).toBeNull();
    });
  });

  it('抽屉提交进展并过看下一条，支持快速记行动项', async () => {
    const board = createBoard();
    const request = vi.fn().mockImplementation(async (cfg: { url: string; data?: Record<string, unknown> }) => {
      if (cfg.url === 'plmWorkbench:ipdStandupBoardGet') return { data: board };
      if (cfg.url === 'plmWorkbench:commentsList') return { data: { items: [] } };
      if (cfg.url === 'plmWorkbench:ipdStandupItemQuickUpdate') {
        return { data: { projectId: 'P1', entityType: 'task', entityId: '101', lockVersion: 3, commentId: 901 } };
      }
      if (cfg.url === 'plmWorkbench:ipdStandupItemMark') {
        return {
          data: {
            entityType: cfg.data?.entityType,
            entityId: cfg.data?.entityId,
            projectId: cfg.data?.projectId,
            isMustTalk: false,
            passedToday: true,
          },
        };
      }
      if (cfg.url === 'plmWorkbench:ipdStandupActionCreate') {
        return {
          data: {
            projectId: 'P1',
            entityType: 'task',
            entityId: '999',
            isMustTalk: true,
            lockVersion: 1,
            title: '补测 EMC 摸底',
          },
        };
      }
      return { data: {} };
    });
    setIpdApiClient({ request } as any);

    renderMeetings();
    fireEvent.click(await screen.findByText('主控板电源纹波排查'));

    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByRole('textbox', { name: '最新进展' }), {
      target: { value: '已定位为电容选型偏小，今日更换复测' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: '提交并过，看下一条' }));

    await waitFor(() => {
      expect(request).toHaveBeenCalledWith(expect.objectContaining({
        url: 'plmWorkbench:ipdStandupItemQuickUpdate',
        method: 'post',
        data: expect.objectContaining({
          entityType: 'task',
          entityId: '101',
          comment: '已定位为电容选型偏小，今日更换复测',
        }),
      }));
    });
    await waitFor(() => {
      expect(within(screen.getByRole('dialog')).getByText('低温启动偶发复位')).toBeTruthy();
    });

    // Close item drawer and create quick action
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: /记行动项/ }));
    const taskDialog = await screen.findByRole('dialog');
    fireEvent.change(within(taskDialog).getByRole('textbox', { name: '行动项标题' }), {
      target: { value: '补测 EMC 摸底' },
    });
    fireEvent.click(within(taskDialog).getByRole('button', { name: '创建行动项' }));

    await waitFor(() => {
      expect(request).toHaveBeenCalledWith(expect.objectContaining({
        url: 'plmWorkbench:ipdStandupActionCreate',
        method: 'post',
        data: expect.objectContaining({
          projectId: 'P1',
          title: '补测 EMC 摸底',
          isMustTalk: true,
        }),
      }));
    });
  });

  it('只读权限隐藏纳管项目、记行动项与编辑重点按钮', async () => {
    const request = vi.fn().mockResolvedValue({
      data: createBoard({ capabilities: { canWrite: false, canManageStandup: false } }),
    });
    setIpdApiClient({ request } as any);

    renderMeetings();
    await screen.findByText('主控板电源纹波排查');

    expect(screen.queryByRole('button', { name: /纳管项目/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /记行动项/ })).toBeNull();
    expect(screen.queryByRole('button', { name: '编辑重点' })).toBeNull();
    expect(screen.queryByRole('button', { name: '清理已关闭必聊' })).toBeNull();
    expect(screen.queryByRole('button', { name: '重置今日已过' })).toBeNull();
  });

  it('窄屏与双栏模式下通过容器查询切换紧凑行布局，避免事项名称列被压扁裁切', async () => {
    const request = vi.fn().mockResolvedValue({ data: createBoard() });
    setIpdApiClient({ request } as any);

    renderMeetings();
    await screen.findByText('主控板电源纹波排查');

    const styleEl = document.getElementById('swb-rd-standup-styles');
    expect(styleEl?.textContent).toContain('@container standup-card (max-width: 660px)');
    expect(styleEl?.textContent).toContain('@container standup-board (max-width: 760px)');

    const grid = document.querySelector('[data-standup-grid]') as HTMLElement;
    expect(grid.getAttribute('data-standup-grid')).toBe('single');
    expect(grid.className).toContain('swb-standup-grid');
    expect(grid.className).not.toContain('swb-standup-grid--double');

    fireEvent.click(screen.getByRole('button', { name: '双栏紧凑' }));
    expect(grid.getAttribute('data-standup-grid')).toBe('double');
    expect(grid.className).toContain('swb-standup-grid--double');

    const card = document.querySelector('[data-standup-project="P1"]') as HTMLElement;
    expect(card.className).toContain('swb-standup-card');
    expect(card.querySelector('.swb-standup-list-head')).not.toBeNull();
    expect(card.querySelector('.swb-standup-row')).not.toBeNull();
    expect(card.querySelector('.swb-standup-cell-title')).not.toBeNull();
  });

  it('产线切换请求未返回期间禁止编辑旧产线重点，切换完成后不将旧草稿覆盖到新产线', async () => {
    let resolveIot: ((value: { data: StandupBoardData }) => void) | null = null;
    const iotPromise = new Promise<{ data: StandupBoardData }>(resolve => {
      resolveIot = resolve;
    });
    const request = vi.fn().mockImplementation(async (cfg: { url: string; params?: { lineCode?: string }; data?: Record<string, unknown> }) => {
      if (cfg.url === 'plmWorkbench:ipdStandupBoardGet' && cfg.params?.lineCode === 'IOT') {
        return iotPromise;
      }
      if (cfg.url === 'plmWorkbench:ipdStandupBoardGet') {
        return { data: createBoard() };
      }
      return { data: {} };
    });
    setIpdApiClient({ request } as any);

    renderMeetings();
    await screen.findByText('主控板电源纹波排查');

    await chooseOption(screen.getByRole('combobox', { name: '切换产品线' }), 'IOT');

    const editBtn = screen.getByRole('button', { name: '编辑重点' }) as HTMLButtonElement;
    expect(editBtn.disabled).toBe(true);
    fireEvent.click(editBtn);
    expect(screen.queryByRole('button', { name: '保存重点' })).toBeNull();

    resolveIot!({
      data: createBoard({
        lineCode: 'IOT',
        settings: {
          weekStart: '2026-12-21',
          focusItems: ['智能硬件线原重点'],
          pinnedProjectIds: [],
          excludedProjectIds: [],
          lockVersion: 5,
        },
        projects: [],
        kpis: { projects: 0, red: 0, overdue: 0, mustTalk: 0, passed: 0, pending: 0 },
        people: [],
      }),
    });

    expect(await screen.findByText('1. 智能硬件线原重点')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '保存重点' })).toBeNull();
    expect((screen.getByRole('button', { name: '编辑重点' }) as HTMLButtonElement).disabled).toBe(false);
    expect(request).not.toHaveBeenCalledWith(expect.objectContaining({
      url: 'plmWorkbench:ipdStandupSettingsSave',
    }));
  });
});
