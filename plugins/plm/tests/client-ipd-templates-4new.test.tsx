// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CreateProjectWizard } from '../src/client/ipd/CreateProjectWizard';
import { DEFAULT_IPD_TEMPLATES } from '../src/client/ipd/ipdClientTypes';
import { ProjectsView, DEFAULT_PROJECTS_LIST_FILTERS } from '../src/client/components/ProjectsView';
import { flowStages, listStages, projectFlow, projectRows, supportsAiPrereviewFlow } from '../src/client/components/projectModel';
import { ProjectDetailPlanView } from '../src/client/components/ProjectDetailPlanPanel';
import { getDetailStages, resolveCurrentStageIndex } from '../src/client/components/projectDetailModel';
import { PlanCompletionAuditDrawer } from '../src/client/components/PlanCompletionAuditDrawer';
import { AiPrereviewPanel } from '../src/client/ai-prereview/AiPrereviewPanel';
import { calculatePlanCompletionRate, PLAN_REVIEWS } from '../src/shared/ipd/planCompletionRate';
import {
  CUSTOMER_FLOW_TEMPLATE_KEY,
  PRE_RESEARCH_FLOW_TEMPLATE_KEY,
  PUBLIC_RD_TASK_FLOW_TEMPLATE_KEY,
  PRODUCT_IMPROVEMENT_FLOW_TEMPLATE_KEY,
  TREND_DEV_FLOW_TEMPLATE_KEY,
} from '../src/shared/projectStages';
import type { RdProject, WorkflowNode } from '../src/shared/types';
import type { AiPrereviewApiClient } from '../src/client/ai-prereview/aiPrereviewApi';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const baseProject: RdProject = {
  id: 'P-BASE',
  n: '基础项目',
  ln: '数采传感',
  lv: '部门级',
  st: '概念',
  tpl: '产品开发流程',
  fin: 0,
  tst: 0,
  rt: 0,
  up: '2027-01-01',
  hasWf: 1,
  ws: null,
  od: 0,
  rel: '2027-12-01',
  source: 'native',
};

const baseNode: WorkflowNode = {
  k: 'node_2_17',
  st: '概念',
  g: 1,
  bd: 'gate',
  t: '2.17',
  n: '市场评审',
  pk: '',
  rl: '评审组',
  ow: ['负责人A'],
  es: '2027-01-01',
  ef: '2027-02-01',
  as: null,
  af: null,
  du: 30,
  dl: 0,
  rc: 0,
  rf: 0,
  sp: 0,
  pr: [],
  nx: [],
  dv: [],
  s: 'doing',
};

describe('Item #1346 Batch B — 4 templates frontend wiring', () => {
  it('DEFAULT_IPD_TEMPLATES includes trend (5/131), improvement (4/114), pre-research (3/12) and renamed 应用开发流程', () => {
    const byKey = new Map(DEFAULT_IPD_TEMPLATES.map((t) => [t.templateKey, t]));
    expect(byKey.get(TREND_DEV_FLOW_TEMPLATE_KEY)).toMatchObject({ name: '趋势开发流程' });
    expect(byKey.get(TREND_DEV_FLOW_TEMPLATE_KEY)?.phases).toHaveLength(5);
    expect(byKey.get(TREND_DEV_FLOW_TEMPLATE_KEY)?.nodes).toHaveLength(131);

    expect(byKey.get(PRODUCT_IMPROVEMENT_FLOW_TEMPLATE_KEY)).toMatchObject({ name: '产品改进流程' });
    expect(byKey.get(PRODUCT_IMPROVEMENT_FLOW_TEMPLATE_KEY)?.phases).toHaveLength(4);
    expect(byKey.get(PRODUCT_IMPROVEMENT_FLOW_TEMPLATE_KEY)?.nodes).toHaveLength(114);

    expect(byKey.get(PRE_RESEARCH_FLOW_TEMPLATE_KEY)).toMatchObject({ name: '预研开发流程' });
    expect(byKey.get(PRE_RESEARCH_FLOW_TEMPLATE_KEY)?.phases).toHaveLength(3);
    expect(byKey.get(PRE_RESEARCH_FLOW_TEMPLATE_KEY)?.nodes).toHaveLength(12);

    expect(byKey.get(CUSTOMER_FLOW_TEMPLATE_KEY)?.name).toBe('应用开发流程');
  });

  it.each([
    {
      key: TREND_DEV_FLOW_TEMPLATE_KEY,
      expectedKeys: ['node_2_17', 'node_3_22', 'node_4_17', 'node_5_24', 'node_6_15'],
      fillKey: 'node_6_15',
    },
    {
      key: PRODUCT_IMPROVEMENT_FLOW_TEMPLATE_KEY,
      expectedKeys: ['node_3_22', 'node_4_17', 'node_5_24', 'node_6_15'],
      fillKey: 'node_6_15',
    },
    {
      key: PRE_RESEARCH_FLOW_TEMPLATE_KEY,
      expectedKeys: ['pr_1_3', 'pr_2_2', 'pr_3_3'],
      fillKey: 'pr_3_3',
    },
    {
      key: PUBLIC_RD_TASK_FLOW_TEMPLATE_KEY,
      expectedKeys: ['node_pub_3'],
      fillKey: 'node_pub_3',
    },
    {
      key: CUSTOMER_FLOW_TEMPLATE_KEY,
      expectedKeys: ['customer_1_1', 'customer_2_2', 'customer_3_1', 'customer_4_1', 'customer_5_1', 'customer_6_1', 'customer_7_1'],
      fillKey: 'customer_7_1',
    },
  ])('CreateProjectWizard Step 2/3 dynamically renders milestones for $key', async ({ key, expectedKeys, fillKey }) => {
    const onSubmit = vi.fn().mockResolvedValue({ project: { workItemId: 'NEW-1' }, nodes: [] });
    render(
      <CreateProjectWizard
        open
        defaultName="模板验证项目"
        templates={[...DEFAULT_IPD_TEMPLATES]}
        onClose={vi.fn()}
        onSubmit={onSubmit}
      />,
    );
    fireEvent.click(screen.getByTestId('wizard-btn-next'));
    const tplBtn = screen.getByTestId(`wizard-template-${key}`);
    expect(tplBtn.textContent).toContain('阶段');
    expect(tplBtn.textContent).toContain('节点');
    fireEvent.click(tplBtn);
    fireEvent.click(screen.getByTestId('wizard-btn-next'));

    const dateInputs = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="date"]'));
    expect(dateInputs.map((i) => i.dataset.testid?.replace('wizard-milestone-', ''))).toEqual(expectedKeys);

    fireEvent.change(screen.getByTestId(`wizard-milestone-${fillKey}`), { target: { value: '2027-08-15' } });
    fireEvent.click(screen.getByTestId('wizard-btn-next'));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    const payload = onSubmit.mock.calls[0][0];
    expect(payload.templateKey).toBe(key);
    expect(payload.plannedReleaseDate).toBe('2027-08-15');
    expect(payload.milestonePlannedEnds).toEqual({ [fillKey]: '2027-08-15' });
  });

  it('公共研发任务仅展示一个选填日期，留空可直接提交三节点项目', () => {
    const onSubmit = vi.fn().mockResolvedValue({ project: { workItemId: 'PUBLIC' }, nodes: [] });
    render(<CreateProjectWizard open defaultName="合成支援项目" templates={[...DEFAULT_IPD_TEMPLATES]}
      onClose={vi.fn()} onSubmit={onSubmit} />);
    const next = () => fireEvent.click(screen.getByTestId('wizard-btn-next'));
    next();
    fireEvent.click(screen.getByTestId('wizard-template-ipd_public_rd_task_v1'));
    expect(screen.getByTestId('wizard-enabled-count').textContent).toContain('3 / 3');
    next();
    const deadline = screen.getByLabelText('目标完成日 / 周期截止日') as HTMLInputElement;
    expect(deadline.type).toBe('date');
    expect(deadline.required).toBe(false);
    expect(screen.getAllByTestId(/^wizard-milestone-/)).toEqual([deadline]);
    next();
    expect(onSubmit).toHaveBeenCalledOnce();
    const payload = onSubmit.mock.calls[0][0];
    expect(payload).toMatchObject({ templateKey: 'ipd_public_rd_task_v1', plannedReleaseDate: null });
    expect(payload.milestonePlannedEnds).toBeUndefined();
    expect(payload.tailoredOutNodeKeys).toBeUndefined();
  });

  it('公共研发任务在清单、看板、详情标尺和计划页按启动、执行、收尾展示', () => {
    vi.spyOn(window, 'fetch').mockRejectedValue(new Error('offline'));
    const tpl = '公共研发任务流程';
    const project = { ...baseProject, templateKey: PUBLIC_RD_TASK_FLOW_TEMPLATE_KEY, tpl, st: '执行' };
    const labels = ['启动', '执行', '收尾'];
    const template = DEFAULT_IPD_TEMPLATES.find(t => t.templateKey === project.templateKey)!;
    const nodes = template.nodes.map((n, i) => ({
      ...baseNode, k: n.nodeKey, st: n.phaseLabel, n: n.name, t: n.code, g: 0, bd: n.laneKey,
      s: (['finished', 'doing', 'not_started'] as const)[i],
    }));
    expect(projectFlow(project)).toBe(tpl);
    expect(projectFlow({ ...project, templateKey: undefined })).toBe(tpl);
    expect(supportsAiPrereviewFlow(tpl)).toBe(false);
    expect(flowStages(tpl).map(s => s.label)).toEqual(labels);
    expect(listStages(projectRows([project], [], {})).map(s => s.label)).toEqual(labels);
    expect(getDetailStages(project.templateKey).map(s => s.label)).toEqual(labels);
    expect(resolveCurrentStageIndex(project, nodes)).toBe(1);
    const { container } = render(<ProjectDetailPlanView project={project} workflowNodes={nodes}
      ipdDetail={null} canEdit={false} />);
    expect(screen.getByText('不计入考核')).toBeTruthy();
    expect(Array.from(container.querySelectorAll('[data-plan-stage-row]'), el => el.getAttribute('data-plan-stage-row')))
      .toEqual(['pub_start', 'pub_execute', 'pub_close']);
    expect(Array.from(container.querySelectorAll('[data-plan-node-row]'), el => el.getAttribute('data-plan-node-row')))
      .toEqual(['node_pub_1', 'node_pub_2', 'node_pub_3']);
  });

  it('maps legacy 客户定制流程 to 应用开发 and keeps AI pre-review column for 趋势开发 and 产品改进', async () => {
    const trendProj: RdProject = { ...baseProject, id: 'P-TREND', n: '趋势项', tpl: '趋势开发流程', templateKey: TREND_DEV_FLOW_TEMPLATE_KEY };
    const impProj: RdProject = { ...baseProject, id: 'P-IMP', n: '改进项', tpl: '产品改进流程', templateKey: PRODUCT_IMPROVEMENT_FLOW_TEMPLATE_KEY, st: '计划' };
    const preProj: RdProject = { ...baseProject, id: 'P-PRE', n: '预研项', tpl: '预研开发流程', templateKey: PRE_RESEARCH_FLOW_TEMPLATE_KEY, st: '方案' };
    const legacyCustom: RdProject = { ...baseProject, id: 'P-LEGACY', n: '旧客户定制项', tpl: '客户定制流程', st: '需求确认' };

    expect(projectFlow(trendProj)).toBe('趋势开发');
    expect(projectFlow(impProj)).toBe('产品改进');
    expect(projectFlow(preProj)).toBe('预研开发');
    expect(projectFlow(legacyCustom)).toBe('应用开发');

    expect(flowStages('趋势开发').map((s) => s.key)).toEqual(['concept', 'plan', 'develop', 'verify', 'release']);
    expect(flowStages('产品改进').map((s) => s.key)).toEqual(['plan', 'develop', 'verify', 'release']);
    expect(flowStages('预研开发').map((s) => s.key)).toEqual(['pr_charter', 'pr_scheme', 'pr_prototype']);
    expect(listStages(projectRows([preProj], [], {})).map((s) => s.key)).toEqual(['pr_charter', 'pr_scheme', 'pr_prototype']);

    expect(supportsAiPrereviewFlow('全部')).toBe(true);
    expect(supportsAiPrereviewFlow('产品开发')).toBe(true);
    expect(supportsAiPrereviewFlow('趋势开发')).toBe(true);
    expect(supportsAiPrereviewFlow('产品改进')).toBe(true);
    expect(supportsAiPrereviewFlow('预研开发')).toBe(false);
    expect(supportsAiPrereviewFlow('应用开发')).toBe(false);

    const { container } = render(
      <ProjectsView
        roadmap={[]}
        projects={[trendProj, impProj, preProj, legacyCustom]}
        workflows={{}}
        rmLevel="ALL"
        ovTpl="ALL"
        ovShowTest
        projTab="list"
        listFilters={{ ...DEFAULT_PROJECTS_LIST_FILTERS, flow: '趋势开发' }}
        onListFiltersChange={vi.fn()}
        onChangeProjTab={vi.fn()}
        onChangeRmLevel={vi.fn()}
        onChangeOvTpl={vi.fn()}
        onChangeOvShowTest={vi.fn()}
        onClickProjectRow={vi.fn()}
      />,
    );
    await waitFor(() => {
      const headers = Array.from(container.querySelectorAll('[role="columnheader"]'), (th) => th.textContent?.trim()).filter(Boolean);
      expect(headers).toContain('预审');
      expect(headers).toContain('概念');
      expect(headers).not.toContain('立项');
    }, { timeout: 5000 });
  });

  it('filters ProjectDetailPlanView stage rows by template (5 for trend, 4 for improvement, 3 for pre-research)', () => {
    vi.spyOn(window, 'fetch').mockRejectedValue(new Error('offline'));

    const trendProj: RdProject = { ...baseProject, id: 'P-T', tpl: '趋势开发流程', templateKey: TREND_DEV_FLOW_TEMPLATE_KEY };
    const { container: c1, unmount: u1 } = render(
      <ProjectDetailPlanView project={trendProj} workflowNodes={[baseNode]} ipdDetail={null} canEdit={false} />,
    );
    expect(Array.from(c1.querySelectorAll('[data-plan-stage-row]'), (el) => el.getAttribute('data-plan-stage-row')))
      .toEqual(['concept', 'plan', 'develop', 'verify', 'release']);
    u1();

    const impProj: RdProject = { ...baseProject, id: 'P-I', tpl: '产品改进流程', templateKey: PRODUCT_IMPROVEMENT_FLOW_TEMPLATE_KEY };
    const { container: c2, unmount: u2 } = render(
      <ProjectDetailPlanView project={impProj} workflowNodes={[{ ...baseNode, k: 'node_3_22', st: '计划', t: '3.22', n: '研发评审' }]} ipdDetail={null} canEdit={false} />,
    );
    expect(Array.from(c2.querySelectorAll('[data-plan-stage-row]'), (el) => el.getAttribute('data-plan-stage-row')))
      .toEqual(['plan', 'develop', 'verify', 'release']);
    u2();

    const preProj: RdProject = { ...baseProject, id: 'P-R', tpl: '预研开发流程', templateKey: PRE_RESEARCH_FLOW_TEMPLATE_KEY };
    const { container: c3 } = render(
      <ProjectDetailPlanView
        project={preProj}
        workflowNodes={[{ ...baseNode, k: 'pr_1_3', st: '立项', t: '1.3', n: '预研立项评审' }]}
        ipdDetail={null}
        canEdit={false}
      />,
    );
    expect(Array.from(c3.querySelectorAll('[data-plan-stage-row]'), (el) => el.getAttribute('data-plan-stage-row')))
      .toEqual(['pr_charter', 'pr_scheme', 'pr_prototype']);
  });

  it('PlanCompletionAuditDrawer adapts to 5-review trend dev and 4-review product improvement scoring', () => {
    const trendSummary = calculatePlanCompletionRate({
      templateKey: TREND_DEV_FLOW_TEMPLATE_KEY,
      scheduledStart: '2027-01-01',
      asOf: '2027-06-01',
      nodes: PLAN_REVIEWS.slice(1).map((r, i) => ({
        nodeKey: r.nodeKey,
        status: 'done',
        plannedEnd: `2027-0${i + 2}-01`,
        actualEnd: `2027-0${i + 2}-01`,
      })),
    });
    const { unmount } = render(
      <PlanCompletionAuditDrawer
        open
        project={{
          ...baseProject,
          id: 'P-TREND-AUDIT',
          templateKey: TREND_DEV_FLOW_TEMPLATE_KEY,
          tpl: '趋势开发流程',
          planCompletionRate: trendSummary.rate,
          planCompletionSummary: trendSummary,
          stageBaselines: trendSummary.stageBaselines,
        }}
        baselineData={{
          projectId: 'P-TREND-AUDIT',
          lockVersion: 1,
          projectGradeLabel: '部门级',
          planCompletionRate: trendSummary.rate,
          warningLevel: trendSummary.warningLevel,
          planCompletionSummary: trendSummary,
          stageBaselines: trendSummary.stageBaselines,
          changes: [],
        }}
        onClose={vi.fn()}
      />,
    );
    expect(Array.from(document.querySelectorAll('[data-audit-review-row]'), (el) => el.getAttribute('data-audit-review-row')))
      .toEqual(['concept', 'plan', 'develop', 'verify', 'release']);
    expect(document.querySelector('[data-plan-scoring-scope]')?.textContent).toContain('5评审计分');
    unmount();

    const impSummary = calculatePlanCompletionRate({
      templateKey: PRODUCT_IMPROVEMENT_FLOW_TEMPLATE_KEY,
      scheduledStart: '2027-01-01',
      asOf: '2027-06-01',
      nodes: PLAN_REVIEWS.slice(2).map((r, i) => ({
        nodeKey: r.nodeKey,
        status: 'done',
        plannedEnd: `2027-0${i + 2}-01`,
        actualEnd: `2027-0${i + 2}-01`,
      })),
    });
    render(
      <PlanCompletionAuditDrawer
        open
        project={{
          ...baseProject,
          id: 'P-IMP-AUDIT',
          templateKey: PRODUCT_IMPROVEMENT_FLOW_TEMPLATE_KEY,
          tpl: '产品改进流程',
          planCompletionRate: impSummary.rate,
          planCompletionSummary: impSummary,
          stageBaselines: impSummary.stageBaselines,
        }}
        baselineData={{
          projectId: 'P-IMP-AUDIT',
          lockVersion: 1,
          projectGradeLabel: '部门级',
          planCompletionRate: impSummary.rate,
          warningLevel: impSummary.warningLevel,
          planCompletionSummary: impSummary,
          stageBaselines: impSummary.stageBaselines,
          changes: [],
        }}
        onClose={vi.fn()}
      />,
    );
    expect(Array.from(document.querySelectorAll('[data-audit-review-row]'), (el) => el.getAttribute('data-audit-review-row')))
      .toEqual(['plan', 'develop', 'verify', 'release']);
    expect(document.querySelector('[data-plan-scoring-scope]')?.textContent).toContain('4评审计分');
  });

  it('AiPrereviewPanel defaults to node_2_17 for trend dev and node_3_22 for product improvement', async () => {
    const api: AiPrereviewApiClient = {
      listHistory: vi.fn().mockResolvedValue({ rows: [], total: 0, projects: [] }),
      runPrereview: vi.fn(),
      getBrief: vi.fn(),
    };

    const { unmount } = render(
      <AiPrereviewPanel api={api} initialProjectCode="P-T" templateKey={TREND_DEV_FLOW_TEMPLATE_KEY} />,
    );
    expect(screen.getByTestId('ai-prereview-stage-select').textContent).toContain('2.17 市场评审');
    unmount();

    render(
      <AiPrereviewPanel
        api={api}
        initialProjectCode="P-I"
        templateKey={PRODUCT_IMPROVEMENT_FLOW_TEMPLATE_KEY}
        availableNodeKeys={['node_3_10', 'node_3_22', 'node_4_17', 'node_5_24', 'node_6_15']}
      />,
    );
    expect(screen.getByTestId('ai-prereview-stage-select').textContent).toContain('3.22 研发评审');
  });
});
