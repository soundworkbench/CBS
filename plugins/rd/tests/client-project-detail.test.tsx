// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSwrCache } from '../src/client/api/routeCache';
import { readInitialRoute, useWorkbenchRouter } from '../src/client/components/useWorkbenchRouter';
import { ProjectDetailPage } from '../src/client/components/ProjectDetailPage';
import { DEFAULT_PROJECTS_LIST_FILTERS, ProjectsView, type ProjectsListFilterState } from '../src/client/components/ProjectsView';
import { IPD_STANDARD_PDP_NODES } from '../src/shared/ipd/demo';
import { injectAllWorkbenchApiClients } from '../src/client/api/injectAllApiClients';
import { matchBomSummary } from '../src/client/plm/PlmCrossLinkCard';
import { reviewNodeCommentId } from '../src/shared/collab-ops/reviewNode';
import { buildStageChecklist, buildStageSteps, mapDetailNodeStage, resolveCurrentStageIndex,
  resolveProjectDetailTab, PROJECT_DETAIL_STAGES, PROJECT_DETAIL_TABS } from '../src/client/components/projectDetailModel';
import { setIpdApiClient } from '../src/client/ipd/ipdEngineApi';
import { setIpdOpsApiClient } from '../src/client/ipd-ops/ipdOpsApi';
import type { RdProject, RdSnapshotResponse, WorkflowNode } from '../src/shared/types';

const nativeProject: RdProject = {
  id: 'PRJ-ALPHA-1',
  n: '示例声学模组项目 A',
  tpl: '产品开发流程',
  st: '开发',
  fin: 0,
  ln: '声学平台线',
  lv: '公司级',
  rt: 55,
  up: '2031-04-10',
  tst: 0,
  hasWf: 1,
  ws: { total: 4, done: 2, doing: 1, delay: 0, suspect: 0, req_t: 2, req_f: 1 },
  rel: '2031-06-30',
  od: 0,
  source: 'native',
  grade: 'A',
};

const meegleProject: RdProject = {
  ...nativeProject,
  id: 'PRJ-LEGACY-2',
  n: '示例存量同步项目 B',
  source: 'meegle',
};

const devNodes: WorkflowNode[] = [
  {
    k: 'n_dev_done',
    n: '原理图与架构冻结',
    pk: 'step_design',
    st: '开发',
    bd: 'eng',
    s: 'finished',
    g: 0,
    t: '',
    rl: '硬件工程师',
    ow: ['研发负责人 A'],
    es: '2031-03-01',
    ef: '2031-03-20',
    as: '2031-03-01',
    af: '2031-03-19',
    du: 19,
    dl: 0,
    rc: 1,
    rf: 1,
    sp: 0,
    dv: [{ n: '原理图基线包', r: 1, f: [{ name: 'SCH-REV1.pdf' }] }],
    pr: [],
    nx: ['n_dev_doing'],
  },
  {
    k: 'n_dev_doing',
    n: '样机联调与固件集成',
    pk: 'step_proto',
    st: '开发',
    bd: 'eng',
    s: 'doing',
    g: 0,
    t: '',
    rl: '系统工程师',
    ow: ['研发负责人 B'],
    es: '2031-03-21',
    ef: '2031-04-25',
    as: '2031-03-22',
    af: null,
    du: 35,
    dl: 0,
    rc: 1,
    rf: 0,
    sp: 0,
    dv: [{ n: '联调测试记录', r: 1, f: [] }],
    pr: ['n_dev_done'],
    nx: ['n_tr4_gate'],
  },
  {
    k: 'n_tr4_gate',
    n: 'TR4 技术评审准出',
    pk: '',
    st: '开发',
    bd: 'gate',
    s: 'not_started',
    g: 1,
    t: 'TR4',
    rl: 'PDT经理',
    ow: ['评审负责人 C'],
    es: '2031-04-26',
    ef: '2031-04-30',
    as: null,
    af: null,
    du: 4,
    dl: 0,
    rc: 1,
    rf: 0,
    sp: 0,
    dv: [{ n: 'TR4 关键缺陷清零报告', r: 1, f: [] }],
    pr: ['n_dev_doing'],
    nx: [],
  },
];

const snapshot: RdSnapshotResponse = {
  today: '2031-04-12',
  fetchedAt: '2031-04-12T08:00:00.000Z',
  sourceStatus: 'dev-fallback',
  projects: [nativeProject, meegleProject],
  roadmap: [
    {
      id: nativeProject.id,
      n: nativeProject.n,
      sn: nativeProject.n,
      ln: nativeProject.ln,
      lv: nativeProject.lv,
      st: nativeProject.st,
      rel: nativeProject.rel,
      rt: 55,
      doing: ['样机联调与固件集成'],
      pvt: '2031-05-20',
      dvt: '2031-05-05',
      dlv: '2031-06-01',
      od: 0,
      left: 79,
      hasWf: 1,
      owner: 'PDT 负责人 A',
      start: '2031-02-01',
      lockVersion: 2,
    },
  ],
  workflows: {
    [nativeProject.id]: { stages: ['开发'], hidden_dummy: 0, nodes: devNodes },
    [meegleProject.id]: { stages: ['开发'], hidden_dummy: 0, nodes: devNodes },
  },
};

function makeMockApiClient(feishuSpy: ReturnType<typeof vi.fn>, options: {
  failStats?: boolean; multiGate?: boolean; scope?: 'self' | 'all';
} = {}) {
  let passed = false;
  return {
    request: vi.fn(async (cfg: { url: string; method?: string; params?: Record<string, unknown>; data?: any }) => {
      const url = String(cfg.url ?? '');
      if (url.includes('aiPrereviewHistoryList')) {
        const projects = [meegleProject, nativeProject].map((project, index) => ({
          id: index + 1, project_code: project.id, name: project.n, source: project.source,
        }));
        const rows = projects.map(project => ({
          id: project.id, project_code: project.project_code, stage_code: 'TR5', overall_verdict: 'ready',
          readiness_score: 100, veto_fail_count: 0, created_at: '2031-04-12',
        }));
        return { data: { data: { rows, projects } } };
      }
      if (url.includes('aiPrereviewBriefGet')) {
        return { data: { data: { run: { project_code: meegleProject.id }, briefMarkdown: '其他项目简报' } } };
      }
      if (url.includes('aiPrereviewRun')) throw new Error('模拟预审中止');
      if (url.includes('commentsList')) {
        return { data: { data: { items: [], mentionCandidates: [{ userId: '202', displayName: '测试工程师' }] } } };
      }
      if (url.includes('commentsCreate')) {
        return { data: { data: { comment: { ...cfg.data, id: 1, authorName: '研发成员', createdAt: '2031-04-12' }, dispatches: [] } } };
      }
      if (url.includes('trReadiness')) {
        return { data: { data: { checks: [{ key: 'bom', status: 'pass', label: '基线通过' }], totalCount: 1, passedCount: 1, overallStatus: 'pass' } } };
      }
      if (url.includes('plmOverview')) return { data: { data: { bomSummaries: [] } } };
      if (url.includes('productCatalogList')) {
        return {
          data: {
            data: {
              items: [],
              unlinkedProjects: [{ work_item_id: nativeProject.id, name: nativeProject.n, stage: '开发', status: 'open', unlinked: true }],
              financialsRestricted: true,
            },
          },
        };
      }
      if (url.includes('ipdRequirementsList')) return { data: { data: { items: [], total: 0 } } };
      if (url.includes('ipdRisksList')) return { data: { data: { items: [], total: 0 } } };
      if (url.includes('ipdTasksList')) return { data: { data: { items: [], tree: [], flat: [], summary: { total: 0 } } } };
      if (url.includes('ipdProjectDetail')) {
        return {
          data: {
            data: {
              project: {
                workItemId: nativeProject.id,
                name: nativeProject.n,
                lineName: nativeProject.ln,
                templateKey: 'pdp_v1',
                templateName: '产品开发流程',
                source: 'native',
                grade: 'A',
                planningProductCode: 'DEMO-PART',
                lpdtRoleCode: 'PDT 负责人 A',
                stage: '开发',
                status: 'open',
                plannedReleaseDate: '2031-06-30',
                lockVersion: 2,
              },
              nodes: [
                { nodeKey: 'n_dev_doing', stageKey: 'develop', nodeType: 'activity', deliverables: [
                  { deliverableName: '联调验证文档', artifactRefId: 'DOC-1', isRequired: true, lastVerifiedStatus: 'pass' },
                  { deliverableName: '样件记录', artifactRefId: 'DOC-2', isRequired: true, lastVerifiedStatus: 'block' },
                ] },
                ...(options.multiGate ? [{
                  nodeKey: 'gate_extra', name: '第二关口', stageKey: 'develop', nodeType: 'gate',
                  criteria: [{ nodeKey: 'gate_extra', itemKey: 'extra', title: '第二关口核验', verdict: 'pass' }],
                }] : []),
                {
                  projectWorkItemId: nativeProject.id,
                  nodeKey: 'n_tr4_gate',
                  code: 'TR4',
                  name: 'TR4 技术评审准出',
                  stageKey: 'develop',
                  stageLabel: '开发',
                  laneKey: 'gate',
                  nodeType: 'gate',
                  status: 'in_progress',
                  source: 'native',
                  ownerRole: 'PDT经理',
                  isTailoredOut: false,
                  plannedStart: '2031-04-26',
                  plannedEnd: '2031-04-30',
                  actualStart: null,
                  actualEnd: null,
                  progressDone: 0,
                  progressTotal: 2,
                  lockVersion: 3,
                  deliverables: [],
                  criteria: [
                    {
                      projectWorkItemId: nativeProject.id,
                      nodeKey: 'n_tr4_gate',
                      itemKey: 'veto_bom_frozen',
                      stage: '研发评审',
                      sortOrder: 1,
                      title: 'EBOM 基线已冻结且无阻断缺陷',
                      isVeto: true,
                      checkMode: 'manual',
                      relatedDocs: [],
                      criteriaPrompt: '一票否决项',
                      verdict: passed ? 'pass' : 'pending',
                      isChecked: passed,
                      checkedByRole: null,
                      checkedByUserId: null,
                      checkedAt: null,
                      evidenceNote: '待确认 EBOM 冻结',
                    },
                    {
                      projectWorkItemId: nativeProject.id,
                      nodeKey: 'n_tr4_gate',
                      itemKey: 'reg_test_report',
                      stage: '研发评审',
                      sortOrder: 2,
                      title: '样机联调测试报告已归档',
                      isVeto: false,
                      checkMode: 'manual',
                      relatedDocs: [],
                      criteriaPrompt: '常规交付件',
                      verdict: 'pass',
                      isChecked: true,
                      checkedByRole: '系统工程师',
                      checkedByUserId: '101',
                      checkedAt: '2031-04-11T10:00:00.000Z',
                      evidenceNote: '已归档',
                    },
                  ],
                  comments: [],
                  auditLogs: [],
                },
              ],
              availableArtifacts: [],
            },
          },
        };
      }
      if (url.includes('ipdPreReviewToggle')) {
        passed = cfg.data.isChecked;
        return { data: { data: { ok: true } } };
      }
      if (url.includes('ipdTrEvaluate')) {
        return {
          data: {
            data: {
              projectId: nativeProject.id,
              nodeKey: 'n_tr4_gate',
              nodeName: 'TR4 技术评审准出',
              stageName: '开发',
              canPass: passed,
              blockers: [],
              vetoFailures: [],
              checks: [],
              summary: { totalChecks: 2, passedChecks: 1, failedChecks: 0, pendingChecks: 1, vetoFailureCount: 1 },
              evaluatedAt: '2031-04-12T08:00:00.000Z',
            },
          },
        };
      }
      if (url.includes('ipdFeishuCardSend')) {
        feishuSpy(cfg.data);
        return {
          data: {
            data: {
              sent: false,
              messageId: 'om_dryrun_test_001',
              cardKind: 'tr_review',
              deliveryMode: 'dry_run',
              sentAt: '2031-04-12T09:30:00.000Z',
            },
          },
        };
      }
      if (options.failStats && /ipdIssues|ipdTimesheet/.test(url)) throw new Error('offline');
      if (url.includes('ipdIssues') || url.includes('ipdIssueList')) {
        return {
          data: {
            data: {
              countsBySource: {}, countsBySeverity: {}, total: 1,
              openCount: 1,
              criticalOpenCount: 1,
              items: [{ id: 2, projectId: cfg.params?.projectId, issueCode: 'ISS-2', title: '项目缺陷样例',
                severity: 'S1', sourceType: 'hardware_dvt', status: 'open', productCode: '', ownerName: '' }],
            },
          },
        };
      }
      if (url.includes('ipdTimesheetSummary')) {
        return { data: { data: { period: 'week', byProject: [], byDepartment: [], totalHours: 0, workHours: 0, transitHours: 0, onsiteEligibleDays: 0 } } };
      }
      if (url.includes('ipdTimesheet')) {
        return {
          data: {
            data: {
              total: 1, totalHours: 14.5, scope: options.scope ?? 'all',
              items: [{ id: 1, projectId: cfg.params?.projectId, hours: 14.5, totalHours: 14.5, submittedByUserId: '101' }],
            },
          },
        };
      }
      return { data: { data: { items: [], comments: [] } } };
    }),
  };
}

beforeEach(() => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
  vi.spyOn(window, 'fetch').mockImplementation(async () =>
    Response.json({ data: { items: [], comments: [] } }),
  );
});

afterEach(() => {
  cleanup();
  clearSwrCache();
  injectAllWorkbenchApiClients(null);
  window.history.replaceState(null, '', '/');
  setIpdApiClient(null);
  setIpdOpsApiClient(null);
  vi.restoreAllMocks();
});

describe('ProjectDetailPage standalone route, review checklist, readonly guard, node drawer & motion CSS', () => {
  function renderProject(options: Parameters<typeof makeMockApiClient>[1] = {}, project = nativeProject, initialAi = false) {
    const api = makeMockApiClient(vi.fn(), options);
    injectAllWorkbenchApiClients(api as any);
    setIpdApiClient(api as any);
    setIpdOpsApiClient(api as any);
    const page = (id: string) => (
      <div className="sw-workbench-root sw-rd-root cry-rd-root">
        <ProjectDetailPage projectId={id} initialAi={initialAi} snapshot={snapshot} apiClient={api as any}
          currentUser={{ id: '101', isAdmin: true }} canWrite onBack={vi.fn()}
          onSwitchProject={vi.fn()} onNavigateToPlm={vi.fn()} />
      </div>
    );
    const result = render(page(project.id));
    const click = (selector: string) => fireEvent.click(result.container.querySelector(selector)!);
    return { ...result, api, click, switchTo: (id: string) => result.rerender(page(id)) };
  }

  it('places every standard activity and gate in the same track, timeline and checklist phase', () => {
    expect(IPD_STANDARD_PDP_NODES).toHaveLength(24);
    for (const template of IPD_STANDARD_PDP_NODES) {
      const expected = template.phaseKey === 'charter' ? 'concept' : template.phaseKey;
      const node: WorkflowNode = { ...devNodes[1]!, k: template.nodeKey, st: template.phaseLabel,
        n: template.name, t: template.code, g: template.nodeType === 'gate' ? 1 : 0 };
      const detail = { ...template, stageKey: template.phaseKey, stageLabel: template.phaseLabel } as any;
      const stage = PROJECT_DETAIL_STAGES[resolveCurrentStageIndex(nativeProject, [node])]!;
      expect(stage.key, template.nodeKey).toBe(expected);
      expect(mapDetailNodeStage(detail)).toBe(expected);
      expect(buildStageSteps(stage.key, [node])[0]?.nodes).toEqual([node]);
      const checklist = buildStageChecklist(stage, [node], { nodes: [detail] } as any, null);
      expect(checklist.gateNodeKey).toBe(template.nodeType === 'gate' ? template.nodeKey : '');
      expect(checklist.totalCount).toBe(0);
      expect(checklist.canLaunchFeishu).toBe(false);
    }
  });

  it('switches gate-specific evaluation and never fabricates an empty pilot checklist', async () => {
    const { api, click, container } = renderProject({ multiGate: true });
    click('[data-project-tab="reviews"]');
    await screen.findByText('第二关口核验');
    click('[data-review-gate="n_tr4_gate"]');
    expect(screen.queryByText('第二关口核验')).toBeNull();
    expect(container.querySelector('[data-checklist-item="veto_bom_frozen"]')).toBeTruthy();
    await waitFor(() => expect(api.request.mock.calls.filter(([c]) => c.url.includes('ipdTrEvaluate'))
      .map(([c]) => (c.params ?? c.data).nodeKey)).toEqual(['gate_extra', 'n_tr4_gate']));
    click('[data-stage-key="pilot"]');
    expect(screen.getByText('当前阶段暂无评审清单项')).toBeTruthy();
    expect(container.querySelectorAll('[data-checklist-item]')).toHaveLength(0);
    expect(container.querySelector<HTMLButtonElement>('[data-launch-feishu-review]')?.disabled).toBe(true);
  });

  it('locks AI runs and history to the detail project and permits only history for synchronized projects', async () => {
    const { api, switchTo } = renderProject({}, nativeProject, true);
    const requests = (name: string) => api.request.mock.calls.map(([c]) => c).filter(c => c.url.includes(name));
    const own = await screen.findByTestId('ai-prereview-history-item-2');
    expect(requests('aiPrereviewHistoryList')[0]?.params).toMatchObject({ project_code: nativeProject.id });
    expect(screen.getByTestId('ai-prereview-locked-project').textContent).toBe(nativeProject.n);
    expect(screen.queryByTestId('ai-prereview-project-select')).toBeNull();
    expect(screen.queryByTestId('ai-prereview-project-input')).toBeNull();
    expect(screen.queryByTestId('ai-prereview-history-item-1')).toBeNull();
    fireEvent.click(own);
    await screen.findByText('预审记录不属于当前项目');
    expect(screen.queryByText('其他项目简报')).toBeNull();
    expect(requests('aiPrereviewBriefGet')[0]?.params).toMatchObject({ project_code: nativeProject.id, run_id: 2 });
    fireEvent.click(screen.getByTestId('ai-prereview-run-btn'));
    await waitFor(() => expect(requests('aiPrereviewRun')[0]?.data).toMatchObject({
      project_code: nativeProject.id, project_id: 2,
    }));
    switchTo(meegleProject.id);
    await screen.findByTestId('ai-prereview-history-item-1');
    expect(requests('aiPrereviewHistoryList').at(-1)?.params).toMatchObject({ project_code: meegleProject.id });
    expect(screen.queryByTestId('ai-prereview-history-item-2')).toBeNull();
    expect(screen.getByTestId('ai-prereview-readonly')).toBeTruthy();
    expect(screen.queryByTestId('ai-prereview-run-btn')).toBeNull();
    expect(requests('aiPrereviewRun')).toHaveLength(1);
  });

  it('renders verified native records and posts a structured mention to only the current node thread', async () => {
    const { api, click, switchTo } = renderProject();
    click('[data-task-node="n_dev_doing"]');
    expect(await screen.findByText('联调验证文档')).toBeTruthy();
    expect(screen.getByText('DOC-1 · 已通过')).toBeTruthy();
    expect(screen.getByText('DOC-2 · 存在阻断')).toBeTruthy();
    await screen.findByTestId('comment-empty');
    fireEvent.change(screen.getByTestId('comment-input'), { target: { value: '@' } });
    fireEvent.click(await screen.findByTestId('mention-option-202'));
    fireEvent.click(screen.getByTestId('comment-submit-btn'));
    expect(await screen.findByTestId('comment-body-1')).toBeTruthy();
    expect(api.request.mock.calls.find(([c]) => c.url.includes('commentsCreate'))?.[0].data).toMatchObject({
      projectId: nativeProject.id, entityId: reviewNodeCommentId(nativeProject.id, 'n_dev_doing'),
      mentions: [{ userId: '202', displayName: '测试工程师' }],
    });
    switchTo(meegleProject.id);
    click('[data-task-node="n_dev_doing"]');
    await screen.findByTestId('comment-empty');
    expect(screen.queryByTestId('comment-body-1')).toBeNull();
    expect(screen.queryByTestId('comment-input')).toBeNull();
    expect(screen.queryByTestId('comment-submit-btn')).toBeNull();
    expect(screen.queryByTestId('mention-toggle-btn')).toBeNull();
    expect(screen.getByTestId('comment-refresh-btn')).toBeTruthy();
    expect(api.request.mock.calls.filter(([c]) => c.url.includes('commentsCreate'))).toHaveLength(1);
    expect(api.request.mock.calls.filter(([c]) => c.url.includes('commentsList')).map(([c]) => c.params?.entityId))
      .toEqual([nativeProject, meegleProject].map(p => reviewNodeCommentId(p.id, 'n_dev_doing')));
  });

  it('distinguishes self-scoped hours, project totals and failed statistics', async () => {
    const first = renderProject({ scope: 'self' });
    await waitFor(() => {
      expect(first.container.querySelector('[data-kpi="total-hours"] .rd-pd-kpi-value')?.textContent).toBe('14.5 h');
      expect(first.container.querySelector('[data-kpi="total-hours"] .rd-pd-kpi-label')?.textContent).toBe('本人累计工时');
      expect(first.container.querySelector('[data-overview-kpi="total-hours"] .rd-pd-kpi-value')?.textContent).toBe('14.5 h');
    });
    first.unmount();
    const second = renderProject({ failStats: true });
    expect((await screen.findByTitle('缺陷数据加载失败')).textContent).toBe('—');
    expect((await screen.findByTitle('工时数据加载失败')).textContent).toBe('—');
    second.unmount();
    const third = renderProject({ scope: 'all' });
    await waitFor(() => {
      expect(third.container.querySelector('[data-kpi="total-hours"] .rd-pd-kpi-value')?.textContent).toBe('14.5 h');
      expect(third.container.querySelector('[data-kpi="total-hours"] .rd-pd-kpi-label')?.textContent).toBe('累计工时');
    });
  });

  it('prioritizes exact project links and only submits real linked part codes', async () => {
    const links = [{ id: 'wrong', productName: nativeProject.n, feishuProjId: 'unrelated' },
      { id: 'right', productName: '基线', feishuProjId: nativeProject.id }] as any;
    expect(matchBomSummary(links, { productId: 'wrong', productName: nativeProject.n, feishuProjId: nativeProject.id })?.id).toBe('right');
    expect(matchBomSummary(links, { productName: nativeProject.n, feishuProjId: 'missing' })).toBeNull();
    const { click, api } = renderProject();
    await screen.findByText('DEMO-PART');
    click('[data-project-tab="reviews"]');
    await screen.findByText('基线通过');
    expect(api.request.mock.calls.find(([c]) => c.url.includes('trReadiness'))?.[0].params)
      .toMatchObject({ projectId: nativeProject.id, material: 'DEMO-PART' });
  });

  it('parses /rd/ipd/projects/:id and #projects/:id preserving project ID case', () => {
    expect(
      readInitialRoute(undefined, { pathname: '/rd/ipd/projects/PRJ-ALPHA-1', hash: '' }),
    ).toMatchObject({
      nav: 'projects',
      projectDetailId: 'PRJ-ALPHA-1',
    });
    expect(
      readInitialRoute(undefined, { pathname: '/rd-workbench', hash: '#projects/PRJ-LEGACY-2' }),
    ).toMatchObject({
      nav: 'projects',
      projectDetailId: 'PRJ-LEGACY-2',
    });
  });

  it('enforces 6-stage ruler, 8 tabs <= 5 chars, legacy aliases (wbs->tasks, review->reviews), unlinked badge, step collapse defaults, veto block/unlock and real ipdFeishuCardSend dry_run receipt', async () => {
    expect(resolveProjectDetailTab('wbs')).toBe('tasks');
    expect(resolveProjectDetailTab('review')).toBe('reviews');
    expect(resolveProjectDetailTab('bom')).toBe('bom');
    expect(resolveProjectDetailTab('unknown', 'overview')).toBe('overview');

    const feishuSpy = vi.fn();
    const apiClient = makeMockApiClient(feishuSpy);
    injectAllWorkbenchApiClients(apiClient as any);
    setIpdApiClient(apiClient as any);
    setIpdOpsApiClient(apiClient as any);

    const onBack = vi.fn();
    const onSwitchProject = vi.fn();

    const { container } = render(
      <div className="sw-workbench-root sw-rd-root cry-rd-root">
        <ProjectDetailPage
          projectId={nativeProject.id}
          snapshot={snapshot}
          apiClient={apiClient as any}
          currentUser={{ id: '101', isAdmin: true }}
          canWrite
          onBack={onBack}
          onSwitchProject={onSwitchProject}
          onNavigateToPlm={vi.fn()}
        />
      </div>,
    );

    // 6-stage ruler & 8 tabs (all <= 5 chars)
    expect(PROJECT_DETAIL_STAGES).toHaveLength(6);
    expect(PROJECT_DETAIL_TABS).toHaveLength(8);
    for (const tab of PROJECT_DETAIL_TABS) {
      expect(tab.label.length).toBeLessThanOrEqual(5);
    }
    expect(screen.getAllByRole('tab').map((el) => el.textContent)).toEqual([
      '概览',
      '需求',
      '任务',
      '风险',
      '问题',
      '评审',
      '工时',
      'BOM',
    ]);

    // Default overview tab renders explicit 未显式关联产品 badge when no rd_product_project_links exist
    expect(container.querySelector('[data-project-subview="overview"]')).toBeTruthy();
    await waitFor(() => {
      expect(container.querySelector('[data-unlinked-product-badge="true"]')?.textContent).toContain('未显式关联产品');
    });

    // Header KPIs & source pill & + 新建任务
    expect(screen.getByText('原生项目')).toBeTruthy();
    expect(container.querySelector('[data-project-create-task="true"]')).toBeTruthy();
    await waitFor(() => {
      expect(container.querySelector('[data-kpi="critical-defects"] .rd-pd-kpi-value')?.textContent).toBe('1');
      expect(container.querySelector('[data-kpi="total-hours"] .rd-pd-kpi-value')?.textContent).toBe('14.5 h');
    });

    // Switch to reviews tab for checklist, TrGatePanel, PlmTrReadinessCard & Feishu dry_run
    fireEvent.click(container.querySelector('[data-project-tab="reviews"]')!);

    // Left sequential flow: merged semantic groups without '步骤 N · ', <=12 nodes expanded by default, single-node unwrapped
    expect(container.querySelector('.rd-pd-flow-head')).toBeNull();
    expect(container.querySelector('.rd-pd-avatar')).toBeNull();
    const stepToggles = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-step-toggle]'));
    expect(stepToggles).toHaveLength(1);
    expect(stepToggles[0]!.getAttribute('aria-expanded')).toBe('true');
    expect(stepToggles[0]!.textContent).not.toContain('步骤');
    expect(stepToggles[0]!.textContent).not.toMatch(/[▸▾◆■□]/);
    expect(stepToggles[0]!.querySelector('svg')).toBeTruthy();

    // Click to collapse and re-expand merged group
    fireEvent.click(stepToggles[0]!);
    expect(stepToggles[0]!.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(stepToggles[0]!);
    expect(stepToggles[0]!.getAttribute('aria-expanded')).toBe('true');

    // Right review checklist: pure Chinese stage label "开发 评审清单"
    await waitFor(() => {
      expect(container.querySelector('[data-checklist-heading="true"]')?.textContent).toBe('开发 评审清单');
    });

    // Veto item unchecked -> marked red & blocks Feishu launch button
    const vetoBtn = await screen.findByRole('checkbox', { name: /EBOM 基线已冻结且无阻断缺陷/ });
    expect(vetoBtn.getAttribute('data-veto-blocked')).toBe('true');
    const launchBtn = container.querySelector<HTMLButtonElement>('[data-launch-feishu-review="true"]')!;
    expect(launchBtn.disabled).toBe(true);
    expect(launchBtn.getAttribute('data-unlocked')).toBe('false');

    // Check veto item -> unlocks Feishu launch button
    fireEvent.click(vetoBtn);
    await waitFor(() => {
      expect(launchBtn.disabled).toBe(false);
      expect(launchBtn.getAttribute('data-unlocked')).toBe('true');
    });

    // Click launch button -> invokes ipdFeishuCardSend with dryRun: true & displays inline receipt
    fireEvent.click(launchBtn);
    await waitFor(() => {
      expect(feishuSpy).toHaveBeenCalledTimes(1);
      expect(feishuSpy.mock.calls[0]![0]).toMatchObject({
        projectId: nativeProject.id,
        nodeKey: 'n_tr4_gate',
        cardKind: 'tr_review',
        dryRun: true,
      });
      expect(container.querySelector('[data-feishu-receipt="true"]')?.textContent).toContain('om_dryrun_test_001');
      expect(container.querySelector('[data-feishu-receipt="true"]')?.textContent).toContain('dry_run');
      expect(container.querySelector('[data-feishu-receipt="true"]')?.textContent).toContain('预演');
    });

    fireEvent.click(container.querySelector('[data-stage-key="plan"]')!);
    expect(launchBtn.disabled).toBe(true);
    expect(container.querySelector('[data-feishu-receipt]')).toBeNull();
    expect(container.querySelector('[data-checklist-item="veto_bom_frozen"]')).toBeNull();
    fireEvent.click(container.querySelector('[data-stage-key="develop"]')!);

    // Clicking a task row opens right-side node Sheet drawer with @colleague comments
    fireEvent.click(container.querySelector('[data-task-node="n_dev_doing"]')!);
    const nodeSheet = await screen.findByRole('dialog');
    expect(nodeSheet.getAttribute('data-project-detail-node-sheet')).toBe('true');
    expect(nodeSheet.querySelector('[data-drawer-comments="review_node"]')).toBeTruthy();

    // Clicking back button calls onBack
    fireEvent.click(container.querySelector('[data-project-back="true"]')!);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('honors legacy URL query aliases (?tab=wbs -> tasks, ?tab=review -> reviews)', async () => {
    const apiClient = makeMockApiClient(vi.fn());
    injectAllWorkbenchApiClients(apiClient as any);
    setIpdApiClient(apiClient as any);
    setIpdOpsApiClient(apiClient as any);

    window.history.replaceState(null, '', '/rd/ipd/projects/PRJ-ALPHA-1?tab=wbs');
    const first = render(
      <div className="sw-workbench-root sw-rd-root">
        <ProjectDetailPage
          projectId={nativeProject.id}
          snapshot={snapshot}
          apiClient={apiClient as any}
          currentUser={{ id: '101', isAdmin: true }}
          canWrite
          onBack={vi.fn()}
          onSwitchProject={vi.fn()}
          onNavigateToPlm={vi.fn()}
        />
      </div>,
    );
    expect(first.container.querySelector('[data-project-tab="tasks"]')?.getAttribute('aria-selected')).toBe('true');
    expect(first.container.querySelector('[data-project-subview="tasks"]')).toBeTruthy();
    first.unmount();

    window.history.replaceState(null, '', '/rd/ipd/projects/PRJ-ALPHA-1?tab=review');
    const second = render(
      <div className="sw-workbench-root sw-rd-root">
        <ProjectDetailPage
          projectId={nativeProject.id}
          snapshot={snapshot}
          apiClient={apiClient as any}
          currentUser={{ id: '101', isAdmin: true }}
          canWrite
          onBack={vi.fn()}
          onSwitchProject={vi.fn()}
          onNavigateToPlm={vi.fn()}
        />
      </div>,
    );
    expect(second.container.querySelector('[data-project-tab="reviews"]')?.getAttribute('aria-selected')).toBe('true');
    expect(second.container.querySelector('[data-project-subview="reviews"]')).toBeTruthy();
  });

  it('allows project metadata & WBS task editing on Feishu-synced projects (source === meegle) while keeping workflow/checklist/requirements/risks/issues/bom read-only', async () => {
    const { container, click, api } = renderProject({}, meegleProject);
    expect(screen.getByText('飞书同步')).toBeTruthy();
    expect(container.querySelector('[data-project-edit="true"]')).toBeTruthy();
    expect(container.querySelector('[data-project-create-task="true"]')).toBeTruthy();

    // Check reviews tab read-only protection
    click('[data-project-tab="reviews"]');
    expect(container.querySelector('[data-checklist-readonly="true"]')?.textContent).toContain('飞书存量只读同步');
    expect(container.querySelector('[data-launch-feishu-review="true"]')).toBeNull();

    const checkboxes = container.querySelectorAll<HTMLButtonElement>('[role="checkbox"]');
    expect(checkboxes.length).toBeGreaterThan(0);
    for (const cb of checkboxes) expect(cb.disabled).toBe(true);
    await screen.findByText('基线通过');
    expect(container.querySelector<HTMLButtonElement>('.plm-tr-row')?.disabled).toBe(true);
    const params = api.request.mock.calls.find(([c]) => c.url.includes('trReadiness'))?.[0].params;
    expect(params?.projectId).toBe(meegleProject.id);
    expect(params?.material).toBeFalsy();

    // Check requirements & risks tabs mount scoped to projectId in read-only mode
    click('[data-project-tab="requirements"]');
    expect(container.querySelector('[data-project-subview="requirements"]')).toBeTruthy();
    click('[data-project-tab="risks"]');
    expect(container.querySelector('[data-project-subview="risks"]')).toBeTruthy();

    // Check tasks tab is editable when canWrite=true on synced project
    click('[data-project-tab="tasks"]');
    await screen.findByLabelText('搜索任务', {}, { timeout: 5000 });
    expect(container.querySelector('[data-project-subview="tasks"]')).toBeTruthy();

    // Check issues tab stays read-only for meegle project
    click('[data-project-tab="issues"]');
    await screen.findByLabelText('搜索问题');
    await screen.findByText('项目缺陷样例');
    expect(container.querySelector('[data-issue-select]')).toBeNull();
    expect(container.querySelector('[data-action="open-new-issue"], [data-issues-subtab="feishu_approvals"]')).toBeNull();
    click('[data-issue-row="ISS-2"]');
    const issueDrawer = container.querySelector('[data-ipd-ops-drawer="issue-detail"]')!;
    expect(issueDrawer).toBeTruthy();
    expect(issueDrawer.querySelector('[data-action="save-issue-detail"]')).toBeNull();
    expect(issueDrawer.querySelector<HTMLButtonElement>('[data-action="escalate-ecr"]')?.disabled).toBe(true);
    click('[data-ipd-ops-drawer="issue-detail"] [aria-label="关闭抽屉"]');

    // Check bom tab (ProjectBomWorkspace read-only)
    click('[data-project-tab="bom"]');
    expect(await screen.findByText('未显式关联产品与目标版本')).toBeTruthy();
    expect(container.querySelector('[data-bom-meegle-readonly="true"]')).toBeTruthy();

    // Check timesheet tab
    click('[data-project-tab="timesheet"]');
    await screen.findByRole('tab', { name: '日常填报' });
    await waitFor(() => expect(container.querySelector('[data-timesheet-row]')).toBeTruthy());
    expect(screen.queryByText('产能与基线')).toBeNull();
    expect(container.querySelector('[data-ipd-ops-form="timesheet-logger"], [data-delete-timesheet]')).toBeNull();
    expect(api.request.mock.calls.some(([c]) => /ApprovalLog|CapacityBaseline|Monthly/.test(c.url))).toBe(false);
  });

  it('preserves project view mode (board/list/gantt) and search filters when navigating to ProjectDetailPage and returning via back button', async () => {
    const many = { ...snapshot, projects: [...snapshot.projects, ...Array.from({ length: 21 }, (_, i) => ({
      ...nativeProject, id: 'P-' + i, n: '分页项目 ' + i,
    }))] };
    function NavigationHost() {
      const { projTab, setProjTab, projectDetailId: detailId, openProjectDetail, closeProjectDetail } =
        useWorkbenchRouter(undefined, React.useCallback(() => {}, []));
      const [filters, setFilters] = React.useState<ProjectsListFilterState>(DEFAULT_PROJECTS_LIST_FILTERS);

      if (detailId) {
        return (
          <ProjectDetailPage
            projectId={detailId}
            snapshot={many}
            apiClient={null}
            currentUser={{ id: '101', isAdmin: true }}
            canWrite
            onBack={closeProjectDetail}
            onSwitchProject={openProjectDetail}
            onNavigateToPlm={vi.fn()}
          />
        );
      }

      return (
        <ProjectsView
          today={snapshot.today}
          roadmap={snapshot.roadmap}
          projects={many.projects}
          workflows={snapshot.workflows}
          projTab={projTab}
          rmLevel="ALL"
          ovTpl="ALL"
          ovShowTest={false}
          listFilters={filters}
          onListFiltersChange={setFilters}
          onChangeProjTab={setProjTab}
          onChangeRmLevel={vi.fn()}
          onChangeOvTpl={vi.fn()}
          onChangeOvShowTest={vi.fn()}
          onClickProjectRow={(proj) => openProjectDetail(proj.id)}
        />
      );
    }

    window.history.replaceState(null, '', '/rd/ipd/projects');
    const { container } = render(
      <div className="sw-workbench-root sw-rd-root cry-rd-root">
        <NavigationHost />
      </div>,
    );

    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    const selected = container.querySelector<HTMLButtonElement>('.rd-project-list tbody [role="checkbox"]')!;
    const selectedLabel = selected.getAttribute('aria-label')!;
    fireEvent.click(selected);
    fireEvent.click(container.querySelector('[data-open-proj]')!);
    fireEvent.click(container.querySelector('[data-project-back]')!);
    expect(screen.getByLabelText(selectedLabel).getAttribute('aria-checked')).toBe('true');
    expect(container.querySelectorAll('[data-open-proj]')).toHaveLength(3);
    // Switch to board view and enter search filter
    fireEvent.keyDown(screen.getByRole('tab', { name: '看板' }), { key: 'Enter' });
    const searchBox = screen.getByRole('searchbox', { name: '搜索项目' }) as HTMLInputElement;
    fireEvent.change(searchBox, { target: { value: 'Alpha' } });
    expect(searchBox.value).toBe('Alpha');

    // Click project card in board view -> enters standalone ProjectDetailPage
    fireEvent.click(screen.getByRole('button', { name: /示例声学模组项目 A/ }));
    expect(container.querySelector('[data-project-detail-page="PRJ-ALPHA-1"]')).toBeTruthy();

    expect(window.location.pathname).toBe('/rd/ipd/projects/' + nativeProject.id);

    // Return via topbar back button -> restores board view & search filter
    fireEvent.click(container.querySelector('[data-project-back="true"]')!);
    expect(container.querySelector('[data-ptab="board"][data-state="active"]')).toBeTruthy();
    const restoredSearch = screen.getByRole('searchbox', { name: '搜索项目' }) as HTMLInputElement;
    expect(restoredSearch.value).toBe('Alpha');
    expect(window.location.pathname).toBe('/rd/ipd/projects');
    fireEvent.keyDown(screen.getByRole('tab', { name: '甘特图' }), { key: 'Enter' });
    fireEvent.click(screen.getByText('L3 明细'));
    const row = await screen.findByText(/^样机联调与固件集成/);
    fireEvent.click(row);
    fireEvent.click(container.querySelector('[data-project-back="true"]')!);
    expect(await screen.findByText(/^样机联调与固件集成/)).toBeTruthy();
    cleanup();
    window.history.replaceState(null, '', '/rd/ipd/projects/' + nativeProject.id);
    const refreshed = render(<NavigationHost />);
    expect(refreshed.container.querySelector('[data-project-detail-page]')?.getAttribute('data-project-detail-page')).toBe(nativeProject.id);
    fireEvent.click(refreshed.container.querySelector('[data-project-back]')!);
    expect(window.location.pathname).toBe('/rd/ipd/projects');
  });

  it('includes unified motion easing, GPU light-flow animations, high-z solid sheet, and prefers-reduced-motion disablement without legacy tokens or hex colors', () => {
    const projectDetailCss = readFileSync(
      path.resolve(__dirname, '../src/client/styles/project-detail.css'),
      'utf8',
    );
    expect(projectDetailCss).toContain('cubic-bezier(0.22, 1, 0.36, 1)');
    expect(projectDetailCss).toContain('@keyframes rd-pd-ruler-flow');
    expect(projectDetailCss).toContain('@keyframes rd-pd-timeline-flow');
    expect(projectDetailCss).toContain('@keyframes rd-pd-btn-sheen');
    expect(projectDetailCss).toContain('animation: rd-pd-sheet-out 320ms');
    expect(projectDetailCss).toContain('.rd-pd-receipt-wrap[data-visible="true"]');
    expect(projectDetailCss).toContain('grid-template-rows: 0fr');
    expect(projectDetailCss).toContain('stroke-dashoffset 420ms');
    expect(projectDetailCss).toContain('@media (prefers-reduced-motion: reduce)');
    expect(projectDetailCss).toContain('animation: none !important;');
    expect(projectDetailCss).toContain('transition: none !important;');
    expect(projectDetailCss).toContain('z-index: 61;');
    for (const [, width] of projectDetailCss.matchAll(/border(?:-(?:left|top|right|bottom))?:\s*([\d.]+)px/g)) {
      expect(width).toBe('1');
    }
    expect(projectDetailCss).toContain('background: var(--card);');
    // Guardrail hygiene: no --cs-* legacy tokens, no hex colors
    expect(projectDetailCss).not.toMatch(/--cs-/);
    expect(projectDetailCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});
