// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccessControlProvider } from '../src/client/access-control/AccessControlContext';
import { computeWorkbenchCapabilities } from '../src/shared/access-control/types';
import type {
  WorkboxDelegationRecord,
  WorkboxDelegationsListResponse,
  WorkboxNavigateTarget,
  WorkboxSummaryResponse,
} from '../src/shared/workbox/index.js';
import {
  setWorkboxApiClient,
  WorkboxView,
} from '../src/client/workbox/index.js';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FORBIDDEN_TERM = '\u95e8\u7981';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  setWorkboxApiClient(null);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  setWorkboxApiClient(null);
  vi.restoreAllMocks();
});

function setNativeValue(
  el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  value: string,
) {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  setter?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

const SAMPLE_DELEGATION_OUT: WorkboxDelegationRecord = {
  id: 101,
  delegator_user_id: '1001',
  delegator_name: '硬件工程师',
  delegate_user_id: '1002',
  delegate_name: '结构工程师',
  scope: 'all',
  valid_from: '2026-12-10T00:00:00.000Z',
  valid_to: '2026-12-15T00:00:00.000Z',
  reason: '客户现场支持',
  status: 'active',
  effective_status: 'active',
  lock_version: 2,
  created_at: '2026-12-10T00:00:00.000Z',
  updated_at: '2026-12-10T01:00:00.000Z',
};

const SAMPLE_DELEGATION_IN: WorkboxDelegationRecord = {
  id: 102,
  delegator_user_id: '1003',
  delegator_name: '测试负责人',
  delegate_user_id: '1001',
  delegate_name: '硬件工程师',
  scope: 'drawing_signoff',
  valid_from: '2026-12-09T00:00:00.000Z',
  valid_to: '2026-12-14T00:00:00.000Z',
  reason: 'EMC 实验室外测',
  status: 'active',
  effective_status: 'active',
  lock_version: 1,
  created_at: '2026-12-09T00:00:00.000Z',
  updated_at: '2026-12-09T00:00:00.000Z',
};

const SAMPLE_SUMMARY: WorkboxSummaryResponse = {
  actor: { userId: '1001', name: '硬件工程师', roles: ['rd_engineer'] },
  generatedAt: '2026-12-10T08:00:00.000Z',
  kpi: {
    overdueCount: 1,
    dueSoonCount: 2,
    pendingApprovals: 2,
    delegatedToMeCount: 1,
    totalOpen: 4,
  },
  myTasks: [
    {
      id: 'task:1',
      source: 'task',
      code: 'T-001',
      title: '主板 EMC 滤波整改',
      projectId: 'P-5106',
      projectName: 'DEMO5106 测试设备',
      phase: '开发',
      priority: 'P0',
      status: 'in_progress',
      assigneeName: '硬件工程师',
      dueDate: '2026-12-08',
      daysUntilDue: -2,
      urgency: 'overdue',
      navigateTarget: { kind: 'ipd_task', refId: '1', projectId: 'P-5106', tab: 'tasks' },
    },
  ],
  myApprovals: [
    {
      id: 'ipd_review:P-5106:TR4A:1001',
      category: 'ipd_review',
      refCode: 'TR4A',
      title: 'TR4A 样机发布评审',
      projectId: 'P-5106',
      projectName: 'DEMO5106 测试设备',
      stageLabel: '验证阶段',
      status: 'doing',
      dueDate: '2026-12-12',
      daysUntilDue: 2,
      urgency: 'due_soon',
      isDelegated: false,
      navigateTarget: {
        kind: 'ipd_node',
        refId: 'TR4A',
        projectId: 'P-5106',
        nodeKey: 'TR4A',
        tab: 'flow',
      },
    },
    {
      id: 'drawing_signoff:30:1003',
      category: 'drawing_signoff',
      refCode: 'PKG-2026-001',
      title: 'PKG-2026-001 结构图纸包会签',
      projectId: null,
      projectName: null,
      stageLabel: '第 1 轮会签',
      status: 'pending',
      dueDate: '2026-12-12',
      daysUntilDue: 2,
      urgency: 'due_soon',
      isDelegated: true,
      delegatedFromUserId: '1003',
      delegatedFromName: '测试负责人',
      delegationId: 102,
      delegationScope: 'drawing_signoff',
      delegationValidTo: '2026-12-14T00:00:00.000Z',
      navigateTarget: { kind: 'drawing_pkg', refId: 'PKG-2026-001', tab: 'drawing_packages' },
    },
  ],
  dueDeliverables: [
    {
      id: 'deliv:20',
      projectId: 'P-5106',
      projectName: 'DEMO5106 测试设备',
      nodeKey: 'TR4A',
      nodeName: 'TR4A 样机发布评审',
      deliverableName: 'DVT 可靠性验证报告',
      artifactKind: 'dvt_report',
      artifactRefId: 'DVT-5106',
      isRequired: true,
      verifiedStatus: 'block',
      dueDate: '2026-12-11',
      daysUntilDue: 1,
      urgency: 'overdue',
      boundByRole: '硬件工程师',
      navigateTarget: {
        kind: 'deliverable',
        refId: 'DVT-5106',
        projectId: 'P-5106',
        nodeKey: 'TR4A',
        tab: 'flow',
      },
    },
  ],
  activeDelegationsOut: [SAMPLE_DELEGATION_OUT],
  activeDelegationsIn: [SAMPLE_DELEGATION_IN],
  degradedSources: [],
};

const SAMPLE_DELEGATIONS_RES: WorkboxDelegationsListResponse = {
  items: [SAMPLE_DELEGATION_OUT],
  incoming: [SAMPLE_DELEGATION_IN],
  total: 1,
};

function createMockApiClient(handlers?: {
  onUpsert?: (body: any) => any;
  onRevoke?: (body: any) => any;
}) {
  const calls: Array<{ url: string; method?: string; data?: any }> = [];
  const apiClient: any = {
    request: vi.fn(async (req: { url: string; method?: string; data?: any }) => {
      calls.push(req);
      if (req.url === 'plmWorkbench:workboxSummary') {
        return { data: { data: SAMPLE_SUMMARY } };
      }
      if (req.url === 'plmWorkbench:workboxDelegationsList') {
        return { data: { data: SAMPLE_DELEGATIONS_RES } };
      }
      if (req.url === 'plmWorkbench:workboxDelegationUpsert') {
        const res = handlers?.onUpsert ? handlers.onUpsert(req.data) : SAMPLE_DELEGATION_OUT;
        return { data: { data: res } };
      }
      if (req.url === 'plmWorkbench:workboxDelegationRevoke') {
        const res = handlers?.onRevoke
          ? handlers.onRevoke(req.data)
          : { ...SAMPLE_DELEGATION_OUT, status: 'revoked', effective_status: 'revoked' };
        return { data: { data: res } };
      }
      throw new Error(`Unexpected request: ${req.url}`);
    }),
  };
  return { apiClient, calls };
}

function withRole(role: string, view: React.ReactNode) {
  const profile = { userId: '1001', roles: [role], ...computeWorkbenchCapabilities([role], { rolesVerifiedFromDb: true }) };
  return <AccessControlProvider initialProfile={profile}>{view}</AccessControlProvider>;
}

describe('WorkboxView & DelegationDrawer — JSDOM Interaction Tests', () => {
  it.each([
    { role: 'rd_viewer', writable: false },
    { role: 'rd_member', writable: true },
    { role: 'rd_builder', writable: true },
  ])('shows delegation controls according to the active $role profile', async ({ role, writable }) => {
    const { apiClient } = createMockApiClient();
    await act(async () => {
      root.render(withRole(role, <WorkboxView apiClient={apiClient} initialTab="delegations" />));
    });
    expect(container.querySelector('[data-testid="wb-panel-delegations"]')).toBeTruthy();
    const create = container.querySelector<HTMLButtonElement>('[data-testid="workbox-new-delegation-btn"]');
    if (writable) {
      expect(create?.textContent).toContain('配置出差代理');
      expect(create?.disabled).toBe(false);
    } else {
      expect(create).toBeNull();
      expect(container.textContent).not.toContain('配置出差代理');
      expect(container.querySelector('[data-testid^="wb-deleg-edit-"], [data-testid^="wb-deleg-revoke-"]')).toBeNull();
    }
  });

  it('renders 4 KPI cards, switches all 4 tabs, shows delegated badge, and triggers onNavigate', async () => {
    const { apiClient } = createMockApiClient();
    const navigated: WorkboxNavigateTarget[] = [];

    await act(async () => {
      root.render(withRole('rd_member', <WorkboxView apiClient={apiClient} onNavigate={(t) => navigated.push(t)} />));
    });

    // 4 KPI cards
    expect(container.querySelector('[data-testid="wb-kpi-overdue"]')?.textContent).toContain('1');
    expect(container.querySelector('[data-testid="wb-kpi-due-soon"]')?.textContent).toContain('2');
    expect(container.querySelector('[data-testid="wb-kpi-approvals"]')?.textContent).toContain('含他人出差代理转签 1 项');
    expect(container.querySelector('[data-testid="wb-kpi-total"]')?.textContent).toContain('4');

    // Only 1 #170057 primary CTA button on main view
    const primaryCtas = container.querySelectorAll('[data-primary-cta="true"]');
    expect(primaryCtas.length).toBe(1);

    // Click task row -> triggers onNavigate
    const taskRow = container.querySelector('[data-testid="wb-task-row-T-001"]') as HTMLElement;
    expect(taskRow).toBeTruthy();
    await act(async () => {
      taskRow.click();
    });
    expect(navigated[0]).toEqual(SAMPLE_SUMMARY.myTasks[0].navigateTarget);

    // Switch to approvals tab -> shows delegated badge + click navigates
    const approvalsTab = container.querySelector('[data-testid="wb-tab-approvals"]') as HTMLButtonElement;
    await act(async () => {
      approvalsTab.click();
    });
    const delegatedBadge = container.querySelector('[data-testid="wb-delegated-badge-PKG-2026-001"]');
    expect(delegatedBadge?.textContent).toContain('代理自 测试负责人');
    const approvalRow = container.querySelector('[data-testid="wb-approval-row-PKG-2026-001"]') as HTMLElement;
    await act(async () => {
      approvalRow.click();
    });
    expect(navigated[1]).toEqual(SAMPLE_SUMMARY.myApprovals[1].navigateTarget);

    // Switch to deliverables tab -> click navigates
    const deliverablesTab = container.querySelector('[data-testid="wb-tab-deliverables"]') as HTMLButtonElement;
    await act(async () => {
      deliverablesTab.click();
    });
    const delivRow = container.querySelector('[data-testid="wb-deliverable-row-DVT-5106"]') as HTMLElement;
    expect(delivRow?.textContent).toContain('核验阻断');
    await act(async () => {
      delivRow.click();
    });
    expect(navigated[2]).toEqual(SAMPLE_SUMMARY.dueDeliverables[0].navigateTarget);
  });

  it('shows a source failure separately and retries only that source until it recovers', async () => {
    const summary = { ...SAMPLE_SUMMARY, myTasks: [], myApprovals: [], dueDeliverables: [],
      kpi: { overdueCount: 0, dueSoonCount: 0, pendingApprovals: 0, delegatedToMeCount: 0, totalOpen: 0 },
      degradedSources: ['rd_tasks'] };
    let available = false;
    const request = vi.fn(async (req: { url: string; params?: { source?: string } }) => {
      if (req.url === 'plmWorkbench:workboxDelegationsList') {
        return { data: { data: SAMPLE_DELEGATIONS_RES } };
      }
      if (req.params?.source) return { data: { data: { source: req.params.source, available } } };
      return { data: { data: { ...summary, degradedSources: available ? [] : summary.degradedSources } } };
    });
    const apiClient = { request } as any;
    await act(async () => root.render(<WorkboxView apiClient={apiClient} />));
    expect(container.textContent).toContain('研发任务暂未取得');
    expect(container.textContent).not.toContain('当前无待办');
    const retry = container.querySelector<HTMLButtonElement>('button[aria-label="重试研发任务"]')!;
    request.mockClear();
    await act(async () => retry.click());
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0].params).toEqual({ source: 'rd_tasks' });
    expect(container.textContent).toContain('仍无法取得');
    available = true;
    await act(async () => retry.click());
    expect(container.textContent).toContain('当前无待办');
    expect(container.querySelector('[data-testid="workbox-degraded-notice"]')).toBeNull();
  });

  it('supports creating, validating, and revoking delegations via DelegationDrawer', async () => {
    const upsertPayloads: any[] = [];
    const revokePayloads: any[] = [];
    const { apiClient } = createMockApiClient({
      onUpsert: (body) => {
        upsertPayloads.push(body);
        return SAMPLE_DELEGATION_OUT;
      },
      onRevoke: (body) => {
        revokePayloads.push(body);
        return { ...SAMPLE_DELEGATION_OUT, status: 'revoked', effective_status: 'revoked' };
      },
    });

    await act(async () => {
      root.render(withRole('rd_member', <WorkboxView apiClient={apiClient} initialTab="delegations" />));
    });

    // Open create drawer
    const newBtn = container.querySelector('[data-testid="workbox-new-delegation-btn"]') as HTMLButtonElement;
    await act(async () => {
      newBtn.click();
    });
    expect(container.querySelector('[data-testid="workbox-delegation-drawer"]')).toBeTruthy();

    // Self-delegation validation error
    const idInput = container.querySelector('[data-testid="delegation-delegate-id"]') as HTMLInputElement;
    const nameInput = container.querySelector('[data-testid="delegation-delegate-name"]') as HTMLInputElement;
    const fromInput = container.querySelector('[data-testid="delegation-valid-from"]') as HTMLInputElement;
    const toInput = container.querySelector('[data-testid="delegation-valid-to"]') as HTMLInputElement;
    const submitBtn = container.querySelector('[data-testid="delegation-submit-btn"]') as HTMLButtonElement;

    await act(async () => {
      setNativeValue(idInput, '1001');
      setNativeValue(nameInput, '硬件工程师');
    });
    await act(async () => {
      submitBtn.click();
    });
    expect(container.querySelector('[data-testid="delegation-drawer-error"]')?.textContent).toContain(
      '不允许将审批权限代理给自己',
    );
    expect(upsertPayloads).toHaveLength(0);

    // Valid submission calls workboxDelegationUpsert
    await act(async () => {
      setNativeValue(idInput, '1005');
      setNativeValue(nameInput, '测量专家');
      setNativeValue(fromInput, '2026-12-11T09:00');
      setNativeValue(toInput, '2026-12-16T18:00');
    });
    await act(async () => {
      submitBtn.click();
    });
    expect(upsertPayloads).toHaveLength(1);
    expect(upsertPayloads[0].delegate_user_id).toBe('1005');
    expect(upsertPayloads[0].delegate_name).toBe('测量专家');

    // Revoke outgoing delegation passes expected_lock_version
    const revokeBtn = container.querySelector('[data-testid="wb-deleg-revoke-101"]') as HTMLButtonElement;
    expect(revokeBtn).toBeTruthy();
    await act(async () => {
      revokeBtn.click();
    });
    expect(revokePayloads).toEqual([{ id: 101, expected_lock_version: 2 }]);
  });

  it('enforces zero antd, zero thick colored left bars, <550 lines per .tsx, and IPD copy guardrails', () => {
    const clientDir = path.resolve(__dirname, '../src/client/workbox');
    const files = fs.readdirSync(clientDir).filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'));
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const content = fs.readFileSync(path.join(clientDir, file), 'utf8');
      expect(content, `${file} must not import antd`).not.toMatch(/from\s+['"]antd['"]/);
      expect(content, `${file} must not use thick left colored strip`).not.toMatch(
        /borderLeft\s*:\s*['"][3-9]px/,
      );
      expect(content.includes(FORBIDDEN_TERM), `${file} contains forbidden term`).toBe(false);
      if (file.endsWith('.tsx')) {
        const lines = content.split(/\r?\n/).length;
        expect(lines, `${file} exceeds 550 lines`).toBeLessThan(550);
      }
    }
  });
});
