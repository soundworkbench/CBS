// @vitest-environment jsdom
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  IpdIssueListResponse,
  IpdIssueRecord,
  IpdRiskRecord,
  IpdTaskListResponse,
  IpdTaskRecord,
  WorkItemDocLink,
  WorkItemHistoryResponse,
} from '../src/shared/ipd-ops/index';
import { setIpdOpsApiClient } from '../src/client/ipd-ops/ipdOpsApi';
import { isSafeWorkItemDocUrl } from '../src/client/ipd-ops/workItemAttachmentApi';
import { WorkItemAttachmentsSection } from '../src/client/ipd-ops/WorkItemAttachmentsSection';
import { WorkItemHistorySection } from '../src/client/ipd-ops/WorkItemHistorySection';
import { RiskDrawer } from '../src/client/ipd-ops/RiskDrawer';
import { TasksWbsView, UnifiedIssuesView } from '../src/client/ipd-ops/index';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  setIpdOpsApiClient(null);
  vi.restoreAllMocks();
});

async function flushMicrotasks(rounds = 4) {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function makeIssue(overrides: Partial<IpdIssueRecord> = {}): IpdIssueRecord {
  return {
    id: 101,
    issueCode: 'ISS-2026-101',
    sourceType: 'hardware_dvt',
    priority: 'P1',
    severity: 'S1',
    projectId: 'PRJ-DEMO5104',
    productCode: 'P-5104',
    title: 'DVT 整机电源纹波超标',
    reproSteps: '满载老化 30 分钟后触发',
    rootCause: '',
    status: 'open',
    ownerName: '张工',
    dueDate: '2026-12-30',
    docLinks: [{ title: '示波器波形报告', url: 'https://docs.example.invalid/wave-101' }],
    attachmentIds: [],
    linkedEcrNo: null,
    sourceSystem: 'native',
    lockVersion: 2,
    createdAt: '2026-12-20T08:00:00.000Z',
    updatedAt: '2026-12-22T09:00:00.000Z',
    ...overrides,
  };
}

function makeTask(overrides: Partial<IpdTaskRecord> = {}): IpdTaskRecord {
  return {
    id: 201,
    taskCode: 'TSK-2026-201',
    parentTaskId: null,
    projectId: 'PRJ-DEMO5104',
    phase: 'DVT',
    title: '完成主板电源整改验证',
    description: '核查 DC-DC 滤波电容方案',
    progress: '',
    taskType: 'dev',
    priority: 'P1',
    status: 'in_progress',
    ownerRole: '硬件工程师',
    assigneeName: '李工',
    plannedStart: '2026-12-20',
    plannedEnd: '2026-12-28',
    actualEnd: null,
    sourceSystem: 'native',
    lockVersion: 3,
    createdAt: '2026-12-20T08:00:00.000Z',
    updatedAt: '2026-12-22T09:00:00.000Z',
    ...overrides,
  };
}

function makeRisk(overrides: Partial<IpdRiskRecord> = {}): IpdRiskRecord {
  return {
    id: 301,
    riskCode: 'RSK-2026-301',
    projectId: 'PRJ-DEMO5104',
    title: '关键芯片交期波动',
    description: '主控芯片交期延长两周',
    riskLevel: 'high',
    status: 'monitoring',
    ownerName: '王工',
    mitigationPlan: '启动二供替代验证',
    dueDate: '2026-12-29',
    ownerRole: '项目经理',
    verificationNode: null,
    linkedTaskId: null,
    linkedTaskCode: null,
    sourceSystem: 'native',
    externalWorkItemId: null,
    externalItemType: null,
    syncedAt: null,
    lockVersion: 2,
    createdAt: '2026-12-20T08:00:00.000Z',
    updatedAt: '2026-12-22T09:00:00.000Z',
    ...overrides,
  };
}

function makeHistoryResponse(entityType: 'task' | 'risk' | 'issue', entityId: number): WorkItemHistoryResponse {
  return {
    entityType,
    entityId,
    hasMore: false,
    items: [
      {
        id: 20,
        type: 'progress',
        actorUserId: 'u-1',
        actorName: '张工',
        lockVersion: 3,
        changes: [],
        progress: '已完成第一轮纹波复测，下降 40%',
        docLinks: [{ title: '复测记录', url: 'https://docs.example.invalid/retest' }],
        attachmentIds: [],
        createdAt: '2026-12-22T10:30:00.000Z',
      },
      {
        id: 19,
        type: 'status',
        actorUserId: 'u-2',
        actorName: '李工',
        lockVersion: 2,
        changes: [{ field: 'status', label: '状态', before: 'open', after: 'fixing' }],
        docLinks: [],
        attachmentIds: [],
        createdAt: '2026-12-21T09:00:00.000Z',
      },
      {
        id: 18,
        type: 'created',
        actorUserId: 'u-2',
        actorName: '李工',
        lockVersion: 1,
        changes: [],
        docLinks: [],
        attachmentIds: [],
        createdAt: '2026-12-20T08:00:00.000Z',
      },
    ],
  };
}

describe('WorkItem collaboration frontend wiring (Item #1266 Batch 2)', () => {
  it('validates safe http(s) doc URLs and rejects script or embedded-credential URLs', () => {
    const credentialUrl = ['https://', 'u', ':', 'p', '@', 'example.invalid/doc'].join('');
    const scriptUrl = ['java', 'script:alert(1)'].join('');
    expect(isSafeWorkItemDocUrl('https://docs.example.invalid/spec')).toBe(true);
    expect(isSafeWorkItemDocUrl('http://intranet.example.invalid/report')).toBe(true);
    expect(isSafeWorkItemDocUrl(credentialUrl)).toBe(false);
    expect(isSafeWorkItemDocUrl(scriptUrl)).toBe(false);
    expect(isSafeWorkItemDocUrl('https://docs.example.invalid/with space')).toBe(false);
  });

  it('adds, opens, validates, deletes doc links and uploads/previews image attachments', async () => {
    const credentialUrl = ['https://', 'u', ':', 'p', '@', 'example.invalid/doc'].join('');
    const onUploadFile = vi.fn().mockResolvedValue({
      id: '11111111-1111-4111-8111-111111111111',
      dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    });

    function Harness() {
      const [links, setLinks] = React.useState<WorkItemDocLink[]>([]);
      const [attachments, setAttachments] = React.useState<string[]>([]);
      return (
        <WorkItemAttachmentsSection
          entityType="issue"
          entityId={101}
          docLinks={links}
          attachmentIds={attachments}
          onDocLinksChange={setLinks}
          onAttachmentIdsChange={setAttachments}
          onUploadFile={onUploadFile}
        />
      );
    }

    act(() => {
      root.render(<Harness />);
    });

    const titleInput = container.querySelector<HTMLInputElement>('input[aria-label="文档链接标题"]')!;
    const urlInput = container.querySelector<HTMLInputElement>('input[aria-label="文档链接地址"]')!;
    const addBtn = container.querySelector<HTMLButtonElement>('[data-action="add-doc-link"]')!;

    // Reject credential URL
    act(() => {
      fireEvent.change(titleInput, { target: { value: '非法链接' } });
      fireEvent.change(urlInput, { target: { value: credentialUrl } });
      fireEvent.click(addBtn);
    });
    expect(container.querySelector('[data-attachments-error="true"]')?.textContent).toContain('http(s)');

    // Add valid doc link
    act(() => {
      fireEvent.change(titleInput, { target: { value: 'DVT 测试报告' } });
      fireEvent.change(urlInput, { target: { value: 'https://docs.example.invalid/dvt' } });
      fireEvent.click(addBtn);
    });

    const anchor = container.querySelector<HTMLAnchorElement>('[data-doc-links-list="true"] a');
    expect(anchor).toBeTruthy();
    expect(anchor?.getAttribute('href')).toBe('https://docs.example.invalid/dvt');
    expect(anchor?.getAttribute('target')).toBe('_blank');
    expect(anchor?.getAttribute('rel')).toBe('noopener noreferrer');

    // Upload image attachment
    const fileInput = container.querySelector<HTMLInputElement>('[data-input="attachment-file"]')!;
    const imgFile = new File([new Uint8Array([137, 80, 78, 71])], 'waveform.png', { type: 'image/png' });
    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [imgFile] } });
    });
    await flushMicrotasks();

    expect(onUploadFile).toHaveBeenCalledWith('issue', 101, imgFile);
    const thumb = container.querySelector('[data-work-item-attachment="11111111-1111-4111-8111-111111111111"]');
    expect(thumb).toBeTruthy();

    // Open and close preview lightbox
    const previewBtn = container.querySelector<HTMLButtonElement>('[data-action="preview-attachment"]')!;
    act(() => {
      fireEvent.click(previewBtn);
    });
    expect(document.body.querySelector('[data-attachment-lightbox="true"]')).toBeTruthy();
    act(() => {
      fireEvent.click(document.body.querySelector<HTMLButtonElement>('button[aria-label="关闭图片预览"]')!);
    });
    expect(document.body.querySelector('[data-attachment-lightbox="true"]')).toBeNull();

    // Delete doc link & attachment
    act(() => {
      fireEvent.click(container.querySelector<HTMLButtonElement>('[data-action="remove-doc-link"]')!);
      fireEvent.click(container.querySelector<HTMLButtonElement>('[data-action="remove-attachment"]')!);
    });
    expect(container.querySelector('[data-doc-links-list="true"]')).toBeNull();
    expect(container.querySelector('[data-attachment-thumbs="true"]')).toBeNull();
  });

  it('renders WorkItemHistorySection with reverse/chronological sort toggle and progress timeline', async () => {
    const onLoadHistory = vi.fn().mockResolvedValue(makeHistoryResponse('task', 201));

    act(() => {
      root.render(
        <WorkItemHistorySection
          entityType="task"
          entityId={201}
          onLoadHistory={onLoadHistory}
        />,
      );
    });
    await flushMicrotasks();

    expect(onLoadHistory).toHaveBeenCalledWith('task', 201, { limit: 50, offset: 0 });
    const entriesDesc = Array.from(container.querySelectorAll<HTMLLIElement>('[data-history-entry]'))
      .map((el) => el.getAttribute('data-history-entry'));
    expect(entriesDesc).toEqual(['20', '19', '18']);
    expect(container.textContent).toContain('已完成第一轮纹波复测，下降 40%');
    expect(container.textContent).toContain('状态：');

    const toggleBtn = container.querySelector<HTMLButtonElement>('[data-action="toggle-history-order"]')!;
    expect(toggleBtn.textContent).toContain('时间倒序');
    act(() => {
      fireEvent.click(toggleBtn);
    });
    expect(toggleBtn.textContent).toContain('时间正序');
    const entriesAsc = Array.from(container.querySelectorAll<HTMLLIElement>('[data-history-entry]'))
      .map((el) => el.getAttribute('data-history-entry'));
    expect(entriesAsc).toEqual(['18', '19', '20']);
  });

  it('shows dueDate column, dueDate reminder hint, docLinks and history in UnifiedIssuesView', async () => {
    const mockRequest = vi.fn(async (opts: { url?: string; params?: Record<string, unknown> }) => {
      if (opts.url === 'plmWorkbench:ipdWorkItemHistory') {
        return { data: makeHistoryResponse('issue', 101) };
      }
      if (opts.url === 'plmWorkbench:ipdWorkItemLinks') {
        return { data: { entityType: 'issue', entityId: 101, inboundLinks: [], outboundLinks: [] } };
      }
      return { data: {} };
    });
    setIpdOpsApiClient({ request: mockRequest } as any);

    const issue = makeIssue();
    const initialData: IpdIssueListResponse = {
      total: 1,
      openCount: 1,
      criticalOpenCount: 1,
      countsBySource: { hardware_dvt: 1, software_bug: 0, customer_complaint: 0, risk: 0 },
      countsBySeverity: { S0: 0, S1: 1, S2: 0, S3: 0 },
      items: [issue],
    };
    const onUpdateIssue = vi.fn(async (_id, input) => ({
      ...issue,
      dueDate: input.dueDate ?? issue.dueDate,
      docLinks: input.docLinks ?? issue.docLinks,
      lockVersion: issue.lockVersion + 1,
    }));

    act(() => {
      root.render(
        <UnifiedIssuesView
          projectId="PRJ-DEMO5104"
          initialData={initialData}
          onUpdateIssue={onUpdateIssue}
        />,
      );
    });
    await flushMicrotasks();

    // Table shows due date column & value
    expect(container.textContent).toContain('截止日期');
    expect(container.querySelector('[data-issue-due-date="2026-12-30"]')?.textContent).toBe('2026-12-30');

    // Open detail drawer
    const rowBtn = container.querySelector<HTMLButtonElement>('[data-issue-row="ISS-2026-101"]')!;
    act(() => {
      fireEvent.click(rowBtn);
    });
    await flushMicrotasks();

    expect(document.body.textContent).toContain('截止前 3 天自动提醒项目经理与负责人');
    expect(document.body.textContent).toContain('流转与变更历史');
    expect(document.body.querySelector('[data-work-item-attachments="issue"]')).toBeTruthy();

    // Update dueDate and save
    const dueInput = document.body.querySelector<HTMLInputElement>('input[aria-label="详情截止日期"]')!;
    act(() => {
      fireEvent.change(dueInput, { target: { value: '2027-01-05' } });
    });
    const saveBtn = document.body.querySelector<HTMLButtonElement>('[data-action="save-issue-detail"]')!;
    await act(async () => {
      fireEvent.click(saveBtn);
    });
    await flushMicrotasks();

    expect(onUpdateIssue).toHaveBeenCalledWith(
      101,
      expect.objectContaining({ dueDate: '2027-01-05', lockVersion: 2 }),
    );
  });

  it('requires task progress text when submitting progress docLinks in TaskEditDrawer', async () => {
    const mockRequest = vi.fn(async (opts: { url?: string }) => {
      if (opts.url === 'plmWorkbench:ipdWorkItemHistory') {
        return { data: makeHistoryResponse('task', 201) };
      }
      if (opts.url === 'plmWorkbench:ipdWorkItemLinks') {
        return { data: { entityType: 'task', entityId: 201, inboundLinks: [], outboundLinks: [] } };
      }
      return { data: {} };
    });
    setIpdOpsApiClient({ request: mockRequest } as any);

    const task = makeTask();
    const initialData: IpdTaskListResponse = {
      total: 1,
      summary: { total: 1, todo: 0, inProgress: 1, blocked: 0, done: 0, cancelled: 0 },
      flat: [task],
      tree: [{ ...task, depth: 0, children: [], rollupHint: null }],
    };
    const onUpdateTask = vi.fn(async (_id, input) => ({
      ...task,
      progress: input.progress ?? task.progress,
      lockVersion: task.lockVersion + 1,
    }));

    act(() => {
      root.render(
        <TasksWbsView
          projectId="PRJ-DEMO5104"
          initialData={initialData}
          initialTaskCode="TSK-2026-201"
          onUpdateTask={onUpdateTask}
        />,
      );
    });
    await flushMicrotasks();

    expect(document.body.querySelector('[data-work-item-history="task:201"]')).toBeTruthy();
    expect(document.body.querySelector('[data-work-item-attachments="task"]')).toBeTruthy();

    // Add doc link without progress text -> blocked with alert
    const titleInput = document.body.querySelector<HTMLInputElement>('input[aria-label="文档链接标题"]')!;
    const urlInput = document.body.querySelector<HTMLInputElement>('input[aria-label="文档链接地址"]')!;
    const addBtn = document.body.querySelector<HTMLButtonElement>('[data-action="add-doc-link"]')!;
    act(() => {
      fireEvent.change(titleInput, { target: { value: '整改记录' } });
      fireEvent.change(urlInput, { target: { value: 'https://docs.example.invalid/fix-201' } });
      fireEvent.click(addBtn);
    });

    const saveBtn = document.body.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    await act(async () => {
      fireEvent.click(saveBtn);
    });
    expect(document.body.querySelector('[data-task-progress-error="true"]')?.textContent).toContain('请先填写任务进展');
    expect(onUpdateTask).not.toHaveBeenCalled();

    // Fill progress and submit
    const progressArea = document.body.querySelector<HTMLTextAreaElement>('textarea[aria-label="任务进展"]')!;
    act(() => {
      fireEvent.change(progressArea, { target: { value: '已更换滤波电容并复测通过' } });
    });
    await act(async () => {
      fireEvent.click(saveBtn);
    });
    await flushMicrotasks();

    expect(onUpdateTask).toHaveBeenCalledWith(
      201,
      expect.objectContaining({
        progress: '已更换滤波电容并复测通过',
        docLinks: [{ title: '整改记录', url: 'https://docs.example.invalid/fix-201' }],
      }),
    );
  });

  it('mounts WorkItemHistorySection and assignment notification hint inside RiskDrawer', async () => {
    const mockRequest = vi.fn(async (opts: { url?: string }) => {
      if (opts.url === 'plmWorkbench:ipdWorkItemHistory') {
        return { data: makeHistoryResponse('risk', 301) };
      }
      if (opts.url === 'plmWorkbench:ipdWorkItemLinks') {
        return { data: { entityType: 'risk', entityId: 301, inboundLinks: [], outboundLinks: [] } };
      }
      return { data: {} };
    });
    setIpdOpsApiClient({ request: mockRequest } as any);

    const risk = makeRisk();
    act(() => {
      root.render(
        <RiskDrawer
          open
          editing={risk}
          projectId="PRJ-DEMO5104"
          projectOptions={[{ projectId: 'PRJ-DEMO5104', projectName: 'DEMO5104' }]}
          readOnly={false}
          isDrawerReadOnly={false}
          synced={false}
          canMove={false}
          moved={false}
          busy={false}
          taskAction={null}
          probability="medium"
          impact="high"
          onProbabilityChange={() => {}}
          onImpactChange={() => {}}
          drawerError={null}
          types={{ items: [], choices: () => [], label: (v: string) => v } as any}
          riskType=""
          formTitle={risk.title}
          formLevel={risk.riskLevel}
          formStatus={risk.status}
          formProjectId={risk.projectId ?? ''}
          formDueDate={risk.dueDate ?? ''}
          formOwner={null}
          formMitigation={risk.mitigationPlan}
          formDesc={risk.description}
          onRiskTypeChange={() => {}}
          onTitleChange={() => {}}
          onLevelChange={() => {}}
          onStatusChange={() => {}}
          onProjectIdChange={() => {}}
          onDueDateChange={() => {}}
          onOwnerChange={() => {}}
          onMitigationChange={() => {}}
          onDescChange={() => {}}
          onSave={(e) => e.preventDefault()}
          onDelete={() => {}}
          onClose={() => {}}
        />,
      );
    });
    await flushMicrotasks();

    expect(document.body.textContent).toContain('创建或变更责任人后将自动发送飞书通知');
    expect(document.body.querySelector('[data-work-item-history="risk:301"]')).toBeTruthy();
    expect(document.body.textContent).toContain('流转与变更历史');
  });
});
