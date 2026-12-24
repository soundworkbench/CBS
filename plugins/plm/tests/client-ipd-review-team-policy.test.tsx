// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { WithWorkbenchRole } from './fixtures/workbench-access';
import { ConfigCenter } from '../src/client/admin-config/ConfigCenter';
import { ReviewRolePolicyConfigSection } from '../src/client/admin-config/ReviewRolePolicyConfigSection';
import { setAccessControlApiClient } from '../src/client/access-control/accessControlApi';
import { FormalReviewFlowPanel, type FormalReviewFlowApi } from '../src/client/ipd/FormalReviewFlowPanel';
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

    // Existing member shown
    expect(await screen.findByTestId('project-team-member-project_manager-u-201')).toBeTruthy();

    // Add 张工 to product_line_owner via ProjectManagerCombobox
    const picker = screen.getByTestId('project-team-picker-product_line_owner');
    fireEvent.focus(picker);
    const option = await screen.findByText('张工');
    fireEvent.mouseDown(option);

    expect(screen.getByTestId('project-team-member-product_line_owner-u-101')).toBeTruthy();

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
});

describe('Item #1171 Batch 2: FormalReviewFlowPanel Step 3 pure start & Step 4 role voting + conclusion rollback', () => {
  it('keeps Step 3 pure (role reviewers + adjust + start), moves per-role √ 是/× 否 voting and overall conclusion + todos to Step 4', async () => {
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

    let currentRound: FormalReviewDetailResponse | null = null;

    const startFormalReview = vi.fn().mockImplementation(async () => {
      currentRound = {
        roundId: 'round-1',
        projectId: 'PRJ-878',
        nodeKey: 'node_3_10',
        roundNo: 1,
        status: 'pending',
        startedAt: '2026-12-24T01:00:00.000Z',
        closedAt: null,
        snapshot: {
          prereview: { runId: 'run-1', verdict: 'ready', score: 95, vetoFailures: 0, createdAt: '2026-12-24T00:00:00.000Z', risk: false },
          deliverables: [],
          criteria: [],
          threshold: 2,
        },
        report: null,
        items: [],
        presetRoleReviewers: prefillRes.presetRoleReviewers,
        roleAssessments: [
          {
            roleKey: 'system_engineer',
            roleName: '系统工程师',
            reviewerIds: ['u-101'],
            reviewers: [{ userId: 'u-101', memberId: null, displayName: '张工' }],
            decision: 'pending',
            votes: [],
            mine: false,
            myDecision: null,
          },
          {
            roleKey: 'hardware_engineer',
            roleName: '硬件工程师',
            reviewerIds: ['u-102'],
            reviewers: [{ userId: 'u-102', memberId: null, displayName: '李工' }],
            decision: 'pending',
            votes: [],
            mine: true,
            myDecision: null,
          },
        ],
        overallDecision: null,
        reviewTodos: [],
        reviewStepStatus: 'signoff',
        canConclude: true,
      };
      return {
        roundNo: 1,
        roundId: 'round-1',
        status: 'pending',
        nodeLockVersion: 6,
        reviewStepStatus: 'signoff',
        roleAssessments: currentRound.roleAssessments,
        reviewTodos: [],
        snapshot: currentRound.snapshot,
        notifications: { sent: 2, queued: 0, failed: 0, suppressed: 0 },
      };
    });

    const submitFormalReview = vi.fn().mockImplementation(async (input: any) => {
      if ('roleKey' in input) {
        currentRound = {
          ...currentRound!,
          roleAssessments: currentRound!.roleAssessments!.map((r) =>
            r.roleKey === input.roleKey
              ? { ...r, decision: input.decision, myDecision: input.decision }
              : r,
          ),
        };
        return {
          roundNo: 1,
          report: null,
          nodeLockVersion: 7,
          roleAssessments: currentRound.roleAssessments,
        };
      }
      const todos = [{ text: '补齐 EMC 预扫数据' }, { text: '明确主控备选物料' }];
      currentRound = {
        ...currentRound!,
        status: 'returned',
        overallDecision: 'fail',
        reviewStepStatus: 'prereview',
        reviewTodos: todos,
        report: {
          passed: false,
          overallDecision: 'fail',
          reviewStepStatus: 'prereview',
          reviewTodos: todos,
        },
      };
      return {
        roundNo: 1,
        status: 'returned',
        overallDecision: 'fail',
        reviewStepStatus: 'prereview',
        reviewTodos: todos,
        report: currentRound.report,
        nodeLockVersion: 8,
      };
    });

    const api: FormalReviewFlowApi = {
      loadAgentDrawer: vi.fn().mockResolvedValue(EMPTY_DRAWER),
      listPrereviewHistory: vi.fn().mockResolvedValue({ rows: [], total: 0, projects: [] }),
      loadEmployees: vi.fn().mockResolvedValue({ items: SAMPLE_EMPLOYEES, total: 3, source: 'directory' }),
      getFormalReview: vi.fn().mockImplementation(async () => currentRound ?? prefillRes),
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

    // Preset role reviewer auto-populated; Step 3 must NOT render per-role yes/no or overall conclusion/todos
    expect(screen.getByTestId('step3-role-reviewer-system_engineer-u-101')).toBeTruthy();
    expect(screen.queryByTestId('step3-role-yes-system_engineer')).toBeNull();
    expect(screen.queryByTestId('step3-role-no-hardware_engineer')).toBeNull();
    expect(screen.queryByTestId('step3-overall-pass')).toBeNull();
    expect(screen.queryByTestId('step3-overall-fail')).toBeNull();
    expect(screen.queryByTestId('step3-review-todos')).toBeNull();

    // On-the-spot adjust hardware_engineer reviewer
    fireEvent.click(screen.getByTestId('step3-role-adjust-hardware_engineer'));
    const picker = screen.getByTestId('step3-role-picker-hardware_engineer');
    fireEvent.focus(picker);
    fireEvent.mouseDown(await screen.findByText('李工'));
    expect(screen.getByTestId('step3-role-reviewer-hardware_engineer-u-102')).toBeTruthy();

    // Start formal review -> sends role reviewers only, no pre-selected decisions -> auto-switches to Step 4
    fireEvent.click(screen.getByTestId('step3-start-review'));
    await waitFor(() => {
      expect(startFormalReview).toHaveBeenCalledWith({
        projectId: 'PRJ-878',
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

    // Step 4: per-role voting shows 待表决 initially; non-mine role is strictly read-only, mine role has √ 是 / × 否
    await screen.findByTestId('step4-role-signoff-section');
    expect(screen.getByTestId('step4-role-status-system_engineer').textContent?.trim()).toBe('待表决');
    expect(screen.getByTestId('step4-role-status-hardware_engineer').textContent?.trim()).toBe('待表决');
    expect(screen.getByTestId('step4-role-row-system_engineer').getAttribute('data-readonly-reviewer')).toBe('true');
    expect(screen.queryByTestId('step4-role-yes-system_engineer')).toBeNull();
    expect(screen.getByTestId('step4-role-row-hardware_engineer').getAttribute('data-readonly-reviewer')).toBe('false');

    const yesBtn = screen.getByTestId('step4-role-yes-hardware_engineer');
    const noBtn = screen.getByTestId('step4-role-no-hardware_engineer');
    expect(yesBtn.textContent?.trim()).toBe('√ 是');
    expect(yesBtn.getAttribute('aria-pressed')).toBe('false');
    expect(yesBtn.querySelector('svg')).toBeNull();
    expect(noBtn.textContent?.trim()).toBe('× 否');
    expect(noBtn.getAttribute('aria-pressed')).toBe('false');
    expect(noBtn.querySelector('svg')).toBeNull();

    // Vote × 否 as bound reviewer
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
      expect(screen.getByTestId('step4-role-status-hardware_engineer').textContent?.trim()).toBe('× 否');
    });

    // Step 4 overall conclusion = fail + review todos -> submits and auto-returns to Step 2 with retained todos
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
      expect(totalCell.classList.contains('rd-role-matrix-col-total')).toBe(true);
      expect(totalCell.querySelector('.rd-role-matrix-col-total-inner')).toBeTruthy();
    }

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

    expect(within(matrix).getByTestId('policy-matrix-row-acoustics_lead')).toBeTruthy();
    expect(within(matrix).getByTestId('policy-matrix-row-count-acoustics_lead').textContent).toBe('0/8');

    // Hover highlights row and column; clicking cell toggles checkbox
    const cell = within(matrix).getByTestId('policy-matrix-cell-node_3_10-acoustics_lead');
    expect(cell.querySelector('.rd-role-matrix-cell-inner input[type="checkbox"]')).toBeTruthy();
    fireEvent.mouseEnter(cell);
    expect(cell.getAttribute('data-row-hover')).toBe('true');
    expect(cell.getAttribute('data-col-hover')).toBe('true');
    fireEvent.click(cell);

    const checkbox = within(matrix).getByTestId('policy-node-node_3_10-role-acoustics_lead') as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    expect(within(matrix).getByTestId('policy-matrix-row-count-acoustics_lead').textContent).toBe('1/8');

    // Row quick toggle: 全选 -> 8/8 -> 清空 -> 0/8
    const rowToggle = within(matrix).getByTestId('policy-matrix-row-toggle-acoustics_lead');
    expect(rowToggle.textContent).toBe('全选');
    fireEvent.click(rowToggle);
    expect(within(matrix).getByTestId('policy-matrix-row-count-acoustics_lead').textContent).toBe('8/8');
    expect(rowToggle.textContent).toBe('清空');
    fireEvent.click(rowToggle);
    expect(within(matrix).getByTestId('policy-matrix-row-count-acoustics_lead').textContent).toBe('0/8');
    expect(rowToggle.textContent).toBe('全选');

    // Column header click: select all 6 roles in node_3_10, then verify footer total = 6
    const colToggle = within(matrix).getByTestId('policy-matrix-col-toggle-node_3_10');
    fireEvent.click(colToggle);
    expect(within(matrix).getByTestId('policy-matrix-col-total-node_3_10').textContent).toBe('6');
    expect(checkbox.checked).toBe(true);

    // Save
    fireEvent.click(within(section).getByTestId('review-role-policy-save-btn'));
    await waitFor(() => {
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'plmWorkbench:ipdReviewRolePolicySave',
          method: 'POST',
          data: expect.objectContaining({
            expectedVersion: 3,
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

    const cb = within(matrix).getByTestId('policy-node-node_3_10-role-product_line_owner') as HTMLInputElement;
    expect(cb.disabled).toBe(true);
    expect(cb.checked).toBe(false);
    fireEvent.click(within(matrix).getByTestId('policy-matrix-cell-node_3_10-product_line_owner'));
    expect(cb.checked).toBe(false);
  });
});
