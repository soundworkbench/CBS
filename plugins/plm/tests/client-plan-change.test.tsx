// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PlanCompletionAuditDrawer } from '../src/client/components/PlanCompletionAuditDrawer';
import { ProjectDetailPlanView } from '../src/client/components/ProjectDetailPlanPanel';
import { RdDashboardPage } from '../src/client/components/RdDashboardPage';
import { ProjectsListPanel, useProjectColumns } from '../src/client/components/ProjectsListPanel';
import { PlanChangeApplyDrawer, PlanChangesPage } from '../src/client/ipd-ops/ipdWave2bBundle';
import { PlanChangeRulesConfigSection } from '../src/client/admin-config/PlanChangeRulesConfigSection';
import * as ipdEngineApi from '../src/client/ipd/ipdEngineApi';
import { calculatePlanCompletionRate, PLAN_REVIEWS } from '../src/shared/ipd/planCompletionRate';
import type { PlanChangeRecord } from '../src/client/ipd-ops/planChangeApi';
import type { RdProject, WorkflowNode } from '../src/shared/types';
import type { ProjectRow } from '../src/client/components/projectModel';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function makeSummary(approvedChangeCount: number, changeFactor = 0.9) {
  return calculatePlanCompletionRate({
    asOf: '2027-02-15',
    approvedChangeCount,
    changeFactor,
    nodes: [
      { nodeKey: 'node_1_13', status: 'passed', plannedEnd: '2027-01-01', actualEnd: '2027-01-01' },
      { nodeKey: 'node_2_17', status: 'passed', plannedEnd: '2027-01-20', actualEnd: '2027-01-20' },
      { nodeKey: 'node_3_22', status: 'passed', plannedEnd: '2027-02-12', actualEnd: '2027-02-12' },
      { nodeKey: 'node_4_17', status: 'not_started', plannedEnd: '2027-03-03' },
      { nodeKey: 'node_5_24', status: 'not_started', plannedEnd: '2027-03-31' },
      { nodeKey: 'node_6_15', status: 'not_started', plannedEnd: '2027-04-11' },
    ],
  });
}

function makeProject(changeCount: number): RdProject {
  const summary = makeSummary(changeCount);
  return {
    id: 'NAT-PC-1',
    n: '声学旗舰样机',
    ln: 'L2',
    lv: '公司级',
    st: '开发',
    tpl: '产品开发流程',
    lockVersion: 2,
    projectGradeLabel: '公司级',
    planCompletionRate: summary.rate,
    warningLevel: summary.warningLevel,
    planCompletionSummary: summary,
    stageBaselines: summary.stageBaselines,
  } as RdProject;
}

const sampleNodes: WorkflowNode[] = PLAN_REVIEWS.map((r, i) => ({
  k: r.nodeKey,
  n: r.label,
  pk: '',
  st: r.stageKey,
  bd: 'gate',
  s: i < 3 ? 'finished' : 'not_started',
  g: 1,
  t: '',
  rl: 'PMO',
  ow: ['测试成员'],
  es: null,
  ef: ['2027-01-01', '2027-01-20', '2027-02-12', '2027-03-03', '2027-03-31', '2027-04-11'][i],
  as: null,
  af: i < 3 ? ['2027-01-01', '2027-01-20', '2027-02-12'][i] : null,
  du: 10,
  dl: 0,
  sp: 0,
  rc: 0,
  rf: 0,
  dv: [],
  pr: [],
  nx: [],
}));

function makeRecord(overrides: Partial<PlanChangeRecord> = {}): PlanChangeRecord {
  return {
    requestNo: 'PC-11111111-1111-1111-1111-111111111111',
    projectId: 'NAT-PC-1',
    projectGrade: 'company',
    lockVersion: 2,
    status: 'pending',
    applicantUserId: '7',
    isSpecialApproval: true,
    isPostDevReview: true,
    reason: '供应商试产样件延期',
    versions: [{ nodeKey: 'node_4_17', previous: '2027-03-03', plannedEnd: '2027-03-20' }],
    impact: { amountCny: 60000, cumulativeDeviationPct: 12, delayPct: 22 },
    checklist: {
      cause: '模具修模',
      impact: '验证推迟两周',
      correction: '增加双班并行验证',
      correctionDue: '2027-03-10',
      retrospective: '上轮提前锁定二供',
    },
    approvalSteps: [
      { roleKeys: ['product_line_owner'], userId: '8', special: false },
      { roleKeys: ['general_manager'], userId: '10', special: true },
    ],
    ruleVersion: 1,
    ruleSnapshot: null,
    baseProjectLockVersion: 2,
    submittedAt: '2027-02-16T08:00:00.000Z',
    decidedAt: null,
    lastRemindedAt: null,
    createdAt: '2027-02-16T07:50:00.000Z',
    updatedAt: '2027-02-16T08:00:00.000Z',
    ...overrides,
  };
}

describe('ProjectDetailPlanPanel plan change integration', () => {
  it('shows post-3.22 discount badge only when changeCount > 0 and hides it when k=0', async () => {
    const projectWithChange = makeProject(2);
    vi.spyOn(ipdEngineApi, 'fetchIpdStageBaseline').mockResolvedValue({
      projectId: projectWithChange.id,
      lockVersion: 2,
      projectGradeLabel: '公司级',
      planCompletionRate: projectWithChange.planCompletionRate!,
      warningLevel: projectWithChange.warningLevel!,
      planCompletionSummary: projectWithChange.planCompletionSummary!,
      stageBaselines: projectWithChange.stageBaselines!,
      changes: [],
    });

    const { container, rerender } = render(
      <ProjectDetailPlanView
        project={projectWithChange}
        workflowNodes={sampleNodes}
        ipdDetail={null}
        canEdit
        canEditBaseline
      />,
    );

    await waitFor(() => {
      const badge = container.querySelector('[data-plan-change-discount="true"]');
      expect(badge).toBeTruthy();
      expect(badge?.textContent).toContain('3.22 研发评审后变更 2 次 · ×0.9^2');
    });
    expect(container.querySelector('[data-plan-open-apply="true"]')).toBeTruthy();

    const projectZero = { ...makeProject(0), id: 'NAT-PC-0' };
    vi.spyOn(ipdEngineApi, 'fetchIpdStageBaseline').mockResolvedValue({
      projectId: projectZero.id,
      lockVersion: 1,
      projectGradeLabel: '公司级',
      planCompletionRate: projectZero.planCompletionRate!,
      warningLevel: projectZero.warningLevel!,
      planCompletionSummary: projectZero.planCompletionSummary!,
      stageBaselines: projectZero.stageBaselines!,
      changes: [],
    });
    rerender(
      <ProjectDetailPlanView
        project={projectZero}
        workflowNodes={sampleNodes}
        ipdDetail={null}
        canEdit
        canEditBaseline
      />,
    );
    await waitFor(() => {
      expect(container.querySelector('[data-plan-change-discount="true"]')).toBeNull();
    });
  });

  it('removes approved switch in baseline dialog and opens apply drawer on 409 PLAN_CHANGE_APPROVAL_REQUIRED', async () => {
    const project = makeProject(0);
    vi.spyOn(ipdEngineApi, 'fetchIpdStageBaseline').mockResolvedValue({
      projectId: project.id,
      lockVersion: 1,
      projectGradeLabel: '公司级',
      planCompletionRate: project.planCompletionRate!,
      warningLevel: project.warningLevel!,
      planCompletionSummary: project.planCompletionSummary!,
      stageBaselines: project.stageBaselines!,
      changes: [],
    });
    vi.spyOn(ipdEngineApi, 'updateIpdStageBaseline').mockRejectedValue(
      Object.assign(new Error('受控评审已有排期，延期请提交计划变更申请'), {
        status: 409,
        code: 'PLAN_CHANGE_APPROVAL_REQUIRED',
      }),
    );

    render(
      <ProjectDetailPlanView
        project={project}
        workflowNodes={sampleNodes}
        ipdDetail={null}
        canEdit
        canEditBaseline
      />,
    );

    const editBtn = await screen.findByRole('button', { name: '维护基线' }).catch(() =>
      document.querySelector<HTMLButtonElement>('[data-edit-stage-baseline="develop"]')!,
    );
    fireEvent.click(editBtn);

    expect(screen.queryByText('是否已通过评审审批')).toBeNull();

    fireEvent.change(screen.getByLabelText('阶段计划完成时间'), { target: { value: '2027-03-20' } });
    fireEvent.change(screen.getByLabelText('阶段基线变更原因'), { target: { value: '测试延期' } });
    fireEvent.click(document.querySelector('[data-submit-stage-baseline="true"]')!);

    const guideBtn = await waitFor(() => {
      const btn = document.querySelector<HTMLButtonElement>('[data-open-plan-change-from-409="true"]');
      expect(btn).toBeTruthy();
      return btn!;
    });

    fireEvent.click(guideBtn);
    await waitFor(() => {
      expect(document.querySelector('[data-plan-change-apply-drawer="true"]')).toBeTruthy();
    });
  });
});

describe('PlanChangeApplyDrawer', () => {
  it('renders 3 sections, previews discount and submits draft + approval', async () => {
    const summary = makeSummary(1);
    const savedDraft = makeRecord({ status: 'draft', lockVersion: 1 });
    const submitted = makeRecord({ status: 'pending', lockVersion: 2 });
    const onSaveDraft = vi.fn().mockResolvedValue(savedDraft);
    const onSubmitChange = vi.fn().mockResolvedValue(submitted);
    const onSuccess = vi.fn();

    render(
      <PlanChangeApplyDrawer
        open
        projectId="NAT-PC-1"
        projectName="声学旗舰样机"
        projectGradeLabel="公司级"
        projectLockVersion={2}
        stageBaselines={summary.stageBaselines}
        summary={summary}
        initialStageKey="develop"
        onClose={vi.fn()}
        onSaveDraft={onSaveDraft}
        onSubmitChange={onSubmitChange}
        onSuccess={onSuccess}
        onFetchRules={async () => ({
          version: 1,
          source: 'db',
          value: {
            controlledReviews: PLAN_REVIEWS.map((r) => r.nodeKey),
            departmentChain: ['product_line_owner', 'pmo'],
            companyChain: ['product_line_owner', 'pmo', 'general_manager'],
            redlinePct: 20,
            specialApproval: { pct: 10, amountCny: 50000 },
            completionFactor: 0.9,
            bufferWorkingDays: 3,
            reminderHours: 48,
            dedupeSameApprover: true,
            checklist: ['cause', 'impact', 'correction', 'correctionDue', 'retrospective'],
          },
        })}
      />,
    );

    expect(document.querySelector('[data-apply-section="reviews"]')).toBeTruthy();
    expect(document.querySelector('[data-apply-section="checklist"]')).toBeTruthy();
    expect(document.querySelector('[data-apply-section="approval-chain"]')).toBeTruthy();
    expect(document.querySelector('[data-apply-discount-preview="true"]')?.textContent).toContain('0.9^2');

    fireEvent.change(screen.getByLabelText('验证评审新计划完成日'), { target: { value: '2027-03-20' } });
    fireEvent.change(screen.getByLabelText('变更摘要原因'), { target: { value: '硬件复测延期' } });
    fireEvent.change(screen.getByLabelText('延期根因分析'), { target: { value: '主板改版' } });
    fireEvent.change(screen.getByLabelText('影响范围评估'), { target: { value: '试产延后' } });
    fireEvent.change(screen.getByLabelText('纠偏措施'), { target: { value: '加班联调' } });
    fireEvent.change(screen.getByLabelText('纠偏截止日'), { target: { value: '2027-03-12' } });
    fireEvent.change(screen.getByLabelText('上轮变更复盘'), { target: { value: '已补充二供' } });

    await act(async () => {
      fireEvent.click(document.querySelector('[data-plan-change-submit="true"]')!);
    });

    expect(onSaveDraft).toHaveBeenCalledTimes(1);
    expect(onSubmitChange).toHaveBeenCalledWith({
      projectId: 'NAT-PC-1',
      requestNo: savedDraft.requestNo,
      expectedLockVersion: 1,
    });
    expect(onSuccess).toHaveBeenCalledWith(submitted, 'submit');
  });
});

describe('PlanChangesPage', () => {
  it('opens detail drawer, keeps reject clickable and focuses comment when empty, confirms via AlertDialog', async () => {
    const pendingRec = makeRecord();
    const onDecide = vi.fn().mockResolvedValue({ ...pendingRec, status: 'rejected', lockVersion: 3 });

    render(
      <PlanChangesPage
        currentUserId="8"
        projectOptions={[{ projectId: 'NAT-PC-1', projectName: '声学旗舰样机' }]}
        initialData={{ total: 1, items: [pendingRec] }}
        onDecide={onDecide}
      />,
    );

    fireEvent.click(screen.getByText(pendingRec.requestNo));

    const rejectBtn = await waitFor(() => {
      const btn = document.querySelector<HTMLButtonElement>('[data-plan-change-reject="true"]');
      expect(btn).toBeTruthy();
      return btn!;
    });
    expect(rejectBtn.disabled).toBe(false);

    fireEvent.click(rejectBtn);
    expect(document.querySelector('[data-plan-change-comment-error="true"]')?.textContent).toContain('请先填写驳回意见');
    const textarea = screen.getByLabelText('审批意见');
    expect(document.activeElement).toBe(textarea);

    fireEvent.change(textarea, { target: { value: '纠偏措施不充分' } });
    fireEvent.click(rejectBtn);

    const okBtn = await waitFor(() => {
      const btn = document.querySelector<HTMLButtonElement>('[data-plan-change-confirm-ok="true"]');
      expect(btn).toBeTruthy();
      return btn!;
    });
    await act(async () => {
      fireEvent.click(okBtn);
    });

    expect(onDecide).toHaveBeenCalledWith({
      projectId: 'NAT-PC-1',
      requestNo: pendingRec.requestNo,
      expectedLockVersion: 2,
      decision: 'reject',
      comment: '纠偏措施不充分',
    });
  });
});

describe('Full-site discount consistency', () => {
  it('displays discount formula in PlanCompletionAuditDrawer when changeCount > 0', () => {
    const project = makeProject(1);
    render(
      <PlanCompletionAuditDrawer
        open
        project={project}
        baselineData={{
          projectId: project.id,
          lockVersion: 2,
          projectGradeLabel: '公司级',
          planCompletionRate: project.planCompletionRate!,
          warningLevel: project.warningLevel!,
          planCompletionSummary: project.planCompletionSummary!,
          stageBaselines: project.stageBaselines!,
          changes: [],
        }}
        onClose={vi.fn()}
      />,
    );

    const block = document.querySelector('[data-plan-audit-discount="true"]');
    expect(block?.textContent).toContain('基础完成率 100.0% × 0.9^1 = 90.0%');
    expect(block?.textContent).toContain('1 次');
  });

  it('displays discount hint in RdDashboardPage only when changeCount > 0', () => {
    const { container } = render(
      <RdDashboardPage
        initialData={{
          asOf: '2027-02-15',
          projectCount: 2,
          thresholds: {
            planRateOnlyInProgress: true,
            criticalIssueStayDays: 3,
            majorIssueStayDays: 7,
            reviewSignoffOverdueHours: 48,
            riskStaleDays: 14,
            testExitPassRatePct: 95,
            capacityIdlePct: 60,
          },
          productLines: [{ code: 'L2', label: '声学线', projectCount: 2 }],
          overview: {
            keyProjects: { total: 2, inProgress: 2, maintenance: 0, paused: 0, closed: 0, stages: [] },
            projects: {
              projectScope: 'all',
              allCount: 2,
              companyCount: 2,
              departmentCount: 0,
              total: 2,
              inProgress: 2,
              maintenance: 0,
              paused: 0,
              closed: 0,
              stages: [],
            },
            planCompletion: {
              overallAvgRate: 90,
              companyGradeAvgRate: 90,
              departmentGradeAvgRate: null,
              lowestProjects: [
                {
                  projectId: 'P-DISCOUNT',
                  projectName: '折算项目',
                  productLine: '声学线',
                  category: '进行中',
                  stage: 'develop',
                  projectGradeLabel: '公司级',
                  projectManager: 'PM-1',
                  rate: 81,
                  baseRate: 100,
                  changeCount: 2,
                  changeFactor: 0.9,
                  warningLevel: 'level3',
                  currentReview: '验证评审',
                  overdueDays: 0,
                  mainDelayedReview: null,
                },
                {
                  projectId: 'P-CLEAN',
                  projectName: '零变更项目',
                  productLine: '声学线',
                  category: '进行中',
                  stage: 'develop',
                  projectGradeLabel: '公司级',
                  projectManager: 'PM-2',
                  rate: 100,
                  baseRate: 100,
                  changeCount: 0,
                  changeFactor: 0.9,
                  warningLevel: 'none',
                  currentReview: '验证评审',
                  overdueDays: 0,
                  mainDelayedReview: null,
                },
              ],
            },
            warnings: { level1: 0, level2: 0, level3: 0, projects: [] },
            issues: {
              total: 0,
              closed: 0,
              open: 0,
              closureRate: 100,
              inProgress: 0,
              criticalMajor: { total: 0, closed: 0, open: 0, closureRate: 100 },
              critical: { total: 0, closed: 0, open: 0, closureRate: 100 },
              major: { total: 0, closed: 0, open: 0, closureRate: 100 },
              topStays: [],
            },
          },
        }}
      />,
    );

    expect(container.querySelector('[data-plan-discount-hint="P-DISCOUNT"]')?.textContent).toContain('变更 2 次 · ×0.9^2');
    expect(container.querySelector('[data-plan-discount-hint="P-CLEAN"]')).toBeNull();
  });

  it('displays discount hint in ProjectsListPanel only when changeCount > 0', () => {
    const p1 = makeProject(1);
    const p2 = { ...makeProject(0), id: 'NAT-PC-0', n: '无变更项目' };
    const rows: ProjectRow[] = [p1, p2].map((project) => ({
      project,
      nodes: [],
      groups: [],
      start: '2027-01-01',
      category: '进行中',
      stage: '开发',
      stageKey: 'develop',
      owner: '测试成员',
      end: '2027-04-11',
      delay: 0,
      risk: '正常',
      groupsByKey: new Map(),
    }));

    function Harness() {
      const { columns } = useProjectColumns(rows, vi.fn(), { planCompletionRate: true }, vi.fn());
      return (
        <ProjectsListPanel
          rows={rows}
          filtered={rows}
          columns={columns}
          selected={new Set()}
          setSelected={vi.fn()}
        />
      );
    }

    const { container } = render(<Harness />);
    expect(container.querySelector('[data-plan-discount-hint="NAT-PC-1"]')?.textContent).toContain('×0.9^1');
    expect(container.querySelector('[data-plan-discount-hint="NAT-PC-0"]')).toBeNull();
  });
});

describe('PlanChangeRulesConfigSection', () => {
  it('loads and saves plan_change_rules directly via workbenchShell platform config', async () => {
    const initial = {
      controlledReviews: PLAN_REVIEWS.map((r) => r.nodeKey),
      departmentChain: ['product_line_owner', 'pmo'],
      companyChain: ['product_line_owner', 'pmo', 'general_manager'],
      redlinePct: 20,
      specialApproval: { pct: 10, amountCny: 50000 },
      completionFactor: 0.9,
      bufferWorkingDays: 3,
      reminderHours: 48,
      dedupeSameApprover: true,
      checklist: ['cause', 'impact', 'correction', 'correctionDue', 'retrospective'] as const,
    };
    const onFetchRules = vi.fn().mockResolvedValue({
      value: { ...initial, checklist: [...initial.checklist] },
      version: 2,
      source: 'db' as const,
    });
    const onSaveRules = vi.fn().mockImplementation(async (input) => ({
      value: input.payload,
      version: input.expectedVersion + 1,
      source: 'db' as const,
    }));

    render(
      <PlanChangeRulesConfigSection
        busy={false}
        onFetchRules={onFetchRules}
        onSaveRules={onSaveRules}
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('计划完成率折算系数')).toBeTruthy();
    });

    fireEvent.change(screen.getByLabelText('计划完成率折算系数'), { target: { value: '0.85' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('plan-change-rules-save-btn'));
    });

    expect(onSaveRules).toHaveBeenCalledWith(expect.objectContaining({
      namespace: 'plm',
      module: 'plan_change_rules',
      expectedVersion: 2,
      payload: expect.objectContaining({ completionFactor: 0.85 }),
    }));
  });
});
