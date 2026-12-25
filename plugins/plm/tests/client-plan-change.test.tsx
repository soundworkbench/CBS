// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { APIClientLike } from '@nocobase/client';
import { calculatePlanCompletionRate } from '../src/shared/ipd/planCompletionRate';
import type { RdProject, WorkflowNode } from '../src/shared/types';
import { injectAllWorkbenchApiClients } from '../src/client/api/injectAllApiClients';
import { ProjectDetailPlanView } from '../src/client/components/ProjectDetailPlanPanel';
import { PlanCompletionAuditDrawer } from '../src/client/components/PlanCompletionAuditDrawer';
import { RdDashboardPage } from '../src/client/components/RdDashboardPage';
import { PlanChangeApplyDrawer } from '../src/client/ipd-ops/PlanChangeApplyDrawer';
import { PlanChangesPage } from '../src/client/ipd-ops/PlanChangesPage';
import { PlanChangeRulesConfigSection } from '../src/client/admin-config/PlanChangeRulesConfigSection';
import { DEFAULT_PLAN_CHANGE_RULES, type PlanChangeRequestRecord } from '../src/client/ipd-ops/planChangeApi';

function buildSummary(changeCount: number, changeFactor = 0.9) {
  return calculatePlanCompletionRate({
    asOf: '2026-07-01',
    scheduledStart: '2026-01-01',
    approvedChangeCount: changeCount,
    changeFactor,
    nodes: [
      { nodeKey: 'node_1_13', status: 'passed', plannedEnd: '2026-02-01', actualEnd: '2026-02-01' },
      { nodeKey: 'node_2_17', status: 'passed', plannedEnd: '2026-03-01', actualEnd: '2026-03-01' },
      { nodeKey: 'node_3_22', status: 'passed', plannedEnd: '2026-04-01', actualEnd: '2026-04-01' },
      { nodeKey: 'node_4_17', status: 'doing', plannedEnd: '2026-08-01' },
      { nodeKey: 'node_5_24', status: 'todo', plannedEnd: '2026-09-01' },
      { nodeKey: 'node_6_15', status: 'todo', plannedEnd: '2026-10-01' },
    ],
  });
}

function makeProject(id: string, changeCount: number): RdProject {
  const summary = buildSummary(changeCount);
  return {
    id,
    n: `测试项目 ${id}`,
    ln: '声学产线',
    lv: '公司级',
    st: '开发中',
    ow: ['成员甲'],
    tpl: '产品开发流程',
    lockVersion: 4,
    projectGradeLabel: '公司级',
    planCompletionRate: summary.rate,
    warningLevel: summary.warningLevel,
    planCompletionSummary: summary,
    stageBaselines: summary.stageBaselines,
  } as unknown as RdProject;
}

const sampleNodes: WorkflowNode[] = [
  { k: 'node_1_13', t: '1.13', n: '任务书评审', rl: 'PMO', ow: ['成员甲'], s: 'finished', ef: '2026-02-01', af: '2026-02-01', g: 1 } as unknown as WorkflowNode,
  { k: 'node_3_22', t: '3.22', n: '研发评审', rl: 'PMO', ow: ['成员甲'], s: 'finished', ef: '2026-04-01', af: '2026-04-01', g: 1 } as unknown as WorkflowNode,
  { k: 'node_4_17', t: '4.17', n: '验证评审', rl: 'PMO', ow: ['成员甲'], s: 'doing', ef: '2026-08-01', g: 1 } as unknown as WorkflowNode,
];

const sampleRecord: PlanChangeRequestRecord = {
  requestNo: 'PC-11111111-1111-4111-8111-111111111111',
  projectId: 'PROJ-APPROVE',
  projectGrade: 'company',
  lockVersion: 2,
  status: 'pending',
  applicantUserId: '101',
  isSpecialApproval: true,
  isPostDevReview: true,
  reason: '关键芯片交期延后申请验证评审延期',
  versions: [{ nodeKey: 'node_4_17', previous: '2026-08-01', plannedEnd: '2026-08-20' }],
  impact: { amountCny: 60000, cumulativeDeviationPct: 12 },
  checklist: {
    cause: '核心器件供应周期拉长',
    impact: '验证评审顺延 19 天',
    correction: '启用备选封装并行验证',
    correctionDue: '2026-08-10',
    retrospective: '上轮已补充二供清单',
  },
  approvalSteps: [
    { roleKeys: ['product_line_owner'], userId: '202', special: false },
    { roleKeys: ['pmo', 'general_manager'], userId: '303', special: true },
  ],
  ruleVersion: 1,
  baseProjectLockVersion: 4,
  submittedAt: '2026-07-02T09:00:00.000Z',
  updatedAt: '2026-07-02T09:00:00.000Z',
};

afterEach(() => {
  cleanup();
  injectAllWorkbenchApiClients(null);
  vi.restoreAllMocks();
});

describe('Plan Change Approval Flow (Batch 2)', () => {
  it('hides post-3.22 discount badge when k=0 and removes obsolete approved switch in baseline dialog', async () => {
    const project = makeProject('PROJ-K0', 0);
    const summary = buildSummary(0);
    const request = vi.fn(async ({ url }: { url: string }) => {
      if (url === 'plmWorkbench:ipdStageBaselineGet') {
        return {
          status: 200,
          data: {
            data: {
              projectId: project.id,
              lockVersion: 4,
              projectGradeLabel: '公司级',
              planCompletionRate: summary.rate,
              warningLevel: summary.warningLevel,
              planCompletionSummary: summary,
              stageBaselines: summary.stageBaselines,
              changes: [],
            },
          },
        };
      }
      return { status: 200, data: { data: {} } };
    });
    injectAllWorkbenchApiClients({ request } as unknown as APIClientLike);

    const { container } = render(
      <ProjectDetailPlanView
        project={project}
        workflowNodes={sampleNodes}
        ipdDetail={null}
        canEdit
        canEditBaseline
      />,
    );

    await waitFor(() => expect(request).toHaveBeenCalled());
    expect(container.querySelector('[data-plan-change-discount-badge="true"]')).toBeNull();
    expect(container.querySelector('[data-plan-open-apply-change="true"]')).toBeTruthy();

    fireEvent.click(container.querySelector('[data-edit-stage-baseline="develop"]')!);
    expect(await screen.findByText('维护「开发」阶段基线')).toBeTruthy();
    expect(screen.queryByText('是否已通过评审审批')).toBeNull();
  });

  it('shows post-3.22 discount badge when k>0 and opens PlanChangeApplyDrawer on 409 PLAN_CHANGE_APPROVAL_REQUIRED', async () => {
    const project = makeProject('PROJ-K2', 2);
    const summary = buildSummary(2);
    const request = vi.fn(async ({ url }: { url: string }) => {
      if (url === 'plmWorkbench:ipdStageBaselineGet') {
        return {
          status: 200,
          data: {
            data: {
              projectId: project.id,
              lockVersion: 4,
              projectGradeLabel: '公司级',
              planCompletionRate: summary.rate,
              warningLevel: summary.warningLevel,
              planCompletionSummary: summary,
              stageBaselines: summary.stageBaselines,
              changes: [],
            },
          },
        };
      }
      if (url === 'plmWorkbench:ipdStageBaselineUpdate') {
        throw {
          response: {
            status: 409,
            data: { error: { code: 'PLAN_CHANGE_APPROVAL_REQUIRED', message: '受控评审已有排期，延期请提交计划变更申请' } },
          },
        };
      }
      if (url === 'workbenchShell:platformConfigRuntime') {
        return { status: 200, data: { data: { value: DEFAULT_PLAN_CHANGE_RULES, version: 1, source: 'db' } } };
      }
      return { status: 200, data: { data: {} } };
    });
    injectAllWorkbenchApiClients({ request } as unknown as APIClientLike);

    const { container } = render(
      <ProjectDetailPlanView
        project={project}
        workflowNodes={sampleNodes}
        ipdDetail={null}
        canEdit
        canEditBaseline
      />,
    );

    const badge = await waitFor(() => {
      const el = container.querySelector('[data-plan-change-discount-badge="true"]');
      expect(el).toBeTruthy();
      return el!;
    });
    expect(badge.textContent).toContain('3.22 研发评审后变更 2 次 · ×0.9^2');

    fireEvent.click(container.querySelector('[data-edit-stage-baseline="develop"]')!);
    fireEvent.change(await screen.findByLabelText('阶段计划完成时间'), { target: { value: '2026-08-20' } });
    fireEvent.change(screen.getByLabelText('阶段基线变更原因'), { target: { value: '需延期验证' } });
    fireEvent.click(screen.getByRole('button', { name: '保存基线' }));

    const cta = await waitFor(() => {
      const btn = document.querySelector('[data-open-plan-change-from-409="true"]') as HTMLButtonElement | null;
      expect(btn).toBeTruthy();
      return btn!;
    });
    fireEvent.click(cta);

    expect(await screen.findByText('申请计划延期变更')).toBeTruthy();
  });

  it('saves draft and submits plan change proposal with special approval preview in PlanChangeApplyDrawer', async () => {
    const calls: Array<{ url: string; data?: any }> = [];
    const request = vi.fn(async (cfg: { url: string; data?: any }) => {
      calls.push({ url: cfg.url, data: cfg.data });
      if (cfg.url === 'workbenchShell:platformConfigRuntime') {
        return { status: 200, data: { data: { value: DEFAULT_PLAN_CHANGE_RULES, version: 2, source: 'db' } } };
      }
      if (cfg.url === 'plmWorkbench:ipdPlanChangeSaveDraft') {
        return { status: 200, data: { data: { ...sampleRecord, status: 'draft', lockVersion: 1 } } };
      }
      if (cfg.url === 'plmWorkbench:ipdPlanChangeSubmit') {
        return { status: 200, data: { data: { ...sampleRecord, status: 'pending', lockVersion: 2 } } };
      }
      return { status: 200, data: { data: {} } };
    });
    injectAllWorkbenchApiClients({ request } as unknown as APIClientLike);

    const onClose = vi.fn();
    render(
      <PlanChangeApplyDrawer
        open
        projectId="PROJ-APPROVE"
        projectName="声学旗舰"
        projectGradeLabel="部门级"
        projectLockVersion={4}
        stageBaselines={buildSummary(0).stageBaselines}
        currentChangeCount={0}
        currentBaseRate={100}
        initialNodeKey="node_4_17"
        initialPlannedEnd="2026-08-20"
        onClose={onClose}
      />,
    );

    fireEvent.change(await screen.findByLabelText('变更申请总述'), { target: { value: '器件延期调整验证评审' } });
    fireEvent.change(screen.getByLabelText('成本影响金额'), { target: { value: '60000' } });
    fireEvent.change(screen.getByLabelText('延期原因'), { target: { value: '芯片供货周期延长' } });
    fireEvent.change(screen.getByLabelText('影响评估'), { target: { value: '顺延 19 天' } });
    fireEvent.change(screen.getByLabelText('纠偏措施'), { target: { value: '启用备选方案' } });
    fireEvent.change(screen.getByLabelText('纠偏截止日'), { target: { value: '2026-08-10' } });

    expect(document.querySelector('[data-plan-change-special-preview="true"]')).toBeTruthy();
    expect(document.querySelector('[data-plan-change-approval-preview="true"]')?.textContent).toContain('总经理');

    fireEvent.click(document.querySelector('[data-plan-change-submit="true"]')!);

    await waitFor(() => {
      expect(calls.some((c) => c.url === 'plmWorkbench:ipdPlanChangeSaveDraft')).toBe(true);
      expect(calls.some((c) => c.url === 'plmWorkbench:ipdPlanChangeSubmit')).toBe(true);
    });
    const submitCall = calls.find((c) => c.url === 'plmWorkbench:ipdPlanChangeSubmit')!;
    expect(submitCall.data).toEqual({
      projectId: 'PROJ-APPROVE',
      requestNo: sampleRecord.requestNo,
      expectedLockVersion: 1,
    });
    expect(onClose).toHaveBeenCalled();
  });

  it('keeps Reject button clickable, focuses empty comment with hint, and executes approve/reject via AlertDialog', async () => {
    const decideCalls: any[] = [];
    const request = vi.fn(async (cfg: { url: string; data?: any }) => {
      if (cfg.url === 'plmWorkbench:ipdPlanChangeList') {
        return { status: 200, data: { data: { total: 1, items: [sampleRecord] } } };
      }
      if (cfg.url === 'plmWorkbench:ipdPlanChangeDecide') {
        decideCalls.push(cfg.data);
        return {
          status: 200,
          data: { data: { ...sampleRecord, status: 'rejected', lockVersion: 3 } },
        };
      }
      return { status: 200, data: { data: {} } };
    });
    injectAllWorkbenchApiClients({ request } as unknown as APIClientLike);

    render(
      <PlanChangesPage
        projectId="PROJ-APPROVE"
        projectOptions={[{ projectId: 'PROJ-APPROVE', projectName: '声学旗舰' }]}
        currentUserId="202"
      />,
    );

    const openBtn = await waitFor(() => {
      const el = document.querySelector(`[data-plan-change-open="${sampleRecord.requestNo}"]`);
      expect(el).toBeTruthy();
      return el!;
    });
    fireEvent.click(openBtn);

    const rejectBtn = (await waitFor(() => {
      const el = document.querySelector('[data-plan-change-reject-btn="true"]') as HTMLButtonElement | null;
      expect(el).toBeTruthy();
      return el!;
    }));
    expect(rejectBtn.disabled).toBe(false);

    // Click reject with empty comment -> shows hint & focuses textarea
    fireEvent.click(rejectBtn);
    expect(document.querySelector('[data-plan-change-reject-hint="true"]')?.textContent).toContain('请先填写驳回意见');
    const textarea = screen.getByLabelText('审批意见');
    expect(document.activeElement).toBe(textarea);

    // Fill comment -> click reject -> AlertDialog -> confirm
    fireEvent.change(textarea, { target: { value: '纠偏方案尚不充分，请补充备选供应商排期' } });
    fireEvent.click(rejectBtn);
    expect(await screen.findByText('确认驳回该计划变更申请？')).toBeTruthy();
    fireEvent.click(document.querySelector('[data-plan-change-confirm-btn="true"]')!);

    await waitFor(() => expect(decideCalls).toHaveLength(1));
    expect(decideCalls[0]).toEqual({
      projectId: 'PROJ-APPROVE',
      requestNo: sampleRecord.requestNo,
      expectedLockVersion: 2,
      decision: 'reject',
      comment: '纠偏方案尚不充分，请补充备选供应商排期',
    });
  });

  it('displays consistent discounted formula in AuditDrawer and RdDashboardPage only when k>0', async () => {
    const projWithChanges = makeProject('PROJ-D1', 1);
    render(
      <PlanCompletionAuditDrawer
        open
        project={projWithChanges}
        baselineData={{
          projectId: projWithChanges.id,
          lockVersion: 4,
          projectGradeLabel: '公司级',
          planCompletionRate: projWithChanges.planCompletionRate!,
          warningLevel: projWithChanges.warningLevel!,
          planCompletionSummary: projWithChanges.planCompletionSummary!,
          stageBaselines: projWithChanges.stageBaselines!,
          changes: [],
        }}
        onClose={() => {}}
      />,
    );
    const auditDiscount = document.querySelector('[data-plan-audit-discount="true"]');
    expect(auditDiscount?.textContent).toContain('100.0% × 0.9^1 = 90.0%');

    cleanup();

    render(
      <RdDashboardPage
        initialData={{
          asOf: '2026-07-01',
          thresholds: {
            planRateOnlyInProgress: true,
            warningLevel3Below: 90,
            warningLevel2Below: 80,
            warningLevel1Below: 70,
            criticalIssueStayDays: 3,
            majorIssueStayDays: 7,
          } as any,
          productLines: [{ code: 'AC', label: '声学', projectCount: 2 }],
          projectCount: 2,
          overview: {
            keyProjects: { total: 2, inProgress: 2, maintenance: 0, paused: 0, closed: 0, stages: [] },
            projects: { total: 2, inProgress: 2, maintenance: 0, paused: 0, closed: 0, stages: [], projectScope: 'all', allCount: 2, companyCount: 1, departmentCount: 1 },
            planCompletion: {
              overallAvgRate: 95,
              companyGradeAvgRate: 90,
              departmentGradeAvgRate: 100,
              lowestProjects: [
                { projectId: 'P-K1', projectName: '变更项目', productLine: '声学', category: '进行中', stage: '开发', projectGradeLabel: '公司级', projectManager: '甲', rate: 90, baseRate: 100, changeCount: 1, changeFactor: 0.9, warningLevel: 'none', currentReview: '验证评审', overdueDays: 0, mainDelayedReview: null },
                { projectId: 'P-K0', projectName: '无变更项目', productLine: '声学', category: '进行中', stage: '开发', projectGradeLabel: '部门级', projectManager: '乙', rate: 100, baseRate: 100, changeCount: 0, changeFactor: 0.9, warningLevel: 'none', currentReview: '验证评审', overdueDays: 0, mainDelayedReview: null },
              ],
            },
            warnings: { level1: 0, level2: 0, level3: 0, projects: [] },
            issues: { total: 0, closed: 0, open: 0, closureRate: 100, inProgress: 0, criticalMajor: { total: 0, closed: 0, open: 0, closureRate: 100 }, critical: { total: 0, closed: 0, open: 0, closureRate: 100 }, major: { total: 0, closed: 0, open: 0, closureRate: 100 }, topStays: [] },
          },
        }}
      />,
    );
    await waitFor(() => {
      expect(document.querySelector('[data-plan-rate-discount="P-K1"]')?.textContent).toContain('×0.9^1');
    });
    expect(document.querySelector('[data-plan-rate-discount="P-K0"]')).toBeNull();
  });

  it('loads and saves plan_change_rules directly via workbenchShell platformConfig endpoints', async () => {
    const savedPayloads: any[] = [];
    const request = vi.fn(async (cfg: { url: string; params?: any; data?: any }) => {
      if (cfg.url === 'workbenchShell:platformConfigRuntime') {
        expect(cfg.params).toEqual({ namespace: 'plm', module: 'plan_change_rules' });
        return { status: 200, data: { data: { value: DEFAULT_PLAN_CHANGE_RULES, version: 3, source: 'db' } } };
      }
      if (cfg.url === 'workbenchShell:platformConfigChange') {
        savedPayloads.push(cfg.data);
        return { status: 200, data: { data: { value: cfg.data.payload, version: 4, source: 'db' } } };
      }
      return { status: 200, data: { data: {} } };
    });
    injectAllWorkbenchApiClients({ request } as unknown as APIClientLike);

    render(<PlanChangeRulesConfigSection />);

    await waitFor(() => expect(screen.getByText('v3')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('单次折算系数'), { target: { value: '0.85' } });
    fireEvent.click(document.querySelector('[data-plan-change-rules-save="true"]')!);

    await waitFor(() => expect(savedPayloads).toHaveLength(1));
    expect(savedPayloads[0]).toMatchObject({
      namespace: 'plm',
      module: 'plan_change_rules',
      expectedVersion: 3,
      payload: expect.objectContaining({ completionFactor: 0.85 }),
    });
    expect(await screen.findByText('v4')).toBeTruthy();
  });
});
