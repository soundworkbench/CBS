// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  IpdOpsApiError,
  setIpdOpsApiClient,
} from '../src/client/ipd-ops/ipdOpsApi';
import { RisksView } from '../src/client/ipd-ops/RisksView';
import { TasksWbsView } from '../src/client/ipd-ops/TasksWbsView';
import { UnifiedIssuesView } from '../src/client/ipd-ops/UnifiedIssuesView';
import { WorkItemLinksSection } from '../src/client/ipd-ops/WorkItemLinksSection';
import type {
  IpdIssueListResponse,
  IpdIssueRecord,
  IpdRiskListResponse,
  IpdRiskRecord,
  IpdTaskListResponse,
  IpdTaskRecord,
  IpdWorkItemLinksResponse,
} from '../src/shared/ipd-ops/index';
import { chooseOption } from './rd-select';

afterEach(() => {
  cleanup();
  setIpdOpsApiClient(null);
});

function makeTask(overrides: Partial<IpdTaskRecord> = {}): IpdTaskRecord {
  return {
    id: 101,
    taskCode: 'TSK-101',
    projectId: 'PRJ-A',
    parentTaskId: null,
    title: '射频阻抗匹配调试',
    description: '需完成 2.4G 天线匹配',
    progress: '',
    phase: 'DVT',
    taskType: 'dev',
    priority: 'P1',
    status: 'in_progress',
    ownerRole: '硬件工程师',
    assigneeUserId: 'u1',
    assigneeName: '张工',
    assigneeDepartmentName: '硬件部',
    plannedStart: '2026-12-01',
    plannedEnd: '2026-12-15',
    actualEnd: null,
    estimatedHours: 16,
    loggedHours: 8,
    sourceSystem: 'native',
    externalWorkItemId: null,
    externalItemType: null,
    sourceRiskId: null,
    lockVersion: 2,
    syncedAt: null,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

function makeTaskData(tasks: IpdTaskRecord[]): IpdTaskListResponse {
  return {
    total: tasks.length,
    summary: {
      total: tasks.length,
      todo: tasks.filter((t) => t.status === 'todo').length,
      inProgress: tasks.filter((t) => t.status === 'in_progress').length,
      blocked: tasks.filter((t) => t.status === 'blocked').length,
      done: tasks.filter((t) => t.status === 'done').length,
      cancelled: tasks.filter((t) => t.status === 'cancelled').length,
    },
    flat: tasks,
    tree: tasks.map((t) => ({ ...t, depth: 0, children: [], rollupHint: null })),
  };
}

function makeRisk(overrides: Partial<IpdRiskRecord> = {}): IpdRiskRecord {
  return {
    id: 201,
    riskCode: 'RSK-201',
    projectId: 'PRJ-A',
    title: '功放芯片交期延误',
    description: '主供交期从 8 周延长至 14 周',
    riskLevel: 'high',
    probability: 'high',
    impact: 'high',
    verificationNode: 'EVT',
    mitigationPlan: '导入二供替代料',
    ownerUserId: 'u2',
    ownerName: '李工',
    ownerDepartmentName: '供应链',
    dueDate: '2026-12-30',
    status: 'monitoring',
    sourceSystem: 'native',
    externalWorkItemId: null,
    externalItemType: null,
    lockVersion: 3,
    syncedAt: null,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

function makeRiskData(items: IpdRiskRecord[]): IpdRiskListResponse {
  return {
    total: items.length,
    openCount: items.filter((r) => r.status !== 'closed').length,
    highRiskCount: items.filter((r) => r.riskLevel === 'high').length,
    facets: {
      byLevel: { high: items.length, medium: 0, low: 0 },
      byStatus: { monitoring: items.length, mitigating: 0, triggered: 0, closed: 0 },
      bySourceSystem: { native: items.length, meegle: 0 },
    },
    items,
  };
}

function makeIssue(overrides: Partial<IpdIssueRecord> = {}): IpdIssueRecord {
  return {
    id: 301,
    issueCode: 'ISS-301',
    projectId: 'PRJ-A',
    sourceType: 'hardware_dvt',
    severity: 'S1',
    priority: 'P1',
    productCode: '7001001',
    title: '低温冷启动偶发死机',
    reproSteps: '-20℃ 冷箱静置 2 小时后上电复现',
    rootCause: '晶振起振裕量不足',
    stageName: 'DVT',
    status: 'fixing',
    ownerUserId: 'u3',
    ownerName: '王工',
    ownerDepartmentName: '硬件部',
    linkedEcrNo: null,
    sourceSystem: 'native',
    externalWorkItemId: null,
    externalItemType: null,
    lockVersion: 4,
    syncedAt: null,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

function makeIssueData(items: IpdIssueRecord[]): IpdIssueListResponse {
  return {
    total: items.length,
    openCount: items.filter((i) => i.status !== 'closed').length,
    criticalOpenCount: items.filter((i) => i.severity === 'S0' || i.severity === 'S1').length,
    countsBySource: { hardware_dvt: items.length, software_bug: 0, customer_complaint: 0, risk: 0 },
    countsBySeverity: { S0: 0, S1: items.length, S2: 0, S3: 0 },
    items,
  };
}

describe('任务/风险/问题双向关联与派生前端接线', () => {
  it('renders bidirectional links, derived task progress, and supports direct navigation', async () => {
    const navigate = vi.fn();
    const linksRes: IpdWorkItemLinksResponse = {
      entityType: 'issue',
      entityId: 301,
      inboundLinks: [
        {
          linkId: 1,
          entityType: 'task',
          entityId: 101,
          code: 'TSK-101',
          title: '射频阻抗匹配调试',
          status: 'blocked',
          assigneeName: '张工',
          stageName: 'DVT',
          isClosed: false,
        },
      ],
      outboundLinks: [
        {
          linkId: 2,
          entityType: 'task',
          entityId: 102,
          code: 'TSK-102',
          title: '落实应对措施：更换晶振',
          status: 'done',
          assigneeName: '赵工',
          stageName: 'DVT',
          isClosed: true,
        },
        {
          linkId: 3,
          entityType: 'task',
          entityId: 103,
          code: 'TSK-103',
          title: '高低温回归验证',
          status: 'in_progress',
          assigneeName: '钱工',
          stageName: 'DVT',
          isClosed: false,
        },
      ],
      derivedTaskTotal: 2,
      derivedTaskDone: 1,
    };

    render(
      <WorkItemLinksSection
        source={{
          entityType: 'issue',
          id: 301,
          lockVersion: 4,
          projectId: 'PRJ-A',
          projectLabel: '声学平台 A',
          code: 'ISS-301',
          title: '低温冷启动偶发死机',
          assignee: { name: '王工' },
          severity: 'S1',
          priority: 'P1',
        }}
        status="fixing"
        onLoadLinks={vi.fn().mockResolvedValue(linksRes)}
        onNavigatePath={navigate}
      />,
    );

    expect(await screen.findByText('关联单据（双向追踪）')).toBeTruthy();
    expect(screen.getByText('派生任务：已完成 1/2')).toBeTruthy();
    expect(screen.getByText('关联来源（衍生自）（1）')).toBeTruthy();
    expect(screen.getByText('关联去向（已派生）（2）')).toBeTruthy();

    const inboundLink = document.querySelector<HTMLAnchorElement>('[data-work-item-link="task:101"]')!;
    expect(inboundLink.getAttribute('href')).toContain('/plm/ipd/tasks?taskCode=TSK-101');
    fireEvent.click(inboundLink);
    expect(navigate).toHaveBeenCalledWith(expect.stringContaining('/plm/ipd/tasks?taskCode=TSK-101'));
  });

  it('shows overdue tag in task list, reminder bar in task drawer, and derives issue marking task blocked', async () => {
    const overdueTask = makeTask({ overdueDays: 5 });
    const derivedSource = makeTask({ overdueDays: 5, status: 'blocked', lockVersion: 3 });
    const derivedIssue = makeIssue({ id: 399, issueCode: 'ISS-399', title: '射频阻抗匹配调试受阻引发问题' });

    const request = vi.fn().mockImplementation(async (cfg: any) => {
      if (cfg.url === 'plmWorkbench:ipdWorkItemLinks') {
        const calls = request.mock.calls.filter((c) => c[0].url === 'plmWorkbench:ipdWorkItemLinks').length;
        return {
          data: {
            entityType: 'task',
            entityId: 101,
            inboundLinks: [],
            outboundLinks: calls > 1
              ? [{
                  linkId: 9,
                  entityType: 'issue',
                  entityId: 399,
                  code: 'ISS-399',
                  title: derivedIssue.title,
                  status: 'open',
                  assigneeName: '张工',
                  stageName: 'DVT',
                  isClosed: false,
                }]
              : [],
            derivedTaskTotal: 0,
            derivedTaskDone: 0,
          },
        };
      }
      if (cfg.url === 'plmWorkbench:ipdTaskDeriveIssue') {
        return {
          data: {
            linkId: 9,
            relationType: 'derived',
            sourceType: 'task',
            source: derivedSource,
            targetType: 'issue',
            target: derivedIssue,
          },
        };
      }
      return { data: {} };
    });
    setIpdOpsApiClient({ request } as any);

    render(<TasksWbsView initialData={makeTaskData([overdueTask])} />);

    await waitFor(() => {
      expect(screen.getByText('超期 5 天')).toBeTruthy();
      expect(document.querySelector('[data-task-row="TSK-101"]')).toBeTruthy();
    }, { timeout: 5000 });

    fireEvent.click(document.querySelector('[data-task-row="TSK-101"]')!);
    const reminder = await screen.findByText(
      '该任务已超期 5 天，系统不会自动建单，请由负责人判断是否需要派生问题或风险',
    );
    expect(reminder).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '一键派生问题' }));
    const dialog = await screen.findByRole('dialog', { name: '从研发任务派生问题' });
    expect(within(dialog).getByText('原任务将保留并自动标记为受阻、双方互挂双向链接')).toBeTruthy();
    expect((within(dialog).getByLabelText('派生标题') as HTMLInputElement).value).toBe('射频阻抗匹配调试受阻引发问题');

    fireEvent.click(within(dialog).getByRole('button', { name: '确认派生问题' }));

    await waitFor(() => {
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'plmWorkbench:ipdTaskDeriveIssue',
          method: 'post',
        }),
      );
    });
    expect(await screen.findByText('ISS-399')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '暂不派生（忽略本次提醒）' }));
    expect(screen.queryByText('该任务已超期 5 天，系统不会自动建单，请由负责人判断是否需要派生问题或风险')).toBeNull();
  });

  it('intercepts closing a task with unclosed links and passes forceClose: true on confirmation', async () => {
    const task = makeTask();
    const updateTask = vi.fn().mockResolvedValue(makeTask({ status: 'done', lockVersion: 3 }));
    const request = vi.fn().mockImplementation(async (cfg: any) => {
      if (cfg.url === 'plmWorkbench:ipdWorkItemLinks') {
        return {
          data: {
            entityType: 'task',
            entityId: 101,
            inboundLinks: [],
            outboundLinks: [
              {
                linkId: 5,
                entityType: 'issue',
                entityId: 301,
                code: 'ISS-301',
                title: '低温冷启动偶发死机',
                status: 'fixing',
                assigneeName: '王工',
                stageName: 'DVT',
                isClosed: false,
              },
            ],
            derivedTaskTotal: 0,
            derivedTaskDone: 0,
          },
        };
      }
      if (cfg.url === 'plmWorkbench:ipdWorkItemCloseCheck') {
        return {
          data: {
            hasUnclosedLinks: true,
            unclosedLinks: [
              {
                linkId: 5,
                entityType: 'issue',
                entityId: 301,
                code: 'ISS-301',
                title: '低温冷启动偶发死机',
                status: 'fixing',
                assigneeName: '王工',
                stageName: 'DVT',
                isClosed: false,
              },
            ],
          },
        };
      }
      return { data: {} };
    });
    setIpdOpsApiClient({ request } as any);

    render(<TasksWbsView initialData={makeTaskData([task])} onUpdateTask={updateTask} />);

    await waitFor(() => {
      expect(document.querySelector('[data-task-row="TSK-101"]')).toBeTruthy();
    }, { timeout: 5000 });
    fireEvent.click(document.querySelector('[data-task-row="TSK-101"]')!);
    await screen.findByText('关联单据（双向追踪）');

    await chooseOption(screen.getByRole('combobox', { name: '编辑任务状态' }), 'done');
    fireEvent.click(screen.getByRole('button', { name: '保存变更' }));

    const confirmDialog = await screen.findByRole('alertdialog');
    expect(within(confirmDialog).getByText('存在 1 项未闭环关联单')).toBeTruthy();
    expect(within(confirmDialog).getByText('ISS-301')).toBeTruthy();
    expect(within(confirmDialog).getByText('已派生')).toBeTruthy();
    expect(updateTask).not.toHaveBeenCalled();

    fireEvent.click(within(confirmDialog).getByRole('button', { name: '确认仍要关闭' }));

    await waitFor(() => {
      expect(updateTask).toHaveBeenCalledWith(
        101,
        expect.objectContaining({ status: 'done', forceClose: true }),
      );
    });
  });

  it('derives issue from risk (marking risk triggered) and derives risk/task from issue with close interception', async () => {
    const risk = makeRisk();
    const triggeredRisk = makeRisk({ status: 'triggered', lockVersion: 4 });
    const issue = makeIssue({ status: 'verifying' });
    const request = vi.fn().mockImplementation(async (cfg: any) => {
      if (cfg.url === 'plmWorkbench:ipdWorkItemLinks') {
        return {
          data: {
            entityType: cfg.params.entityType,
            entityId: cfg.params.entityId,
            inboundLinks: [],
            outboundLinks: [],
            derivedTaskTotal: 0,
            derivedTaskDone: 0,
          },
        };
      }
      if (cfg.url === 'plmWorkbench:ipdRiskDeriveIssue') {
        return {
          data: {
            linkId: 21,
            relationType: 'derived',
            sourceType: 'risk',
            source: triggeredRisk,
            targetType: 'issue',
            target: issue,
          },
        };
      }
      if (cfg.url === 'plmWorkbench:ipdIssueDeriveRisk') {
        return {
          data: {
            linkId: 22,
            relationType: 'derived',
            sourceType: 'issue',
            source: makeIssue({ status: 'verifying', lockVersion: 5 }),
            targetType: 'risk',
            target: risk,
          },
        };
      }
      if (cfg.url === 'plmWorkbench:ipdWorkItemDeriveTask') {
        const isRisk = cfg.data?.sourceType === 'risk';
        return {
          data: {
            linkId: isRisk ? 24 : 23,
            relationType: 'derived',
            sourceType: isRisk ? 'risk' : 'issue',
            source: isRisk
              ? makeRisk({ status: 'triggered', lockVersion: 5 })
              : makeIssue({ status: 'verifying', lockVersion: 6 }),
            targetType: 'task',
            target: makeTask(),
          },
        };
      }
      if (cfg.url === 'plmWorkbench:ipdWorkItemCloseCheck') {
        return { data: { hasUnclosedLinks: false, unclosedLinks: [] } };
      }
      return { data: {} };
    });
    setIpdOpsApiClient({ request } as any);

    const { unmount } = render(<RisksView initialData={makeRiskData([risk])} initialRiskId="201" />);
    await screen.findByText('关联单据（双向追踪）');
    fireEvent.click(screen.getByRole('button', { name: '派生问题' }));
    const riskDialog = await screen.findByRole('dialog', { name: '从项目风险派生问题' });
    expect(within(riskDialog).getByText('原风险将保留并自动标记为已触发、双方互挂双向链接')).toBeTruthy();
    fireEvent.click(within(riskDialog).getByRole('button', { name: '确认派生问题' }));
    await waitFor(() => {
      expect(request).toHaveBeenCalledWith(expect.objectContaining({ url: 'plmWorkbench:ipdRiskDeriveIssue' }));
    });
    expect(request).not.toHaveBeenCalledWith(expect.objectContaining({ url: 'plmWorkbench:ipdRisksUpdate' }));

    // Risk -> Task should also not trigger risk update
    fireEvent.click(screen.getByRole('button', { name: '派生任务' }));
    const riskTaskDialog = await screen.findByRole('dialog', { name: '从项目风险派生任务' });
    fireEvent.click(within(riskTaskDialog).getByRole('button', { name: '确认派生任务' }));
    await waitFor(() => {
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'plmWorkbench:ipdWorkItemDeriveTask',
          data: expect.objectContaining({ sourceType: 'risk' }),
        }),
      );
    });
    expect(request).not.toHaveBeenCalledWith(expect.objectContaining({ url: 'plmWorkbench:ipdRisksUpdate' }));
    unmount();

    const updateIssue = vi
      .fn()
      .mockRejectedValueOnce(
        new IpdOpsApiError(409, 'UNCLOSED_LINKS', '尚有 1 项关联单未关闭', {
          hasUnclosedLinks: true,
          unclosedLinks: [
            {
              linkId: 23,
              entityType: 'task',
              entityId: 101,
              code: 'TSK-101',
              title: '射频阻抗匹配调试',
              status: 'in_progress',
              assigneeName: '张工',
              stageName: 'DVT',
              isClosed: false,
            },
          ],
        }),
      )
      .mockResolvedValueOnce(makeIssue({ status: 'closed', lockVersion: 7 }));

    render(
      <UnifiedIssuesView
        initialData={makeIssueData([issue])}
        initialIssueId="301"
        onUpdateIssue={updateIssue}
      />,
    );

    await screen.findByText('关联单据（双向追踪）');

    // Issue -> Risk
    fireEvent.click(screen.getByRole('button', { name: '派生风险' }));
    const issueRiskDialog = await screen.findByRole('dialog', { name: '从问题缺陷派生风险' });
    expect(within(issueRiskDialog).getByText('原问题继续闭环、双方互挂双向链接')).toBeTruthy();
    fireEvent.click(within(issueRiskDialog).getByRole('button', { name: '确认派生风险' }));
    await waitFor(() => {
      expect(request).toHaveBeenCalledWith(expect.objectContaining({ url: 'plmWorkbench:ipdIssueDeriveRisk' }));
    });

    // Issue -> Task
    fireEvent.click(screen.getByRole('button', { name: '派生任务' }));
    const issueTaskDialog = await screen.findByRole('dialog', { name: '从问题缺陷派生任务' });
    fireEvent.click(within(issueTaskDialog).getByRole('button', { name: '确认派生任务' }));
    await waitFor(() => {
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'plmWorkbench:ipdWorkItemDeriveTask',
          data: expect.objectContaining({ sourceType: 'issue' }),
        }),
      );
    });

    // Close issue -> 409 UNCLOSED_LINKS fallback -> forceClose: true
    fireEvent.click(screen.getByRole('button', { name: '流转至「已闭环」' }));
    const closeDialog = await screen.findByRole('alertdialog');
    expect(within(closeDialog).getByText('TSK-101')).toBeTruthy();
    fireEvent.click(within(closeDialog).getByRole('button', { name: '确认仍要关闭' }));

    await waitFor(() => {
      expect(updateIssue).toHaveBeenLastCalledWith(
        301,
        expect.objectContaining({ status: 'closed', forceClose: true }),
      );
    });
  });
});
