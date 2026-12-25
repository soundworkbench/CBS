// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { IpdTaskListResponse } from '../src/shared/ipd-ops/index';
import type { RdProject, RdSnapshotResponse } from '../src/shared/types';
import { ProjectDetailPage } from '../src/client/components/ProjectDetailPage';
import { TasksWbsView } from '../src/client/ipd-ops/TasksWbsView';
import { RisksView } from '../src/client/ipd-ops/RisksView';
import { UnifiedIssuesView } from '../src/client/ipd-ops/UnifiedIssuesView';
import { setIpdApiClient } from '../src/client/ipd/ipdEngineApi';
import { setIpdOpsApiClient } from '../src/client/ipd-ops/ipdOpsApi';
import { clearSwrCache } from '../src/client/api/routeCache';
import { chooseOption } from './rd-select';

afterEach(() => {
  cleanup();
  clearSwrCache();
  setIpdApiClient(null);
  setIpdOpsApiClient(null);
  vi.restoreAllMocks();
});

it.each(['风险', '问题'])('allows local %s changes with writeback off and keeps issue fields locked', async kind => {
  const risk = kind === '风险';
  const row = { id: 8, projectId: 'P', sourceSystem: 'meegle', title: '同步记录', ownerName: '示例甲',
    issueCode: 'I', riskCode: 'R', severity: 'S1', sourceType: 'hardware_dvt', riskLevel: 'medium',
    mitigationPlan: '', description: '', rootCause: '', reproSteps: '', status: risk ? 'monitoring' : 'open', lockVersion: 3 };
  const initialData: any = { items: [row], total: 1 };
  const update = vi.fn(async (_id, patch) => ({ ...row, ...patch }));
  const request = vi.fn().mockResolvedValue({ data: { source: 'directory', total: 1,
    items: [{ name: '示例乙', departmentName: '验证组' }] } });
  setIpdApiClient({ request } as any);
  const view = (readOnly: boolean) => risk
    ? <RisksView initialData={initialData} readOnly={readOnly} onUpdateRisk={update} />
    : <UnifiedIssuesView initialData={initialData} readOnly={readOnly} onUpdateIssue={update} />;
  const { container, rerender } = render(view(false));
  const rowSelector = risk ? '[data-risk-row]' : '[data-issue-row]';
  await vi.waitFor(() => expect(container.querySelector(rowSelector)).toBeTruthy(), { timeout: 5000 });
  const open = () => fireEvent.click(container.querySelector(rowSelector)!);
  open();
  const picker = screen.getByRole('combobox', { name: risk ? '风险责任人' : '详情责任人' }) as HTMLInputElement;
  expect((screen.getByLabelText(risk ? '风险标题' : '详情标题') as HTMLInputElement).disabled).toBe(!risk);
  if (risk) fireEvent.change(screen.getByLabelText('风险标题'), { target: { value: '本地风险' } });
  expect(picker.disabled).toBe(false);
  fireEvent.change(picker, { target: { value: '验证' } });
  fireEvent.click(await screen.findByRole('option', { name: '示例乙 · 验证组' }));
  fireEvent.click(screen.getByRole('button', { name: risk ? '保存修改' : '保存责任人' }));
  await waitFor(() => expect(update).toHaveBeenCalledWith(8, {
    ...(risk && { title: '本地风险' }),
    ownerName: '示例乙', ownerUserId: null, ownerDepartmentName: '验证组', lockVersion: 3,
  }));
  rerender(view(true));
  if (risk) open();
  expect((screen.getByLabelText(risk ? '风险责任人' : '详情责任人') as HTMLInputElement).disabled).toBe(true);
});

it.each(['任务', '风险', '问题'])('moves a synced %s from the project drawer with its current version', async kind => {
  const projectId = 'MG-PRJ-88';
  const projectOptions = [{ projectId }, { projectId: 'DEST', projectName: '目标项目' }];
  const row = { id: 8, projectId, sourceSystem: 'meegle', title: '同步记录', ownerName: '',
    issueCode: 'I', riskCode: 'R', severity: 'S1', sourceType: 'hardware_dvt', riskLevel: 'medium',
    mitigationPlan: '', description: '', rootCause: '', reproSteps: '', status: kind === '风险' ? 'monitoring' : 'open',
    lockVersion: 3 };
  const update = vi.fn(async (id, patch) => ({ ...row, id, ...patch }));
  const props = { projectId, projectOptions, readOnly: true, allowSyncedMove: true,
    initialData: { items: [row], total: 1 } as any };
  const { container } = render(kind === '任务'
    ? <TasksWbsView projectId={projectId} projectOptions={projectOptions}
        initialData={syncedTasksResponse} onUpdateTask={update} />
    : kind === '风险' ? <RisksView {...props} onUpdateRisk={update} />
      : <UnifiedIssuesView {...props} onUpdateIssue={update} />);
  const rowSelector = kind === '任务' ? '[data-edit-task]' :
    kind === '风险' ? '[data-risk-row]' : '[data-issue-row]';
  await vi.waitFor(() => expect(container.querySelector(rowSelector)).toBeTruthy(), { timeout: 5000 });
  fireEvent.click(container.querySelector(rowSelector)!);
  await chooseOption(await screen.findByRole('combobox', { name: kind + '所属项目' }), 'DEST');
  fireEvent.click(screen.getByRole('button', { name: kind === '任务' ? '保存变更' : kind === '风险' ? '保存修改' : '保存所属项目' }));
  await waitFor(() => expect(update).toHaveBeenCalledWith(kind === '任务' ? 901 : 8,
    expect.objectContaining({ projectId: 'DEST', lockVersion: kind === '任务' ? 2 : 3 })));
});

const syncedProject: RdProject = {
  id: 'MG-PRJ-88',
  n: '存量同步整机项目',
  tpl: '产品开发流程',
  st: '开发',
  fin: 0,
  ln: '光测产品线',
  lv: '产品线级',
  rt: 45,
  up: '2026-12-16',
  tst: 0,
  hasWf: 1,
  ws: { total: 2, done: 1, doing: 1, delay: 0, suspect: 0, req_t: 1, req_f: 1 },
  rel: '2027-07-01',
  od: 0,
  source: 'meegle',
  status: 'open',
  lockVersion: 3,
  localEditedFields: ['stage'],
};

const snapshot: RdSnapshotResponse = {
  today: '2026-12-16',
  fetchedAt: '2026-12-16T01:00:00.000Z',
  sourceStatus: 'live',
  projects: [syncedProject],
  roadmap: [
    {
      id: 'MG-PRJ-88',
      n: syncedProject.n,
      sn: '存量整机',
      ln: syncedProject.ln,
      lv: syncedProject.lv,
      st: syncedProject.st,
      rt: 45,
      doing: ['原理图设计'],
      rel: syncedProject.rel,
      pvt: '2027-05-20',
      dvt: null,
      dlv: null,
      od: 0,
      left: 197,
      hasWf: 1,
      lockVersion: 3,
      localEditedFields: ['stage'],
    },
  ],
  workflows: {
    'MG-PRJ-88': {
      stages: ['立项', '概念', '计划', '开发', '验证', '发布'],
      hidden_dummy: 0,
      nodes: [
        {
          k: 'n1',
          n: '原理图设计',
          pk: '硬件设计',
          st: '开发',
          bd: 'eng',
          s: 'doing',
          g: 0,
          t: 'DEV1',
          rl: '硬件工程师',
          ow: ['硬件甲'],
          es: '2026-12-01',
          ef: '2027-02-01',
          as: null,
          af: null,
          du: 60,
          dl: 0,
          sp: 0,
          rc: 0,
          rf: 0,
          dv: [],
          pr: [],
          nx: [],
        },
      ],
    },
  },
};

const syncedTasksResponse: IpdTaskListResponse = {
  total: 1,
  summary: { total: 1, todo: 1, inProgress: 0, blocked: 0, done: 0, cancelled: 0 },
  flat: [
    {
      id: 901,
      taskCode: 'TSK-MG04-901',
      parentTaskId: null,
      projectId: 'MG-PRJ-88',
      phase: '开发',
      title: '同步研发任务项',
      taskType: 'dev',
      priority: 'P1',
      status: 'todo',
      ownerRole: '硬件工程师',
      assigneeName: '硬件甲',
      plannedStart: '2026-12-20',
      plannedEnd: '2027-01-20',
      actualEnd: null,
      sourceSystem: 'meegle',
      externalWorkItemId: 'EXT-901',
      localEditedFields: ['priority'],
      lockVersion: 2,
      createdAt: '2026-12-16T00:00:00.000Z',
      updatedAt: '2026-12-16T00:00:00.000Z',
    },
  ],
  tree: [
    {
      id: 901,
      taskCode: 'TSK-MG04-901',
      parentTaskId: null,
      projectId: 'MG-PRJ-88',
      phase: '开发',
      title: '同步研发任务项',
      taskType: 'dev',
      priority: 'P1',
      status: 'todo',
      ownerRole: '硬件工程师',
      assigneeName: '硬件甲',
      plannedStart: '2026-12-20',
      plannedEnd: '2027-01-20',
      actualEnd: null,
      sourceSystem: 'meegle',
      externalWorkItemId: 'EXT-901',
      localEditedFields: ['priority'],
      lockVersion: 2,
      createdAt: '2026-12-16T00:00:00.000Z',
      updatedAt: '2026-12-16T00:00:00.000Z',
      depth: 0,
      children: [],
      rollupHint: null,
    },
  ],
};

function makeApiClient() {
  const request = vi.fn(async (cfg: { url: string; method?: string; data?: any }) => {
    if (cfg.url.includes('ipdProjectUpdate')) {
      return {
        data: {
          project: {
            workItemId: 'MG-PRJ-88',
            name: cfg.data?.name ?? syncedProject.n,
            stage: cfg.data?.stage ?? syncedProject.st,
            lockVersion: 4,
            localEditedFields: ['name', 'stage'],
          },
          auditLog: { id: 1, action: 'project_updated' },
          changedFields: ['name'],
        },
      };
    }
    if (cfg.url.includes('ipdIssuesList')) return { data: { total: 0, criticalOpenCount: 0, items: [] } };
    if (cfg.url.includes('ipdTimesheetList')) return { data: { scope: 'self', totalHours: 0, items: [] } };
    if (cfg.url.includes('productProjectLinksList')) return { data: { items: [] } };
    if (cfg.url.includes('productCatalogList')) return { data: { items: [] } };
    if (cfg.url.includes('snapshot')) return { data: snapshot };
    return { data: {} };
  });
  return { request };
}

describe('Client UI: Editable Feishu-Synced Projects & Tasks', () => {
  it.each([
    ['meegle', 'review', '', '2027-07-01', '2027-07-01'],
    ['meegle', 'manual', '2027-07-01', '', null],
    ['native', 'review', '', '2027-07-01', '2027-07-01'],
    ['native', 'manual', '2027-07-01', '', null],
  ] as const)('edits the %s %s release schedule with optimistic locking', async (source, releaseSource, initial, value, expected) => {
    const api = makeApiClient();
    setIpdApiClient(api as any);
    setIpdOpsApiClient(api as any);
    const project = { ...syncedProject, source, releaseSource, od: 5 };
    render(<ProjectDetailPage projectId={project.id} snapshot={{ ...snapshot, projects: [project] }}
      apiClient={api as any} currentUser={{ id: '101', isAdmin: false }} canWrite
      onBack={vi.fn()} onSwitchProject={vi.fn()} onNavigateToPlm={vi.fn()} />);
    const pill = screen.getByText('延期 5 天');
    expect(pill.dataset.tone).toBe('danger');
    expect(pill.childElementCount).toBe(0);
    fireEvent.click(screen.getByText('编辑项目'));
    const input = await screen.findByLabelText('计划发布日');
    expect((input as HTMLInputElement).value).toBe(initial);
    fireEvent.change(input, { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: '保存变更' }));
    await waitFor(() => expect(api.request.mock.calls.find(([c]) => c.url.includes('ipdProjectUpdate'))?.[0].data)
      .toEqual({ projectId: project.id, expectedLockVersion: 3, plannedReleaseDate: expected }));
  });

  it('keeps an empty release pending even with an outdated roadmap date', () => {
    const project = { ...syncedProject, rel: null };
    render(<ProjectDetailPage projectId={project.id} snapshot={{ ...snapshot, projects: [project] }}
      apiClient={null} currentUser={{ id: '101', isAdmin: false }} canWrite={false}
      onBack={vi.fn()} onSwitchProject={vi.fn()} onNavigateToPlm={vi.fn()} />);
    expect(screen.getByText('计划发布日').parentElement?.textContent).toContain('待排期');
    expect(screen.queryByText(/^延期 [0-9]+ 天$/)).toBeNull();
  });

  it('shows 编辑项目 & 新建任务 & 飞书同步 · 已本地修改 when canWrite=true, submits changed fields via ipdProjectUpdate, and hides actions when canWrite=false', async () => {
    const api = makeApiClient();
    setIpdApiClient(api as any);
    setIpdOpsApiClient(api as any);
    const onDataChanged = vi.fn();

    const { container, unmount } = render(
      <div className="sw-workbench-root sw-rd-root">
        <ProjectDetailPage
          projectId={syncedProject.id}
          snapshot={snapshot}
          apiClient={api as any}
          currentUser={{ id: '101', isAdmin: false }}
          canWrite
          onBack={vi.fn()}
          onSwitchProject={vi.fn()}
          onNavigateToPlm={vi.fn()}
          onDataChanged={onDataChanged}
        />
      </div>,
    );

    expect(screen.getByText('飞书同步 · 已本地修改')).toBeTruthy();
    const editBtn = container.querySelector<HTMLButtonElement>('[data-project-edit="true"]');
    expect(editBtn).toBeTruthy();
    expect(container.querySelector('[data-project-create-task="true"]')).toBeTruthy();

    fireEvent.click(editBtn!);
    const nameInput = await screen.findByLabelText('项目名称');
    expect(screen.getByText(/本地修改字段将在后续增量或全量同步时自动保留/)).toBeTruthy();

    // Verify ProjectEditDrawer uses CBS DetailDrawer header/body/footer slots
    const detailDrawer = document.querySelector<HTMLElement>('[data-slot="detail-drawer"]');
    const drawerHeader = document.querySelector<HTMLElement>('[data-slot="detail-drawer-header"]');
    const drawerBody = document.querySelector<HTMLElement>('[data-project-edit-body="true"]');
    const drawerFooter = document.querySelector<HTMLElement>('[data-project-edit-footer="true"]');
    expect(detailDrawer?.getAttribute('data-size')).toBe('md');
    expect(drawerHeader).toBeTruthy();
    expect(drawerBody?.closest('[data-slot="detail-drawer-body"]')).toBeTruthy();
    expect(drawerFooter?.closest('[data-slot="detail-drawer-footer"]')).toBeTruthy();

    fireEvent.change(nameInput, { target: { value: '存量同步整机项目（已修订）' } });
    fireEvent.click(screen.getByRole('button', { name: '保存变更' }));

    await waitFor(() => {
      const updateCall = api.request.mock.calls.find(([c]) => c.url.includes('ipdProjectUpdate'));
      expect(updateCall).toBeTruthy();
      expect(updateCall![0].data).toEqual({
        projectId: 'MG-PRJ-88',
        expectedLockVersion: 3,
        name: '存量同步整机项目（已修订）',
      });
    });
    expect(onDataChanged).toHaveBeenCalled();

    unmount();

    // Viewer mode (canWrite=false) hides all project edit/create buttons
    const viewerView = render(
      <div className="sw-workbench-root sw-rd-root">
        <ProjectDetailPage
          projectId={syncedProject.id}
          snapshot={snapshot}
          apiClient={api as any}
          currentUser={{ id: '102', isAdmin: false }}
          canWrite={false}
          onBack={vi.fn()}
          onSwitchProject={vi.fn()}
          onNavigateToPlm={vi.fn()}
        />
      </div>,
    );
    expect(viewerView.container.querySelector('[data-project-edit="true"]')).toBeNull();
    expect(viewerView.container.querySelector('[data-project-create-task="true"]')).toBeNull();
  });

  it('shows 编辑/+ 子任务 & 飞书同步 · 已编辑 badge on synced tasks when readOnly=false, shows sync hint in TaskEditDrawer, and hides actions when readOnly=true', async () => {
    const onUpdateTask = vi.fn(async (id, input) => ({
      ...syncedTasksResponse.flat[0]!,
      ...input,
      id,
      lockVersion: 3,
    }));

    const { container, unmount } = render(
      <div className="sw-workbench-root sw-rd-root">
        <TasksWbsView
          readOnly={false}
          projectId="MG-PRJ-88"
          initialData={syncedTasksResponse}
          onUpdateTask={onUpdateTask}
        />
      </div>,
    );

    expect(await screen.findByRole('gridcell', { name: '硬件甲' }, { timeout: 5000 })).toBeTruthy();
    expect(screen.queryByText('硬件工程师')).toBeNull();
    let editBtn: HTMLButtonElement | null = null;
    let addSubBtn: HTMLButtonElement | null = null;
    await waitFor(() => {
      editBtn = container.querySelector<HTMLButtonElement>('[data-edit-task="TSK-MG04-901"]');
      addSubBtn = container.querySelector<HTMLButtonElement>('[data-add-subtask="TSK-MG04-901"]');
      expect(editBtn).toBeTruthy();
      expect(addSubBtn).toBeTruthy();
    }, { timeout: 5000 });

    fireEvent.click(editBtn!);
    expect(await screen.findByText(/本地修改将在飞书增量同步时自动保留/)).toBeTruthy();
    expect(document.querySelector('[data-drawer-sync-meta="task"]')?.textContent).toContain('飞书同步 · 已编辑');
    expect(screen.getByText('飞书同步 · 已编辑')).toBeTruthy();
    const request = vi.fn().mockResolvedValue({ data: { source: 'directory', total: 2, items: [
      { name: '示例乙', userId: '802' }, { name: '示例乙', userId: '803' },
    ] } });
    setIpdApiClient({ request } as any);
    const picker = screen.getByRole('combobox', { name: '任务责任人' }) as HTMLInputElement;
    fireEvent.focus(picker);
    fireEvent.change(picker, { target: { value: '' } });
    fireEvent.change(picker, { target: { value: '示例' } });
    fireEvent.keyDown(picker, { key: 'Escape' });
    expect(picker.value).toBe('硬件甲');
    expect(picker.getAttribute('aria-expanded')).toBe('false');
    expect(document.body.contains(picker)).toBe(true);
    fireEvent.change(picker, { target: { value: '示例' } });
    fireEvent.click(await screen.findByRole('option', { name: '示例乙 · #803' }));
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ params: expect.objectContaining({ q: '示例' }) }));
    fireEvent.change(picker, { target: { value: '' } });
    fireEvent.keyDown(picker, { key: 'Escape' });
    expect(picker.value).toBe('示例乙');
    fireEvent.click(screen.getByRole('button', { name: '保存变更' }));
    await waitFor(() => expect(onUpdateTask).toHaveBeenCalledWith(901,
      expect.objectContaining({ assigneeName: '示例乙', assigneeUserId: '803', lockVersion: 2 })));
    expect(onUpdateTask.mock.calls[0]![1]).not.toHaveProperty('ownerRole');

    unmount();

    const roView = render(
      <div className="sw-workbench-root sw-rd-root">
        <TasksWbsView
          readOnly
          projectId="MG-PRJ-88"
          initialData={syncedTasksResponse}
          onUpdateTask={onUpdateTask}
        />
      </div>,
    );
    expect(await screen.findByRole('gridcell', { name: '硬件甲' }, { timeout: 5000 })).toBeTruthy();
    expect(roView.container.querySelector('[data-edit-task="TSK-MG04-901"]')).toBeNull();
    expect(roView.container.querySelector('[data-add-subtask="TSK-MG04-901"]')).toBeNull();
  });
});
