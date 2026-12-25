// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectDetailNodeSheet } from '../src/client/components/ProjectDetailNodeSheet';
import { NativeNodeDeliverablesCard } from '../src/client/ipd/NativeNodeDeliverablesCard';
import { ProjectDocsWorkspace } from '../src/client/ipd/ProjectDocsWorkspace';
import { setIpdApiClient } from '../src/client/ipd/ipdEngineApi';
import { ConfigCenter } from '../src/client/admin-config/ConfigCenter';
import { setAccessControlApiClient } from '../src/client/access-control/accessControlApi';
import { defaults } from '../src/server/admin-config/runtime';
import type {
  IpdAgentDeliverableRecord,
  IpdWorkflowNodeDetail,
  ProjectDocsListResultDto,
  StageDeliverableReviewsResultDto,
} from '../src/client/ipd/ipdClientTypes';
import type { WorkflowNode } from '../src/shared/types';
import { nativeProject } from './fixtures/projectDetail';

vi.mock('../src/client/collab-ops/index', () => ({ EntityCommentThread: () => null }));

afterEach(() => {
  cleanup();
  setIpdApiClient(null);
  setAccessControlApiClient(null);
  vi.restoreAllMocks();
});

function makeWorkflowNode(overrides: Partial<WorkflowNode> = {}): WorkflowNode {
  return {
    k: 'design_task',
    pk: 'concept',
    t: '2.1',
    n: '声学方案设计',
    st: '概念',
    bd: 'eng',
    g: 0,
    rl: '声学工程师',
    ow: ['张工'],
    s: 'not_started',
    dl: 0,
    du: 10,
    es: '2026-12-01',
    ef: '2026-12-10',
    as: '',
    af: '',
    rf: 0,
    rc: 0,
    sp: 0,
    dv: [],
    pr: [],
    nx: [],
    ...overrides,
  };
}

function makeNodeDetail(overrides: Partial<IpdWorkflowNodeDetail> = {}): IpdWorkflowNodeDetail {
  return {
    id: 101,
    projectWorkItemId: nativeProject.id,
    nodeKey: 'design_task',
    code: '2.1',
    name: '声学方案设计',
    stageKey: 'concept',
    stageLabel: '概念',
    laneKey: 'eng',
    nodeType: 'activity',
    status: 'not_started',
    source: 'native',
    ownerRole: '声学工程师',
    ownerName: '张工',
    isTailoredOut: false,
    plannedStart: '2026-12-01',
    plannedEnd: '2026-12-10',
    actualStart: null,
    actualEnd: null,
    progressDone: 0,
    progressTotal: 0,
    lockVersion: 1,
    deliverables: [],
    criteria: [],
    comments: [],
    auditLogs: [],
    ...overrides,
  };
}

function makeDeliverableRecord(
  overrides: Partial<IpdAgentDeliverableRecord> = {},
): IpdAgentDeliverableRecord {
  return {
    id: 301,
    projectId: nativeProject.id,
    nodeKey: 'design_task',
    deliverableName: '声学仿真报告',
    artifactKind: 'document',
    artifactRefId: 'DOC-301',
    isRequired: true,
    status: 'draft',
    contentMarkdown: null,
    artifactUrl: null,
    aiDraftMeta: null,
    lockVersion: 1,
    lastVerifiedStatus: 'pending',
    attachments: [],
    updatedAt: '2026-12-20T09:00:00Z',
    ...overrides,
  };
}

function makeDocsList(): ProjectDocsListResultDto {
  return {
    project: {
      projectId: nativeProject.id,
      name: nativeProject.n,
      stage: 'concept',
      status: 'open',
      source: 'native',
    },
    stages: [
      { stageKey: 'concept', stageLabel: '概念', nodeCount: 2, uploadedCount: 2, totalCount: 2 },
      { stageKey: 'develop', stageLabel: '开发', nodeCount: 1, uploadedCount: 1, totalCount: 1 },
    ],
    nodes: [
      {
        nodeKey: 'design_task',
        code: '2.1',
        name: '声学方案设计',
        stageKey: 'concept',
        stageLabel: '概念',
        nodeType: 'activity',
        status: 'in_progress',
        ownerRole: '声学工程师',
      },
    ],
    items: [
      {
        id: 301,
        projectId: nativeProject.id,
        nodeKey: 'design_task',
        nodeCode: '2.1',
        nodeName: '声学方案设计',
        stageKey: 'concept',
        stageLabel: '概念',
        nodeType: 'activity',
        deliverableName: '声学仿真报告',
        artifactKind: 'document',
        artifactRefId: 'DOC-301',
        isRequired: true,
        status: 'submitted',
        lastVerifiedStatus: 'pending',
        lockVersion: 1,
        hasContent: true,
        hasMarkdown: true,
        contentLength: 42,
        artifactUrl: null,
        previewUrl: `/api/plmWorkbench:ipdDeliverablePreview?projectId=${nativeProject.id}&deliverableId=301`,
        attachments: [],
        updatedAt: '2026-12-20T09:00:00Z',
        owner: { userId: 'u7', role: '声学工程师' },
        contentMarkdown: '# 声学仿真报告\n\n频响曲线满足目标要求。',
      },
    ],
    total: 1,
    byNodeSummary: {},
  };
}

describe('Item #1329 Batch B: 非评审小节点极速完成与集中抽查', () => {
  it('展示自动快速预检通过与自动完成提示，并展示预检缺项提醒', async () => {
    const onSaved = vi.fn();
    const onToast = vi.fn();
    const record = makeDeliverableRecord();
    let callCount = 0;

    const saveDeliverableContent = vi.fn(async () => {
      callCount += 1;
      if (callCount === 1) {
        return {
          quickPrecheck: {
            passed: false,
            summary: '交付件格式不符',
            issues: ['交付件格式不符，请使用 pdf', '附件缺少有效正文，请替换占位内容'],
          },
          deliverable: {
            ...record,
            status: 'draft' as const,
            lastVerifiedStatus: 'pending',
            lockVersion: 2,
          },
          eventEmitted: false,
        };
      }
      return {
        quickPrecheck: {
          passed: true,
          summary: '资料预检通过',
          issues: [],
        },
        deliverable: {
          ...record,
          status: 'verified' as const,
          lastVerifiedStatus: 'pass',
          verificationSource: 'auto_precheck' as const,
          lockVersion: 3,
        },
        eventEmitted: true,
      };
    });

    render(
      <NativeNodeDeliverablesCard
        open
        projectId={nativeProject.id}
        nodeKey="design_task"
        initialItems={[{ name: '声学仿真报告', status: '待核验', blocked: false }]}
        docsEditable
        canSpotCheck
        onDeliverableSaved={onSaved}
        onToast={onToast}
        api={{
          loadAgentDrawer: vi.fn(async () => ({
            projectId: nativeProject.id,
            nodeKey: 'design_task',
            nodeReadonly: false,
            deliverables: [record],
            latestReviewFinding: null,
          })),
          saveDeliverableContent,
        }}
      />,
    );

    const fileInput = await screen.findByLabelText('声学仿真报告 上传文件');

    const badFile = new File(['待填写'], 'draft.txt', { type: 'text/plain' });
    fireEvent.change(fileInput, { target: { files: [badFile] } });

    const issueBox = await screen.findByTestId('native-deliverable-precheck-issues');
    expect(issueBox.textContent).toContain('交付件格式不符，请使用 pdf');
    expect(issueBox.textContent).toContain('附件缺少有效正文，请替换占位内容');

    const goodFile = new File(['完整声学仿真测试数据与结论'], 'report.txt', { type: 'text/plain' });
    fireEvent.change(fileInput, { target: { files: [goodFile] } });

    const notice = await screen.findByTestId('native-deliverable-notice');
    expect(notice.textContent).toContain('资料预检通过，交付件已自动核验，节点已自动完成');
    expect(onToast).toHaveBeenCalledWith('资料预检通过，交付件已自动核验，节点已自动完成');
    expect(onSaved).toHaveBeenCalled();
  });

  it('已自动核验完成的小节点支持在抽屉内抽查退回并标红显示整改意见', async () => {
    const onSaved = vi.fn();
    const onToast = vi.fn();
    const verifiedRecord = makeDeliverableRecord({
      status: 'verified',
      lastVerifiedStatus: 'pass',
      verificationSource: 'auto_precheck',
      lockVersion: 2,
    });
    const saveDeliverableContent = vi.fn(async (input) => ({
      deliverable: {
        ...verifiedRecord,
        status: 'blocked' as const,
        lastVerifiedStatus: 'fail',
        verificationSource: 'manual' as const,
        rejectionReason: input.rejectionReason,
        lockVersion: 3,
      },
      eventEmitted: false,
    }));

    render(
      <NativeNodeDeliverablesCard
        open
        projectId={nativeProject.id}
        nodeKey="design_task"
        initialItems={[{ name: '声学仿真报告', status: '自动核验通过', blocked: false }]}
        docsEditable={false}
        canSpotCheck
        onDeliverableSaved={onSaved}
        onToast={onToast}
        api={{
          loadAgentDrawer: vi.fn(async () => ({
            projectId: nativeProject.id,
            nodeKey: 'design_task',
            nodeReadonly: true,
            deliverables: [verifiedRecord],
            latestReviewFinding: null,
          })),
          saveDeliverableContent,
        }}
      />,
    );

    const rejectBtn = await screen.findByTestId('native-deliverable-spot-reject-301');
    fireEvent.click(rejectBtn);

    const reasonInput = screen.getByLabelText('整改意见');
    fireEvent.change(reasonInput, { target: { value: '请补充高低温测试频响曲线' } });
    fireEvent.click(screen.getByTestId('native-deliverable-reject-confirm-301'));

    await waitFor(() =>
      expect(saveDeliverableContent).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: nativeProject.id,
          nodeKey: 'design_task',
          deliverableId: 301,
          status: 'blocked',
          rejectionReason: '请补充高低温测试频响曲线',
          expectedLockVersion: 2,
        }),
      ),
    );
    const rejectionBox = await screen.findByTestId('native-deliverable-rejection-reason');
    expect(rejectionBox.textContent).toContain('已退回，请整改重传：请补充高低温测试频响曲线');
    expect(onSaved).toHaveBeenCalled();
  });

  it('无必交件普通节点从「未开始」一键完成，有未核验必交件时防呆禁用并提示', async () => {
    const request = vi.fn(async () => ({
      data: {
        node: makeNodeDetail({ status: 'done', lockVersion: 2 }),
        auditLog: { id: 1 },
      },
    }));
    setIpdApiClient({ request } as any);
    const onUpdated = vi.fn();

    const { rerender } = render(
      <ProjectDetailNodeSheet
        open
        project={nativeProject}
        node={makeWorkflowNode({ rc: 0, rf: 0, dv: [] })}
        nodeDetail={makeNodeDetail({ status: 'not_started', deliverables: [] })}
        isReadOnly={false}
        canEditNode
        canEditDeliverables
        onClose={vi.fn()}
        onUpdated={onUpdated}
      />,
    );

    const completeBtn = screen.getByRole('button', { name: '标记已完成' });
    expect((completeBtn as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(completeBtn);

    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'plmWorkbench:ipdNodeUpdate',
          method: 'post',
          data: expect.objectContaining({
            projectId: nativeProject.id,
            nodeKey: 'design_task',
            status: 'done',
            expectedLockVersion: 1,
          }),
        }),
      ),
    );
    expect(onUpdated).toHaveBeenCalled();

    rerender(
      <ProjectDetailNodeSheet
        open
        project={nativeProject}
        node={makeWorkflowNode({ rc: 1, rf: 0, dv: [{ n: '声学仿真报告', r: 1, f: [] }] })}
        nodeDetail={makeNodeDetail({
          status: 'in_progress',
          deliverables: [
            {
              id: 301,
              projectWorkItemId: nativeProject.id,
              nodeKey: 'design_task',
              deliverableName: '声学仿真报告',
              artifactKind: 'document',
              artifactRefId: 'DOC-301',
              isRequired: true,
              lastVerifiedStatus: 'pending',
              lastVerifiedAt: null,
              boundByUserId: 'u7',
              boundByRole: '声学工程师',
            },
          ],
        })}
        isReadOnly={false}
        canEditNode
        canEditDeliverables
        onClose={vi.fn()}
        onUpdated={onUpdated}
      />,
    );

    const blockedBtn = screen.getByRole('button', { name: '标记已完成' }) as HTMLButtonElement;
    expect(blockedBtn.disabled).toBe(true);
    expect(screen.getByTestId('node-complete-deliverable-hint').textContent).toContain(
      '尚有必交交付件未上传或未通过核验',
    );
  });

  it('文档页签「待核验与抽查」子视图支持筛选、一键通过并完成节点、一键退回填整改意见', async () => {
    const reviewsData: StageDeliverableReviewsResultDto = {
      projectId: nativeProject.id,
      total: 2,
      items: [
        {
          ...makeDocsList().items[0]!,
          id: 301,
          nodeStatus: 'in_progress',
          verificationStatus: 'pending_review',
          quickPrecheck: { passed: true, summary: '预检通过', issues: [] },
          uploadedBy: '张工',
          uploadedAt: '2026-12-20T09:00:00Z',
        },
        {
          ...makeDocsList().items[0]!,
          id: 302,
          nodeKey: 'mech_task',
          nodeCode: '2.2',
          nodeName: '结构堆叠设计',
          deliverableName: '结构堆叠评审表',
          status: 'verified',
          lastVerifiedStatus: 'pass',
          verificationSource: 'auto_precheck',
          lockVersion: 2,
          nodeStatus: 'done',
          verificationStatus: 'auto_verified',
          quickPrecheck: { passed: true, summary: '预检通过', issues: [] },
          uploadedBy: '李工',
          uploadedAt: '2026-12-21T10:30:00Z',
        },
      ],
    };

    const request = vi.fn(async (req: { url: string; params?: Record<string, unknown>; data?: Record<string, unknown> }) => {
      if (req.url === 'plmWorkbench:ipdProjectDocsList') {
        return { data: makeDocsList() };
      }
      if (req.url === 'plmWorkbench:ipdStageDeliverableReviews') {
        const filter = req.params?.filter ?? 'all';
        const filtered = (
          filter === 'all'
            ? reviewsData.items
            : reviewsData.items.filter((item) => item.verificationStatus === filter)
        ).map((item) => ({ ...item }));
        return { data: { projectId: nativeProject.id, items: filtered, total: filtered.length } };
      }
      if (req.url === 'plmWorkbench:ipdDeliverableContentSave') {
        const id = req.data?.deliverableId;
        const target = reviewsData.items.find((item) => item.id === id)!;
        if (req.data?.status === 'verified') {
          target.verificationStatus = 'manual_verified';
          target.status = 'verified';
          target.lastVerifiedStatus = 'pass';
          target.nodeStatus = 'done';
        } else if (req.data?.status === 'blocked') {
          target.verificationStatus = 'rejected';
          target.status = 'blocked';
          target.lastVerifiedStatus = 'fail';
          target.rejectionReason = String(req.data.rejectionReason ?? '');
          target.nodeStatus = 'in_progress';
        }
        return { data: { deliverable: target, eventEmitted: false } };
      }
      return { data: {} };
    });
    setIpdApiClient({ request } as any);

    const onCompleteNode = vi.fn(async () => true);
    const onDataChanged = vi.fn();

    render(
      <ProjectDocsWorkspace
        projectId={nativeProject.id}
        canEdit
        onCompleteNode={onCompleteNode}
        onDataChanged={onDataChanged}
        onToast={vi.fn()}
      />,
    );

    const spotCheckModeBtn = await screen.findByRole('button', { name: '待核验与抽查' });
    fireEvent.click(spotCheckModeBtn);

    const table = await screen.findByTestId('spot-check-table');
    const headers = Array.from(table.querySelectorAll('thead th')).map((th) => th.textContent?.trim() ?? '');
    expect(headers).toEqual(['节点与阶段', '交付件名称', '预检结果', '核验状态', '上传人与时间', '快捷操作']);
    for (const h of headers) expect(h).not.toContain('/');

    // Filter to 待核验
    fireEvent.click(screen.getByRole('button', { name: '待核验' }));
    await waitFor(() => expect(screen.queryByTestId('spot-check-row-302')).toBeNull());
    expect(screen.getByTestId('spot-check-row-301')).toBeTruthy();

    // Approve 301
    fireEvent.click(screen.getByTestId('spot-check-approve-301'));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'plmWorkbench:ipdDeliverableContentSave',
          data: expect.objectContaining({
            projectId: nativeProject.id,
            nodeKey: 'design_task',
            deliverableId: 301,
            status: 'verified',
          }),
        }),
      ),
    );
    await waitFor(() => expect(onCompleteNode).toHaveBeenCalledWith('design_task'));

    // Switch to 自动通过待抽查 and reject 302 with reason
    fireEvent.click(screen.getByRole('button', { name: '自动通过待抽查' }));
    await screen.findByTestId('spot-check-row-302');
    fireEvent.click(screen.getByTestId('spot-check-reject-302'));
    fireEvent.change(screen.getByLabelText('退回整改意见'), { target: { value: '请补充公差分析表' } });
    fireEvent.click(screen.getByTestId('spot-check-reject-confirm-302'));

    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'plmWorkbench:ipdDeliverableContentSave',
          data: expect.objectContaining({
            projectId: nativeProject.id,
            nodeKey: 'mech_task',
            deliverableId: 302,
            status: 'blocked',
            rejectionReason: '请补充公差分析表',
          }),
        }),
      ),
    );
    expect(onDataChanged).toHaveBeenCalled();
  });

  it('管理配置页研发治理区支持切换并保存「非评审小节点上传预检达标自动核验并完成」开关', async () => {
    const currentSettings = defaults();
    let policyVersion = 2;

    const request = vi.fn(async (req: { url: string; method?: string; data?: any }) => {
      if (req.url === 'plmWorkbench:adminConfigList') {
        return {
          data: {
            settings: structuredClone(currentSettings),
            versions: { ipd_ai_prereview_policy: policyVersion, escalation_policy: 1 },
            counts: {},
            protectedOptions: {},
            history: [],
          },
        };
      }
      if (req.url === 'plmWorkbench:adminConfigChange' && req.data?.module === 'ipd_ai_prereview_policy') {
        currentSettings.ipd_ai_prereview_policy = {
          ...currentSettings.ipd_ai_prereview_policy,
          ...req.data.value,
        };
        policyVersion += 1;
        return { data: { ok: true } };
      }
      if (req.url === 'plmWorkbench:ipdTemplateAdminList') {
        return { data: [] };
      }
      if (req.url === 'plmWorkbench:ipdReviewRolePolicyGet') {
        return {
          data: {
            version: 1,
            roles: [{ roleKey: 'rd_lead', roleName: '研发主审', enabled: true, sortOrder: 10 }],
            nodePolicies: {
              node_1_13: ['rd_lead'],
              node_2_17: [],
              node_3_10: [],
              node_3_22: [],
              node_4_9: [],
              node_4_17: [],
              node_5_24: [],
              node_6_15: [],
            },
            reviewerConflictPolicy: 'allow_with_notice',
            requireFullRoleSignoffWithoutReject: true,
          },
        };
      }
      return { data: {} };
    });
    setAccessControlApiClient({ request } as any);

    render(<ConfigCenter />);
    const governanceTab = await screen.findByRole('tab', { name: '研发治理' });
    fireEvent.click(governanceTab);

    const toggle = await screen.findByTestId('non-gate-auto-complete-switch');
    expect(toggle.getAttribute('aria-checked')).toBe('true');

    fireEvent.click(toggle);

    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'plmWorkbench:adminConfigChange',
          method: 'POST',
          data: expect.objectContaining({
            module: 'ipd_ai_prereview_policy',
            action: 'save',
            version: 2,
            value: expect.objectContaining({
              autoCompleteNonGateNodeOnDeliverablePass: false,
            }),
          }),
        }),
      ),
    );
    await waitFor(() => expect(screen.getByTestId('non-gate-auto-complete-switch').getAttribute('aria-checked')).toBe('false'));
  });
});
