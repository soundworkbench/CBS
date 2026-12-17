// @vitest-environment jsdom
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CreateProjectWizard } from '../src/client/ipd/CreateProjectWizard';
import {
  DEFAULT_IPD_TEMPLATES,
  PRODUCT_DEV_FLOW_TEMPLATE_KEY,
} from '../src/client/ipd/ipdClientTypes';
import { setIpdApiClient } from '../src/client/ipd/ipdEngineApi';
import { ProjectDetailPage } from '../src/client/components/ProjectDetailPage';
import type { RdSnapshotResponse, WorkflowNode } from '../src/shared/types';

function makeNode(overrides: Partial<WorkflowNode> & { k: string; n: string; st: string }): WorkflowNode {
  return {
    pk: overrides.n,
    bd: 'eng',
    s: 'not_started',
    g: 0,
    t: '',
    rl: '项目经理',
    ow: ['项目经理'],
    es: null,
    ef: null,
    as: null,
    af: null,
    du: null,
    dl: 0,
    sp: 0,
    rc: 0,
    rf: 0,
    dv: [],
    pr: [],
    nx: [],
    ...overrides,
  };
}

function makeSnapshot(templateKey: string | undefined, nodes: WorkflowNode[]): RdSnapshotResponse {
  return {
    today: '2026-12-17',
    fetchedAt: '2026-12-17T00:00:00Z',
    sourceStatus: 'dev-fallback',
    roadmap: [],
    projects: [
      {
        id: 'NAT-UI-01',
        n: '合成测试整机项目',
        tpl: templateKey === PRODUCT_DEV_FLOW_TEMPLATE_KEY ? '产品开发流程' : '标准研发流程',
        ...(templateKey ? { templateKey } : {}),
        st: '发布',
        fin: 0,
        ln: '数采传感',
        lv: '部门级',
        rt: 50,
        up: '2026-12-17',
        tst: 0,
        hasWf: 1,
        ws: null,
        rel: '2027-08-24',
        od: 0,
        source: 'native',
        grade: 'S',
        status: 'open',
        category: '进行中',
        lockVersion: 1,
      },
    ],
    workflows: {
      'NAT-UI-01': {
        stages: ['立项', '概念', '计划', '开发', '验证', '发布'],
        hidden_dummy: 0,
        nodes,
      },
    },
  };
}

describe('Client Multi-Template IPD Flow Rendering & L3 Collapsible Subtasks', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    setIpdApiClient(null);
    vi.restoreAllMocks();
  });

  it('CreateProjectWizard preserves PR #184 fields and defaults to 6-stage/148-node template with legacy optional', async () => {
    await act(async () => {
      root.render(
        <CreateProjectWizard
          open
          templates={[...DEFAULT_IPD_TEMPLATES]}
          onClose={vi.fn()}
          onSubmit={vi.fn()}
        />,
      );
    });

    // PR #184 fields present on Step 1
    expect(container.querySelector('[data-testid="wizard-select-line"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="wizard-select-lpdt"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="wizard-select-level"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="wizard-select-category"]')).not.toBeNull();
    // Zero bare <select>
    expect(container.querySelectorAll('select')).toHaveLength(0);

    // Fill name and advance to Step 2
    const nameInput = container.querySelector('[data-testid="wizard-input-name"]') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
      setter?.call(nameInput, '合成新模板项目');
      nameInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      (container.querySelector('[data-testid="wizard-btn-next"]') as HTMLButtonElement).click();
    });

    const newTplBtn = container.querySelector(`[data-testid="wizard-template-${PRODUCT_DEV_FLOW_TEMPLATE_KEY}"]`);
    const legacyTplBtn = container.querySelector('[data-testid="wizard-template-pdp_demo_v1"]');
    expect(newTplBtn?.getAttribute('aria-pressed')).toBe('true');
    expect(newTplBtn?.textContent).toContain('产品开发流程（6阶段·148节点）');
    expect(legacyTplBtn).not.toBeNull();
    expect(container.querySelector('[data-testid="wizard-enabled-count"]')?.textContent).toContain('148 / 148');
  });

  it('ProjectDetailPage renders 6 stages for new template, 7 stages for legacy, collapses L3 subtasks, and toggles skipped', async () => {
    const mockRequest = vi.fn(async (req: { url: string; data?: Record<string, unknown> }) => {
      if (req.url.includes('ipdProjectDetail')) {
        return {
          status: 200,
          data: {
            data: {
              project: { workItemId: 'NAT-UI-01', templateKey: PRODUCT_DEV_FLOW_TEMPLATE_KEY, lockVersion: 1 },
              nodes: [
                { nodeKey: 'node_6_1', code: '6.1', name: '小批量生产条件通过', stageKey: 'release', stageLabel: '发布', laneKey: 'eng', nodeType: 'activity', status: 'in_progress', lockVersion: 1, isSummary: true },
                { nodeKey: 'node_6_1_1', code: '6.1.1', name: '硬件资料', stageKey: 'release', stageLabel: '发布', laneKey: 'eng', nodeType: 'activity', status: 'not_started', lockVersion: 1, parentNodeKey: 'node_6_1', planLevel: '研发三级计划' },
              ],
              availableArtifacts: [],
            },
          },
        };
      }
      return { status: 200, data: { data: { ok: true } } };
    });
    const fakeClient = { request: mockRequest } as any;
    setIpdApiClient(fakeClient);

    const nodes: WorkflowNode[] = [
      makeNode({ k: 'node_6_1', t: '6.1', n: '小批量生产条件通过', st: '发布', s: 'doing', isSummary: true }),
      makeNode({ k: 'node_6_1_1', t: '6.1.1', n: '硬件资料', st: '发布', s: 'not_started', parentKey: 'node_6_1', planLevel: '研发三级计划', wbsLevel: 3 }),
      makeNode({ k: 'node_6_1_2', t: '6.1.2', n: '结构资料', st: '发布', s: 'finished', parentKey: 'node_6_1', planLevel: '研发三级计划', wbsLevel: 3 }),
    ];

    // 1. New 6-stage template
    await act(async () => {
      root.render(
        <ProjectDetailPage
          projectId="NAT-UI-01"
          snapshot={makeSnapshot(PRODUCT_DEV_FLOW_TEMPLATE_KEY, nodes)}
          apiClient={fakeClient}
          currentUser={{ id: 'u_1', isAdmin: true }}
          canWrite
          onBack={vi.fn()}
          onSwitchProject={vi.fn()}
          onNavigateToPlm={vi.fn()}
        />,
      );
    });

    const ruler6 = container.querySelector('.rd-pd-ruler');
    expect(ruler6?.getAttribute('data-stage-count')).toBe('6');
    expect(container.querySelectorAll('.rd-pd-stage-cell')).toHaveLength(6);

    // L3 children are collapsed by default; parent summary node is visible
    expect(container.querySelector('[data-task-node="node_6_1"]')).not.toBeNull();
    expect(container.querySelector('[data-task-node="node_6_1_1"]')).toBeNull();

    // Expand parent -> L3 children appear and one-click skip works
    await act(async () => {
      (container.querySelector('[data-expand-children="node_6_1"]') as HTMLButtonElement).click();
    });
    expect(container.querySelector('[data-task-node="node_6_1_1"]')).not.toBeNull();

    await act(async () => {
      (container.querySelector('[data-skip-node="node_6_1_1"]') as HTMLButtonElement).click();
    });
    expect(mockRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'rdWorkbench:ipdNodeUpdate',
        data: expect.objectContaining({
          projectId: 'NAT-UI-01',
          nodeKey: 'node_6_1_1',
          status: 'skipped',
        }),
      }),
    );

    // 2. Legacy 7-stage template still renders 7 stages
    await act(async () => {
      root.render(
        <ProjectDetailPage
          projectId="NAT-UI-01"
          snapshot={makeSnapshot('pdp_demo_v1', nodes)}
          apiClient={fakeClient}
          currentUser={{ id: 'u_1', isAdmin: true }}
          canWrite
          onBack={vi.fn()}
          onSwitchProject={vi.fn()}
          onNavigateToPlm={vi.fn()}
        />,
      );
    });
    const ruler7 = container.querySelector('.rd-pd-ruler');
    expect(ruler7?.getAttribute('data-stage-count')).toBe('7');
    expect(container.querySelectorAll('.rd-pd-stage-cell')).toHaveLength(7);
  });
});
