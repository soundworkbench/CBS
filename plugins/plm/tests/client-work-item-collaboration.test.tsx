// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type {
  IpdIssueListResponse,
  IpdRiskListResponse,
  IpdTaskListResponse,
  WorkItemHistoryResponse,
} from '../src/shared/ipd-ops/index';
import { UnifiedIssuesView } from '../src/client/ipd-ops/UnifiedIssuesView';
import { TasksWbsView } from '../src/client/ipd-ops/TasksWbsView';
import { RisksView } from '../src/client/ipd-ops/RisksView';
import { WorkItemResourcesSection } from '../src/client/ipd-ops/WorkItemResourcesSection';
import { WorkItemHistorySection } from '../src/client/ipd-ops/WorkItemHistorySection';
import { setIpdOpsApiClient } from '../src/client/ipd-ops/ipdOpsApi';
import {
  isSafeClientDocUrl,
  setWorkItemCollabApiClient,
} from '../src/client/ipd-ops/workItemCollaborationApi';
import { clearSwrCache } from '../src/client/api/routeCache';

const CREDENTIAL_URL = ['https://', 'u', ':', 'p', '@', 'example.invalid/doc'].join('');
const ATT_ID_1 = '11111111-1111-4111-8111-111111111111';
const ATT_ID_2 = '22222222-2222-4222-8222-222222222222';

afterEach(() => {
  cleanup();
  clearSwrCache();
  setIpdOpsApiClient(null);
  setWorkItemCollabApiClient(null);
  vi.restoreAllMocks();
});

const baseIssueData: IpdIssueListResponse = {
  total: 1,
  openCount: 1,
  criticalOpenCount: 1,
  countsBySource: { hardware_dvt: 1, software_bug: 0, customer_complaint: 0, risk: 0 },
  countsBySeverity: { S0: 0, S1: 1, S2: 0, S3: 0 },
  items: [
    {
      id: 41,
      issueCode: 'ISS-2026-041',
      sourceType: 'hardware_dvt',
      priority: 'P1',
      severity: 'S1',
      projectId: 'PRJ-01',
      productCode: 'PRD-01',
      title: '低温启动偶发异常',
      reproSteps: '零下 10 度冷机启动',
      rootCause: '',
      status: 'open',
      ownerName: '示例甲',
      dueDate: '2026-12-30',
      docLinks: [{ title: '测试记录表', url: 'https://example.invalid/test-log' }],
      attachmentIds: [ATT_ID_1],
      linkedEcrNo: null,
      sourceSystem: 'native',
      lockVersion: 2,
      createdAt: '2026-12-20T08:00:00.000Z',
      updatedAt: '2026-12-21T09:00:00.000Z',
    },
  ],
};

const baseTaskData: IpdTaskListResponse = {
  total: 1,
  summary: { total: 1, todo: 0, inProgress: 1, blocked: 0, done: 0, cancelled: 0 },
  flat: [
    {
      id: 71,
      taskCode: 'TSK-2026-071',
      parentTaskId: null,
      projectId: 'PRJ-01',
      phase: '开发',
      title: '完成电源板热仿真',
      description: '验证满载温升',
      progress: '已完成初版仿真',
      taskType: 'dev',
      priority: 'P1',
      status: 'in_progress',
      ownerRole: '硬件工程师',
      assigneeName: '示例甲',
      plannedStart: '2026-12-20',
      plannedEnd: '2026-12-28',
      actualEnd: null,
      sourceSystem: 'native',
      lockVersion: 3,
      createdAt: '2026-12-20T08:00:00.000Z',
      updatedAt: '2026-12-21T09:00:00.000Z',
    },
  ],
  tree: [
    {
      id: 71,
      taskCode: 'TSK-2026-071',
      parentTaskId: null,
      projectId: 'PRJ-01',
      phase: '开发',
      title: '完成电源板热仿真',
      description: '验证满载温升',
      progress: '已完成初版仿真',
      taskType: 'dev',
      priority: 'P1',
      status: 'in_progress',
      ownerRole: '硬件工程师',
      assigneeName: '示例甲',
      plannedStart: '2026-12-20',
      plannedEnd: '2026-12-28',
      actualEnd: null,
      sourceSystem: 'native',
      lockVersion: 3,
      createdAt: '2026-12-20T08:00:00.000Z',
      updatedAt: '2026-12-21T09:00:00.000Z',
      depth: 0,
      children: [],
      rollupHint: null,
    },
  ],
};

const baseRiskData: IpdRiskListResponse = {
  total: 1,
  openCount: 1,
  highRiskCount: 1,
  facets: {
    byLevel: { high: 1, medium: 0, low: 0 },
    byStatus: { monitoring: 1, mitigating: 0, triggered: 0, closed: 0 },
    bySourceSystem: { native: 1, meegle: 0 },
  },
  items: [
    {
      id: 91,
      riskCode: 'RSK-2026-091',
      projectId: 'PRJ-01',
      title: '关键传感器交期延长',
      description: '上游排产紧张',
      riskLevel: 'high',
      probability: 'high',
      impact: 'high',
      mitigationPlan: '导入二供样品验证',
      ownerName: '示例乙',
      ownerRole: '项目经理',
      verificationNode: 'DVT',
      dueDate: '2026-12-31',
      status: 'monitoring',
      sourceSystem: 'native',
      externalWorkItemId: null,
      externalItemType: null,
      lockVersion: 2,
      syncedAt: null,
      createdAt: '2026-12-20T08:00:00.000Z',
      updatedAt: '2026-12-21T09:00:00.000Z',
    },
  ],
};

function makeHistoryResponse(entityType: 'task' | 'risk' | 'issue', entityId: number): WorkItemHistoryResponse {
  return {
    entityType,
    entityId,
    hasMore: false,
    items: [
      {
        id: 202,
        type: entityType === 'task' ? 'progress' : 'status',
        actorUserId: '51',
        actorName: '成员甲',
        lockVersion: 2,
        changes: entityType === 'task' ? [] : [{ field: 'status', label: '状态', before: 'open', after: 'fixing' }],
        ...(entityType === 'task' ? { progress: '第二轮热仿真通过，温升下降 6 度' } : {}),
        docLinks: [{ title: '仿真报告', url: 'https://example.invalid/thermal-report' }],
        attachmentIds: [],
        createdAt: '2026-12-22T10:30:00.000Z',
      },
      {
        id: 201,
        type: 'created',
        actorUserId: '51',
        actorName: '成员甲',
        lockVersion: 1,
        changes: [],
        docLinks: [],
        attachmentIds: [],
        createdAt: '2026-12-20T08:00:00.000Z',
      },
    ],
  };
}

describe('Work item collaboration frontend wiring (Batch 2)', () => {
  it('validates safe http(s) doc URLs and rejects credentialed or script URLs', () => {
    expect(isSafeClientDocUrl('https://example.invalid/spec')).toBe(true);
    expect(isSafeClientDocUrl('http://example.invalid/report')).toBe(true);
    expect(isSafeClientDocUrl(CREDENTIAL_URL)).toBe(false);
    expect(isSafeClientDocUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeClientDocUrl('ftp://example.invalid/file')).toBe(false);
  });

  it('supports issue dueDate creation, table display, detail editing, doc links, and history', async () => {
    const createIssue = vi.fn(async (input) => ({
      ...baseIssueData.items[0]!,
      id: 42,
      issueCode: 'ISS-2026-042',
      title: input.title,
      dueDate: input.dueDate ?? null,
      docLinks: input.docLinks ?? [],
      attachmentIds: [],
      lockVersion: 1,
    }));
    const updateIssue = vi.fn(async (_id, patch) => ({
      ...baseIssueData.items[0]!,
      ...patch,
      lockVersion: 3,
    }));
    const collabReq = vi.fn(async (cfg: any) => {
      if (cfg.url === 'plmWorkbench:ipdWorkItemHistory') {
        return { data: { data: makeHistoryResponse('issue', 41) } };
      }
      if (cfg.url === 'workbenchShell:attachmentsGet') {
        return { data: new Blob(['img'], { type: 'image/png' }) };
      }
      return { data: { data: { entityType: 'issue', entityId: 41, inboundLinks: [], outboundLinks: [], derivedTaskTotal: 0, derivedTaskDone: 0 } } };
    });
    setIpdOpsApiClient({ request: collabReq } as any);
    setWorkItemCollabApiClient({ request: collabReq } as any);

    const { container } = render(
      <UnifiedIssuesView
        projectId="PRJ-01"
        initialData={baseIssueData}
        onCreateIssue={createIssue}
        onUpdateIssue={updateIssue}
      />,
    );

    // Table shows dueDate column and value
    await vi.waitFor(() => {
      expect(container.querySelector('[data-slot="collection-grid-list"]')).toBeTruthy();
      expect(screen.getByText('截止日期')).toBeTruthy();
      expect(screen.getByText('2026-12-30')).toBeTruthy();
    }, { timeout: 5000 });

    // Open create drawer, set dueDate & docLink, verify reminder hint
    fireEvent.click(screen.getByRole('button', { name: '登记问题' }));
    const createDialog = await screen.findByRole('dialog', { name: '登记研发问题 / 缺陷' });
    expect(within(createDialog).getByText('截止前 3 天自动提醒项目经理与负责人')).toBeTruthy();
    fireEvent.change(within(createDialog).getByLabelText('问题标题'), { target: { value: '新增蓝牙断连' } });
    fireEvent.change(within(createDialog).getByLabelText('问题截止日期'), { target: { value: '2027-01-15' } });
    fireEvent.change(within(createDialog).getByLabelText('文档链接标题'), { target: { value: '抓包日志' } });
    fireEvent.change(within(createDialog).getByLabelText('文档链接地址'), { target: { value: 'https://example.invalid/ble-log' } });
    fireEvent.click(within(createDialog).getByRole('button', { name: '添加链接' }));
    fireEvent.click(within(createDialog).getByRole('button', { name: '确认登记' }));

    await waitFor(() =>
      expect(createIssue).toHaveBeenCalledWith(
        expect.objectContaining({
          title: '新增蓝牙断连',
          dueDate: '2027-01-15',
          docLinks: [{ title: '抓包日志', url: 'https://example.invalid/ble-log' }],
        }),
      ),
    );

    // Open issue detail drawer: dueDate, existing docLink with rel="noopener noreferrer", and history
    fireEvent.click(container.querySelector('[data-issue-row="ISS-2026-041"]')!);
    const detailDialog = await screen.findByRole('dialog', { name: 'ISS-2026-041 · 低温启动偶发异常' });
    const existingLink = within(detailDialog).getByRole('link', { name: '测试记录表' });
    expect(existingLink.getAttribute('target')).toBe('_blank');
    expect(existingLink.getAttribute('rel')).toBe('noopener noreferrer');
    expect(await within(detailDialog).findByText('流转与变更历史')).toBeTruthy();
    expect(await within(detailDialog).findByText('状态流转')).toBeTruthy();

    fireEvent.change(within(detailDialog).getByLabelText('详情截止日期'), { target: { value: '2027-01-20' } });
    fireEvent.click(within(detailDialog).getByRole('button', { name: '保存根因与信息' }));
    await waitFor(() =>
      expect(updateIssue).toHaveBeenCalledWith(
        41,
        expect.objectContaining({ dueDate: '2027-01-20', lockVersion: 2 }),
      ),
    );
  });

  it('submits task progress doc links & image attachments and shows progress history timeline', async () => {
    const updateTask = vi.fn(async (_id, input) => ({
      ...baseTaskData.flat[0]!,
      ...input,
      lockVersion: 4,
    }));
    const collabReq = vi.fn(async (cfg: any) => {
      if (cfg.url === 'plmWorkbench:ipdWorkItemHistory') {
        return { data: { data: makeHistoryResponse('task', 71) } };
      }
      return { data: { data: { entityType: 'task', entityId: 71, inboundLinks: [], outboundLinks: [], derivedTaskTotal: 0, derivedTaskDone: 0 } } };
    });
    setIpdOpsApiClient({ request: collabReq } as any);
    setWorkItemCollabApiClient({ request: collabReq } as any);

    const { container } = render(
      <TasksWbsView projectId="PRJ-01" initialData={baseTaskData} onUpdateTask={updateTask} />,
    );

    await waitFor(() => {
      expect(container.querySelector('[data-edit-task="TSK-2026-071"]')).toBeTruthy();
    }, { timeout: 5000 });
    fireEvent.click(container.querySelector('[data-edit-task="TSK-2026-071"]')!);
    expect(await screen.findByText('流转与变更历史')).toBeTruthy();
    expect(await screen.findByText('第二轮热仿真通过，温升下降 6 度')).toBeTruthy();

    // Add a doc link to task progress and submit
    fireEvent.change(screen.getByLabelText('文档链接标题'), { target: { value: '温升测试数据' } });
    fireEvent.change(screen.getByLabelText('文档链接地址'), { target: { value: 'https://example.invalid/thermal-v2' } });
    fireEvent.click(screen.getByRole('button', { name: '添加链接' }));
    fireEvent.click(screen.getByRole('button', { name: '保存变更' }));

    await waitFor(() =>
      expect(updateTask).toHaveBeenCalledWith(
        71,
        expect.objectContaining({
          progress: '已完成初版仿真',
          docLinks: [{ title: '温升测试数据', url: 'https://example.invalid/thermal-v2' }],
          lockVersion: 3,
        }),
      ),
    );
  });

  it('renders risk history section in RiskDrawer and toggles chronological order', async () => {
    const collabReq = vi.fn(async (cfg: any) => {
      if (cfg.url === 'plmWorkbench:ipdWorkItemHistory') {
        return { data: { data: makeHistoryResponse('risk', 91) } };
      }
      return { data: { data: { entityType: 'risk', entityId: 91, inboundLinks: [], outboundLinks: [], derivedTaskTotal: 0, derivedTaskDone: 0 } } };
    });
    setIpdOpsApiClient({ request: collabReq } as any);
    setWorkItemCollabApiClient({ request: collabReq } as any);

    const { container } = render(<RisksView projectId="PRJ-01" initialData={baseRiskData} />);
    await vi.waitFor(() => expect(container.querySelector('[data-risk-row="RSK-2026-091"]')).toBeTruthy(), { timeout: 5000 });
    fireEvent.click(container.querySelector('[data-risk-row="RSK-2026-091"]')!);

    const riskDialog = await screen.findByRole('dialog', { name: 'RSK-2026-091 · 风险详情' });
    expect(await within(riskDialog).findByText('流转与变更历史')).toBeTruthy();
    const toggleBtn = within(riskDialog).getByRole('button', { name: '倒序（最新在前）' });
    fireEvent.click(toggleBtn);
    expect(within(riskDialog).getByRole('button', { name: '正序（最早在前）' })).toBeTruthy();
  });

  it('rejects credentialed doc URLs and supports uploading and previewing image attachments', async () => {
    const onDocLinksChange = vi.fn();
    const onAttachmentIdsChange = vi.fn();
    const onUploadImage = vi.fn(async () => ({
      id: ATT_ID_2,
      previewUrl: 'data:image/png;base64,iVBORw0KGgo=',
    }));

    const { rerender } = render(
      <WorkItemResourcesSection
        entityType="issue"
        entityId={41}
        docLinks={[]}
        onDocLinksChange={onDocLinksChange}
        attachmentIds={[]}
        onAttachmentIdsChange={onAttachmentIdsChange}
        onUploadImage={onUploadImage}
      />,
    );

    fireEvent.change(screen.getByLabelText('文档链接标题'), { target: { value: '非法链接' } });
    fireEvent.change(screen.getByLabelText('文档链接地址'), { target: { value: CREDENTIAL_URL } });
    fireEvent.click(screen.getByRole('button', { name: '添加链接' }));
    expect(screen.getByRole('alert').textContent).toContain('不含账号信息的 http(s) 地址');
    expect(onDocLinksChange).not.toHaveBeenCalled();

    const fileInput = screen.getByLabelText('上传图片附件') as HTMLInputElement;
    const png = new File(['fake'], 'shot.png', { type: 'image/png' });
    fireEvent.change(fileInput, { target: { files: [png] } });
    await waitFor(() => expect(onUploadImage).toHaveBeenCalledWith('issue', 41, png));
    expect(onAttachmentIdsChange).toHaveBeenCalledWith([ATT_ID_2]);

    rerender(
      <WorkItemResourcesSection
        entityType="issue"
        entityId={41}
        docLinks={[]}
        onDocLinksChange={onDocLinksChange}
        attachmentIds={[ATT_ID_2]}
        onAttachmentIdsChange={onAttachmentIdsChange}
        onUploadImage={onUploadImage}
        onLoadImageUrl={async () => ({ url: 'data:image/png;base64,iVBORw0KGgo=', revoke: false })}
      />,
    );

    const previewBtn = await screen.findByRole('button', { name: '预览图片附件 1' });
    fireEvent.click(previewBtn);
    const modal = await screen.findByRole('dialog', { name: '图片附件预览' });
    expect(modal).toBeTruthy();
    fireEvent.click(within(modal).getByRole('button', { name: '关闭图片预览' }));
    expect(screen.queryByRole('dialog', { name: '图片附件预览' })).toBeNull();
  });

  it('renders WorkItemHistorySection empty state gracefully', async () => {
    render(
      <WorkItemHistorySection
        entityType="task"
        entityId={71}
        onLoadHistory={async () => ({ entityType: 'task', entityId: 71, items: [], hasMore: false })}
      />,
    );
    expect(await screen.findByText('暂无流转与变更记录')).toBeTruthy();
  });

  it('does not overwrite issue B attachments when issue A upload completes after switching drawers', async () => {
    let resolveUpload!: (value: { data: { data: { id: string } } }) => void;
    const uploadDeferred = new Promise<{ data: { data: { id: string } } }>((resolve) => {
      resolveUpload = resolve;
    });
    const deletedIds: string[] = [];
    const collabReq = vi.fn(async (cfg: any) => {
      if (cfg.url === 'workbenchShell:attachmentsRegister') {
        return uploadDeferred;
      }
      if (cfg.url === 'workbenchShell:attachmentsDelete') {
        deletedIds.push(cfg.data?.id);
        return { data: { data: { ok: true } } };
      }
      if (cfg.url === 'plmWorkbench:ipdWorkItemHistory') {
        return { data: { data: makeHistoryResponse('issue', Number(cfg.params?.entityId ?? 41)) } };
      }
      if (cfg.url === 'workbenchShell:attachmentsGet') {
        return { data: new Blob(['img'], { type: 'image/png' }) };
      }
      return { data: { data: { entityType: 'issue', entityId: 41, inboundLinks: [], outboundLinks: [], derivedTaskTotal: 0, derivedTaskDone: 0 } } };
    });
    setIpdOpsApiClient({ request: collabReq } as any);
    setWorkItemCollabApiClient({ request: collabReq } as any);

    const twoIssuesData: IpdIssueListResponse = {
      ...baseIssueData,
      total: 2,
      openCount: 2,
      criticalOpenCount: 2,
      countsBySource: { hardware_dvt: 2, software_bug: 0, customer_complaint: 0, risk: 0 },
      countsBySeverity: { S0: 0, S1: 2, S2: 0, S3: 0 },
      items: [
        baseIssueData.items[0]!,
        {
          ...baseIssueData.items[0]!,
          id: 42,
          issueCode: 'ISS-2026-042',
          title: '问题 B 无附件',
          attachmentIds: [],
          docLinks: [],
          lockVersion: 1,
        },
      ],
    };
    const updateIssue = vi.fn(async (id, patch) => ({
      ...(twoIssuesData.items.find((i) => i.id === id) ?? twoIssuesData.items[1]!),
      ...patch,
      lockVersion: 2,
    }));

    const { container } = render(
      <UnifiedIssuesView
        projectId="PRJ-01"
        initialData={twoIssuesData}
        onUpdateIssue={updateIssue}
      />,
    );

    // Open Issue A and start uploading an image
    await vi.waitFor(() => expect(container.querySelector('[data-slot="collection-grid-list"] [data-issue-row="ISS-2026-041"]')).toBeTruthy(), { timeout: 5000 });
    fireEvent.click(container.querySelector('[data-issue-row="ISS-2026-041"]')!);
    const dialogA = await screen.findByRole('dialog', { name: 'ISS-2026-041 · 低温启动偶发异常' });
    const fileInputA = within(dialogA).getByLabelText('上传图片附件') as HTMLInputElement;
    const png = new File(['fake'], 'issue-a.png', { type: 'image/png' });
    fireEvent.change(fileInputA, { target: { files: [png] } });
    await waitFor(() =>
      expect(collabReq).toHaveBeenCalledWith(
        expect.objectContaining({ url: 'workbenchShell:attachmentsRegister' }),
      ),
    );

    // Close Issue A drawer and open Issue B drawer while A's upload is still in flight
    fireEvent.click(within(dialogA).getByRole('button', { name: '关闭抽屉' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'ISS-2026-041 · 低温启动偶发异常' })).toBeNull());
    fireEvent.click(container.querySelector('[data-issue-row="ISS-2026-042"]')!);
    const dialogB = await screen.findByRole('dialog', { name: 'ISS-2026-042 · 问题 B 无附件' });
    expect(within(dialogB).getByText('暂无图片附件')).toBeTruthy();

    // Now resolve Issue A's in-flight upload
    resolveUpload({ data: { data: { id: ATT_ID_2 } } });
    await waitFor(() => expect(deletedIds).toContain(ATT_ID_2));

    // Issue B must NOT show Issue A's attachments or newly uploaded image
    expect(within(dialogB).getByText('暂无图片附件')).toBeTruthy();
    expect(dialogB.querySelector(`[data-work-item-attachment="${ATT_ID_1}"]`)).toBeNull();
    expect(dialogB.querySelector(`[data-work-item-attachment="${ATT_ID_2}"]`)).toBeNull();

    // Saving Issue B must NOT submit Issue A's attachmentIds
    fireEvent.change(within(dialogB).getByLabelText('详情根因分析'), { target: { value: '确认 B 根因' } });
    fireEvent.click(within(dialogB).getByRole('button', { name: '保存根因与信息' }));
    await waitFor(() => expect(updateIssue).toHaveBeenCalledWith(42, expect.objectContaining({ rootCause: '确认 B 根因' })));
    const submittedPatch = updateIssue.mock.calls[0]?.[1];
    expect(submittedPatch?.attachmentIds).toBeUndefined();
  });

  it('ignores stale upload result when WorkItemResourcesSection switches entityId in place', async () => {
    let resolveUpload!: (value: { id: string; previewUrl: string }) => void;
    const onUploadImage = vi.fn(
      () => new Promise<{ id: string; previewUrl: string }>((resolve) => { resolveUpload = resolve; }),
    );
    const onAttachmentIdsChange = vi.fn();
    const deleteSpy = vi.fn(async () => ({ data: { data: { ok: true } } }));
    setWorkItemCollabApiClient({ request: deleteSpy } as any);

    const { rerender } = render(
      <WorkItemResourcesSection
        entityType="issue"
        entityId={41}
        docLinks={[]}
        attachmentIds={[ATT_ID_1]}
        onAttachmentIdsChange={onAttachmentIdsChange}
        onUploadImage={onUploadImage}
      />,
    );

    const fileInput = screen.getByLabelText('上传图片附件') as HTMLInputElement;
    fireEvent.change(fileInput, { target: { files: [new File(['fake'], 'a.png', { type: 'image/png' })] } });
    await waitFor(() => expect(onUploadImage).toHaveBeenCalledTimes(1));

    rerender(
      <WorkItemResourcesSection
        entityType="issue"
        entityId={42}
        docLinks={[]}
        attachmentIds={[]}
        onAttachmentIdsChange={onAttachmentIdsChange}
        onUploadImage={onUploadImage}
      />,
    );

    resolveUpload({ id: ATT_ID_2, previewUrl: 'data:image/png;base64,iVBORw0KGgo=' });
    await waitFor(() =>
      expect(deleteSpy).toHaveBeenCalledWith(
        expect.objectContaining({ url: 'workbenchShell:attachmentsDelete', data: { id: ATT_ID_2 } }),
      ),
    );
    expect(onAttachmentIdsChange).not.toHaveBeenCalled();
  });
});
