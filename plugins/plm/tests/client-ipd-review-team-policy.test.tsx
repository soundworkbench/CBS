// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { WithWorkbenchRole } from './fixtures/workbench-access';
import { chooseOption } from './rd-select';
import { ConfigCenter } from '../src/client/admin-config/ConfigCenter';
import { ReviewRolePolicyConfigSection } from '../src/client/admin-config/ReviewRolePolicyConfigSection';
import { setAccessControlApiClient } from '../src/client/access-control/accessControlApi';
import { FormalReviewFlowPanel, type FormalReviewFlowApi } from '../src/client/ipd/FormalReviewFlowPanel';
import { IpdApiError } from '../src/client/ipd/ipdEngineApi';
import { ProjectTeamConfigCard } from '../src/client/ipd/ProjectTeamConfigCard';
import type {
  FormalReviewDetailResponse,
  IpdEmployeeDirectoryItem,
  IpdNodeAgentDrawerResponse,
  IpdProjectTeamResponse,
  IpdReviewRolePolicy,
} from '../src/client/ipd/ipdClientTypes';
import { DEFAULT_IPD_NODE_REVIEW_ROLES, DEFAULT_IPD_REVIEW_ROLES } from '../src/shared/ipd/reviewRoles';
import { defaults } from '../src/server/admin-config/runtime';

afterEach(() => {
  cleanup();
  setAccessControlApiClient(null);
});

const SAMPLE_EMPLOYEES: IpdEmployeeDirectoryItem[] = [
  { userId: 'u-101', name: '张工', departmentName: '系统工程部', source: 'directory' },
  { userId: 'u-102', name: '李工', departmentName: '硬件部', source: 'directory' },
  { userId: 'u-201', name: '王经理', departmentName: '项目管理部', source: 'directory' },
];

const SAMPLE_POLICY: IpdReviewRolePolicy = {
  version: 2,
  roles: DEFAULT_IPD_REVIEW_ROLES.slice(0, 4).map((r) => ({ ...r })),
  nodePolicies: {
    node_1_13: ['product_line_owner', 'project_manager'],
    node_2_17: ['product_line_owner', 'general_manager'],
    node_3_10: ['project_manager'],
    node_3_22: ['product_line_owner'],
    node_4_9: ['project_manager'],
    node_4_17: ['product_line_owner'],
    node_5_24: ['project_manager'],
    node_6_15: ['general_manager'],
  },
  reviewerConflictPolicy: 'allow_with_notice',
  requireFullRoleSignoffWithoutReject: true,
  updatedAt: '2026-12-23T00:00:00.000Z',
  updatedBy: 'u-admin',
};

const EMPTY_DRAWER: IpdNodeAgentDrawerResponse = {
  projectId: 'PRJ-878',
  nodeKey: 'node_3_10',
  nodeReadonly: false,
  deliverables: [],
  latestReviewFinding: null,
};

describe('Item #1171 Batch 2: ProjectTeamConfigCard', () => {
  it('loads team members and saves updated role-to-member bindings via employee directory combobox', async () => {
    const initialTeam: IpdProjectTeamResponse = {
      projectId: 'PRJ-878',
      members: [
        {
          id: 1,
          projectId: 'PRJ-878',
          roleKey: 'project_manager',
          roleName: '项目经理',
          userId: 'u-201',
          memberId: null,
          displayName: '王经理',
          sortOrder: 0,
        },
      ],
      roles: [
        {
          roleKey: 'project_manager',
          roleName: '项目经理',
          members: [
            {
              id: 1,
              projectId: 'PRJ-878',
              roleKey: 'project_manager',
              roleName: '项目经理',
              userId: 'u-201',
              memberId: null,
              displayName: '王经理',
              sortOrder: 0,
            },
          ],
        },
      ],
    };

    const saveProjectTeam = vi.fn().mockImplementation(async (input) => ({
      projectId: input.projectId,
      members: input.members.map((m: any, idx: number) => ({ id: idx + 10, projectId: input.projectId, ...m })),
      roles: [],
    }));

    render(
      <ProjectTeamConfigCard
        projectId="PRJ-878"
        canEdit
        api={{
          getProjectTeam: vi.fn().mockResolvedValue(initialTeam),
          getReviewRolePolicy: vi.fn().mockResolvedValue(SAMPLE_POLICY),
          loadEmployees: vi.fn().mockResolvedValue({ items: SAMPLE_EMPLOYEES, total: 3, source: 'directory' }),
          saveProjectTeam,
        }}
      />,
    );

    // A configured team starts collapsed, listing only the configured roles
    const summary = await screen.findByTestId('project-team-summary');
    expect(summary.textContent).toBe('项目经理：王经理');
    expect(screen.getByText('已配置 1 / 4 角色')).toBeTruthy();
    expect(screen.queryByTestId('project-team-role-project_manager')).toBeNull();
    expect(screen.queryByTestId('project-team-save-btn')).toBeNull();
    const toggle = screen.getByTestId('project-team-toggle');
    expect(toggle.textContent).toBe('展开');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.textContent).toBe('收起');
    expect(screen.queryByTestId('project-team-summary')).toBeNull();
    expect(screen.getAllByTestId(/^project-team-role-/)).toHaveLength(4);

    // Existing member shown
    expect(await screen.findByTestId('project-team-member-project_manager-u-201')).toBeTruthy();

    // Add 张工 to product_line_owner via ProjectManagerCombobox
    const picker = screen.getByTestId('project-team-picker-product_line_owner');
    fireEvent.focus(picker);
    const option = await screen.findByText('张工');
    fireEvent.mouseDown(option);

    expect(screen.getByTestId('project-team-member-product_line_owner-u-101')).toBeTruthy();

    // Collapsing keeps unsaved edits and their save button
    fireEvent.click(toggle);
    expect(screen.getByTestId('project-team-summary').textContent).toBe('产品线负责人：张工 · 项目经理：王经理');

    // Save team config
    fireEvent.click(screen.getByTestId('project-team-save-btn'));
    await waitFor(() => {
      expect(saveProjectTeam).toHaveBeenCalledWith({
        projectId: 'PRJ-878',
        members: expect.arrayContaining([
          expect.objectContaining({ roleKey: 'product_line_owner', userId: 'u-101', displayName: '张工' }),
          expect.objectContaining({ roleKey: 'project_manager', userId: 'u-201', displayName: '王经理' }),
        ]),
      });
    });
    expect(await screen.findByTestId('project-team-notice')).toBeTruthy();
  });

  it('opens the editor when no role is configured, and can be collapsed', async () => {
    const api = {
      getProjectTeam: vi.fn().mockResolvedValue({ projectId: 'PRJ-878', members: [], roles: [] }),
      getReviewRolePolicy: vi.fn().mockResolvedValue(SAMPLE_POLICY),
      loadEmployees: vi.fn().mockResolvedValue({ items: SAMPLE_EMPLOYEES, total: 3, source: 'directory' }),
    };
    render(<ProjectTeamConfigCard projectId="PRJ-878" canEdit api={api} />);
    expect(await screen.findByTestId('project-team-role-project_manager')).toBeTruthy();
    expect(screen.getByTestId('project-team-save-btn')).toBeTruthy();
    fireEvent.click(screen.getByTestId('project-team-toggle'));
    expect(screen.queryByTestId('project-team-role-project_manager')).toBeNull();
    expect(screen.getByTestId('project-team-summary').textContent).toBe('尚未配置团队成员');
  });
});

describe('Item #1171 / #1272: FormalReviewFlowPanel Step 3 role-only start & Step 4 role voting + conclusion', () => {
  it('Step 3 only assigns role reviewers, Step 4 defaults to pending (never pre-selected yes), supports mine-only voting & fail rollback to Step 2 with retained todos', async () => {
    const prefillRes: FormalReviewDetailResponse = {
      roundId: null,
      projectId: 'PRJ-878',
      nodeKey: 'node_3_10',
      roundNo: 0,
      status: 'not_started',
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
          reviewers: [],
        },
      ],
      roleAssessments: null,
      overallDecision: null,
      reviewTodos: [],
      reviewStepStatus: 'start',
    };

    let currentRound: FormalReviewDetailResponse = {
      roundId: 'round-1',
      projectId: 'PRJ-878',
      nodeKey: 'node_3_10',
      roundNo: 1,
      status: 'pending',
      startedAt: '2026-12-23T01:00:00.000Z',
      closedAt: null,
      snapshot: {
        prereview: { runId: 'r1', verdict: 'ready', score: 95, vetoFailures: 0, createdAt: '', risk: false },
        deliverables: [],
        criteria: [],
        threshold: 2,
      },
      report: null,
      items: [],
      roleAssessments: [
        {
          roleKey: 'system_engineer',
          roleName: '系统工程师',
          reviewerIds: ['u-101'],
          reviewers: [{ userId: 'u-101', memberId: null, displayName: '张工' }],
          decision: 'pending',
          mine: false,
          votes: [{ reviewerUserId: 'u-101', displayName: '张工', decision: 'pending', votedAt: null, mine: false }],
        },
        {
          roleKey: 'hardware_engineer',
          roleName: '硬件工程师',
          reviewerIds: ['u-102'],
          reviewers: [{ userId: 'u-102', memberId: null, displayName: '李工' }],
          decision: 'pending',
          mine: true,
          votes: [{ reviewerUserId: 'u-102', displayName: '李工', decision: 'pending', votedAt: null, mine: true }],
        },
      ],
      overallDecision: null,
      reviewTodos: [],
      reviewStepStatus: 'signoff',
      canConclude: true,
    };

    let started = false;
    const startFormalReview = vi.fn().mockImplementation(async () => {
      started = true;
      return {
        roundNo: 1,
        roundId: 'round-1',
        status: 'pending',
        nodeLockVersion: 6,
        overallDecision: null,
        reviewStepStatus: 'signoff',
        snapshot: currentRound.snapshot,
        notifications: { sent: 2, queued: 0, failed: 0, suppressed: 0 },
      };
    });

    const submitFormalReview = vi.fn().mockImplementation(async (input: any) => {
      if ('roleKey' in input) {
        currentRound = {
          ...currentRound,
          roleAssessments: currentRound.roleAssessments!.map((r) =>
            r.roleKey === input.roleKey
              ? {
                  ...r,
                  decision: input.decision,
                  votes: r.votes?.map((v) => (v.mine ? { ...v, decision: input.decision } : v)),
                }
              : r,
          ),
        };
        return { roundNo: 1, report: null, nodeLockVersion: 7, roleAssessments: currentRound.roleAssessments };
      }
      currentRound = {
        ...currentRound,
        status: 'returned',
        overallDecision: 'fail',
        reviewStepStatus: 'prereview',
        reviewTodos: [{ text: '补齐 EMC 预扫数据' }, { text: '明确主控备选物料' }],
      };
      return {
        roundNo: 1,
        status: 'returned',
        overallDecision: 'fail',
        reviewStepStatus: 'prereview',
        reviewTodos: [{ text: '补齐 EMC 预扫数据' }, { text: '明确主控备选物料' }],
        report: { passed: false, overallDecision: 'fail', reviewStepStatus: 'prereview' },
        nodeLockVersion: 8,
      };
    });

    const api: FormalReviewFlowApi = {
      loadAgentDrawer: vi.fn().mockResolvedValue(EMPTY_DRAWER),
      listPrereviewHistory: vi.fn().mockResolvedValue({ rows: [], total: 0, projects: [] }),
      loadEmployees: vi.fn().mockResolvedValue({ items: SAMPLE_EMPLOYEES, total: 3, source: 'directory' }),
      getFormalReview: vi.fn().mockImplementation(async () => (started ? currentRound : prefillRes)),
      startFormalReview,
      submitFormalReview,
    };

    render(
      <FormalReviewFlowPanel
        projectId="PRJ-878"
        nodeKey="node_3_10"
        nodeName="3.10 产品总设计方案评审"
        nodeStatus="in_progress"
        lockVersion={5}
        criteria={[]}
        api={api}
      />,
    );

    // Go to Step 3
    fireEvent.click(await screen.findByTestId('step1-next-prereview'));
    fireEvent.click(screen.getByTestId('step2-next-start'));
    await screen.findByTestId('formal-review-step-start');

    // Step 3 must NOT render per-role yes/no or overall decision/todos
    expect(screen.queryByTestId('step3-role-yes-system_engineer')).toBeNull();
    expect(screen.queryByTestId('step3-role-no-hardware_engineer')).toBeNull();
    expect(screen.queryByTestId('step3-overall-pass')).toBeNull();
    expect(screen.queryByTestId('step3-overall-fail')).toBeNull();
    expect(screen.queryByTestId('step3-review-todos')).toBeNull();

    // Preset role reviewer auto-populated
    expect(screen.getByTestId('step3-role-reviewer-system_engineer-u-101')).toBeTruthy();

    // On-the-spot adjust hardware_engineer reviewer
    fireEvent.click(screen.getByTestId('step3-role-adjust-hardware_engineer'));
    const picker = screen.getByTestId('step3-role-picker-hardware_engineer');
    fireEvent.focus(picker);
    fireEvent.mouseDown(await screen.findByText('李工'));
    expect(screen.getByTestId('step3-role-reviewer-hardware_engineer-u-102')).toBeTruthy();

    // Start formal review -> enters Step 4
    fireEvent.click(screen.getByTestId('step3-start-review'));
    await waitFor(() => {
      expect(startFormalReview).toHaveBeenCalledWith({
        projectId: 'PRJ-878',
        nodeKey: 'node_3_10',
        expectedLockVersion: 5,
        roleAssessments: [
          expect.objectContaining({ roleKey: 'system_engineer', reviewerIds: ['u-101'] }),
          expect.objectContaining({ roleKey: 'hardware_engineer', reviewerIds: ['u-102'] }),
        ],
      });
    });

    // Step 4: mine===false role has NO voting buttons; mine===true role defaults to pending (neither yes nor no pressed)
    await screen.findByTestId('formal-review-step-signoff');
    expect(screen.getByTestId('step4-role-row-system_engineer').getAttribute('data-readonly-reviewer')).toBe('true');
    expect(screen.queryByTestId('step4-role-yes-system_engineer')).toBeNull();
    expect(screen.getByTestId('step4-role-status-hardware_engineer').textContent?.trim()).toBe('待表决');

    const yesBtn = screen.getByTestId('step4-role-yes-hardware_engineer');
    const noBtn = screen.getByTestId('step4-role-no-hardware_engineer');
    expect(yesBtn.textContent?.trim()).toBe('√ 是');
    expect(yesBtn.querySelector('svg')).toBeNull();
    expect(yesBtn.getAttribute('aria-pressed')).toBe('false');
    expect(noBtn.textContent?.trim()).toBe('× 否');
    expect(noBtn.querySelector('svg')).toBeNull();
    expect(noBtn.getAttribute('aria-pressed')).toBe('false');

    // Vote × 否 as hardware_engineer
    fireEvent.click(noBtn);
    await waitFor(() => {
      expect(submitFormalReview).toHaveBeenCalledWith({
        projectId: 'PRJ-878',
        nodeKey: 'node_3_10',
        roundNo: 1,
        roleKey: 'hardware_engineer',
        decision: 'no',
      });
    });
    await waitFor(() => {
      expect(screen.getByTestId('step4-role-no-hardware_engineer').getAttribute('aria-pressed')).toBe('true');
    });

    // Choose overall fail and enter review todos in Step 4 -> rolls back to Step 2 with retained todos
    fireEvent.click(screen.getByTestId('step4-overall-fail'));
    fireEvent.change(screen.getByTestId('step4-review-todos'), {
      target: { value: '补齐 EMC 预扫数据\n明确主控备选物料' },
    });
    fireEvent.click(screen.getByTestId('step4-submit-conclusion'));

    await waitFor(() => {
      expect(submitFormalReview).toHaveBeenCalledWith({
        projectId: 'PRJ-878',
        nodeKey: 'node_3_10',
        roundNo: 1,
        overallDecision: 'fail',
        reviewTodos: '补齐 EMC 预扫数据\n明确主控备选物料',
      });
    });

    // Automatically rolled back to Step 2 with retained todos visible
    await screen.findByTestId('formal-review-step-prereview');
    const todosBox = screen.getByTestId('step2-retained-todos');
    expect(todosBox.textContent).toContain('补齐 EMC 预扫数据');
    expect(todosBox.textContent).toContain('明确主控备选物料');
  });

  it('Step 4 overall pass conclusion transitions to Step 5 summary with archived resolution', async () => {
    let currentRound: FormalReviewDetailResponse = {
      roundId: 'round-pass-1',
      projectId: 'PRJ-878',
      nodeKey: 'node_3_10',
      roundNo: 1,
      status: 'pending',
      startedAt: '2026-12-23T01:00:00.000Z',
      closedAt: null,
      snapshot: {
        prereview: { runId: 'r1', verdict: 'ready', score: 96, vetoFailures: 0, createdAt: '', risk: false },
        deliverables: [],
        criteria: [],
        threshold: 2,
      },
      report: null,
      items: [],
      roleAssessments: [
        {
          roleKey: 'system_engineer',
          roleName: '系统工程师',
          reviewerIds: ['u-101'],
          reviewers: [{ userId: 'u-101', memberId: null, displayName: '张工' }],
          decision: 'yes',
          mine: true,
          votes: [{ reviewerUserId: 'u-101', displayName: '张工', decision: 'yes', votedAt: '2026-12-23T01:05:00.000Z', mine: true }],
        },
      ],
      overallDecision: null,
      reviewTodos: [],
      reviewStepStatus: 'signoff',
      canConclude: true,
    };

    const submitFormalReview = vi.fn().mockImplementation(async () => {
      const report = {
        passed: true,
        threshold: 2,
        vetoFailures: 0,
        regularFailures: 0,
        elements: [],
        overallDecision: 'pass' as const,
        reviewStepStatus: 'summary' as const,
        roleAssessments: currentRound.roleAssessments!,
        reviewTodos: [{ text: '跟进量产夹具评审' }],
      };
      currentRound = { ...currentRound, status: 'passed', overallDecision: 'pass', reviewStepStatus: 'summary', report };
      return { roundNo: 1, status: 'passed', overallDecision: 'pass', reviewStepStatus: 'summary', report, nodeLockVersion: 7 };
    });

    render(
      <FormalReviewFlowPanel
        projectId="PRJ-878"
        nodeKey="node_3_10"
        nodeName="3.10 产品总设计方案评审"
        nodeStatus="pre_review"
        lockVersion={6}
        criteria={[]}
        api={{
          loadAgentDrawer: vi.fn().mockResolvedValue(EMPTY_DRAWER),
          listPrereviewHistory: vi.fn().mockResolvedValue({ rows: [], total: 0, projects: [] }),
          loadEmployees: vi.fn().mockResolvedValue({ items: SAMPLE_EMPLOYEES, total: 3, source: 'directory' }),
          getFormalReview: vi.fn().mockImplementation(async () => currentRound),
          submitFormalReview,
        }}
      />,
    );

    await screen.findByTestId('formal-review-step-signoff');
    fireEvent.click(screen.getByTestId('step4-overall-pass'));
    fireEvent.change(screen.getByTestId('step4-review-todos'), { target: { value: '跟进量产夹具评审' } });
    fireEvent.click(screen.getByTestId('step4-submit-conclusion'));

    await waitFor(() => {
      expect(submitFormalReview).toHaveBeenCalledWith({
        projectId: 'PRJ-878',
        nodeKey: 'node_3_10',
        roundNo: 1,
        overallDecision: 'pass',
        reviewTodos: '跟进量产夹具评审',
      });
    });

    await screen.findByTestId('formal-review-step-summary');
    expect(screen.getByTestId('formal-review-summary-banner').textContent).toContain('节点已自动置为已完成');
    expect(screen.getByTestId('formal-review-report-roles').textContent).toContain('系统工程师：√ 是');
    expect(screen.getByTestId('formal-review-report-todos').textContent).toContain('跟进量产夹具评审');
  });
});

describe('Item #1287: 评审人职责冲突展示', () => {
  const disclosure = {
    userId: 'u-101', displayName: '张工', reasons: ['initiator' as const, 'deliverable_uploader' as const],
    roleKeys: ['system_engineer'], roleNames: ['系统工程师'],
  };
  const notice = '兼任留痕：张工（原因：本轮发起人、交付件绑定人；涉及角色：系统工程师）';
  const reviewers = [{ userId: 'u-101', memberId: null, displayName: '张工' }];
  const round: FormalReviewDetailResponse = {
    roundId: 'round-1287', projectId: 'PRJ-878', nodeKey: 'node_3_10', roundNo: 1, status: 'pending',
    startedAt: '2026-12-24T01:00:00.000Z', closedAt: null, report: null, items: [],
    snapshot: {
      prereview: { runId: 'r1', verdict: 'ready', score: 95, vetoFailures: 0, createdAt: '', risk: false },
      deliverables: [], criteria: [], threshold: 2, conflictDisclosures: [disclosure],
    },
    roleAssessments: [{
      roleKey: 'system_engineer', roleName: '系统工程师', reviewerIds: ['u-101'], reviewers, decision: 'pending', mine: true,
      votes: [{ reviewerUserId: 'u-101', displayName: '张工', decision: 'pending', votedAt: null, mine: true }],
    }],
    overallDecision: null, reviewTodos: [], reviewStepStatus: 'signoff', canConclude: true,
  };
  const show = (api: FormalReviewFlowApi) => render(
    <FormalReviewFlowPanel projectId="PRJ-878" nodeKey="node_3_10" nodeName="3.10 产品总设计方案评审"
      nodeStatus="in_progress" lockVersion={5} criteria={[]} api={{
        loadAgentDrawer: vi.fn().mockResolvedValue(EMPTY_DRAWER),
        listPrereviewHistory: vi.fn().mockResolvedValue({ rows: [], total: 0, projects: [] }),
        loadEmployees: vi.fn().mockResolvedValue({ items: SAMPLE_EMPLOYEES, total: 3, source: 'directory' }),
        ...api,
      }} />,
  );

  it('第 3 步和第 4 步展示中性兼任留痕，本人仍可表决', async () => {
    show({ getFormalReview: vi.fn().mockResolvedValue(round) });
    const signoff = await screen.findByTestId('formal-review-step-signoff');
    expect(within(signoff).getByTestId('formal-review-conflict-notice').textContent).toBe(notice);
    expect((screen.getByTestId('step4-role-yes-system_engineer') as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByText('上一步：发起正式评审'));
    const start = await screen.findByTestId('formal-review-step-start');
    expect(within(start).getByTestId('formal-review-conflict-notice').textContent).toBe(notice);
  });

  it('Item #1304: 仅本人角色可填评审意见并随表决提交，其他角色意见只读可见', async () => {
    const other = { userId: 'u-102', memberId: null, displayName: '王工' };
    const submitFormalReview = vi.fn().mockResolvedValue({ roundNo: 1, report: null, nodeLockVersion: 6 });
    show({
      getFormalReview: vi.fn().mockResolvedValue({
        ...round,
        roleAssessments: [...round.roleAssessments!, {
          roleKey: 'hardware_engineer', roleName: '硬件工程师', reviewerIds: ['u-102'], reviewers: [other], decision: 'yes', mine: false,
          votes: [{ reviewerUserId: 'u-102', displayName: '王工', decision: 'yes', votedAt: null, mine: false, opinion: '接口已核对' }],
        }],
      }),
      submitFormalReview,
    });
    const box = await screen.findByTestId('step4-role-opinion-system_engineer') as HTMLTextAreaElement;
    expect(box.maxLength).toBe(2000);
    expect(screen.queryByTestId('step4-role-opinion-hardware_engineer')).toBeNull();
    expect(screen.getByTestId('step4-role-opinions-hardware_engineer').textContent).toContain('接口已核对');
    fireEvent.change(box, { target: { value: ' 请补充热设计 ' } });
    fireEvent.click(screen.getByTestId('step4-role-no-system_engineer'));
    await waitFor(() => expect(submitFormalReview).toHaveBeenCalledWith({
      projectId: 'PRJ-878', nodeKey: 'node_3_10', roundNo: 1, roleKey: 'system_engineer', decision: 'no', opinion: '请补充热设计',
    }));
  });

  it('严格互斥拦截时原样展示冲突人员、原因和角色', async () => {
    const message = '存在职责冲突，请调整对应角色评审人：张工（原因：交付件绑定人；涉及角色：系统工程师）';
    show({
      getFormalReview: vi.fn().mockResolvedValue({
        ...round, roundId: null, roundNo: 0, status: 'not_started', snapshot: null, roleAssessments: null,
        presetRoleReviewers: [{ roleKey: 'system_engineer', roleName: '系统工程师', reviewers }], reviewStepStatus: 'start',
      }),
      startFormalReview: vi.fn().mockRejectedValue(new IpdApiError(409, 'REVIEWER_CONFLICT', message)),
    });
    fireEvent.click(await screen.findByTestId('step1-next-prereview'));
    fireEvent.click(screen.getByTestId('step2-next-start'));
    await screen.findByTestId('step3-role-reviewer-system_engineer-u-101');
    expect(screen.queryByTestId('formal-review-conflict-notice')).toBeNull();
    fireEvent.click(screen.getByTestId('step3-start-review'));
    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.getByTestId('formal-review-step-start')).toBeTruthy();
  });
});

describe('Item #1171 Batch 2: ConfigCenter ReviewRolePolicyConfigSection', () => {
  it('allows PMO to manage review role matrix, toggle cells/rows/columns, add role and save', async () => {
    const full = defaults();
    const policy: IpdReviewRolePolicy = {
      version: 3,
      roles: DEFAULT_IPD_REVIEW_ROLES.slice(0, 5).map((r) => ({ ...r })),
      nodePolicies: Object.fromEntries(
        Object.entries(DEFAULT_IPD_NODE_REVIEW_ROLES).map(([k, v]) => [
          k,
          v.filter((rk) => DEFAULT_IPD_REVIEW_ROLES.slice(0, 5).some((r) => r.roleKey === rk)),
        ]),
      ) as IpdReviewRolePolicy['nodePolicies'],
      reviewerConflictPolicy: 'allow_with_notice',
      requireFullRoleSignoffWithoutReject: true,
      updatedAt: null,
      updatedBy: null,
    };

    const request = vi.fn(async (req: { url: string; method?: string; data?: any }) => {
      if (req.url === 'plmWorkbench:adminConfigList') {
        return {
          data: {
            settings: {
              ipd_ai_prereview_policy: full.ipd_ai_prereview_policy,
              escalation_policy: full.escalation_policy,
            },
            versions: { ipd_ai_prereview_policy: 1, escalation_policy: 1 },
            counts: {},
            history: [],
            protectedOptions: {},
          },
        };
      }
      if (req.url === 'plmWorkbench:ipdTemplateAdminList') return { data: [] };
      if (req.url === 'plmWorkbench:ipdReviewRolePolicyGet') return { data: policy };
      if (req.url === 'plmWorkbench:ipdReviewRolePolicySave') {
        return {
          data: {
            ...req.data,
            version: (req.data.expectedVersion ?? 0) + 1,
            updatedAt: '2026-12-23T01:00:00.000Z',
            updatedBy: 'u-pmo',
          },
        };
      }
      throw new Error('Unexpected action: ' + req.url);
    });
    setAccessControlApiClient({ request } as any);

    render(
      <WithWorkbenchRole role="rd_pmo">
        <ConfigCenter />
      </WithWorkbenchRole>,
    );

    const section = await screen.findByTestId('review-role-policy-section');
    const matrix = await within(section).findByTestId('review-role-policy-matrix');
    expect(matrix).toBeTruthy();

    // All 8 core review nodes are rendered as matrix columns with footer totals
    const allNodes = [
      'node_1_13',
      'node_2_17',
      'node_3_10',
      'node_3_22',
      'node_4_9',
      'node_4_17',
      'node_5_24',
      'node_6_15',
    ] as const;
    for (const code of allNodes) {
      expect(within(matrix).getByTestId(`policy-matrix-col-toggle-${code}`)).toBeTruthy();
      const totalCell = within(matrix).getByTestId(`policy-matrix-col-total-${code}`);
      expect(totalCell).toBeTruthy();
    }

    // Wait for AG Grid to mount inside matrix
    await within(matrix).findByRole('grid');

    // Alignment styles & non-truncated role key input
    const styleText = section.querySelector('style[data-rd-role-matrix-styles]')?.textContent ?? '';
    expect(styleText).toContain('.rd-role-matrix thead th.rd-role-matrix-th');
    expect(styleText).toContain('.rd-role-matrix tbody td.rd-role-matrix-cell');
    expect(styleText).toContain('.rd-role-matrix tfoot td.rd-role-matrix-col-total');
    expect(styleText).toContain('.rd-role-matrix th.rd-role-matrix-col-summary');
    expect(styleText).toContain('.rd-role-matrix td.rd-role-matrix-col-summary');
    expect(styleText).toContain('.rd-role-matrix-cell-inner');
    expect(styleText).toContain('.rd-role-matrix-col-total-inner');

    const roleKeyInput = within(section).getByLabelText('新增角色编码') as HTMLInputElement;
    const roleNameInput = within(section).getByLabelText('新增角色名称') as HTMLInputElement;
    expect(roleKeyInput.placeholder).toBe('编码（如 acoustics_lead）');
    expect(roleKeyInput.style.width).toBe('208px');
    expect(roleNameInput.style.width).toBe('184px');

    // Add a new role and verify new row appears in matrix
    fireEvent.change(roleKeyInput, { target: { value: 'acoustics_lead' } });
    fireEvent.change(roleNameInput, { target: { value: '声学主审' } });
    fireEvent.click(within(section).getByTestId('review-role-add-btn'));

    expect(await within(matrix).findByTestId('policy-matrix-row-acoustics_lead')).toBeTruthy();
    expect(within(matrix).getByTestId('policy-matrix-row-count-acoustics_lead').textContent).toBe('0/8');

    // Clicking cell toggles checkbox
    const cell = await within(matrix).findByTestId('policy-matrix-cell-node_3_10-acoustics_lead');
    expect(cell.classList.contains('rd-role-matrix-cell-inner')).toBe(true);
    expect(cell.querySelector('input[type="checkbox"]')).toBeTruthy();
    fireEvent.click(cell);

    await waitFor(() => {
      const cb = within(matrix).getByTestId('policy-node-node_3_10-role-acoustics_lead') as HTMLInputElement;
      expect(cb.checked).toBe(true);
      expect(within(matrix).getByTestId('policy-matrix-row-count-acoustics_lead').textContent).toBe('1/8');
    });

    // Row quick toggle: 全选 -> 8/8 -> 清空 -> 0/8
    const rowToggle = within(matrix).getByTestId('policy-matrix-row-toggle-acoustics_lead');
    expect(rowToggle.textContent).toBe('全选');
    fireEvent.click(rowToggle);
    await waitFor(() => {
      expect(within(matrix).getByTestId('policy-matrix-row-count-acoustics_lead').textContent).toBe('8/8');
      expect(within(matrix).getByTestId('policy-matrix-row-toggle-acoustics_lead').textContent).toBe('清空');
    });
    fireEvent.click(within(matrix).getByTestId('policy-matrix-row-toggle-acoustics_lead'));
    await waitFor(() => {
      expect(within(matrix).getByTestId('policy-matrix-row-count-acoustics_lead').textContent).toBe('0/8');
      expect(within(matrix).getByTestId('policy-matrix-row-toggle-acoustics_lead').textContent).toBe('全选');
    });

    // Column header click: select all 6 roles in node_3_10, then verify footer total = 6
    const colToggle = within(matrix).getByTestId('policy-matrix-col-toggle-node_3_10');
    fireEvent.click(colToggle);
    await waitFor(() => {
      expect(within(matrix).getByTestId('policy-matrix-col-total-node_3_10').textContent).toBe('6');
      const cb = within(matrix).getByTestId('policy-node-node_3_10-role-acoustics_lead') as HTMLInputElement;
      expect(cb.checked).toBe(true);
    });

    // Conflict policy defaults to allow, and the new choice is saved with the rest
    const conflictPolicy = within(section).getByRole('combobox', { name: '评审人职责冲突策略' });
    expect(conflictPolicy.textContent).toContain('允许一人多岗兼任并留痕（默认）');
    await chooseOption(conflictPolicy, 'strict_block');
    expect(conflictPolicy.textContent).toContain('严格互斥硬拦截');

    // Strict signoff switch defaults to checked and persists toggle
    const strictSwitch = within(section).getByTestId('review-strict-signoff-switch');
    expect(strictSwitch.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(strictSwitch);
    expect(strictSwitch.getAttribute('aria-checked')).toBe('false');

    // Save
    fireEvent.click(within(section).getByTestId('review-role-policy-save-btn'));
    await waitFor(() => {
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'plmWorkbench:ipdReviewRolePolicySave',
          method: 'POST',
          data: expect.objectContaining({
            expectedVersion: 3,
            reviewerConflictPolicy: 'strict_block',
            requireFullRoleSignoffWithoutReject: false,
            roles: expect.arrayContaining([
              expect.objectContaining({ roleKey: 'acoustics_lead', roleName: '声学主审', enabled: true }),
            ]),
            nodePolicies: expect.objectContaining({
              node_3_10: expect.arrayContaining(['acoustics_lead']),
            }),
          }),
        }),
      );
    });
  });

  it('Item #1323 Batch B: disables Step 4 pass button with hint when strict signoff is enabled and pending/rejected roles exist, while allowing fail or relaxed mode', async () => {
    const reviewers = [{ userId: 'u-101', memberId: null, displayName: '张工' }];
    const baseRound: FormalReviewDetailResponse = {
      roundId: 'round-strict-1',
      projectId: 'PRJ-878',
      nodeKey: 'node_3_10',
      roundNo: 1,
      status: 'pending',
      startedAt: '2026-12-24T01:00:00.000Z',
      closedAt: null,
      report: null,
      items: [],
      snapshot: {
        prereview: { runId: 'r1', verdict: 'ready', score: 95, vetoFailures: 0, createdAt: '', risk: false },
        deliverables: [],
        criteria: [],
        threshold: 2,
      },
      roleAssessments: [
        {
          roleKey: 'system_engineer',
          roleName: '系统工程师',
          reviewerIds: ['u-101'],
          reviewers,
          decision: 'pending',
          mine: false,
          votes: [{ reviewerUserId: 'u-101', displayName: '张工', decision: 'pending', votedAt: null, mine: false }],
        },
        {
          roleKey: 'hardware_engineer',
          roleName: '硬件工程师',
          reviewerIds: ['u-102'],
          reviewers: [{ userId: 'u-102', memberId: null, displayName: '李工' }],
          decision: 'no',
          mine: false,
          votes: [{ reviewerUserId: 'u-102', displayName: '李工', decision: 'no', votedAt: '2026-12-24T02:00:00.000Z', mine: false }],
        },
      ],
      overallDecision: null,
      reviewTodos: [],
      reviewStepStatus: 'signoff',
      canConclude: true,
      requireFullRoleSignoffWithoutReject: true,
    };

    const { unmount } = render(
      <FormalReviewFlowPanel
        projectId="PRJ-878"
        nodeKey="node_3_10"
        nodeName="3.10 产品总设计方案评审"
        nodeStatus="in_progress"
        lockVersion={5}
        criteria={[]}
        api={{
          loadAgentDrawer: vi.fn().mockResolvedValue(EMPTY_DRAWER),
          listPrereviewHistory: vi.fn().mockResolvedValue({ rows: [], total: 0, projects: [] }),
          loadEmployees: vi.fn().mockResolvedValue({ items: SAMPLE_EMPLOYEES, total: 3, source: 'directory' }),
          getFormalReview: vi.fn().mockResolvedValue(baseRound),
        }}
      />,
    );

    await screen.findByTestId('formal-review-step-signoff');
    const passBtn = screen.getByTestId('step4-overall-pass') as HTMLButtonElement;
    const failBtn = screen.getByTestId('step4-overall-fail') as HTMLButtonElement;
    expect(passBtn.disabled).toBe(true);
    expect(failBtn.disabled).toBe(false);
    expect(screen.getByTestId('step4-strict-signoff-hint').textContent).toContain('尚有 1 个角色待表决');
    expect(screen.getByTestId('step4-strict-signoff-hint').textContent).toContain('存在 1 个不同意角色');
    unmount();

    // When requireFullRoleSignoffWithoutReject is false, pass button is enabled
    render(
      <FormalReviewFlowPanel
        projectId="PRJ-878"
        nodeKey="node_3_10"
        nodeName="3.10 产品总设计方案评审"
        nodeStatus="in_progress"
        lockVersion={5}
        criteria={[]}
        api={{
          loadAgentDrawer: vi.fn().mockResolvedValue(EMPTY_DRAWER),
          listPrereviewHistory: vi.fn().mockResolvedValue({ rows: [], total: 0, projects: [] }),
          loadEmployees: vi.fn().mockResolvedValue({ items: SAMPLE_EMPLOYEES, total: 3, source: 'directory' }),
          getFormalReview: vi.fn().mockResolvedValue({
            ...baseRound,
            requireFullRoleSignoffWithoutReject: false,
          }),
        }}
      />,
    );

    await screen.findByTestId('formal-review-step-signoff');
    expect((screen.getByTestId('step4-overall-pass') as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByTestId('step4-strict-signoff-hint')).toBeNull();
  });

  it('enforces read-only state for non-admin / non-PMO users', async () => {
    const request = vi.fn(async (req: { url: string }) => {
      if (req.url === 'plmWorkbench:ipdReviewRolePolicyGet') return { data: SAMPLE_POLICY };
      throw new Error('Unexpected action: ' + req.url);
    });
    setAccessControlApiClient({ request } as any);

    render(
      <WithWorkbenchRole role="rd_viewer">
        <ReviewRolePolicyConfigSection busy={false} />
      </WithWorkbenchRole>,
    );

    const section = await screen.findByTestId('review-role-policy-section');
    const matrix = await within(section).findByTestId('review-role-policy-matrix');

    expect((within(section).getByTestId('review-role-policy-save-btn') as HTMLButtonElement).disabled).toBe(true);
    expect((within(section).getByTestId('review-role-add-btn') as HTMLButtonElement).disabled).toBe(true);
    expect((within(matrix).getByTestId('policy-matrix-col-toggle-node_1_13') as HTMLButtonElement).disabled).toBe(true);
    expect((within(matrix).getByTestId('policy-matrix-row-toggle-product_line_owner') as HTMLButtonElement).disabled).toBe(true);

    expect((within(section).getByRole('combobox', { name: '评审人职责冲突策略' }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(section).getByTestId('review-strict-signoff-switch') as HTMLButtonElement).disabled).toBe(true);
    const cb = within(matrix).getByTestId('policy-node-node_3_10-role-product_line_owner') as HTMLInputElement;
    expect(cb.disabled).toBe(true);
    expect(cb.checked).toBe(false);
    fireEvent.click(within(matrix).getByTestId('policy-matrix-cell-node_3_10-product_line_owner'));
    expect(cb.checked).toBe(false);
  });
});
