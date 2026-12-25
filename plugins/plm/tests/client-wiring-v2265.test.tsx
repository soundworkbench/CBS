// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import React from 'react';
import { act, waitFor } from '@testing-library/react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@nocobase/client', () => ({
  useAPIClient: () => null,
}));

import { ProjectsView } from '../src/client/components/ProjectsView';
import {
  readInitialRoute,
  useWorkbenchCurrentUser,
} from '../src/client/components/useWorkbenchRouter';
import { PlmCadVault, type PlmVaultSubTab } from '../src/client/plm/PlmCadVault';
import { AccessControlProvider } from '../src/client/access-control/AccessControlContext';
import { DEFAULT_READONLY_CAPABILITIES } from '../src/shared/access-control/types';
import { Sidebar, type NavKey } from '../src/client/components/Sidebar';
import { IpdFlowNodeDrawers } from '../src/client/components/IpdFlowNodeDrawers';
import {
  DrawingPackagesView,
  fetchDrawingPackages,
  setDrawingPkgApiClient,
} from '../src/client/drawing-pkg/index';
import { FeishuCardDrawer } from '../src/client/ipd/FeishuCardDrawer';
import type { RdProject, WorkflowNode } from '../src/shared/types';

describe('v2.2.65 Frontend Wiring — Routes, Sidebar, ProjectsView, FlowView Drawers, DrawingPackages SubTab & Visual Guardrails', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('resolves new IPD-Ops routes (#tasks, #issues, #timesheet and /rd-workbench/<seg>)', () => {
    expect(readInitialRoute(undefined, { pathname: '/rd-workbench', hash: '#tasks' }).nav).toBe(
      'tasks',
    );
    expect(readInitialRoute(undefined, { pathname: '/rd-workbench', hash: '#issues' }).nav).toBe(
      'issues',
    );
    expect(
      readInitialRoute(undefined, { pathname: '/rd-workbench', hash: '#timesheet' }).nav,
    ).toBe('timesheet');
    expect(
      readInitialRoute(undefined, { pathname: '/rd-workbench/tasks', hash: '' }).nav,
    ).toBe('tasks');
    expect(
      readInitialRoute(undefined, { pathname: '/rd-workbench/issues', hash: '' }).nav,
    ).toBe('issues');
    expect(
      readInitialRoute(undefined, { pathname: '/rd-workbench/timesheet', hash: '' }).nav,
    ).toBe('timesheet');
  });

  it('renders ProjectsView with single primary CTA "+ 新建项目" and one-line names for both project sources', async () => {
    const onOpenCreateProject = vi.fn();
    const sampleProjects: RdProject[] = [
      {
        id: 'NAT-001',
        n: '原生声学旗舰项目',
        tpl: 'IPD 产品开发标准流程（PDP V2.0 · 6阶段4泳道）',
        st: '立项',
        fin: 0,
        ln: '光测产品线',
        lv: '公司级',
        rt: 15,
        up: '2031-12-10',
        tst: 0,
        hasWf: 1,
        ws: null,
        rel: '2027-06-30',
        od: 0,
        source: 'native',
        grade: 'S',
      },
      {
        id: '7000538562',
        n: '飞书同步历史项目',
        tpl: '产品开发流程',
        st: '开发',
        fin: 0,
        ln: '光测产品线',
        lv: '产品线级',
        rt: 55,
        up: '2031-12-10',
        tst: 0,
        hasWf: 1,
        ws: null,
        rel: '2026-12-31',
        od: 0,
        source: 'meegle',
      },
    ];

    act(() => {
      root.render(
        <ProjectsView
          roadmap={[]}
          projects={sampleProjects}
          projTab="list"
          rmLevel="ALL"
          ovTpl="PDP"
          ovShowTest={false}
          onChangeProjTab={() => {}}
          onChangeRmLevel={() => {}}
          onChangeOvTpl={() => {}}
          onChangeOvShowTest={() => {}}
          onClickProjectRow={() => {}}
          onOpenCreateProject={onOpenCreateProject}
        />,
      );
    });

    await waitFor(() => expect(container.querySelectorAll('[data-open-proj]')).toHaveLength(2));
    const primaryBtns = container.querySelectorAll('button.cs-btn--primary');
    expect(primaryBtns).toHaveLength(1);
    expect(primaryBtns[0]!.textContent?.trim()).toBe('+ 新建项目');
    act(() => {
      (primaryBtns[0] as HTMLButtonElement).click();
    });
    expect(onOpenCreateProject).toHaveBeenCalledTimes(1);

    sampleProjects.forEach((project) => {
      const nameCell = container.querySelector(`[role="row"][row-id="${project.id}"] [role="gridcell"][col-id="project"]`);
      const lineCell = container.querySelector(`[role="row"][row-id="${project.id}"] [role="gridcell"][col-id="productLine"]`);
      expect(nameCell?.textContent).toBe(project.n);
      expect(lineCell?.textContent).toBe(project.ln);
      container.querySelectorAll(`[role="row"][row-id="${project.id}"]`).forEach((row) => {
        expect(row.querySelector('small, [data-project-source]')).toBeNull();
      });
    });
  });

  it('mounts DrawingPackagesView under PlmCadVault "合并评审" sub-tab with at most 1 search input', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            data: {
              items: [],
              total: 0,
              limit: 50,
              offset: 0,
              counters: {
                total: 0,
                draft: 0,
                in_signoff: 0,
                approved: 0,
                released: 0,
                superseded: 0,
                locked_count: 0,
              },
            },
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      ),
    );

    function Harness() {
      const [subTab, setSubTab] = React.useState<PlmVaultSubTab>('vault');
      return (
        <AccessControlProvider
          skipInitialFetch
          initialProfile={{
            userId: '101',
            roles: ['rd_builder'],
            standardRoles: ['rd_builder'],
            primaryRole: 'rd_builder',
            primaryRoleLabel: '研发工程师',
            isAdmin: false,
            capabilities: {
              ...DEFAULT_READONLY_CAPABILITIES,
              canWriteWorkbench: true,
              canManageVault: true,
            },
          }}
        >
          <PlmCadVault
            parts={[]}
            vaultFiles={[]}
            releasePkgs={[]}
            subTab={subTab}
            searchQuery=""
            onSearchChange={() => {}}
            busyFileKey={null}
            onChangeSubTab={setSubTab}
            onToggleLock={() => {}}
            onSelectPart={() => {}}
            onRefreshVault={() => {}}
            onVaultFileUpdated={() => {}}
            onOpenUploadDrawer={() => {}}
            onOpenPreviewDrawer={() => {}}
            onOpenCreatePkgDrawer={() => {}}
            onSelectPkg={() => {}}
            onOpenCadImport={() => {}}
          />
        </AccessControlProvider>
      );
    }

    act(() => {
      root.render(<Harness />);
    });

    expect(container.querySelector('button[data-plm-subtab="drawing_packages"]')).toBeNull();
    const mergeReviewTabBtn = container.querySelector<HTMLButtonElement>(
      'button[data-plm-subtab="merge_review"]',
    );
    expect(mergeReviewTabBtn).toBeTruthy();
    expect(mergeReviewTabBtn!.textContent?.trim()).toBe('合并评审');

    act(() => {
      mergeReviewTabBtn!.click();
    });

    await act(async () => { await vi.dynamicImportSettled(); });
    await waitFor(() => {
      expect(container.querySelector('section[aria-label="图纸包会签"]')).toBeTruthy();
      expect(container.querySelector('[data-drawing-packages-view="true"]')).toBeTruthy();
    });
    expect(container.querySelectorAll('input[type="search"]').length).toBeLessThanOrEqual(1);
    fetchSpy.mockRestore();
  });

  it('opens EditableNodeDrawer in clear read-only mode for Meegle projects from FlowView', () => {
    const meegleProj: RdProject = {
      id: '7000538562',
      n: '飞书项目样本',
      tpl: '产品开发流程',
      st: '开发',
      fin: 0,
      ln: '光测产品线',
      lv: '产品线级',
      rt: 50,
      up: '2031-12-10',
      tst: 0,
      hasWf: 1,
      ws: null,
      rel: null,
      od: 0,
      source: 'meegle',
    };
    const wfNode: WorkflowNode = {
      k: 'node_dev_1',
      n: '硬件原理图设计',
      pk: '硬件设计',
      st: '开发',
      bd: 'eng',
      s: 'doing',
      g: 0,
      t: 'ACT',
      rl: '硬件工程师',
      ow: ['硬件工程师'],
      es: null,
      ef: '2026-12-25',
      as: '2026-12-01',
      af: null,
      du: 20,
      dl: 0,
      sp: 0,
      rc: 1,
      rf: 0,
      dv: [{ n: '原理图 PDF', r: 1, f: [] }],
      pr: [],
      nx: [],
    };

    act(() => {
      root.render(
        <IpdFlowNodeDrawers
          open
          project={meegleProj}
          selectedNodeKey="node_dev_1"
          fallbackNode={wfNode}
          onClose={() => {}}
          onDataChanged={() => {}}
        />,
      );
    });

    expect(document.body.textContent).toContain('硬件原理图设计');
    expect(document.body.textContent).toContain('只读');
  });

  it('enforces UI engineering guardrails (zero antd, zero colored border-left bars, zero forbidden terms) across all wired client components', () => {
    const pluginRoot = path.resolve(__dirname, '..');
    const filesToScan = [
      'src/client/components/Sidebar.tsx',
      'src/client/components/TopBar.tsx',
      'src/client/components/ProjectsView.tsx',
      'src/client/components/IpdFlowNodeDrawers.tsx',
      'src/client/components/RdWorkbenchApp.tsx',
      'src/client/plm/PlmCadVault.tsx',
      'src/client/drawing-pkg/DrawingPackagesView.tsx',
      'src/client/drawing-pkg/PackageSignoffDrawer.tsx',
      'src/client/drawing-pkg/DrawingPackageCreateModal.tsx',
      'src/client/ipd/FeishuCardDrawer.tsx',
    ];
    const forbiddenTerms = ['\u95e8\u7981', '规划工作台', '旧版能力视图', '顶层设计\u84dd\u56fe'];

    for (const rel of filesToScan) {
      const content = readFileSync(path.join(pluginRoot, rel), 'utf8');
      expect(content).not.toMatch(/from\s+['"]antd['"]/);
      expect(content).not.toMatch(/borderLeft\s*:\s*['"]\s*[2-9]px/i);
      expect(content).not.toMatch(/border-left\s*:\s*[2-9]px/i);
      for (const term of forbiddenTerms) {
        expect(content).not.toContain(term);
      }
    }

    act(() => {
      root.render(
        <Sidebar
          activeNav={'tasks' as NavKey}
          collapsed={false}
          insightsBadgeCount={3}
          onSelectNav={() => {}}
          onBrandHome={() => {}}
          onToggleSide={() => {}}
        />,
      );
    });
    expect(
      container.querySelector('button[data-nav-id="tasks"]')?.getAttribute('aria-current'),
    ).toBe('page');
  });

  it('P1-2: DrawingPackagesView opens CreateDrawingPackageModal, shows DraftPackageActionsPanel for draft packages, and routes drawingPkgApi via NocoBase APIClient', async () => {
    const requestMock = vi.fn().mockResolvedValue({
      data: {
        data: {
          items: [],
          total: 0,
          limit: 50,
          offset: 0,
          counters: { total: 0, draft: 0, in_signoff: 0, approved: 0, released: 0, superseded: 0, locked_count: 0 },
        },
      },
    });
    setDrawingPkgApiClient({ request: requestMock } as any);
    try {
      await fetchDrawingPackages({ status: 'draft' });
      expect(requestMock).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'plmWorkbench:drawingPkgList',
          method: 'get',
          params: { status: 'draft' },
        }),
      );
    } finally {
      setDrawingPkgApiClient(null);
    }

    const draftPkg = {
      id: 1,
      package_code: 'PKG-TEST-DRAFT-01',
      product_code: 'UNIT8261',
      product_name: '光测仪主机',
      package_name: '结构样机草稿包',
      stage_stamp: 'sample' as const,
      version: 'V1.0',
      status: 'draft' as const,
      sign_before_download: true,
      owner_user_id: 'u-1',
      created_by_user_id: 'u-1',
      owner_name: '结构工程师',
      craft_folders: ['机加工', '压铸件'],
      file_count: 0,
      signoff_round: 1,
      lock_version: 1,
      stamped_digests: {},
      released_at: null,
      created_at: '2031-12-10T00:00:00.000Z',
      updated_at: '2031-12-10T00:00:00.000Z',
    };

    act(() => {
      root.render(
        <DrawingPackagesView
          initialPackages={[draftPkg]}
          onFetchDetail={async () => ({
            package: draftPkg,
            signoffs: [],
            signoff_history: [],
            files: [],
            craft_tree: [],
            download_allowed: false,
            download_reason: 'SIGNOFF_REQUIRED_BEFORE_DOWNLOAD',
          })}
        />,
      );
    });

    const newBtn = container.querySelector<HTMLButtonElement>('[data-drawing-pkg-new-btn="true"]');
    expect(newBtn).toBeTruthy();
    act(() => newBtn!.click());
    expect(container.querySelector('[data-drawing-pkg-create-modal="true"]')).toBeTruthy();

    await waitFor(() => {
      expect(container.querySelector('[data-drawing-pkg-row="PKG-TEST-DRAFT-01"]')).toBeTruthy();
    });
    const pkgRow = container
      .querySelector<HTMLElement>('[data-drawing-pkg-row="PKG-TEST-DRAFT-01"]')
      ?.closest<HTMLElement>('button[data-record-id], tr, [role="row"]');
    expect(pkgRow).toBeTruthy();
    await act(async () => {
      pkgRow!.click();
    });
    expect(container.querySelector('[data-draft-pkg-actions="true"]')).toBeTruthy();
    expect(container.querySelector('[data-draft-attach-file-input="true"]')).toBeTruthy();
    expect(container.querySelector('[data-draft-submit-signoff-btn="true"]')).toBeTruthy();
  });

  it('P1-4 & P2-4: useWorkbenchCurrentUser resolves auth:check userId/isAdmin for TimesheetView, and FeishuCardDrawer submits targetUserId', async () => {
    let resolvedUser: { id: string; isAdmin: boolean } | null = null;
    const mockClient = {
      request: vi.fn().mockResolvedValue({
        data: { data: { id: 42, roles: [{ name: 'rd_admin' }] } },
      }),
    };
    function AuthProbe() {
      resolvedUser = useWorkbenchCurrentUser(mockClient);
      return <div data-user-id={resolvedUser?.id ?? ''} data-admin={String(resolvedUser?.isAdmin ?? false)} />;
    }
    await act(async () => {
      root.render(<AuthProbe />);
    });
    expect(resolvedUser).toEqual({ id: '42', isAdmin: true });

    const sendSpy = vi.fn().mockResolvedValue({
      sent: true,
      messageId: 'om_test_p24',
      cardKind: 'node_assignment',
      sentAt: '2031-12-10T00:00:00.000Z',
    });
    act(() => {
      root.render(
        <FeishuCardDrawer
          open
          projectId="NAT-P24"
          projectName="UNIT8261"
          nodeKey="dev_hw"
          nodeName="硬件原理图"
          ownerRole="硬件工程师"
          source="native"
          lockVersion={1}
          initialCardKind="node_assignment"
          api={{ sendFeishuCard: sendSpy }}
          onClose={() => {}}
        />,
      );
    });
    const uidInput = document.querySelector<HTMLInputElement>(
      '[data-testid="feishu-target-user-id-input"]',
    );
    expect(uidInput).toBeTruthy();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        'value',
      )?.set;
      setter?.call(uidInput, 'u-approver-99');
      uidInput!.dispatchEvent(new Event('input', { bubbles: true }));
      uidInput!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(uidInput!.value).toBe('u-approver-99');
    const sendBtn = document.querySelector<HTMLButtonElement>('[data-testid="feishu-btn-send"]');
    await act(async () => {
      sendBtn!.click();
    });
    expect(sendSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: 'NAT-P24',
        nodeKey: 'dev_hw',
        targetUserId: 'u-approver-99',
      }),
    );
  });
});
