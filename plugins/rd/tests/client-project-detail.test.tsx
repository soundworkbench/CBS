// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readInitialRoute, useWorkbenchRouter } from '../src/client/components/useWorkbenchRouter';
import { ProjectDetailPage } from '../src/client/components/ProjectDetailPage';
import { DEFAULT_PROJECTS_LIST_FILTERS, ProjectsView, type ProjectsListFilterState } from '../src/client/components/ProjectsView';
import { PROJECT_DETAIL_STAGES, PROJECT_DETAIL_TABS } from '../src/client/components/projectDetailModel';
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

function makeMockApiClient(feishuSpy: ReturnType<typeof vi.fn>) {
  let passed = false;
  return {
    request: vi.fn(async (cfg: { url: string; method?: string; params?: Record<string, unknown>; data?: any }) => {
      const url = String(cfg.url ?? '');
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
      if (url.includes('ipdIssues') || url.includes('ipdIssueList')) {
        return {
          data: {
            data: {
              total: 3,
              openCount: 2,
              criticalOpenCount: 1,
              items: [],
            },
          },
        };
      }
      if (url.includes('ipdTimesheet')) {
        return {
          data: {
            data: {
              total: 2,
              items: [{ id: 1, hours: 8.5 }, { id: 2, hours: 6 }],
            },
          },
        };
      }
      return { data: { data: { items: [], comments: [] } } };
    }),
  };
}

beforeEach(() => {
  vi.spyOn(window, 'fetch').mockImplementation(async () =>
    Response.json({ data: { items: [], comments: [] } }),
  );
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  setIpdApiClient(null);
  setIpdOpsApiClient(null);
  vi.restoreAllMocks();
});

describe('ProjectDetailPage standalone route, review checklist, readonly guard, node drawer & motion CSS', () => {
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

  it('enforces 6-stage ruler, 5 tabs <= 5 chars, step collapse defaults, veto block/unlock and real ipdFeishuCardSend dry_run receipt', async () => {
    const feishuSpy = vi.fn();
    const apiClient = makeMockApiClient(feishuSpy);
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

    // 6-stage ruler & 5 tabs (all <= 5 chars)
    expect(PROJECT_DETAIL_STAGES).toHaveLength(6);
    expect(PROJECT_DETAIL_TABS).toHaveLength(5);
    for (const tab of PROJECT_DETAIL_TABS) {
      expect(tab.label.length).toBeLessThanOrEqual(5);
    }
    expect(screen.getAllByRole('tab').map((el) => el.textContent)).toEqual([
      '流程评审',
      'WBS任务',
      '问题缺陷',
      'BOM图档',
      '工时人力',
    ]);

    // Header KPIs & source pill & + 新建任务
    expect(screen.getByText('原生项目')).toBeTruthy();
    expect(container.querySelector('[data-project-create-task="true"]')).toBeTruthy();
    await waitFor(() => {
      expect(container.querySelector('[data-kpi="critical-defects"] .rd-pd-kpi-value')?.textContent).toBe('1');
      expect(container.querySelector('[data-kpi="total-hours"] .rd-pd-kpi-value')?.textContent).toBe('14.5 h');
    });

    // Left sequential flow: completed step collapsed by default, active step expanded by default
    const stepToggles = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-step-toggle]'));
    expect(stepToggles.length).toBeGreaterThanOrEqual(2);
    expect(stepToggles[0]!.getAttribute('aria-expanded')).toBe('false');
    expect(stepToggles[1]!.getAttribute('aria-expanded')).toBe('true');

    // Click to expand completed step (no Unicode arrows)
    fireEvent.click(stepToggles[0]!);
    expect(stepToggles[0]!.getAttribute('aria-expanded')).toBe('true');
    expect(stepToggles[0]!.textContent).not.toMatch(/[▸▾◆■□]/);
    expect(stepToggles[0]!.querySelector('svg')).toBeTruthy();

    // Right review checklist: unified terminology "TR4 评审清单"
    await waitFor(() => {
      expect(container.querySelector('[data-checklist-heading="true"]')?.textContent).toBe('TR4 评审清单');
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

  it('locks down Feishu legacy readonly project (source === meegle): hides write buttons, disables checklist, hides Feishu launch button', async () => {
    const { container } = render(
      <div className="sw-workbench-root sw-rd-root cry-rd-root">
        <ProjectDetailPage
          projectId={meegleProject.id}
          snapshot={snapshot}
          apiClient={null}
          currentUser={{ id: '101', isAdmin: true }}
          canWrite
          onBack={vi.fn()}
          onSwitchProject={vi.fn()}
          onNavigateToPlm={vi.fn()}
        />
      </div>,
    );

    expect(screen.getByText('飞书存量只读')).toBeTruthy();
    expect(container.querySelector('[data-project-create-task="true"]')).toBeNull();
    expect(container.querySelector('[data-checklist-readonly="true"]')?.textContent).toContain('飞书存量只读同步');
    expect(container.querySelector('[data-launch-feishu-review="true"]')).toBeNull();

    const checkboxes = container.querySelectorAll<HTMLButtonElement>('[role="checkbox"]');
    expect(checkboxes.length).toBeGreaterThan(0);
    for (const cb of checkboxes) {
      expect(cb.disabled).toBe(true);
    }
  });

  it('preserves project view mode (board/list/gantt) and search filters when navigating to ProjectDetailPage and returning via back button', async () => {
    function NavigationHost() {
      const { projTab, setProjTab, projectDetailId: detailId, openProjectDetail, closeProjectDetail } =
        useWorkbenchRouter(undefined, React.useCallback(() => {}, []));
      const [filters, setFilters] = React.useState<ProjectsListFilterState>(DEFAULT_PROJECTS_LIST_FILTERS);

      if (detailId) {
        return (
          <ProjectDetailPage
            projectId={detailId}
            snapshot={snapshot}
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
          projects={snapshot.projects}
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

    // Switch to board view and enter search filter
    fireEvent.keyDown(screen.getByRole('tab', { name: '看板' }), { key: 'Enter' });
    const searchBox = screen.getByRole('searchbox', { name: '搜索研发项目' }) as HTMLInputElement;
    fireEvent.change(searchBox, { target: { value: 'Alpha' } });
    expect(searchBox.value).toBe('Alpha');

    // Click project card in board view -> enters standalone ProjectDetailPage
    fireEvent.click(screen.getByRole('button', { name: /示例声学模组项目 A/ }));
    expect(container.querySelector('[data-project-detail-page="PRJ-ALPHA-1"]')).toBeTruthy();

    expect(window.location.pathname).toBe('/rd/ipd/projects/' + nativeProject.id);

    // Return via topbar back button -> restores board view & search filter
    fireEvent.click(container.querySelector('[data-project-back="true"]')!);
    expect(container.querySelector('[data-ptab="board"][data-state="active"]')).toBeTruthy();
    const restoredSearch = screen.getByRole('searchbox', { name: '搜索研发项目' }) as HTMLInputElement;
    expect(restoredSearch.value).toBe('Alpha');
    expect(window.location.pathname).toBe('/rd/ipd/projects');
    fireEvent.keyDown(screen.getByRole('tab', { name: '甘特图' }), { key: 'Enter' });
    fireEvent.click(screen.getByText('L3 明细'));
    const row = await screen.findByText(/^样机联调与固件集成/);
    fireEvent.click(row);
    fireEvent.click(container.querySelector('[data-project-back="true"]')!);
    expect(await screen.findByText(/^样机联调与固件集成/)).toBeTruthy();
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
