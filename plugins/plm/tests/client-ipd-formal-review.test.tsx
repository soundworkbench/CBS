// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  aggregateCriterionVerdict,
  EditableNodeDrawer,
  FormalReviewFlowPanel,
  type FormalReviewDetailResponse,
  type FormalReviewFlowApi,
  type IpdEmployeeDirectoryItem,
  type IpdNodeAgentDrawerResponse,
  type IpdPreReviewCriterion,
  type IpdWorkflowNodeDetail,
} from '../src/client/ipd/index';
import { ReviewsView } from '../src/client/ipd-ops/ReviewsView';
import { readInitialRoute } from '../src/client/components/workbenchRoutes';
import type { AiPrereviewRunRecord } from '../src/shared/ai-prereview/index';

afterEach(() => {
  cleanup();
});

const SAMPLE_CRITERIA: IpdPreReviewCriterion[] = [
  {
    id: 1,
    projectWorkItemId: 'PRJ-705',
    nodeKey: 'node_3_10',
    stage: '总设计方案',
    sortOrder: 1,
    itemKey: 'c_veto_arch',
    title: '系统架构与接口冻结',
    isVeto: true,
    relatedDocs: [],
    criteriaPrompt: '',
    checkMode: 'manual',
    isChecked: false,
    verdict: 'pending',
    checkedByUserId: null,
    checkedByRole: null,
    checkedAt: null,
    evidenceNote: null,
  },
  {
    id: 2,
    projectWorkItemId: 'PRJ-705',
    nodeKey: 'node_3_10',
    stage: '总设计方案',
    sortOrder: 2,
    itemKey: 'c_reg_bom',
    title: '关键物料清单核对',
    isVeto: false,
    relatedDocs: [],
    criteriaPrompt: '',
    checkMode: 'manual',
    isChecked: false,
    verdict: 'pending',
    checkedByUserId: null,
    checkedByRole: null,
    checkedAt: null,
    evidenceNote: null,
  },
];

const SAMPLE_EMPLOYEES: IpdEmployeeDirectoryItem[] = [
  { userId: 'u-101', name: '王工', departmentName: '硬件部', source: 'directory' },
  { userId: 'u-102', name: '李工', departmentName: '硬件部', source: 'directory' },
  { userId: 'u-201', name: '张经理', departmentName: '质量部', source: 'directory' },
];

const SAMPLE_DRAWER: IpdNodeAgentDrawerResponse = {
  projectId: 'PRJ-705',
  nodeKey: 'node_3_10',
  nodeReadonly: false,
  deliverables: [
    {
      id: 11,
      projectId: 'PRJ-705',
      nodeKey: 'node_3_10',
      deliverableName: '总设计方案说明书',
      artifactKind: 'document',
      artifactRefId: 'doc-11',
      isRequired: true,
      status: 'draft',
      contentMarkdown: '# 方案正文',
      artifactUrl: null,
      aiDraftMeta: null,
      lockVersion: 2,
      lastVerifiedStatus: 'pending',
      attachments: [
        { id: '11111111-1111-4111-8111-111111111111', filename: 'design-v1.pdf' },
        { id: '22222222-2222-4222-8222-222222222222', filename: 'spec.md' },
      ],
      updatedAt: '2026-12-22T00:00:00.000Z',
    },
  ],
  latestReviewFinding: null,
};

const SAMPLE_RISK_RUN: AiPrereviewRunRecord = {
  id: 'run-1',
  project_id: 1,
  project_code: 'PRJ-705',
  stage_code: 'node_3_10',
  run_mode: 'deterministic_audit',
  overall_verdict: 'conditional_pass',
  readiness_score: 78,
  veto_fail_count: 1,
  mandatory_missing_count: 0,
  snapshot_json: null,
  brief_markdown: '# 预审简报',
  actor_name: '系统预审',
  findings_json: [
    {
      findingId: 'f-1',
      dimension: 'prereview_checklists',
      title: '系统架构与接口冻结',
      severity: 'veto',
      status: 'fail',
      isVeto: true,
      evidenceStatus: 'verified',
      sourceTable: 'rd_prereview_checklists',
      sourceId: '1',
      evidenceSummary: '缺少接口时序图',
    },
  ],
  created_at: '2026-12-22T01:00:00.000Z',
};

function makePendingRound(roundNo = 1): FormalReviewDetailResponse {
  return {
    roundId: `round-${roundNo}`,
    projectId: 'PRJ-705',
    nodeKey: 'node_3_10',
    roundNo,
    status: 'pending',
    startedAt: '2026-12-22T01:10:00.000Z',
    closedAt: null,
    snapshot: {
      prereview: {
        runId: 'run-1',
        verdict: 'conditional_pass',
        score: 78,
        vetoFailures: 1,
        createdAt: '2026-12-22T01:00:00.000Z',
        risk: true,
      },
      deliverables: [{ name: '总设计方案说明书', version: 2, id: 11, fileIds: ['11111111-1111-4111-8111-111111111111'] }],
      criteria: [
        { itemKey: 'c_veto_arch', title: '系统架构与接口冻结', isVeto: true },
        { itemKey: 'c_reg_bom', title: '关键物料清单核对', isVeto: false },
      ],
      threshold: 2,
    },
    report: null,
    items: [
      {
        itemKey: 'c_veto_arch',
        mine: true,
        reviewerUserId: 'u-101',
        verdict: 'pending',
        opinion: null,
        submittedAt: null,
      },
      {
        itemKey: 'c_veto_arch',
        mine: false,
        reviewerUserId: 'u-102',
        verdict: 'pass',
        opinion: '架构评审通过',
        submittedAt: '2026-12-22T01:12:00.000Z',
      },
      {
        itemKey: 'c_reg_bom',
        mine: false,
        reviewerUserId: 'u-201',
        verdict: 'fail',
        opinion: '缺少替代料清单',
        submittedAt: '2026-12-22T01:15:00.000Z',
      },
    ],
  };
}

function makeClosedRound(roundNo: number, passed: boolean): FormalReviewDetailResponse {
  const base = makePendingRound(roundNo);
  return {
    ...base,
    status: passed ? 'passed' : 'returned',
    closedAt: '2026-12-22T02:00:00.000Z',
    items: base.items.map((item) =>
      item.itemKey === 'c_veto_arch' && item.reviewerUserId === 'u-101'
        ? { ...item, verdict: passed ? 'pass' : 'fail', opinion: passed ? '已确认' : '接口未冻结' }
        : item,
    ),
    report: {
      passed,
      threshold: 2,
      vetoFailures: passed ? 0 : 1,
      regularFailures: passed ? 0 : 1,
      elements: [
        {
          itemKey: 'c_veto_arch',
          title: '系统架构与接口冻结',
          isVeto: true,
          verdict: passed ? 'pass' : 'fail',
          opinions: [passed ? '已确认' : '接口未冻结'],
        },
        {
          itemKey: 'c_reg_bom',
          title: '关键物料清单核对',
          isVeto: false,
          verdict: passed ? 'pass' : 'fail',
          opinions: [passed ? '清单完整' : '缺少替代料清单'],
        },
      ],
    },
  };
}

describe('aggregateCriterionVerdict', () => {
  it('enforces pending-first and veto-first (fail > conditional > pass > na) multi-reviewer aggregation', () => {
    expect(aggregateCriterionVerdict([{ verdict: 'pass' }, { verdict: 'pending' }])).toBe('pending');
    expect(aggregateCriterionVerdict([{ verdict: 'pass' }, { verdict: 'fail' }])).toBe('fail');
    expect(aggregateCriterionVerdict([{ verdict: 'pass' }, { verdict: 'conditional' }])).toBe('conditional');
    expect(aggregateCriterionVerdict([{ verdict: 'na' }, { verdict: 'pass' }])).toBe('pass');
    expect(aggregateCriterionVerdict([{ verdict: 'na' }])).toBe('na');
  });
});

describe('FormalReviewFlowPanel 5-step closed loop', () => {
  it('walks through Step 1 (delete attachment & same-name overwrite), Step 2 (prereview with risk warning), Step 3 (multi-reviewer assign + aggregated notify count + receipt), Step 4 (mine vs readonly signoff), and Step 5 (passed auto-done)', async () => {
    const saveDeliverableContent = vi.fn().mockImplementation(async (input) => {
      if (input.deleteAttachmentId) {
        return {
          deliverable: {
            ...SAMPLE_DRAWER.deliverables[0],
            lockVersion: 3,
            attachments: [{ id: '22222222-2222-4222-8222-222222222222', filename: 'spec.md' }],
          },
          eventEmitted: false,
        };
      }
      return {
        deliverable: {
          ...SAMPLE_DRAWER.deliverables[0],
          lockVersion: 4,
          attachments: [
            { id: '33333333-3333-4333-8333-333333333333', filename: input.file?.filename ?? 'spec.md' },
          ],
        },
        eventEmitted: false,
      };
    });

    const runPrereview = vi.fn().mockResolvedValue({
      run: SAMPLE_RISK_RUN,
      briefMarkdown: '',
      briefSafeText: '',
      briefCsv: '',
      dimensions: [],
      vetoItems: [],
      topRisks: [],
      recommendedActions: [],
    });
    const startFormalReview = vi.fn().mockResolvedValue({
      roundNo: 1,
      roundId: 'round-1',
      nodeLockVersion: 6,
      snapshot: makePendingRound(1).snapshot,
      notifications: { sent: 2, queued: 1, failed: 0, suppressed: 0 },
    });
    const submitFormalReview = vi.fn().mockResolvedValue({
      roundNo: 1,
      report: makeClosedRound(1, true).report,
      nodeLockVersion: 7,
    });

    let reviewState: FormalReviewDetailResponse | null = null;
    const getFormalReview = vi.fn().mockImplementation(async (params: { prefill?: boolean; roundId?: string }) => {
      if (reviewState) return reviewState;
      if (params?.prefill) {
        return {
          roundId: null,
          projectId: 'PRJ-705',
          nodeKey: 'node_3_10',
          roundNo: 0,
          status: 'not_started' as const,
          startedAt: null,
          closedAt: null,
          snapshot: null,
          report: null,
          items: [],
          presetRoleReviewers: [
            {
              roleKey: 'system_engineer',
              roleName: '系统工程师',
              reviewers: [{ userId: 'u-101', memberId: null, displayName: '张工' }],
            },
            {
              roleKey: 'hardware_engineer',
              roleName: '硬件工程师',
              reviewers: [{ userId: 'u-102', memberId: null, displayName: '李工' }],
            },
          ],
          roleAssessments: null,
          overallDecision: null,
          reviewTodos: [],
          reviewStepStatus: 'start' as const,
        };
      }
      throw new Error('404');
    });

    const api: FormalReviewFlowApi = {
      loadAgentDrawer: vi.fn().mockResolvedValue(SAMPLE_DRAWER),
      saveDeliverableContent,
      listPrereviewHistory: vi.fn().mockResolvedValue({ rows: [SAMPLE_RISK_RUN], total: 1, projects: [] }),
      runPrereview,
      loadEmployees: vi.fn().mockResolvedValue({ items: SAMPLE_EMPLOYEES, total: 3, source: 'directory' }),
      startFormalReview: vi.fn().mockImplementation(async (input) => {
        reviewState = makePendingRound(1);
        return startFormalReview(input);
      }),
      submitFormalReview: vi.fn().mockImplementation(async (input) => {
        reviewState = makeClosedRound(1, true);
        return submitFormalReview(input);
      }),
      getFormalReview,
    };

    render(
      <FormalReviewFlowPanel
        projectId="PRJ-705"
        nodeKey="node_3_10"
        nodeName="3.10 产品总设计方案评审"
        nodeStatus="in_progress"
        lockVersion={5}
        criteria={SAMPLE_CRITERIA}
        api={api}
      />,
    );

    // Step 1: Delete attachment
    await screen.findByTestId('step1-attachment-11111111-1111-4111-8111-111111111111');
    fireEvent.click(screen.getByTestId('step1-delete-attachment-11111111-1111-4111-8111-111111111111'));
    await waitFor(() => {
      expect(saveDeliverableContent).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: 'PRJ-705',
          nodeKey: 'node_3_10',
          deliverableId: 11,
          deleteAttachmentId: '11111111-1111-4111-8111-111111111111',
        }),
      );
    });

    // Step 1: Same-name overwrite upload
    const fileInput = screen.getByLabelText('总设计方案说明书 上传或覆盖附件') as HTMLInputElement;
    const overwriteFile = new File(['# updated spec'], 'spec.md', { type: 'text/markdown' });
    fireEvent.change(fileInput, { target: { files: [overwriteFile] } });
    await waitFor(() => {
      expect(saveDeliverableContent).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: 'PRJ-705',
          nodeKey: 'node_3_10',
          deliverableId: 11,
          file: expect.objectContaining({ filename: 'spec.md' }),
        }),
      );
    });

    // Move to Step 2: AI Pre-review
    fireEvent.click(screen.getByTestId('step1-next-prereview'));
    expect((await screen.findByTestId('step2-prereview-score')).textContent).toContain('78 分');
    expect(screen.getByTestId('step2-risk-warning')).toBeTruthy();

    // Re-run AI pre-review
    fireEvent.click(screen.getByTestId('step2-run-prereview'));
    await waitFor(() => expect(runPrereview).toHaveBeenCalledTimes(1));

    // Even with risk warning, user can proceed to Step 3
    fireEvent.click(screen.getByTestId('step2-next-start'));
    await screen.findByTestId('formal-review-step-start');
    expect(screen.getByTestId('step3-role-reviewer-system_engineer-u-101')).toBeTruthy();
    expect(screen.getByTestId('step3-role-reviewer-hardware_engineer-u-102')).toBeTruthy();
    expect(screen.getByTestId('formal-review-notify-count').textContent).toContain('共 2 个评审角色 · 已绑定 2 位评委');

    // Step 3 has only role reviewer selection & start button (no per-role yes/no, no overall decision/todos)
    expect(screen.queryByTestId('step3-role-yes-system_engineer')).toBeNull();
    expect(screen.queryByTestId('step3-role-no-system_engineer')).toBeNull();
    expect(screen.queryByTestId('step3-overall-pass')).toBeNull();
    expect(screen.queryByTestId('step3-overall-fail')).toBeNull();
    expect(screen.queryByTestId('step3-review-todos')).toBeNull();

    // Submit Step 3 -> transitions directly to Step 4 Sign-off
    fireEvent.click(screen.getByTestId('step3-start-review'));
    await waitFor(() => {
      expect(startFormalReview).toHaveBeenCalledWith({
        projectId: 'PRJ-705',
        nodeKey: 'node_3_10',
        expectedLockVersion: 5,
        roleAssessments: [
          {
            roleKey: 'system_engineer',
            roleName: '系统工程师',
            reviewerIds: ['u-101'],
            reviewers: [{ userId: 'u-101', memberId: null, displayName: '张工' }],
          },
          {
            roleKey: 'hardware_engineer',
            roleName: '硬件工程师',
            reviewerIds: ['u-102'],
            reviewers: [{ userId: 'u-102', memberId: null, displayName: '李工' }],
          },
        ],
      });
    });

    // Automatically transitions to Step 4: Sign-off
    await screen.findByTestId('formal-review-step-signoff');
    expect(screen.getByTestId('formal-review-flow-notice').textContent).toContain(
      '已发送 2 · 排队 1 · 失败 0',
    );

    // mine===true has editor, mine===false is strictly read-only
    expect(screen.getByTestId('formal-review-editor-c_veto_arch')).toBeTruthy();
    expect(screen.getByTestId('formal-review-vote-c_veto_arch-u-102').getAttribute('data-readonly-reviewer')).toBe('true');
    expect(screen.queryByTestId('formal-review-editor-c_reg_bom')).toBeNull();

    // Submit sign-off vote for mine===true
    fireEvent.click(screen.getByTestId('formal-review-verdict-c_veto_arch-pass'));
    fireEvent.change(screen.getByTestId('formal-review-opinion-c_veto_arch'), {
      target: { value: '架构冻结确认通过' },
    });
    fireEvent.click(screen.getByTestId('formal-review-submit-c_veto_arch'));

    await waitFor(() => {
      expect(submitFormalReview).toHaveBeenCalledWith({
        projectId: 'PRJ-705',
        nodeKey: 'node_3_10',
        roundNo: 1,
        itemKey: 'c_veto_arch',
        verdict: 'pass',
        opinion: '架构冻结确认通过',
      });
    });

    // Automatically transitions to Step 5 summary with passed auto-done banner
    expect(await screen.findByTestId('formal-review-step-summary')).toBeTruthy();
    expect(screen.getByTestId('formal-review-summary-banner').textContent).toContain('节点已自动置为已完成');
  });

  it('supports Step 5 returned summary, switching historical roundNo, and returning to Step 1 for next round', async () => {
    const round1 = makeClosedRound(1, false);
    const round2 = makeClosedRound(2, false);
    const getFormalReview = vi.fn().mockImplementation(async (params: { roundNo?: number }) => {
      if (params.roundNo === 1) return round1;
      return round2;
    });

    render(
      <FormalReviewFlowPanel
        projectId="PRJ-705"
        nodeKey="node_3_10"
        nodeName="3.10 产品总设计方案评审"
        nodeStatus="blocked"
        lockVersion={8}
        criteria={SAMPLE_CRITERIA}
        api={{
          loadAgentDrawer: vi.fn().mockResolvedValue(SAMPLE_DRAWER),
          listPrereviewHistory: vi.fn().mockResolvedValue({ rows: [SAMPLE_RISK_RUN], total: 1, projects: [] }),
          loadEmployees: vi.fn().mockResolvedValue({ items: SAMPLE_EMPLOYEES, total: 3, source: 'directory' }),
          getFormalReview,
        }}
      />,
    );

    // Auto-lands on Step 5 for returned round 2
    expect(await screen.findByTestId('formal-review-step-summary')).toBeTruthy();
    expect(screen.getByTestId('formal-review-summary-banner').textContent).toContain('本轮评审未通过');
    expect(screen.getByTestId('formal-review-round-btn-1')).toBeTruthy();
    expect(screen.getByTestId('formal-review-round-btn-2')).toBeTruthy();

    // Switch to historical round 1
    fireEvent.click(screen.getByTestId('formal-review-round-btn-1'));
    await waitFor(() => {
      expect(getFormalReview).toHaveBeenCalledWith({
        projectId: 'PRJ-705',
        nodeKey: 'node_3_10',
        roundNo: 1,
      });
    });

    // Return to Step 1 to start next round
    fireEvent.click(screen.getByTestId('formal-review-next-round-btn'));
    expect(await screen.findByTestId('formal-review-step-deliverables')).toBeTruthy();
  });

  it('allows Feishu-synced (meegle) unfinished core review node to edit/delete deliverables, while completed node is readonly', async () => {
    const meegleUnfinishedNode: IpdWorkflowNodeDetail = {
      projectWorkItemId: 'PRJ-MEEGLE',
      projectName: '飞书同步项目',
      nodeKey: 'node_2_17',
      code: '2.17',
      name: '2.17 方案立项（市场评审）',
      stageKey: 'concept',
      stageLabel: '概念',
      laneKey: 'gate',
      laneLabel: 'PDT',
      nodeType: 'gate',
      status: 'in_progress',
      source: 'meegle',
      ownerRole: 'PDT经理',
      isTailoredOut: false,
      plannedStart: null,
      plannedEnd: null,
      actualStart: null,
      actualEnd: null,
      progressDone: 0,
      progressTotal: 1,
      lockVersion: 2,
      deliverables: [],
      criteria: SAMPLE_CRITERIA,
      comments: [],
      auditLogs: [],
    };

    const { rerender } = render(
      <EditableNodeDrawer
        open
        node={meegleUnfinishedNode}
        onClose={vi.fn()}
        api={{
          loadAgentDrawer: vi.fn().mockResolvedValue({
            ...SAMPLE_DRAWER,
            projectId: 'PRJ-MEEGLE',
            nodeKey: 'node_2_17',
            nodeReadonly: false,
            deliverables: [
              { ...SAMPLE_DRAWER.deliverables[0], projectId: 'PRJ-MEEGLE', nodeKey: 'node_2_17' },
            ],
          }),
          listPrereviewHistory: vi.fn().mockResolvedValue({ rows: [], total: 0, projects: [] }),
          loadEmployees: vi.fn().mockResolvedValue({ items: SAMPLE_EMPLOYEES, total: 3, source: 'directory' }),
          getFormalReview: vi.fn().mockRejectedValue(new Error('404')),
        }}
      />,
    );

    // Unfinished meegle core review node allows upload & delete attachment
    expect(await screen.findByTestId('step1-delete-attachment-11111111-1111-4111-8111-111111111111')).toBeTruthy();
    expect(screen.getByTestId('step1-upload-总设计方案说明书')).toBeTruthy();

    // Completed node is strictly read-only
    rerender(
      <EditableNodeDrawer
        open
        node={{ ...meegleUnfinishedNode, status: 'done' }}
        onClose={vi.fn()}
        api={{
          loadAgentDrawer: vi.fn().mockResolvedValue({
            ...SAMPLE_DRAWER,
            projectId: 'PRJ-MEEGLE',
            nodeKey: 'node_2_17',
            nodeReadonly: true,
            deliverables: [
              { ...SAMPLE_DRAWER.deliverables[0], projectId: 'PRJ-MEEGLE', nodeKey: 'node_2_17' },
            ],
          }),
          listPrereviewHistory: vi.fn().mockResolvedValue({ rows: [], total: 0, projects: [] }),
          loadEmployees: vi.fn().mockResolvedValue({ items: SAMPLE_EMPLOYEES, total: 3, source: 'directory' }),
          getFormalReview: vi.fn().mockRejectedValue(new Error('404')),
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.queryByTestId('step1-delete-attachment-11111111-1111-4111-8111-111111111111')).toBeNull();
      expect(screen.queryByTestId('step1-upload-总设计方案说明书')).toBeNull();
    });
  });

  it('ignores stale round-switch response from project A after switching drawer to project B so sign-off never writes to project A', async () => {
    const roundA2: FormalReviewDetailResponse = {
      ...makePendingRound(2),
      roundId: 'round-A-2',
      projectId: 'PRJ-A',
      nodeKey: 'node_3_10',
      roundNo: 2,
    };
    const roundA1Pending: FormalReviewDetailResponse = {
      ...makePendingRound(1),
      roundId: 'round-A-1',
      projectId: 'PRJ-A',
      nodeKey: 'node_3_10',
      roundNo: 1,
    };
    const roundBPending: FormalReviewDetailResponse = {
      ...makePendingRound(1),
      roundId: 'round-B-1',
      projectId: 'PRJ-B',
      nodeKey: 'node_3_10',
      roundNo: 1,
    };

    let resolveRoundA1!: (val: FormalReviewDetailResponse) => void;
    const roundA1Promise = new Promise<FormalReviewDetailResponse>((r) => {
      resolveRoundA1 = r;
    });

    const getFormalReview = vi.fn().mockImplementation((params: { projectId?: string; nodeKey?: string; roundNo?: number; roundId?: string }) => {
      if (params.roundId === 'round-B-1') return Promise.resolve(roundBPending);
      if (params.projectId === 'PRJ-A' && params.roundNo === 1) return roundA1Promise;
      if (params.projectId === 'PRJ-A') return Promise.resolve(roundA2);
      if (params.projectId === 'PRJ-B') return Promise.resolve(roundBPending);
      return Promise.reject(new Error('unexpected params'));
    });
    const submitFormalReview = vi.fn().mockResolvedValue({
      roundNo: 1,
      report: null,
      nodeLockVersion: 9,
    });

    const api: FormalReviewFlowApi = {
      loadAgentDrawer: vi.fn().mockImplementation(async ({ projectId, nodeKey }) => ({
        ...SAMPLE_DRAWER,
        projectId,
        nodeKey,
      })),
      listPrereviewHistory: vi.fn().mockResolvedValue({ rows: [], total: 0, projects: [] }),
      loadEmployees: vi.fn().mockResolvedValue({ items: SAMPLE_EMPLOYEES, total: 3, source: 'directory' }),
      getFormalReview,
      submitFormalReview,
    };

    const { rerender } = render(
      <FormalReviewFlowPanel
        projectId="PRJ-A"
        nodeKey="node_3_10"
        nodeName="3.10 产品总设计方案评审"
        nodeStatus="in_progress"
        lockVersion={5}
        criteria={SAMPLE_CRITERIA}
        api={api}
      />,
    );

    // Project A loads round 2 in signoff step
    await waitFor(() => {
      expect(screen.getByTestId('formal-review-signoff-panel').getAttribute('data-round-id')).toBe('round-A-2');
    });

    // Project A switches to round 1 (pending) whose request stays in flight
    fireEvent.click(screen.getByTestId('formal-review-round-btn-1'));
    await waitFor(() => {
      expect(getFormalReview).toHaveBeenCalledWith({ projectId: 'PRJ-A', nodeKey: 'node_3_10', roundNo: 1 });
    });

    // Before A's round 1 resolves, the same drawer switches to Project B
    rerender(
      <FormalReviewFlowPanel
        projectId="PRJ-B"
        nodeKey="node_3_10"
        nodeName="3.10 产品总设计方案评审"
        nodeStatus="in_progress"
        lockVersion={3}
        criteria={SAMPLE_CRITERIA}
        api={api}
      />,
    );

    // Project B finishes loading its pending round
    await waitFor(() => {
      expect(screen.getByTestId('formal-review-signoff-panel').getAttribute('data-round-id')).toBe('round-B-1');
    });

    // Now Project A's stale round 1 request resolves; must NOT overwrite Project B
    resolveRoundA1(roundA1Pending);
    await Promise.resolve();
    await Promise.resolve();

    expect(screen.getByTestId('formal-review-signoff-panel').getAttribute('data-round-id')).toBe('round-B-1');

    // Submitting sign-off in Project B's drawer must write to PRJ-B, never PRJ-A
    fireEvent.click(screen.getByTestId('formal-review-submit-c_veto_arch'));
    await waitFor(() => {
      expect(submitFormalReview).toHaveBeenCalledWith({
        projectId: 'PRJ-B',
        nodeKey: 'node_3_10',
        roundNo: 1,
        itemKey: 'c_veto_arch',
        verdict: 'pass',
        opinion: '',
      });
    });
  });
});

describe('Feishu direct route /plm/ipd/reviews?roundId=...&nodeKey=...', () => {
  it('parses /plm/ipd/reviews?roundId=42&nodeKey=node_3_10 into nav=reviews with queryParams', () => {
    const parsed = readInitialRoute(undefined, {
      pathname: '/plm/ipd/reviews',
      search: '?roundId=42&nodeKey=node_3_10',
      hash: '',
    });
    expect(parsed.nav).toBe('reviews');
    expect(parsed.queryParams).toEqual({ roundId: '42', nodeKey: 'node_3_10' });
  });

  it('auto-fetches ipdFormalReviewGet({ roundId }) in ReviewsView and separates mine===true vs mine===false sign-off permissions', async () => {
    const pending = makePendingRound(1);
    const onFetchFormalReview = vi.fn().mockResolvedValue({ ...pending, roundId: '42' });
    const onSubmitFormalReview = vi.fn().mockResolvedValue({
      roundNo: 1,
      report: null,
      nodeLockVersion: 6,
    });

    render(
      <ReviewsView
        roundId="42"
        nodeKey="node_3_10"
        initialFlows={{
          items: [],
          total: 0,
          facets: {
            byStage: { 概念: 0, 计划: 0, 开发: 0, 验证: 0, 试产: 0, 发布: 0 },
            byStatus: { not_started: 0, in_progress: 0, pre_review: 0, done: 0, blocked: 0 },
            byApprovalStatus: { none: 0, pending: 0, approved: 0, rejected: 0, expired: 0, cancelled: 0 },
            byVetoStatus: { pass: 0, veto_blocked: 0, pending: 0 },
          },
        }}
        onFetchFormalReview={onFetchFormalReview}
        onSubmitFormalReview={onSubmitFormalReview}
      />,
    );

    await waitFor(() => {
      expect(onFetchFormalReview).toHaveBeenCalledWith({ roundId: '42' });
    });

    expect(await screen.findByTestId('direct-formal-review-panel')).toBeTruthy();
    // mine===true has editable verdict controls
    expect(await screen.findByTestId('formal-review-editor-c_veto_arch')).toBeTruthy();
    // mine===false is strictly read-only
    expect(screen.getByTestId('formal-review-vote-c_reg_bom-u-201').getAttribute('data-readonly-reviewer')).toBe('true');
    expect(screen.queryByTestId('formal-review-editor-c_reg_bom')).toBeNull();

    // Submit vote directly from Feishu deep link view
    fireEvent.click(screen.getByTestId('formal-review-verdict-c_veto_arch-conditional'));
    fireEvent.change(screen.getByTestId('formal-review-opinion-c_veto_arch'), {
      target: { value: '补充时序图后放行' },
    });
    fireEvent.click(screen.getByTestId('formal-review-submit-c_veto_arch'));

    await waitFor(() => {
      expect(onSubmitFormalReview).toHaveBeenCalledWith({
        projectId: 'PRJ-705',
        nodeKey: 'node_3_10',
        roundNo: 1,
        itemKey: 'c_veto_arch',
        verdict: 'conditional',
        opinion: '补充时序图后放行',
      });
    });
  });

  it('ignores stale direct-review response when switching from round A to round B so sign-off never writes to project A', async () => {
    const emptyFlows = {
      items: [],
      total: 0,
      facets: {
        byStage: { 概念: 0, 计划: 0, 开发: 0, 验证: 0, 试产: 0, 发布: 0 },
        byStatus: { not_started: 0, in_progress: 0, pre_review: 0, done: 0, blocked: 0 },
        byApprovalStatus: { none: 0, pending: 0, approved: 0, rejected: 0, expired: 0, cancelled: 0 },
        byVetoStatus: { pass: 0, veto_blocked: 0, pending: 0 },
      },
    };

    const roundA: FormalReviewDetailResponse = {
      ...makePendingRound(1),
      roundId: 'round-A',
      projectId: 'PRJ-A',
      nodeKey: 'node_3_10',
      roundNo: 1,
    };
    const roundB: FormalReviewDetailResponse = {
      ...makePendingRound(2),
      roundId: 'round-B',
      projectId: 'PRJ-B',
      nodeKey: 'node_4_9',
      roundNo: 2,
    };

    let resolveA!: (val: FormalReviewDetailResponse) => void;
    let resolveB!: (val: FormalReviewDetailResponse) => void;
    let resolveC!: (val: FormalReviewDetailResponse) => void;
    const promiseA = new Promise<FormalReviewDetailResponse>((r) => {
      resolveA = r;
    });
    const promiseB = new Promise<FormalReviewDetailResponse>((r) => {
      resolveB = r;
    });
    const promiseC = new Promise<FormalReviewDetailResponse>((r) => {
      resolveC = r;
    });

    const onFetchFormalReview = vi.fn().mockImplementation((params: { roundId?: string }) => {
      if (params.roundId === 'round-A') return promiseA;
      if (params.roundId === 'round-B') return promiseB;
      if (params.roundId === 'round-C') return promiseC;
      return Promise.resolve(roundB);
    });
    const onSubmitFormalReview = vi.fn().mockResolvedValue({
      roundNo: 2,
      report: null,
      nodeLockVersion: 9,
    });

    const { rerender } = render(
      <ReviewsView
        roundId="round-A"
        nodeKey="node_3_10"
        initialFlows={emptyFlows}
        onFetchFormalReview={onFetchFormalReview}
        onSubmitFormalReview={onSubmitFormalReview}
      />,
    );

    await waitFor(() => {
      expect(onFetchFormalReview).toHaveBeenCalledWith({ roundId: 'round-A' });
    });

    // Switch to round B before round A resolves
    rerender(
      <ReviewsView
        roundId="round-B"
        nodeKey="node_4_9"
        initialFlows={emptyFlows}
        onFetchFormalReview={onFetchFormalReview}
        onSubmitFormalReview={onSubmitFormalReview}
      />,
    );

    await waitFor(() => {
      expect(onFetchFormalReview).toHaveBeenCalledWith({ roundId: 'round-B' });
    });

    // Round B resolves first
    resolveB(roundB);
    await waitFor(() => {
      expect(screen.getByTestId('formal-review-signoff-panel').getAttribute('data-round-id')).toBe('round-B');
    });

    // Round A resolves late; must NOT overwrite round B
    resolveA(roundA);
    await Promise.resolve();
    await waitFor(() => {
      expect(screen.getByTestId('formal-review-signoff-panel').getAttribute('data-round-id')).toBe('round-B');
    });

    // Submitting must write to PRJ-B / node_4_9 / round 2, never PRJ-A
    fireEvent.click(screen.getByTestId('formal-review-submit-c_veto_arch'));
    await waitFor(() => {
      expect(onSubmitFormalReview).toHaveBeenCalledWith({
        projectId: 'PRJ-B',
        nodeKey: 'node_4_9',
        roundNo: 2,
        itemKey: 'c_veto_arch',
        verdict: 'pass',
        opinion: '',
      });
    });

    // Switching to round C while C is still pending must clear round B immediately
    rerender(
      <ReviewsView
        roundId="round-C"
        nodeKey="node_5_24"
        initialFlows={emptyFlows}
        onFetchFormalReview={onFetchFormalReview}
        onSubmitFormalReview={onSubmitFormalReview}
      />,
    );

    await waitFor(() => {
      expect(screen.queryByTestId('formal-review-signoff-panel')).toBeNull();
    });
    // Resolve C cleanly to avoid dangling promise
    resolveC({ ...roundB, roundId: 'round-C', projectId: 'PRJ-C', nodeKey: 'node_5_24', roundNo: 1 });
    await waitFor(() => {
      expect(screen.getByTestId('formal-review-signoff-panel').getAttribute('data-round-id')).toBe('round-C');
    });
  });

  it('ignores late submit completion from round A after switching to round B so round B is never overwritten by round A', async () => {
    const emptyFlows = {
      items: [],
      total: 0,
      facets: {
        byStage: { 概念: 0, 计划: 0, 开发: 0, 验证: 0, 试产: 0, 发布: 0 },
        byStatus: { not_started: 0, in_progress: 0, pre_review: 0, done: 0, blocked: 0 },
        byApprovalStatus: { none: 0, pending: 0, approved: 0, rejected: 0, expired: 0, cancelled: 0 },
        byVetoStatus: { pass: 0, veto_blocked: 0, pending: 0 },
      },
    };

    const roundA: FormalReviewDetailResponse = {
      ...makePendingRound(1),
      roundId: 'round-A',
      projectId: 'PRJ-A',
      nodeKey: 'node_3_10',
      roundNo: 1,
    };
    const roundB: FormalReviewDetailResponse = {
      ...makePendingRound(2),
      roundId: 'round-B',
      projectId: 'PRJ-B',
      nodeKey: 'node_4_9',
      roundNo: 2,
    };

    let resolveSubmitA!: (val: { roundNo: number; report: null; nodeLockVersion: number }) => void;
    const submitAPromise = new Promise<{ roundNo: number; report: null; nodeLockVersion: number }>((r) => {
      resolveSubmitA = r;
    });

    const onFetchFormalReview = vi.fn().mockImplementation(async (params: { roundId?: string }) => {
      if (params.roundId === 'round-A') return roundA;
      if (params.roundId === 'round-B') return roundB;
      return roundB;
    });
    const onSubmitFormalReview = vi.fn().mockImplementation((input: { projectId: string }) => {
      if (input.projectId === 'PRJ-A') return submitAPromise;
      return Promise.resolve({ roundNo: 2, report: null, nodeLockVersion: 10 });
    });

    const { rerender } = render(
      <ReviewsView
        roundId="round-A"
        nodeKey="node_3_10"
        initialFlows={emptyFlows}
        onFetchFormalReview={onFetchFormalReview}
        onSubmitFormalReview={onSubmitFormalReview}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('formal-review-signoff-panel').getAttribute('data-round-id')).toBe('round-A');
    });

    // Submit vote on project A while response stays in flight
    fireEvent.click(screen.getByTestId('formal-review-submit-c_veto_arch'));
    await waitFor(() => {
      expect(onSubmitFormalReview).toHaveBeenCalledWith(
        expect.objectContaining({ projectId: 'PRJ-A', nodeKey: 'node_3_10', roundNo: 1 }),
      );
    });

    // Switch to project B before A's submit resolves
    rerender(
      <ReviewsView
        roundId="round-B"
        nodeKey="node_4_9"
        initialFlows={emptyFlows}
        onFetchFormalReview={onFetchFormalReview}
        onSubmitFormalReview={onSubmitFormalReview}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('formal-review-signoff-panel').getAttribute('data-round-id')).toBe('round-B');
    });

    // Now A's submit resolves late; must NOT re-fetch round-A or overwrite round-B
    resolveSubmitA({ roundNo: 1, report: null, nodeLockVersion: 6 });
    await Promise.resolve();
    await Promise.resolve();

    expect(
      onFetchFormalReview.mock.calls.filter(([params]) => params?.roundId === 'round-A'),
    ).toHaveLength(1);
    expect(screen.getByTestId('formal-review-signoff-panel').getAttribute('data-round-id')).toBe('round-B');

    // Submitting on project B must write to PRJ-B, never PRJ-A
    fireEvent.click(screen.getByTestId('formal-review-submit-c_veto_arch'));
    await waitFor(() => {
      expect(onSubmitFormalReview).toHaveBeenLastCalledWith({
        projectId: 'PRJ-B',
        nodeKey: 'node_4_9',
        roundNo: 2,
        itemKey: 'c_veto_arch',
        verdict: 'pass',
        opinion: '',
      });
    });
  });

  it('ignores mismatched (projectId, nodeKey, roundNo) response when switching historical rounds in ReviewsView', async () => {
    const emptyFlows = {
      items: [],
      total: 0,
      facets: {
        byStage: { 概念: 0, 计划: 0, 开发: 0, 验证: 0, 试产: 0, 发布: 0 },
        byStatus: { not_started: 0, in_progress: 0, pre_review: 0, done: 0, blocked: 0 },
        byApprovalStatus: { none: 0, pending: 0, approved: 0, rejected: 0, expired: 0, cancelled: 0 },
        byVetoStatus: { pass: 0, veto_blocked: 0, pending: 0 },
      },
    };

    const round2: FormalReviewDetailResponse = {
      ...makePendingRound(2),
      roundId: 'round-B-2',
      projectId: 'PRJ-B',
      nodeKey: 'node_3_10',
      roundNo: 2,
    };
    const wrongProjectRound1: FormalReviewDetailResponse = {
      ...makePendingRound(1),
      roundId: 'round-X-1',
      projectId: 'PRJ-OTHER',
      nodeKey: 'node_3_10',
      roundNo: 1,
    };

    const onFetchFormalReview = vi.fn().mockImplementation(async (params: { roundId?: string; projectId?: string; roundNo?: number }) => {
      if (params.roundId === 'round-B-2') return round2;
      if (params.projectId === 'PRJ-B' && params.roundNo === 1) return wrongProjectRound1;
      return round2;
    });

    render(
      <ReviewsView
        roundId="round-B-2"
        nodeKey="node_3_10"
        initialFlows={emptyFlows}
        onFetchFormalReview={onFetchFormalReview}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('formal-review-signoff-panel').getAttribute('data-round-id')).toBe('round-B-2');
    });

    // Click historical round 1 whose mock returns a mismatched projectId; must be ignored
    fireEvent.click(screen.getByTestId('formal-review-round-btn-1'));
    await waitFor(() => {
      expect(onFetchFormalReview).toHaveBeenCalledWith({
        projectId: 'PRJ-B',
        nodeKey: 'node_3_10',
        roundNo: 1,
      });
    });

    await Promise.resolve();
    expect(screen.getByTestId('formal-review-signoff-panel').getAttribute('data-round-id')).toBe('round-B-2');
    expect(screen.getByTestId('formal-review-signoff-panel').getAttribute('data-round-no')).toBe('2');
  });
});
