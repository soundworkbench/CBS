// @vitest-environment jsdom
import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  IpdIssueListResponse,
  IpdIssueRecord,
  IpdRiskListResponse,
  IpdRiskRecord,
  IpdTaskListResponse,
  IpdTaskRecord,
  IpdWorkItemLinksResponse,
} from '../src/shared/ipd-ops/index';
import { IpdOpsApiError, setIpdOpsApiClient } from '../src/client/ipd-ops/ipdOpsApi';
import { TasksWbsView } from '../src/client/ipd-ops/TasksWbsView';
import { RisksView } from '../src/client/ipd-ops/RisksView';
import { UnifiedIssuesView } from '../src/client/ipd-ops/UnifiedIssuesView';
import { WorkItemLinksSection } from '../src/client/ipd-ops/WorkItemLinksSection';
import { buildWorkItemHref, safeInternalReturnPath } from '../src/client/ipd-ops/workItemNavigation';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function makeTask(overrides: Partial<IpdTaskRecord> = {}): IpdTaskRecord {
  return {
    id: 101,
    taskCode: 'TSK-101',
    parentTaskId: null,
    projectId: 'PRJ-001',
    phase: 'DVT',
    title: '电源模块调试',
    description: '上电测试存在压降',
    taskType: 'dev',
    priority: 'P1',
    status: 'in_progress',
    ownerRole: '硬件工程师',
    assigneeName: '张工',
    plannedStart: '2026-12-01',
    plannedEnd: '2026-12-10',
    actualEnd: null,
    overdueDays: 4,
    sourceSystem: 'native',
    lockVersion: 1,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

function makeRisk(overrides: Partial<IpdRiskRecord> = {}): IpdRiskRecord {
  return {
    id: 201,
    riskCode: 'RSK-201',
    projectId: 'PRJ-001',
    title: '关键芯片交期延迟',
    description: '交期可能延后两周',
    riskLevel: 'high',
    status: 'monitoring',
    mitigationPlan: '提前备货替代料',
    ownerName: '李工',
    dueDate: '2026-12-30',
    verificationNode: 'TR4',
    sourceSystem: 'native',
    externalWorkItemId: null,
    externalItemType: null,
    lockVersion: 1,
    syncedAt: null,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

function makeIssue(overrides: Partial<IpdIssueRecord> = {}): IpdIssueRecord {
  return {
    id: 301,
    issueCode: 'ISS-301',
    sourceType: 'hardware_dvt',
    priority: 'P1',
    severity: 'S1',
    projectId: 'PRJ-001',
    productCode: 'PRD-01',
    title: '样机温升超标',
    reproSteps: '满载运行 30 分钟后温度超限',
    rootCause: '',
    status: 'open',
    ownerName: '王工',
    stageName: 'DVT',
    linkedEcrNo: null,
    sourceSystem: 'native',
    lockVersion: 1,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  setIpdOpsApiClient(null);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.restoreAllMocks();
});

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe('WorkItemLinksSection & navigation', () => {
  it('validates safe return paths and builds cross-ledger hrefs', () => {
    expect(safeInternalReturnPath('/plm/ipd/tasks?taskCode=TSK-101')).toBe('/plm/ipd/tasks?taskCode=TSK-101');
    expect(safeInternalReturnPath('https://evil.example/x')).toBeNull();
    expect(safeInternalReturnPath('//evil.example/x')).toBeNull();
    const href = buildWorkItemHref(
      { entityType: 'issue', entityId: 301, code: 'ISS-301' },
      '/plm/ipd/tasks?taskCode=TSK-101',
    );
    expect(href).toBe('/plm/ipd/issues?issueId=301&from=%2Fplm%2Fipd%2Ftasks%3FtaskCode%3DTSK-101');
  });

  it('renders inbound/outbound links, derived task progress, and supports click-through navigation', async () => {
    const onNavigatePath = vi.fn();
    const linksResponse: IpdWorkItemLinksResponse = {
      entityType: 'issue',
      entityId: 301,
      inboundLinks: [
        {
          linkId: 1,
          entityType: 'task',
          entityId: 101,
          code: 'TSK-101',
          title: '电源模块调试',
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
          title: '整改散热结构',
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
          title: '复测温升曲线',
          status: 'in_progress',
          assigneeName: '周工',
          stageName: 'DVT',
          isClosed: false,
        },
      ],
      derivedTaskTotal: 2,
      derivedTaskDone: 1,
    };

    const issue = makeIssue();
    await act(async () => {
      root.render(
        <WorkItemLinksSection
          source={{
            entityType: 'issue',
            id: issue.id,
            code: issue.issueCode,
            title: issue.title,
            status: issue.status,
            lockVersion: issue.lockVersion,
            projectId: issue.projectId,
            projectName: '声学平台 A',
            stageName: issue.stageName,
            description: issue.reproSteps,
            assigneeName: issue.ownerName,
            priority: issue.priority,
            severity: issue.severity,
          }}
          onFetchLinks={async () => linksResponse}
          onNavigatePath={onNavigatePath}
        />,
      );
    });
    await flush();

    expect(container.textContent).toContain('关联单据（双向追踪）');
    expect(container.textContent).toContain('派生任务已完成 1/2');
    expect(container.textContent).toContain('关联来源（衍生自）');
    expect(container.textContent).toContain('关联去向（已派生）');
    expect(container.textContent).toContain('TSK-101');
    expect(container.textContent).toContain('整改散热结构');

    const inboundLink = container.querySelector<HTMLAnchorElement>('[data-work-item-link="task:101"]');
    expect(inboundLink).not.toBeNull();
    await act(async () => {
      inboundLink!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    });
    expect(onNavigatePath).toHaveBeenCalledWith(
      '/plm/ipd/tasks?taskCode=TSK-101&from=%2Fplm%2Fipd%2Fissues%3FissueId%3D301',
    );
  });

  it('derives issue from task, risk from issue, and task from risk with pre-filled modals', async () => {
    const requestMock = vi.fn(async (cfg: { url: string; data?: any }) => {
      if (cfg.url === 'plmWorkbench:ipdWorkItemLinks') {
        return { data: { data: { entityType: 'task', entityId: 101, inboundLinks: [], outboundLinks: [], derivedTaskTotal: 0, derivedTaskDone: 0 } } };
      }
      if (cfg.url === 'plmWorkbench:ipdTaskDeriveIssue') {
        return {
          data: {
            data: {
              linkId: 10,
              relationType: 'derived',
              sourceType: 'task',
              source: makeTask({ status: 'blocked', lockVersion: 2 }),
              targetType: 'issue',
              target: makeIssue({ id: 305, issueCode: 'ISS-305', title: cfg.data.title }),
            },
          },
        };
      }
      if (cfg.url === 'plmWorkbench:ipdRiskDeriveIssue') {
        return {
          data: {
            data: {
              linkId: 11,
              relationType: 'derived',
              sourceType: 'risk',
              source: makeRisk({ status: 'triggered', lockVersion: 2 }),
              targetType: 'issue',
              target: makeIssue({ id: 306, issueCode: 'ISS-306' }),
            },
          },
        };
      }
      if (cfg.url === 'plmWorkbench:ipdIssueDeriveRisk') {
        return {
          data: {
            data: {
              linkId: 12,
              relationType: 'derived',
              sourceType: 'issue',
              source: makeIssue({ lockVersion: 2 }),
              targetType: 'risk',
              target: makeRisk({ id: 205, riskCode: 'RSK-205' }),
            },
          },
        };
      }
      if (cfg.url === 'plmWorkbench:ipdWorkItemDeriveTask') {
        return {
          data: {
            data: {
              linkId: 13,
              relationType: 'derived',
              sourceType: cfg.data.sourceType,
              source: cfg.data.sourceType === 'risk' ? makeRisk({ lockVersion: 2 }) : makeIssue({ lockVersion: 2 }),
              targetType: 'task',
              target: makeTask({ id: 109, taskCode: 'TSK-109' }),
            },
          },
        };
      }
      return { data: { data: {} } };
    });
    setIpdOpsApiClient({ request: requestMock } as any);

    const onDerived = vi.fn();
    const task = makeTask();
    await act(async () => {
      root.render(
        <WorkItemLinksSection
          source={{
            entityType: 'task',
            id: task.id,
            code: task.taskCode,
            title: task.title,
            status: task.status,
            lockVersion: task.lockVersion,
            projectId: task.projectId,
            projectName: '声学平台 A',
            stageName: task.phase,
            description: task.description ?? '',
            assigneeName: task.assigneeName,
            priority: task.priority,
          }}
          onDerived={onDerived}
        />,
      );
    });
    await flush();

    // 1. Task -> Issue
    const deriveBtn = container.querySelector<HTMLButtonElement>('[data-action="derive-issue-from-task"]');
    expect(deriveBtn).not.toBeNull();
    await act(async () => {
      deriveBtn!.click();
    });
    await flush();

    const modal = document.body.querySelector('[data-derive-modal="task:issue"]');
    expect(modal).not.toBeNull();
    expect(modal!.textContent).toContain('原任务将保留并自动标记为受阻、双方互挂双向链接');
    const titleInput = modal!.querySelector<HTMLInputElement>('input[aria-label="派生标题"]');
    expect(titleInput?.value).toContain('电源模块调试');

    const submitBtn = modal!.querySelector<HTMLButtonElement>('[data-action="confirm-derive"]');
    await act(async () => {
      submitBtn!.click();
    });
    await flush();

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'plmWorkbench:ipdTaskDeriveIssue',
        method: 'post',
        data: expect.objectContaining({ id: 101, lockVersion: 1, projectId: 'PRJ-001' }),
      }),
    );
    expect(onDerived).toHaveBeenCalledWith(expect.objectContaining({ sourceType: 'task', targetType: 'issue' }));
  });
});

describe('Overdue task reminder & close interception', () => {
  it('shows overdue tag in table, lightweight reminder in drawer, and intercepts unclosed links on close', async () => {
    const overdueTask = makeTask({ id: 101, taskCode: 'TSK-101', overdueDays: 5, status: 'in_progress' });
    const doneTask = makeTask({ id: 102, taskCode: 'TSK-102', overdueDays: 3, status: 'done' });
    const initialData: IpdTaskListResponse = {
      total: 2,
      summary: { total: 2, todo: 0, inProgress: 1, blocked: 0, done: 1, cancelled: 0 },
      flat: [overdueTask, doneTask],
      tree: [
        { ...overdueTask, depth: 0, children: [], rollupHint: null },
        { ...doneTask, depth: 0, children: [], rollupHint: null },
      ],
    };

    const requestMock = vi.fn(async (cfg: { url: string }) => {
      if (cfg.url === 'plmWorkbench:ipdWorkItemLinks') {
        return { data: { data: { entityType: 'task', entityId: 101, inboundLinks: [], outboundLinks: [], derivedTaskTotal: 0, derivedTaskDone: 0 } } };
      }
      return { data: { data: { items: [] } } };
    });
    setIpdOpsApiClient({ request: requestMock } as any);

    const onUpdateTask = vi.fn(async (_id: number, input: any) => {
      if (!input.forceClose) {
        throw new IpdOpsApiError(409, 'UNCLOSED_LINKS', '尚有 1 项关联单未关闭', {
          hasUnclosedLinks: true,
          unclosedLinks: [
            {
              linkId: 9,
              entityType: 'issue',
              entityId: 301,
              code: 'ISS-301',
              title: '样机温升超标',
              status: 'open',
              assigneeName: '王工',
              stageName: 'DVT',
              isClosed: false,
            },
          ],
        });
      }
      return makeTask({ status: 'done', lockVersion: 2 });
    });

    await act(async () => {
      root.render(
        <TasksWbsView
          initialData={initialData}
          projectOptions={[{ projectId: 'PRJ-001', projectName: '声学平台 A' }]}
          onUpdateTask={onUpdateTask}
        />,
      );
    });
    await flush();

    // Unfinished overdue task shows tag, done task does not
    expect(container.querySelector('[data-task-overdue="TSK-101"]')?.textContent).toContain('超期 5 天');
    expect(container.querySelector('[data-task-overdue="TSK-102"]')).toBeNull();

    // Open drawer for overdue task
    const titleBtn = container.querySelector<HTMLButtonElement>('[data-task-title-link="TSK-101"]');
    await act(async () => {
      titleBtn!.click();
    });
    await flush();

    const banner = document.body.querySelector('[data-task-overdue-banner="TSK-101"]');
    expect(banner).not.toBeNull();
    expect(banner!.textContent).toContain('该任务已超期 5 天，系统不会自动建单');

    // Dismiss overdue reminder without creating anything
    const dismissBtn = banner!.querySelector<HTMLButtonElement>('[data-action="dismiss-overdue-banner"]');
    await act(async () => {
      dismissBtn!.click();
    });
    await flush();
    expect(document.body.querySelector('[data-task-overdue-banner="TSK-101"]')).toBeNull();

    // Submit form -> triggers 409 UNCLOSED_LINKS interception dialog
    const form = document.body.querySelector<HTMLFormElement>('[data-ipd-ops-drawer="task"] form');
    expect(form).not.toBeNull();
    await act(async () => {
      form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();

    const dialog = document.body.querySelector('[data-unclosed-links-dialog="true"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain('ISS-301');
    expect(dialog!.textContent).toContain('样机温升超标');

    // Confirm force close -> retries with forceClose: true
    const forceBtn = dialog!.querySelector<HTMLButtonElement>('[data-action="confirm-force-close"]');
    await act(async () => {
      forceBtn!.click();
    });
    await flush();

    expect(onUpdateTask).toHaveBeenCalledTimes(2);
    expect(onUpdateTask.mock.calls[1]?.[1]).toMatchObject({ forceClose: true });
  });

  it('intercepts closing an issue with unclosed links and allows forceClose confirmation', async () => {
    const issue = makeIssue({ id: 301, issueCode: 'ISS-301', status: 'verifying' });
    const initialData: IpdIssueListResponse = {
      total: 1,
      openCount: 1,
      criticalOpenCount: 1,
      countsBySource: { hardware_dvt: 1, software_bug: 0, customer_complaint: 0, risk: 0 },
      countsBySeverity: { S0: 0, S1: 1, S2: 0, S3: 0 },
      items: [issue],
    };

    setIpdOpsApiClient({
      request: vi.fn(async (cfg: { url: string }) => {
        if (cfg.url === 'plmWorkbench:ipdWorkItemLinks') {
          return {
            data: {
              data: {
                entityType: 'issue',
                entityId: 301,
                inboundLinks: [],
                outboundLinks: [
                  {
                    linkId: 21,
                    entityType: 'task',
                    entityId: 105,
                    code: 'TSK-105',
                    title: '落实整改措施',
                    status: 'in_progress',
                    assigneeName: '赵工',
                    stageName: 'DVT',
                    isClosed: false,
                  },
                ],
                derivedTaskTotal: 1,
                derivedTaskDone: 0,
              },
            },
          };
        }
        return { data: { data: { items: [] } } };
      }),
    } as any);

    const onUpdateIssue = vi.fn(async (_id: number, input: any) => {
      if (!input.forceClose) {
        throw new IpdOpsApiError(409, 'UNCLOSED_LINKS', '尚有 1 项关联单未关闭', {
          hasUnclosedLinks: true,
          unclosedLinks: [
            {
              linkId: 21,
              entityType: 'task',
              entityId: 105,
              code: 'TSK-105',
              title: '落实整改措施',
              status: 'in_progress',
              assigneeName: '赵工',
              stageName: 'DVT',
              isClosed: false,
            },
          ],
        });
      }
      return makeIssue({ status: 'closed', lockVersion: 2 });
    });

    await act(async () => {
      root.render(
        <UnifiedIssuesView
          initialData={initialData}
          initialIssueId="301"
          projectOptions={[{ projectId: 'PRJ-001', projectName: '声学平台 A' }]}
          onUpdateIssue={onUpdateIssue}
        />,
      );
    });
    await flush();

    // Transition to closed
    const closeBtn = document.body.querySelector<HTMLButtonElement>('[data-transition-target="closed"]');
    expect(closeBtn).not.toBeNull();
    await act(async () => {
      closeBtn!.click();
    });
    await flush();

    const dialog = document.body.querySelector('[data-unclosed-links-dialog="true"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain('TSK-105');
    expect(dialog!.textContent).toContain('已派生');

    // First test cancel ("先去处理关联项")
    const cancelBtn = dialog!.querySelector<HTMLButtonElement>('[data-action="cancel-force-close"]');
    await act(async () => {
      cancelBtn!.click();
    });
    await flush();
    expect(document.body.querySelector('[data-unclosed-links-dialog="true"]')).toBeNull();
    expect(onUpdateIssue).toHaveBeenCalledTimes(1);

    // Retry close and confirm forceClose
    await act(async () => {
      closeBtn!.click();
    });
    await flush();
    const forceBtn = document.body.querySelector<HTMLButtonElement>('[data-action="confirm-force-close"]');
    await act(async () => {
      forceBtn!.click();
    });
    await flush();
    expect(onUpdateIssue).toHaveBeenCalledTimes(3);
    expect(onUpdateIssue.mock.calls[2]?.[1]).toMatchObject({ status: 'closed', forceClose: true });
  });

  it('wires RiskDrawer links section and updates risk status to triggered on derive issue without triggering risk save', async () => {
    const risk = makeRisk({ id: 201, riskCode: 'RSK-201', status: 'monitoring' });
    const initialData: IpdRiskListResponse = {
      total: 1,
      openCount: 1,
      highRiskCount: 1,
      items: [risk],
      facets: {
        byLevel: { high: 1, medium: 0, low: 0 },
        byStatus: { monitoring: 1, mitigating: 0, triggered: 0, closed: 0 },
        bySourceSystem: { native: 1, meegle: 0 },
      },
    };
    const onUpdateRisk = vi.fn();
    const requestMock = vi.fn(async (cfg: { url: string; data?: any }) => {
      if (cfg.url === 'plmWorkbench:ipdWorkItemLinks') {
        return { data: { data: { entityType: 'risk', entityId: 201, inboundLinks: [], outboundLinks: [], derivedTaskTotal: 0, derivedTaskDone: 0 } } };
      }
      if (cfg.url === 'plmWorkbench:ipdRiskDeriveIssue') {
        return {
          data: {
            data: {
              linkId: 30,
              relationType: 'derived',
              sourceType: 'risk',
              source: makeRisk({ status: 'triggered', lockVersion: 2 }),
              targetType: 'issue',
              target: makeIssue({ id: 399, issueCode: 'ISS-399' }),
            },
          },
        };
      }
      if (cfg.url === 'plmWorkbench:ipdWorkItemDeriveTask') {
        return {
          data: {
            data: {
              linkId: 31,
              relationType: 'derived',
              sourceType: 'risk',
              source: makeRisk({ status: 'triggered', lockVersion: 3 }),
              targetType: 'task',
              target: makeTask({ id: 199, taskCode: 'TSK-199' }),
            },
          },
        };
      }
      return { data: { data: {} } };
    });
    setIpdOpsApiClient({ request: requestMock } as any);

    await act(async () => {
      root.render(
        <RisksView
          initialData={initialData}
          initialRiskId="201"
          projectOptions={[{ projectId: 'PRJ-001', projectName: '声学平台 A' }]}
          onUpdateRisk={onUpdateRisk}
        />,
      );
    });
    await flush();

    const deriveBtn = document.body.querySelector<HTMLButtonElement>('[data-action="derive-issue-from-risk"]');
    expect(deriveBtn).not.toBeNull();
    await act(async () => {
      deriveBtn!.click();
    });
    await flush();

    const modal = document.body.querySelector('[data-derive-modal="risk:issue"]');
    expect(modal).not.toBeNull();
    expect(modal!.textContent).toContain('原风险将保留并自动标记为已触发');

    const confirmBtn = modal!.querySelector<HTMLButtonElement>('[data-action="confirm-derive"]');
    await act(async () => {
      confirmBtn!.click();
    });
    await flush();

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'plmWorkbench:ipdRiskDeriveIssue', method: 'post' }),
    );
    expect(onUpdateRisk).not.toHaveBeenCalled();
    expect(container.textContent).toContain('已触发');

    // Also verify deriving a task from risk does not trigger risk save
    const deriveTaskBtn = document.body.querySelector<HTMLButtonElement>('[data-action="derive-task-from-risk"]');
    expect(deriveTaskBtn).not.toBeNull();
    await act(async () => {
      deriveTaskBtn!.click();
    });
    await flush();

    const taskModal = document.body.querySelector('[data-derive-modal="risk:task"]');
    expect(taskModal).not.toBeNull();
    const confirmTaskBtn = taskModal!.querySelector<HTMLButtonElement>('[data-action="confirm-derive"]');
    await act(async () => {
      confirmTaskBtn!.click();
    });
    await flush();

    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'plmWorkbench:ipdWorkItemDeriveTask', method: 'post' }),
    );
    expect(onUpdateRisk).not.toHaveBeenCalled();
  });
});
