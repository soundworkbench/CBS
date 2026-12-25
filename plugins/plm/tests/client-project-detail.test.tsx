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
import { buildStageChecklist, buildStageSteps, formatProjectDisplayCode, mapDetailNodeStage, resolveCurrentStageIndex,
  resolveProjectDetailTab, PROJECT_DETAIL_STAGES, PROJECT_DETAIL_TABS, PROJECT_DETAIL_TAB_GROUPS } from '../src/client/components/projectDetailModel';
import { setIpdApiClient } from '../src/client/ipd/ipdEngineApi';
import { setIpdOpsApiClient } from '../src/client/ipd-ops/ipdOpsApi';
import type { RdProject, RdSnapshotResponse, WorkflowNode } from '../src/shared/types';

import { nativeProject, meegleProject, devNodes, snapshot, makeMockApiClient } from './fixtures/projectDetail';
import { chooseOption } from './rd-select';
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
  function renderProject(options: Parameters<typeof makeMockApiClient>[1] = {}, project = nativeProject, initialAi = false, canWrite = true) {
    const api = makeMockApiClient(vi.fn(), options);
    injectAllWorkbenchApiClients(api as any);
    setIpdApiClient(api as any);
    setIpdOpsApiClient(api as any);
    const page = (id: string) => (
      <div className="sw-workbench-root sw-rd-root cry-rd-root">
        <ProjectDetailPage projectId={id} initialAi={initialAi} snapshot={snapshot} apiClient={api as any}
          currentUser={{ id: '101', isAdmin: canWrite }} canWrite={canWrite} onBack={vi.fn()}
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
      const expected = template.phaseKey;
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
    click('[data-project-tab-group="quality"]');
    click('[data-project-subtab="reviews"]');
    await screen.findByText('第二关口核验');
    click('[data-review-gate="n_tr4_gate"]');
    expect(screen.queryByText('第二关口核验')).toBeNull();
    expect(container.querySelector('[data-checklist-group="regular"] .rd-pd-check-group-title span')?.textContent).toBe('常规评审要素');
    expect(screen.queryByText('常规交付件')).toBeNull();
    expect(container.querySelector('[data-checklist-item="veto_bom_frozen"]')).toBeTruthy();
    await waitFor(() => expect(api.request.mock.calls.filter(([c]) => c.url.includes('ipdTrEvaluate'))
      .map(([c]) => (c.params ?? c.data).nodeKey)).toEqual(['gate_extra', 'n_tr4_gate']));
    click('[data-stage-key="pilot"]');
    expect(screen.getByText('当前阶段暂无评审清单项')).toBeTruthy();
    expect(container.querySelectorAll('[data-checklist-item]')).toHaveLength(0);
    expect(container.querySelector<HTMLButtonElement>('[data-launch-feishu-review]')?.disabled).toBe(true);
  });

  it('requires an explicit selection for an unknown gate and resets it on a gate switch', async () => {
    const { api, click } = renderProject({ multiGate: true }, nativeProject, true);
    await screen.findByText('第二关口核验');
    const run = () => screen.getByTestId('ai-prereview-run-btn') as HTMLButtonElement;
    const requests = () => api.request.mock.calls.filter(([c]) => c.url.includes('aiPrereviewRun'));
    expect(await screen.findByText(/gate_extra.*手动选择/)).toBeTruthy();
    expect(run().disabled).toBe(true);
    fireEvent.click(run());
    expect(requests()).toHaveLength(0);
    await chooseOption(screen.getByTestId('ai-prereview-stage-select'), 'node_2_17');
    fireEvent.click(run());
    await waitFor(() => expect(requests()[0]?.[0].data.stage_code).toBe('node_2_17'));
    click('[data-review-gate="n_tr4_gate"]');
    await waitFor(() => expect(screen.getByTestId('ai-prereview-stage-select').textContent).toContain('4.17'));
    fireEvent.click(run());
    await waitFor(() => expect(requests()[1]?.[0].data.stage_code).toBe('node_4_17'));
  });

  it('locks AI runs and history to the detail project and supports synchronized projects', async () => {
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
      project_code: nativeProject.id, project_id: 2, stage_code: 'node_4_17',
    }));
    switchTo(meegleProject.id);
    await screen.findByTestId('ai-prereview-history-item-1');
    expect(requests('aiPrereviewHistoryList').at(-1)?.params).toMatchObject({ project_code: meegleProject.id });
    expect(screen.queryByTestId('ai-prereview-history-item-2')).toBeNull();
    expect(screen.queryByTestId('ai-prereview-readonly')).toBeNull();
    fireEvent.click(screen.getByTestId('ai-prereview-run-btn'));
    await waitFor(() => expect(requests('aiPrereviewRun')).toHaveLength(2));
    expect(requests('aiPrereviewRun')[1]?.data).toMatchObject({ project_code: meegleProject.id, project_id: 1, stage_code: 'node_4_9' });
  });

  it('keeps synchronized projects read only for viewers', async () => {
    const { container } = renderProject({}, meegleProject, true, false);
    expect(await screen.findByTestId('ai-prereview-readonly')).toBeTruthy();
    expect(screen.queryByTestId('ai-prereview-run-btn')).toBeNull();
    expect(container.querySelector('[data-checklist-readonly]')).toBeTruthy();
    expect((await screen.findByRole('checkbox', { name: /本地审查项/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('renders verified native records and posts a structured mention to only the current node thread', async () => {
    const { api, click, switchTo } = renderProject();
    click('[data-task-node="n_dev_doing"]');
    expect(await screen.findByText('联调验证文档')).toBeTruthy();
    expect(await screen.findByText('DOC-1 · 已通过')).toBeTruthy();
    expect(await screen.findByText('DOC-2 · 存在阻断')).toBeTruthy();
    // Wait for the real deferred module before checking the thread's initial response.
    await import('../src/client/collab-ops/index');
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

  it('edits only changed synced node fields and reloads the queue state', async () => {
    const { api, click } = renderProject({}, meegleProject);
    click('[data-task-node="n_dev_doing"]');
    const end = await screen.findByLabelText('计划结束');
    expect(screen.queryByText(/当前项目只读/)).toBeNull();
    expect(screen.getByDisplayValue('已有进展')).toBeTruthy();
    fireEvent.change(end, { target: { value: '2031-03-01' } });
    expect((screen.getByText('保存节点') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(end, { target: { value: '2031-05-01' } });
    await chooseOption(screen.getByRole('combobox', { name: '节点状态' }), 'done');
    fireEvent.change(screen.getByLabelText('进展备注'), { target: { value: '验证完成' } });
    fireEvent.click(screen.getByText('保存节点'));
    await screen.findByText(/等待回写/);
    expect(api.request.mock.calls.filter(([c]) => c.url.includes('ipdNodeUpdate')).map(([c]) => c.data))
      .toEqual([{ projectId: meegleProject.id, nodeKey: 'n_dev_doing', expectedLockVersion: 4,
        status: 'done', note: '验证完成', plannedEnd: '2031-05-01' }]);
  });

  it('keeps the synced node and discussion read-only for viewers', async () => {
    const { click } = renderProject({}, meegleProject, false, false);
    click('[data-task-node="n_dev_doing"]');
    await screen.findByText(/已有进展/);
    expect(screen.getByText(/当前项目只读/)).toBeTruthy();
    expect(screen.queryByLabelText('计划开始')).toBeNull();
    expect(screen.queryByText('保存节点')).toBeNull();
  });

  it('distinguishes self-scoped hours, project totals and failed statistics without duplicating overview KPIs', async () => {
    const first = renderProject({ scope: 'self' });
    await waitFor(() => {
      expect(first.container.querySelector('[data-slot="record-mini-metrics"]')).toBeTruthy();
      expect(first.container.querySelector('.rd-pd-kpis')).toBeNull();
      expect(first.container.querySelector('.rd-pd-switcher')).toBeNull();
      expect(first.container.querySelector('[data-kpi="critical-defects"]')?.textContent).toBe('1');
      expect(first.container.querySelector('[data-kpi="total-hours"]')?.textContent).toBe('14.5 h');
      expect(first.container.querySelectorAll('[data-overview-kpi]')).toHaveLength(0);
      expect(screen.getAllByText('未结严重缺陷')).toHaveLength(1);
      expect(screen.getAllByText('本人累计工时')).toHaveLength(1);
    });
    expect(first.container.querySelector('[data-overview-cockpit="true"].rd-pd-cockpit--overview')).toBeTruthy();
    expect(first.container.querySelector('[data-overview-readiness-aside="true"].rd-pd-checklist-col--overview')).toBeTruthy();
    const taskRow = first.container.querySelector('[data-task-node="n_dev_doing"]');
    expect(taskRow?.closest('.rd-pd-task-content')).toBeTruthy();
    expect(taskRow?.querySelector('.rd-pd-task-headline .rd-pd-task-name')).toBeTruthy();
    expect(taskRow?.querySelector('.rd-pd-task-headline .rd-pd-status-text')).toBeTruthy();
    expect(taskRow?.querySelector('.rd-pd-task-meta .rd-pd-owner')).toBeTruthy();
    expect(taskRow?.querySelector('.rd-pd-task-meta .rd-pd-due')).toBeTruthy();
    first.unmount();
    const second = renderProject({ failStats: true });
    expect((await screen.findByTitle('缺陷数据加载失败')).textContent).toBe('—');
    expect((await screen.findByTitle('工时数据加载失败')).textContent).toBe('—');
    second.unmount();
    const third = renderProject({ scope: 'all' });
    await waitFor(() => {
      expect(third.container.querySelector('[data-kpi="total-hours"]')?.textContent).toBe('14.5 h');
      expect(third.container.querySelectorAll('[data-overview-kpi]')).toHaveLength(0);
      expect(screen.getAllByText('未结严重缺陷')).toHaveLength(1);
      expect(screen.getAllByText('累计工时')).toHaveLength(1);
    });
  });

  it('prioritizes exact project links and only submits real linked part codes', async () => {
    const links = [{ id: 'wrong', productName: nativeProject.n, feishuProjId: 'unrelated' },
      { id: 'right', productName: '基线', feishuProjId: nativeProject.id }] as any;
    expect(matchBomSummary(links, { productId: 'wrong', productName: nativeProject.n, feishuProjId: nativeProject.id })?.id).toBe('right');
    expect(matchBomSummary(links, { productName: nativeProject.n, feishuProjId: 'missing' })).toBeNull();
    const { click, api } = renderProject();
    await screen.findByText('DEMO-PART');
    click('[data-project-tab-group="quality"]');
    click('[data-project-subtab="reviews"]');
    await screen.findByText('基线通过');
    expect(api.request.mock.calls.find(([c]) => c.url.includes('trReadiness'))?.[0].params)
      .toMatchObject({ projectId: nativeProject.id, material: 'DEMO-PART', stage: 'develop', nodeKey: 'n_tr4_gate' });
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

  it('enforces CBS v2 3-column primitives, 7-stage stepper, team tab migration, focusBanner, related groups, veto block/unlock and real ipdFeishuCardSend dry_run receipt', async () => {
    expect(resolveProjectDetailTab('wbs')).toBe('tasks');
    expect(resolveProjectDetailTab('review')).toBe('reviews');
    expect(resolveProjectDetailTab('team')).toBe('team');
    expect(resolveProjectDetailTab('bom')).toBe('bom');
    expect(resolveProjectDetailTab('unknown', 'overview')).toBe('overview');
    expect(formatProjectDisplayCode({ id: '7199774775' })).toBe('PRJ-4775');
    expect(formatProjectDisplayCode({ id: '7199774775', planningProductCode: 'CRY-2026' })).toBe('CRY-2026');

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

    // 7-stage RecordDetailStepper & 7 tab groups (all <= 5 chars)
    expect(PROJECT_DETAIL_STAGES).toHaveLength(7);
    const stepper = screen.getByRole('navigation', { name: 'IPD 7阶段推进标尺' });
    expect(stepper.getAttribute('data-slot')).toBe('record-detail-stepper');
    expect(Array.from(stepper.querySelectorAll('.sw-rc-lifecycle-label'), el => el.textContent)).toEqual(
      ['立项', '概念', '计划', '开发EVT', '验证DVT', '试产PVT', '发布MP']);
    expect(stepper.querySelector('[data-step-id="charter"]')?.textContent).toContain('未开始 0/0');
    expect(stepper.querySelector('[data-step-id="develop"]')?.textContent).toContain('进行中 1/3');
    await waitFor(() => expect(stepper.querySelector('[data-step-id="develop"]')?.textContent).toContain('有卡点 1/3'));
    expect(PROJECT_DETAIL_TABS).toHaveLength(11);
    for (const tab of PROJECT_DETAIL_TABS) {
      expect(tab.label.length).toBeLessThanOrEqual(5);
    }
    expect(PROJECT_DETAIL_TAB_GROUPS).toHaveLength(7);
    expect(PROJECT_DETAIL_TAB_GROUPS.map((g) => g.key)).toEqual([
      'overview', 'plan', 'execution', 'docs', 'team', 'quality', 'engineering',
    ]);
    expect(PROJECT_DETAIL_TAB_GROUPS.find((g) => g.key === 'plan')?.tabs).toEqual(['plan']);
    expect(PROJECT_DETAIL_TAB_GROUPS.find((g) => g.key === 'execution')?.tabs).toEqual([
      'tasks', 'requirements', 'timesheet',
    ]);
    for (const group of PROJECT_DETAIL_TAB_GROUPS) {
      expect(group.label.length).toBeLessThanOrEqual(5);
    }
    expect(screen.getAllByRole('tab').map((el) => el.textContent)).toEqual([
      '概览',
      '计划',
      '执行',
      '文档',
      '团队0',
      '质量',
      '工程',
    ]);
    expect(container.querySelector('[data-project-subnav]')).toBeNull();

    // v2 primitives: copyable code, 4 quick actions, property group, focusBanner, right rail without duplicate stage progress
    expect(container.querySelector('[data-slot="record-code-copy"]')).toBeTruthy();
    expect(container.querySelectorAll('[data-slot="record-quick-action"]')).toHaveLength(4);
    expect(container.querySelector('[data-slot="record-property-group"]')).toBeTruthy();
    expect(container.querySelector('.rd-pd-switcher')).toBeNull();
    expect(container.querySelector('[data-project-linked-products="true"]')).toBeNull();
    expect(container.querySelector('[data-project-subview="overview"]')).toBeTruthy();
    expect(container.querySelector('[data-project-team-card="true"]')).toBeNull();
    await waitFor(() => {
      expect(container.querySelector('[data-slot="record-focus-banner"]')).toBeTruthy();
    });
    expect(container.querySelector('.sw-rc-associations h3')?.textContent).toBe('关联与风险');
    expect(container.querySelector('.sw-rc-associations')?.textContent).not.toContain('阶段进度');
    expect(container.querySelector('[data-slot="record-related-empty-action"]')?.textContent).toContain('绑定受控产品');

    // Header miniMetrics & sync status & + 新建任务
    expect(screen.getByText('原生项目')).toBeTruthy();
    expect(container.querySelector('[data-project-create-task="true"]')).toBeTruthy();
    await waitFor(() => {
      expect(container.querySelector('[data-kpi="critical-defects"]')?.textContent).toBe('1');
      expect(container.querySelector('[data-kpi="total-hours"]')?.textContent).toBe('14.5 h');
    });

    // Switch to plan top-level tab -> renders ProjectDetailPlanPanel directly without subnav
    fireEvent.click(container.querySelector('[data-project-tab-group="plan"]')!);
    expect(container.querySelector('[data-project-subview="plan"]')).toBeTruthy();
    expect(container.querySelector('[data-project-subnav]')).toBeNull();

    // Switch to execution top-level tab -> defaults to tasks and excludes plan from subnav
    fireEvent.click(container.querySelector('[data-project-tab-group="execution"]')!);
    expect(container.querySelector('[data-project-subview="tasks"]')).toBeTruthy();
    expect(
      Array.from(container.querySelectorAll('[data-project-subtab]')).map((el) => el.textContent?.trim()),
    ).toEqual(['研发任务', '需求', '工时']);

    // Switch to team tab -> renders ProjectTeamConfigCard
    fireEvent.click(container.querySelector('[data-project-tab-group="team"]')!);
    expect(container.querySelector('[data-project-subview="team"]')).toBeTruthy();

    // Switch to quality group -> reviews sub-tab for checklist, TrGatePanel, PlmTrReadinessCard & Feishu dry_run
    fireEvent.click(container.querySelector('[data-project-tab-group="quality"]')!);
    expect(container.querySelector('[data-project-subnav="quality"]')).toBeTruthy();
    fireEvent.click(container.querySelector('[data-project-subtab="reviews"]')!);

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
      expect(container.querySelector('[data-feishu-receipt="true"]')?.textContent).not.toContain('dry_run');
      expect(container.querySelector('[data-feishu-receipt="true"]')?.textContent).toContain('仅预演');
    });

    fireEvent.click(container.querySelector('[data-stage-key="plan"]')!);
    expect(launchBtn.disabled).toBe(true);
    expect(container.querySelector('[data-feishu-receipt]')).toBeNull();
    expect(container.querySelector('[data-checklist-item="veto_bom_frozen"]')).toBeNull();
    fireEvent.click(container.querySelector('[data-stage-key="develop"]')!);

    // Clicking a task row opens right-side node Sheet drawer with @colleague comments
    fireEvent.click(container.querySelector('[data-task-node="n_dev_doing"]')!);
    const nodeSheet = await screen.findByRole('dialog');
    expect(nodeSheet.getAttribute('data-slot')).toBe('detail-drawer');
    expect(nodeSheet.getAttribute('data-size')).toBe('lg');
    expect(nodeSheet.querySelector('[data-project-detail-node-sheet="true"]')).toBeTruthy();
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
    expect(first.container.querySelector('[data-project-tab-group="execution"]')?.getAttribute('aria-selected')).toBe('true');
    expect(first.container.querySelector('[data-project-subtab="tasks"]')?.getAttribute('data-active')).toBe('true');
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
    expect(second.container.querySelector('[data-project-tab-group="quality"]')?.getAttribute('aria-selected')).toBe('true');
    expect(second.container.querySelector('[data-project-subtab="reviews"]')?.getAttribute('data-active')).toBe('true');
    expect(second.container.querySelector('[data-project-subview="reviews"]')).toBeTruthy();
    second.unmount();

    // Legacy execution -> plan URL params smoothly activate the promoted top-level plan tab
    expect(resolveProjectDetailTab('execution', 'overview', 'plan')).toBe('plan');
    expect(resolveProjectDetailTab('execution/plan')).toBe('plan');
    expect(resolveProjectDetailTab('execution')).toBe('tasks');

    window.history.replaceState(null, '', '/rd/ipd/projects/PRJ-ALPHA-1?tab=execution&subtab=plan');
    const third = render(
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
    expect(third.container.querySelector('[data-project-tab-group="plan"]')?.getAttribute('aria-selected')).toBe('true');
    expect(third.container.querySelector('[data-project-subview="plan"]')).toBeTruthy();
    expect(third.container.querySelector('[data-project-subnav]')).toBeNull();
    third.unmount();

    window.history.replaceState(null, '', '/rd/ipd/projects/PRJ-ALPHA-1?tab=execution/plan');
    const fourth = render(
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
    expect(fourth.container.querySelector('[data-project-tab-group="plan"]')?.getAttribute('aria-selected')).toBe('true');
    expect(fourth.container.querySelector('[data-project-subview="plan"]')).toBeTruthy();
    expect(fourth.container.querySelector('[data-project-subnav]')).toBeNull();
  });

  it('deep-links initialTab="tasks" and initialTab="reviews" directly into their sub-panels and fires onTabChange on sub-tab switch', async () => {
    const apiClient = makeMockApiClient(vi.fn());
    injectAllWorkbenchApiClients(apiClient as any);
    setIpdApiClient(apiClient as any);
    setIpdOpsApiClient(apiClient as any);
    const onTabChange = vi.fn();

    const first = render(
      <div className="sw-workbench-root sw-rd-root">
        <ProjectDetailPage
          projectId={nativeProject.id}
          initialTab="tasks"
          snapshot={snapshot}
          apiClient={apiClient as any}
          currentUser={{ id: '101', isAdmin: true }}
          canWrite
          onBack={vi.fn()}
          onSwitchProject={vi.fn()}
          onNavigateToPlm={vi.fn()}
          onTabChange={onTabChange}
        />
      </div>,
    );
    expect(screen.getAllByRole('tab').map((el) => el.textContent)).toEqual(['概览', '计划', '执行', '文档', '团队0', '质量', '工程']);
    expect(first.container.querySelector('[data-project-tab-group="execution"]')?.getAttribute('aria-selected')).toBe('true');
    expect(first.container.querySelector('[data-project-subtab="tasks"]')?.getAttribute('data-active')).toBe('true');
    expect(first.container.querySelector('[data-project-subview="tasks"]')).toBeTruthy();
    fireEvent.click(first.container.querySelector('[data-project-subtab="timesheet"]')!);
    expect(onTabChange).toHaveBeenCalledWith('timesheet');
    first.unmount();

    const second = render(
      <div className="sw-workbench-root sw-rd-root">
        <ProjectDetailPage
          projectId={nativeProject.id}
          initialTab="reviews"
          snapshot={snapshot}
          apiClient={apiClient as any}
          currentUser={{ id: '101', isAdmin: true }}
          canWrite
          onBack={vi.fn()}
          onSwitchProject={vi.fn()}
          onNavigateToPlm={vi.fn()}
          onTabChange={onTabChange}
        />
      </div>,
    );
    expect(second.container.querySelector('[data-project-tab-group="quality"]')?.getAttribute('aria-selected')).toBe('true');
    expect(second.container.querySelector('[data-project-subtab="reviews"]')?.getAttribute('data-active')).toBe('true');
    expect(second.container.querySelector('[data-project-subview="reviews"]')).toBeTruthy();
    fireEvent.click(second.container.querySelector('[data-project-subtab="issues"]')!);
    expect(onTabChange).toHaveBeenCalledWith('issues');
  });

  it('allows project metadata & WBS task editing on Feishu-synced projects (source === meegle) while keeping workflow/requirements/risks/issues/bom read-only', async () => {
    const { container, click, api } = renderProject({}, meegleProject);
    expect(screen.getByText('飞书同步')).toBeTruthy();
    expect(container.querySelector('[data-project-edit="true"]')).toBeTruthy();
    expect(container.querySelector('[data-project-create-task="true"]')).toBeTruthy();

    click('[data-project-tab-group="quality"]');
    click('[data-project-subtab="reviews"]');
    expect(container.querySelector('[data-checklist-readonly="true"]')).toBeNull();
    expect(container.querySelector('[data-launch-feishu-review="true"]')).toBeNull();

    const local = await screen.findByRole('checkbox', { name: /本地审查项/ });
    expect((local as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(local);
    await waitFor(() => expect(local.getAttribute('aria-checked')).toBe('true'));
    expect(api.request.mock.calls.find(([c]) => c.url.includes('ipdPreReviewToggle'))?.[0].data)
      .toMatchObject({ projectId: meegleProject.id, nodeKey: 'node_4_9', itemKey: 'local_check', expectedLockVersion: 2 });
    expect(api.request.mock.calls.some(([c]) => /ipdNodeUpdate|ipdFeishuCardSend/.test(c.url))).toBe(false);
    await screen.findByText('基线通过');
    expect(container.querySelector<HTMLButtonElement>('.plm-tr-row')?.disabled).toBe(true);
    const params = api.request.mock.calls.find(([c]) => c.url.includes('trReadiness'))?.[0].params;
    expect(params?.projectId).toBe(meegleProject.id);
    expect(params?.material).toBeFalsy();

    click('[data-project-tab-group="plan"]');
    expect(container.querySelector('[data-project-subview="plan"]')).toBeTruthy();
    click('[data-project-tab-group="execution"]');
    expect(container.querySelector('[data-project-subview="tasks"]')).toBeTruthy();
    click('[data-project-subtab="requirements"]');
    expect(container.querySelector('[data-project-subview="requirements"]')).toBeTruthy();
    click('[data-project-tab-group="quality"]');
    expect(container.querySelector('[data-project-subview="risks"]')).toBeTruthy();

    click('[data-project-tab-group="execution"]');
    await screen.findByRole('searchbox', { name: '搜索任务' }, { timeout: 5000 });
    expect(container.querySelector('[data-project-subview="tasks"]')).toBeTruthy();

    click('[data-project-tab-group="quality"]');
    click('[data-project-subtab="issues"]');
    await screen.findByRole('searchbox', { name: '搜索问题' });
    await screen.findByText('项目缺陷样例');
    expect(container.querySelector('[data-issue-select]')).toBeNull();
    expect(container.querySelector('[data-action="open-new-issue"], [data-issues-subtab="feishu_approvals"]')).toBeNull();
    click('[data-issue-row="ISS-2"]');
    const issueDrawer = container.querySelector('[data-ipd-ops-drawer="issue-detail"]')!;
    expect(issueDrawer).toBeTruthy();
    expect(issueDrawer.querySelector('[data-action="save-issue-detail"]')).toBeNull();
    expect(issueDrawer.querySelector<HTMLButtonElement>('[data-action="escalate-ecr"]')?.disabled).toBe(true);
    click('[data-ipd-ops-drawer="issue-detail"] [aria-label="关闭抽屉"]');

    click('[data-project-tab-group="engineering"]');
    expect(await screen.findByText('未显式关联产品与目标版本', {}, { timeout: 5000 })).toBeTruthy();
    await waitFor(() => expect(container.querySelector('[data-bom-meegle-readonly="true"]')).toBeTruthy());

    click('[data-project-tab-group="execution"]');
    click('[data-project-subtab="timesheet"]');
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

    await waitFor(() => expect(container.querySelector('[data-open-proj]')).toBeTruthy(), { timeout: 5000 });
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    const firstRowId = await waitFor(() => {
      const el = container.querySelector('[data-open-proj]');
      expect(container.querySelectorAll('[data-open-proj]')).toHaveLength(3);
      return el!.getAttribute('data-open-proj')!;
    }, { timeout: 5000 });
    const selected = await waitFor(() => {
      const cb = container.querySelector<HTMLInputElement>(
        `[role="row"][row-id="${firstRowId}"] .ag-selection-checkbox input[type="checkbox"], [role="row"][row-id="${firstRowId}"] input[type="checkbox"]`,
      );
      expect(cb).toBeTruthy();
      return cb!;
    }, { timeout: 5000 });
    fireEvent.click(selected);
    await waitFor(() => expect(selected.checked).toBe(true));
    fireEvent.click(container.querySelector('[data-open-proj]')!);
    fireEvent.click(container.querySelector('[data-project-back]')!);
    await waitFor(() => {
      expect(container.querySelectorAll('[data-open-proj]')).toHaveLength(3);
      const restored = container.querySelector<HTMLInputElement>(
        `[role="row"][row-id="${firstRowId}"] .ag-selection-checkbox input[type="checkbox"], [role="row"][row-id="${firstRowId}"] input[type="checkbox"]`,
      );
      expect(restored?.checked).toBe(true);
    }, { timeout: 5000 });
    // Switch to board view and enter search filter
    fireEvent.click(screen.getByRole('radio', { name: '看板视图' }));
    const searchBox = screen.getByRole('searchbox', { name: '搜索项目' }) as HTMLInputElement;
    fireEvent.change(searchBox, { target: { value: 'Alpha' } });
    expect(searchBox.value).toBe('Alpha');

    // Click project card in board view -> enters standalone ProjectDetailPage
    fireEvent.click(screen.getByText(/示例声学模组项目 A/).closest('[data-slot="record-card"]')!);
    expect(container.querySelector('[data-project-detail-page="PRJ-ALPHA-1"]')).toBeTruthy();
    expect(window.location.pathname).toBe('/plm/ipd/projects/' + nativeProject.id);

    // Return via topbar back button -> restores board view & search filter
    fireEvent.click(container.querySelector('[data-project-back="true"]')!);
    expect(container.querySelector('[data-slot="collection-view"][data-mode="board"]')).toBeTruthy();
    const restoredSearch = screen.getByRole('searchbox', { name: '搜索项目' }) as HTMLInputElement;
    expect(restoredSearch.value).toBe('Alpha');
    expect(window.location.pathname).toBe('/plm/ipd/projects');
    cleanup();
    window.history.replaceState(null, '', '/rd/ipd/projects/' + nativeProject.id);
    const refreshed = render(<NavigationHost />);
    expect(refreshed.container.querySelector('[data-project-detail-page]')?.getAttribute('data-project-detail-page')).toBe(nativeProject.id);
    fireEvent.click(refreshed.container.querySelector('[data-project-back]')!);
    expect(window.location.pathname).toBe('/plm/ipd/projects');
  });

  it('includes unified motion easing, GPU light-flow animations, and prefers-reduced-motion disablement without legacy ruler/kpi/sheet overrides, !important, or hex colors', () => {
    const projectDetailCss = ['project-header', 'project-detail'].map(file =>
      readFileSync(path.resolve(__dirname, '../src/client/styles/' + file + '.css'), 'utf8'),
    ).join('\n');
    expect(projectDetailCss).not.toContain('.rd-pd-ruler');
    expect(projectDetailCss).not.toContain('.rd-pd-kpis');
    expect(projectDetailCss).not.toContain('.rd-pd-switcher');
    expect(projectDetailCss).toContain('cubic-bezier(0.22, 1, 0.36, 1)');
    expect(projectDetailCss).toContain('@keyframes rd-pd-timeline-flow');
    expect(projectDetailCss).toContain('@keyframes rd-pd-btn-sheen');
    expect(projectDetailCss).not.toContain('rd-pd-node-sheet');
    expect(projectDetailCss).not.toContain('!important');
    expect(projectDetailCss).toContain('.rd-pd-receipt-wrap[data-visible="true"]');
    expect(projectDetailCss).toContain('grid-template-rows: 0fr');
    expect(projectDetailCss).toContain('stroke-dashoffset 420ms');
    expect(projectDetailCss).toContain('@media (prefers-reduced-motion: reduce)');
    expect(projectDetailCss).toContain('animation: none;');
    expect(projectDetailCss).toContain('transition: none;');
    for (const [, width] of projectDetailCss.matchAll(/border(?:-(?:left|top|right|bottom))?:\s*([\d.]+)px/g)) {
      expect(width).toBe('1');
    }
    expect(projectDetailCss).toContain('background: var(--card);');
    // Issue #431 & #1304 layout fixes: single-row card no stretch/floating divider, responsive desktop cockpit & two-line node rows
    expect(projectDetailCss).toContain('align-self: start;');
    expect(projectDetailCss).toContain('.rd-pd-task-list > .rd-pd-task-item:first-child');
    expect(projectDetailCss).toContain('grid-template-columns: minmax(0, 1fr) clamp(300px, 28%, 360px);');
    expect(projectDetailCss).toContain('@container (max-width: 820px)');
    expect(projectDetailCss).toContain('.rd-pd-cockpit--overview .rd-pd-checklist-col--overview');
    expect(projectDetailCss).toContain('.rd-pd-task-headline');
    expect(projectDetailCss).toContain('.rd-pd-task-meta');
    expect(projectDetailCss).not.toContain('.rd-pd-overview-kpis');
    // Guardrail hygiene: no --cs-* legacy tokens, no hex colors
    expect(projectDetailCss).not.toMatch(/--cs-/);
    expect(projectDetailCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  it('Issue #899: does not pollute 45s routeCache on aborted ipdProjectDetail and submits formal review with real lockVersion (never fallback 1)', async () => {
    const reviewNode: WorkflowNode = {
      ...devNodes[1]!,
      k: 'node_3_10',
      n: '3.10 产品总设计方案评审',
      g: 1,
      t: 'TR2',
    };
    const reviewSnapshot: RdSnapshotResponse = {
      ...snapshot,
      workflows: {
        ...snapshot.workflows,
        [nativeProject.id]: { stages: ['开发'], hidden_dummy: 0, nodes: [reviewNode] },
      },
    };

    let detailCallCount = 0;
    let resolveSecondDetail: ((val: unknown) => void) | null = null;
    const startFormalReviewPayloads: Array<Record<string, unknown>> = [];
    const baseApi = makeMockApiClient(vi.fn());

    const api = {
      request: vi.fn(async (cfg: { url: string; method?: string; params?: Record<string, unknown>; data?: any; signal?: AbortSignal }) => {
        const url = String(cfg.url ?? '');
        if (url.includes('ipdProjectDetail')) {
          detailCallCount += 1;
          if (detailCallCount === 1) {
            return new Promise((_resolve, reject) => {
              const onAbort = () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
              if (cfg.signal?.aborted) {
                onAbort();
              } else {
                cfg.signal?.addEventListener('abort', onAbort, { once: true });
              }
            });
          }
          return new Promise((resolve) => {
            resolveSecondDetail = resolve;
          });
        }
        if (url.includes('ipdNodeAgentDrawer')) {
          return {
            data: {
              data: {
                projectId: nativeProject.id,
                nodeKey: 'node_3_10',
                nodeReadonly: false,
                deliverables: [],
                latestReviewFinding: null,
              },
            },
          };
        }
        if (url.includes('ipdEmployeeDirectory')) {
          return {
            data: {
              data: {
                items: [{ userId: 'u-101', name: '评审专家A', departmentName: '研发部' }],
                total: 1,
                source: 'directory',
              },
            },
          };
        }
        if (url.includes('ipdFormalReviewGet')) {
          return {
            data: {
              data: {
                projectId: nativeProject.id,
                nodeKey: 'node_3_10',
                status: 'not_started',
                roundNo: 0,
                presetRoleReviewers: [
                  {
                    roleKey: 'system_engineer',
                    roleName: '系统工程师',
                    reviewers: [{ userId: 'u-101', memberId: null, displayName: '评审专家A' }],
                  },
                ],
                roleAssessments: [],
              },
            },
          };
        }
        if (url.includes('ipdFormalReviewStart')) {
          startFormalReviewPayloads.push(cfg.data);
          return {
            data: {
              data: {
                roundId: 'round-899-1',
                roundNo: 1,
                nodeLockVersion: 15,
                reviewStepStatus: 'signoff',
                notifications: { sent: 1, queued: 0, failed: 0 },
              },
            },
          };
        }
        return baseApi.request(cfg);
      }),
    };

    injectAllWorkbenchApiClients(api as any);
    setIpdApiClient(api as any);
    setIpdOpsApiClient(api as any);

    const renderPage = () =>
      render(
        <div className="sw-workbench-root sw-rd-root cry-rd-root">
          <ProjectDetailPage
            projectId={nativeProject.id}
            initialNodeKey="node_3_10"
            snapshot={reviewSnapshot}
            apiClient={api as any}
            currentUser={{ id: '101', isAdmin: true }}
            canWrite
            onBack={vi.fn()}
            onSwitchProject={vi.fn()}
            onNavigateToPlm={vi.fn()}
          />
        </div>,
      );

    // 1. First mount triggers ipdProjectDetail then unmounts -> aborts request.
    const firstMount = renderPage();
    await waitFor(() => expect(detailCallCount).toBe(1));
    firstMount.unmount();

    // 2. Second mount must NOT hit a poisoned 45s null cache; it must issue a fresh ipdProjectDetail call.
    renderPage();
    await waitFor(() => expect(detailCallCount).toBe(2));

    // Wait for deferred FormalReviewFlowPanel to load while ipdProjectDetail is still pending (nodeDetail is null).
    await import('../src/client/ipd/index');
    await screen.findByTestId('formal-review-5step-panel');
    fireEvent.click(screen.getByRole('button', { name: /3\. 发起正式评审/ }));
    await screen.findByTestId('formal-review-step-start');

    // While nodeDetail/lockVersion is not ready, submit MUST be disabled and never send fake lockVersion=1.
    const startBtnBeforeReady = screen.getByTestId('step3-start-review') as HTMLButtonElement;
    expect(startBtnBeforeReady.disabled).toBe(true);
    fireEvent.click(startBtnBeforeReady);
    expect(startFormalReviewPayloads).toHaveLength(0);

    // 3. Resolve second ipdProjectDetail with real lockVersion = 14.
    resolveSecondDetail!({
      data: {
        data: {
          project: { workItemId: nativeProject.id, name: nativeProject.n, source: 'native' },
          nodes: [
            {
              id: 310,
              projectWorkItemId: nativeProject.id,
              nodeKey: 'node_3_10',
              name: '3.10 产品总设计方案评审',
              nodeType: 'gate',
              status: 'in_progress',
              source: 'native',
              lockVersion: 14,
              deliverables: [],
              criteria: [],
            },
          ],
        },
      },
    });

    await waitFor(() => {
      expect((screen.getByTestId('step3-start-review') as HTMLButtonElement).disabled).toBe(false);
    });
    fireEvent.click(screen.getByTestId('step3-start-review'));
    await waitFor(() => expect(startFormalReviewPayloads).toHaveLength(1));
    expect(startFormalReviewPayloads[0]).toMatchObject({
      projectId: nativeProject.id,
      nodeKey: 'node_3_10',
      expectedLockVersion: 14,
    });
  });
});
