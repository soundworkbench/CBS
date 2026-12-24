// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type {
  IpdIssueListResponse,
  IpdIssueRecord,
  IpdRiskListResponse,
  IpdRiskRecord,
  IpdTaskListResponse,
  IpdTaskRecord,
  WorkItemHistoryResponse,
} from '../src/shared/ipd-ops/index';
import { clearSwrCache } from '../src/client/api/routeCache';
import { setIpdApiClient } from '../src/client/ipd/ipdEngineApi';
import { setIpdOpsApiClient } from '../src/client/ipd-ops/ipdOpsApi';
import { RisksView } from '../src/client/ipd-ops/RisksView';
import { TasksWbsView } from '../src/client/ipd-ops/TasksWbsView';
import { UnifiedIssuesView } from '../src/client/ipd-ops/UnifiedIssuesView';
import { isSafeClientDocUrl } from '../src/client/ipd-ops/WorkItemAttachmentsSection';

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

const credentialUrl = ['https://', 'u', ':', 'p', '@', 'example.invalid/doc'].join('');
const FILE_UUID = '11111111-1111-4111-8111-111111111111';

const sampleTask: IpdTaskRecord = {
  id: 101,
  taskCode: 'TASK-101',
  parentTaskId: null,
  projectId: 'NAT-P1',
  phase: '开发',
  title: '电源板调试',
  description: '完成主控电源上电检查',
  progress: '',
  taskType: 'dev',
  priority: 'P1',
  status: 'in_progress',
  ownerRole: '硬件工程师',
  assigneeName: '成员甲',
  assigneeUserId: '51',
  plannedStart: '2027-01-01',
  plannedEnd: '2027-01-20',
  actualEnd: null,
  sourceSystem: 'native',
  lockVersion: 2,
  createdAt: '2027-01-01T08:00:00.000Z',
  updatedAt: '2027-01-02T08:00:00.000Z',
};

const sampleTaskList: IpdTaskListResponse = {
  total: 1,
  summary: { total: 1, todo: 0, inProgress: 1, blocked: 0, done: 0, cancelled: 0 },
  flat: [sampleTask],
  tree: [{ ...sampleTask, depth: 0, children: [], rollupHint: null }],
};

const sampleIssue: IpdIssueRecord = {
  id: 201,
  issueCode: 'ISS-201',
  sourceType: 'hardware_dvt',
  priority: 'P1',
  severity: 'S1',
  projectId: 'NAT-P1',
  productCode: 'PRD-01',
  title: '温升测试超标',
  reproSteps: '满载运行 30 分钟后超温',
  rootCause: '',
  status: 'open',
  ownerName: '成员甲',
  ownerUserId: '51',
  dueDate: '2027-01-15',
  docLinks: [{ title: '初始测试报告', url: 'https://example.invalid/init-report' }],
  attachmentIds: [],
  linkedEcrNo: null,
  sourceSystem: 'native',
  lockVersion: 3,
  createdAt: '2027-01-01T09:00:00.000Z',
  updatedAt: '2027-01-02T09:00:00.000Z',
};

const sampleIssueList: IpdIssueListResponse = {
  total: 1,
  openCount: 1,
  criticalOpenCount: 1,
  countsBySource: { hardware_dvt: 1, software_bug: 0, customer_complaint: 0, risk: 0 },
  countsBySeverity: { S0: 0, S1: 1, S2: 0, S3: 0 },
  items: [sampleIssue],
};

const sampleRisk: IpdRiskRecord = {
  id: 301,
  riskCode: 'RSK-301',
  projectId: 'NAT-P1',
  title: '关键芯片交期波动',
  description: '主控芯片存在 2 周交期风险',
  riskLevel: 'high',
  status: 'monitoring',
  ownerRole: '项目经理',
  ownerName: '成员甲',
  ownerUserId: '51',
  mitigationPlan: '提前锁料并评估替代料',
  dueDate: '2027-01-25',
  sourceSystem: 'native',
  externalWorkItemId: null,
  externalItemType: null,
  syncedAt: null,
  lockVersion: 2,
  createdAt: '2027-01-01T10:00:00.000Z',
  updatedAt: '2027-01-02T10:00:00.000Z',
};

const sampleRiskList: IpdRiskListResponse = {
  total: 1,
  openCount: 1,
  highRiskCount: 1,
  facets: {
    byLevel: { high: 1, medium: 0, low: 0 },
    byStatus: { monitoring: 1, triggered: 0, mitigating: 0, closed: 0 },
    bySourceSystem: { native: 1, meegle: 0 },
  },
  items: [sampleRisk],
};

function mockHistoryResponse(
  entityType: 'task' | 'risk' | 'issue',
  entityId: number,
): WorkItemHistoryResponse {
  return {
    entityType,
    entityId,
    hasMore: false,
    items: [
      {
        id: 12,
        type: 'progress',
        actorUserId: '51',
        actorName: '成员甲',
        lockVersion: 2,
        changes: [],
        progress: '已完成首轮波形核验',
        docLinks: [{ title: '波形记录', url: 'https://example.invalid/wave' }],
        attachmentIds: [],
        createdAt: '2027-01-02T10:30:00.000Z',
      },
      {
        id: 11,
        type: 'status',
        actorUserId: '51',
        actorName: '成员甲',
        lockVersion: 2,
        changes: [{ field: 'status', label: '状态', before: 'todo', after: 'in_progress' }],
        docLinks: [],
        attachmentIds: [],
        createdAt: '2027-01-02T09:00:00.000Z',
      },
      {
        id: 10,
        type: 'created',
        actorUserId: '51',
        actorName: '成员甲',
        lockVersion: 1,
        changes: [],
        docLinks: [],
        attachmentIds: [],
        createdAt: '2027-01-01T08:00:00.000Z',
      },
    ],
  };
}

afterEach(() => {
  cleanup();
  clearSwrCache();
  setIpdApiClient(null);
  setIpdOpsApiClient(null);
  vi.restoreAllMocks();
});

describe('work item collaboration frontend wiring', () => {
  it('validates safe document URLs and rejects unsafe or credentialed links', () => {
    expect(isSafeClientDocUrl('https://example.invalid/spec?v=1')).toBe(true);
    expect(isSafeClientDocUrl('http://example.invalid/doc')).toBe(true);
    expect(isSafeClientDocUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeClientDocUrl('ftp://example.invalid/file')).toBe(false);
    expect(isSafeClientDocUrl(credentialUrl)).toBe(false);
    expect(isSafeClientDocUrl('https://example.invalid/has space')).toBe(false);
  });

  it('supports issue dueDate in create/list/detail, docLinks, image upload, and history timeline', async () => {
    const opsRequest = vi.fn(async (req: any) => {
      if (req.url === 'plmWorkbench:ipdWorkItemHistory') {
        return { data: mockHistoryResponse('issue', 201) };
      }
      if (req.url === 'plmWorkbench:ipdWorkItemLinks') {
        return { data: { entityType: 'issue', entityId: 201, inboundLinks: [], outboundLinks: [] } };
      }
      return { data: {} };
    });
    setIpdOpsApiClient({ request: opsRequest } as any);

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('attachmentsRegister')) {
        return new Response(JSON.stringify({ data: { id: FILE_UUID } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('attachmentsGet')) {
        return new Response(new Blob(['fake-image'], { type: 'image/png' }), { status: 200 });
      }
      return new Response(JSON.stringify({ data: { items: [], total: 0 } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    if (!URL.createObjectURL) {
      Object.defineProperty(URL, 'createObjectURL', { writable: true, value: vi.fn(() => 'blob:mock-preview') });
    } else {
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-preview');
    }
    if (!URL.revokeObjectURL) {
      Object.defineProperty(URL, 'revokeObjectURL', { writable: true, value: vi.fn() });
    } else {
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    }

    const onCreateIssue = vi.fn(async (input) => ({
      ...sampleIssue,
      id: 202,
      issueCode: 'ISS-202',
      title: input.title,
      dueDate: input.dueDate ?? null,
      docLinks: input.docLinks ?? [],
    }));
    const onUpdateIssue = vi.fn(async (_id, input) => ({
      ...sampleIssue,
      ...input,
      lockVersion: sampleIssue.lockVersion + 1,
    }));

    const { container } = render(
      <UnifiedIssuesView
        projectId="NAT-P1"
        initialData={sampleIssueList}
        onCreateIssue={onCreateIssue}
        onUpdateIssue={onUpdateIssue}
      />,
    );

    // List displays dueDate column
    expect(screen.getByText('截止日期')).toBeTruthy();
    expect(screen.getByText('2027-01-15')).toBeTruthy();

    // Create issue with dueDate & docLinks
    fireEvent.click(container.querySelector('[data-action="open-new-issue"]')!);
    const createDialog = await screen.findByRole('dialog', { name: '登记研发问题 / 缺陷' });
    expect(within(createDialog).getByText('截止前 3 天自动提醒项目经理与负责人')).toBeTruthy();
    fireEvent.change(within(createDialog).getByLabelText('问题标题'), { target: { value: '新增截止日期问题' } });
    fireEvent.change(within(createDialog).getByLabelText('问题截止日期'), { target: { value: '2027-02-01' } });
    fireEvent.change(within(createDialog).getByLabelText('文档链接标题'), { target: { value: '复现日志' } });
    fireEvent.change(within(createDialog).getByLabelText('文档链接地址'), { target: { value: credentialUrl } });
    fireEvent.click(within(createDialog).getByRole('button', { name: '添加链接' }));
    expect(within(createDialog).getByRole('alert').textContent).toContain('http(s)://');

    fireEvent.change(within(createDialog).getByLabelText('文档链接地址'), { target: { value: 'https://example.invalid/repro' } });
    fireEvent.click(within(createDialog).getByRole('button', { name: '添加链接' }));
    fireEvent.click(within(createDialog).getByRole('button', { name: '确认登记' }));

    await waitFor(() => expect(onCreateIssue).toHaveBeenCalledWith(expect.objectContaining({
      title: '新增截止日期问题',
      dueDate: '2027-02-01',
      docLinks: [{ title: '复现日志', url: 'https://example.invalid/repro' }],
    })));

    // Open issue detail drawer
    fireEvent.click(container.querySelector('[data-issue-row="ISS-201"]')!);
    const detailDialog = await screen.findByRole('dialog', { name: 'ISS-201 · 温升测试超标' });
    expect(within(detailDialog).getByText('截止前 3 天自动提醒项目经理与负责人')).toBeTruthy();

    // Existing doc link has target=_blank and rel=noopener noreferrer
    const existingLink = within(detailDialog).getByRole('link', { name: '初始测试报告' });
    expect(existingLink.getAttribute('target')).toBe('_blank');
    expect(existingLink.getAttribute('rel')).toBe('noopener noreferrer');

    // History section loaded
    await waitFor(() => expect(within(detailDialog).getByText('流转与变更历史')).toBeTruthy());
    expect(within(detailDialog).getByText('已完成首轮波形核验')).toBeTruthy();

    // Upload image attachment and update dueDate
    const fileInput = within(detailDialog).getByLabelText('选择图片附件') as HTMLInputElement;
    const pngFile = new File([new Uint8Array([137, 80, 78, 71])], 'scope.png', { type: 'image/png' });
    fireEvent.change(fileInput, { target: { files: [pngFile] } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      '/api/workbenchShell:attachmentsRegister',
      expect.objectContaining({ method: 'POST' }),
    ));

    fireEvent.change(within(detailDialog).getByLabelText('详情截止日期'), { target: { value: '2027-01-22' } });
    fireEvent.click(detailDialog.querySelector('[data-action="save-issue-detail"]')!);

    await waitFor(() => expect(onUpdateIssue).toHaveBeenCalledWith(201, expect.objectContaining({
      dueDate: '2027-01-22',
      attachmentIds: [FILE_UUID],
      lockVersion: 3,
    })));
  });

  it('wires task progress docLinks/attachments validation, history timeline, and assignee notice', async () => {
    const opsRequest = vi.fn(async (req: any) => {
      if (req.url === 'plmWorkbench:ipdWorkItemHistory') {
        return { data: mockHistoryResponse('task', 101) };
      }
      if (req.url === 'plmWorkbench:ipdWorkItemLinks') {
        return { data: { entityType: 'task', entityId: 101, inboundLinks: [], outboundLinks: [] } };
      }
      return { data: {} };
    });
    setIpdOpsApiClient({ request: opsRequest } as any);
    setIpdApiClient({
      request: vi.fn().mockResolvedValue({
        data: { source: 'directory', total: 1, items: [{ userId: '52', name: '成员乙', departmentName: '测试部' }] },
      }),
    } as any);

    const onUpdateTask = vi.fn(async (_id, input) => ({
      ...sampleTask,
      ...input,
      lockVersion: sampleTask.lockVersion + 1,
    }));

    const { container } = render(
      <TasksWbsView
        projectId="NAT-P1"
        initialData={sampleTaskList}
        onUpdateTask={onUpdateTask}
      />,
    );

    fireEvent.click(container.querySelector('[data-edit-task]')!);
    const dialog = await screen.findByRole('dialog', { name: '编辑任务 TASK-101' });

    // History timeline loaded and supports order toggle
    await waitFor(() => expect(within(dialog).getByText('已完成首轮波形核验')).toBeTruthy());
    const toggleBtn = within(dialog).getByRole('button', { name: '按时间倒序' });
    fireEvent.click(toggleBtn);
    expect(within(dialog).getByRole('button', { name: '按时间正序' })).toBeTruthy();

    // Add doc link without progress text -> blocked with clear alert
    fireEvent.change(within(dialog).getByLabelText('文档链接标题'), { target: { value: '调试笔记' } });
    fireEvent.change(within(dialog).getByLabelText('文档链接地址'), { target: { value: 'https://example.invalid/note' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '添加链接' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '保存变更' }));
    expect(within(dialog).getByRole('alert').textContent).toContain('请先填写任务进展内容');
    expect(onUpdateTask).not.toHaveBeenCalled();

    // Fill progress + change assignee -> submits progress, docLinks, and shows Feishu assign feedback
    fireEvent.change(within(dialog).getByLabelText('任务进展'), { target: { value: '完成二次联调' } });
    const picker = within(dialog).getByRole('combobox', { name: '任务责任人' });
    fireEvent.change(picker, { target: { value: '测试' } });
    fireEvent.click(await screen.findByRole('option', { name: '成员乙 · 测试部' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '保存变更' }));

    await waitFor(() => expect(onUpdateTask).toHaveBeenCalledWith(101, expect.objectContaining({
      progress: '完成二次联调',
      docLinks: [{ title: '调试笔记', url: 'https://example.invalid/note' }],
      assigneeName: '成员乙',
      assigneeUserId: '52',
      lockVersion: 2,
    })));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('飞书指派通知'));
  });

  it('renders history section in risk detail drawer while preserving RisksView CollectionView', async () => {
    const opsRequest = vi.fn(async (req: any) => {
      if (req.url === 'plmWorkbench:ipdWorkItemHistory') {
        return { data: mockHistoryResponse('risk', 301) };
      }
      if (req.url === 'plmWorkbench:ipdWorkItemLinks') {
        return { data: { entityType: 'risk', entityId: 301, inboundLinks: [], outboundLinks: [] } };
      }
      return { data: {} };
    });
    setIpdOpsApiClient({ request: opsRequest } as any);

    const { container } = render(
      <RisksView projectId="NAT-P1" initialData={sampleRiskList} />,
    );

    fireEvent.click(container.querySelector('[data-risk-row="RSK-301"]')!);
    const dialog = await screen.findByRole('dialog', { name: 'RSK-301 · 风险详情' });
    await waitFor(() => expect(within(dialog).getByText('流转与变更历史')).toBeTruthy());
    expect(within(dialog).getByText('创建了该单据')).toBeTruthy();
  });
});
