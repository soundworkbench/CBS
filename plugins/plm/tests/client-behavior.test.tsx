// @vitest-environment jsdom
import { chooseOption } from './rd-select';
import { sample } from './fixtures/engineering-sample';
import React from 'react';
import { act, fireEvent, waitFor } from '@testing-library/react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WithWorkbenchRole } from './fixtures/workbench-access';
import { AccessControlProvider } from '../src/client/access-control/AccessControlContext';
import { computeWorkbenchCapabilities } from '../src/shared/access-control';
import { clearSwrCache } from '../src/client/api/routeCache';
import type { RdProject, WorkflowData, WorkflowNode } from '../src/shared/types.js';
import type {
  PlmBomEnrichedRow,
  PlmBomResponse,
  PlmBomSummaryCard,
  PlmPart,
  PlmVaultFile,
  PlmWhereUsedResult,
} from '../src/shared/plm/index.js';
import {
  OverviewView,
  resetOverviewCacheForTest,
} from '../src/client/components/OverviewView.js';
import { CbbShelfView } from '../src/client/components/CbbShelfView.js';
import { ProductsDirectoryView } from '../src/client/product-hub/ProductsDirectoryView';
import { InsightsView } from '../src/client/components/InsightsView.js';
import { Sidebar, type NavKey } from '../src/client/components/Sidebar.js';
import { DomainPage } from '../src/client/components/TopBar.js';
import {
  normalizeWorkbenchPathname,
  readInitialRoute,
} from '../src/client/components/useWorkbenchRouter.js';
import { IpdFlowNodeDrawers } from '../src/client/components/IpdFlowNodeDrawers';
import { FlowView } from '../src/client/components/FlowView.js';
import { PlmBomTree } from '../src/client/plm/PlmBomTree.js';
import { PlmCadVault } from '../src/client/plm/PlmCadVault.js';
import { PlmReleasePkgCreateDrawer } from '../src/client/plm/vault/ReleasePackagesPanel.js';
import { QualityIssuesTab } from '../src/client/plm/quality/QualityIssuesTab.js';
import { RtmTab } from '../src/client/plm/quality/RtmTab.js';
import {
  isDrawer3dUploadStillCurrent,
  PlmPartDetailContent,
  type PlmDrawerPayload,
} from '../src/client/plm/PlmDetailContent.js';
import { PlmView, type PlmTabKey } from '../src/client/plm/PlmView.js';
import { CommandPaletteModal } from '../src/client/power-ux/index.js';
import { UnifiedIssuesView } from '../src/client/ipd-ops/index.js';

// Enable React 18/19 act environment flag for JSDOM
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

const memberProfile = { userId: '7', roles: ['rd_member'], ...computeWorkbenchCapabilities(['rd_member']) };

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  clearSwrCache();
  vi.restoreAllMocks();
});

async function expectTabLabels(selector: string, labels: string[], labelSelector?: string) {
  await act(async () => { await vi.dynamicImportSettled(); });
  await waitFor(() => expect(container.querySelector(selector)).toBeTruthy());
  const mountedLabels = Array.from(container.querySelectorAll(selector), (button) => {
    const label = labelSelector ? button.querySelector(labelSelector) : button;
    // Counts are separate elements and are not part of the tab label.
    return Array.from(label?.childNodes ?? [])
      .filter((node) => node.nodeType === Node.TEXT_NODE)
      .map((node) => node.textContent)
      .join('')
      .trim();
  });
  expect(mountedLabels).toEqual(labels);
  for (const label of mountedLabels) expect(Array.from(label).length, label).toBeLessThanOrEqual(5);
}

function makePart(overrides: Partial<PlmPart> = {}): PlmPart {
  return {
    sap: sample.housing,
    name: sample.housingLabel,
    spec: 'ADC12 铝合金 阳极氧化',
    tool: 'SolidWorks',
    category: '结构件',
    shape: 'enclosure',
    rev: 'A.2',
    lifecycle: '已发布',
    reuse: '专用件',
    lockLabel: '已检入',
    sapSyncStatus: '已同步 SAP',
    unit: 'PCS',
    baseUnit: 'PCS',
    owner: '结构工程师',
    usedIn: [sample.monitorLabel],
    hasBom: false,
    files: [
      {
        fileName: sample.housingStep,
        fileType: 'STEP 3D',
        category: 'deliverable',
        rev: 'A.2',
        tool: 'SolidWorks',
        lockState: 'controlled',
        checkedOutBy: null,
        checkedOutAt: null,
        updatedAt: '2026-04-01T10:00:00Z',
      },
    ],
    avl: [],
    history: [],
    updatedAt: '2026-04-01T10:00:00Z',
    ...overrides,
  };
}

function makeWhereUsed(part: PlmPart): PlmWhereUsedResult {
  return {
    sap: part.sap,
    partName: part.name,
    rev: part.rev,
    reuse: part.reuse,
    usedInProducts: [],
    bomRefs: [],
    ecnRefs: [],
    totalImpactedProducts: 0,
    sapParents: [],
    topLevelProducts: [],
  };
}

function makeVaultFile(overrides: Partial<PlmVaultFile> = {}): PlmVaultFile {
  return {
    id: 1,
    fileId: 'vf-3d-001',
    docMasterId: 'DOC-2730-HSG',
    sapCode: sample.housing,
    fileName: sample.housingStep,
    fileCategory: 'step_3d',
    cadTool: 'SolidWorks',
    version: 'A.2',
    majorRev: 'A',
    minorIter: 2,
    isLatest: true,
    supersededByFileId: null,
    ecnNo: null,
    lifecycle: '已发布',
    sizeBytes: 51200,
    mimeType: 'application/step',
    sha256: 'abc123def4567890abc123def4567890',
    uploadedBy: '结构工程师',
    uploadedByUserId: 'role-me',
    uploadedAt: '2026-04-01T10:00:00Z',
    note: '',
    ...overrides,
  };
}

function makeBomResponse(): { bomRes: PlmBomResponse; summary: PlmBomSummaryCard } {
  const topPart = makePart({
    sap: sample.monitorCode,
    name: sample.systemLabel,
    tool: 'SolidWorks',
    hasBom: true,
  });
  const childMech = makePart({
    sap: sample.housing,
    name: '前壳压铸件',
    tool: 'SolidWorks',
  });
  const childPcba = makePart({
    sap: '301-2730-001',
    name: '主控 PCBA',
    tool: 'Cadence',
  });
  const rows: PlmBomEnrichedRow[] = [
    {
      lvl: 0,
      sap: topPart.sap,
      parentSap: null,
      qty: 1,
      unit: 'PCS',
      hasChildren: true,
      diff: 'same',
      part: topPart,
    },
    {
      lvl: 1,
      sap: childMech.sap,
      parentSap: topPart.sap,
      qty: 1,
      unit: 'PCS',
      hasChildren: false,
      diff: 'mod',
      diffTxt: 'A.1 → A.2',
      part: childMech,
    },
    {
      lvl: 1,
      sap: childPcba.sap,
      parentSap: topPart.sap,
      qty: 1,
      unit: 'PCS',
      hasChildren: false,
      diff: 'add',
      diffTxt: '新增降噪电容',
      part: childPcba,
    },
  ];
  const bomRes: PlmBomResponse = {
    bom: {
      id: sample.model,
      productName: sample.monitorLabel,
      material: sample.monitorCode,
      feishuProjId: sample.project,
      baseRev: 'A.1',
      draftRev: 'A.2',
      sapStatus: '已同步 SAP',
      rows,
      updatedAt: '2026-04-01T10:00:00Z',
    },
    rows,
    diffSummary: {
      productId: sample.model,
      productName: sample.monitorLabel,
      feishuProjId: sample.project,
      baseRev: 'A.1',
      draftRev: 'A.2',
      sapStatus: '已同步 SAP',
      counts: { total: 3, same: 1, added: 1, modified: 1, removed: 0 },
      rows,
    },
    maxDepthReached: 1,
  };
  const summary: PlmBomSummaryCard = {
    id: sample.model,
    productName: sample.monitorLabel,
    baseRev: 'A.1',
    draftRev: 'A.2',
    feishuProjId: sample.project,
    sapStatus: '已同步 SAP',
    rowCount: rows.length,
    changedCount: 2,
    openEcnCount: 0,
  };
  return { bomRes, summary };
}

function makeWorkflowNode(
  id: string,
  name: string,
  opts: Partial<WorkflowNode> = {},
): WorkflowNode {
  return {
    k: id,
    n: name,
    st: opts.st ?? '验证',
    pk: opts.pk ?? name,
    bd: opts.bd ?? 'gate',
    g: opts.g ?? 1,
    t: opts.t ?? '',
    rl: opts.rl ?? '测试负责人',
    ow: [],
    es: null,
    ef: null,
    as: null,
    af: null,
    du: null,
    s: opts.s ?? 'finished',
    dl: opts.dl ?? 0,
    rf: 1,
    rc: 1,
    sp: 0,
    dv: [],
    pr: [],
    nx: [],
    ...opts,
  };
}

describe('1. 4-group sidebar routing, CBB Shelf, Insights, 6 PLM sub-menus & overview sync', () => {
  it('parses /rd-workbench/<seg> paths, hashes (#insights, #cbb, #plm/parts, #plm/<tab>, #overview), and initialNav overrides accurately', () => {
    expect(readInitialRoute(undefined, { pathname: '/rd-workbench/projects', hash: '' })).toEqual({
      nav: 'projects',
      projTab: 'list',
      flowMode: 'l2',
    });
    expect(readInitialRoute(undefined, { pathname: '/rd-workbench', hash: '#insights' })).toEqual({
      nav: 'insights',
      projTab: 'list',
      flowMode: 'l2',
    });
    expect(readInitialRoute(undefined, { pathname: '/rd-workbench', hash: '#cbb' })).toEqual({
      nav: 'cbb',
      projTab: 'list',
      flowMode: 'l2',
    });
    expect(readInitialRoute(undefined, { pathname: '/rd-workbench/list', hash: '' })).toEqual({
      nav: 'projects',
      projTab: 'list',
      flowMode: 'l2',
    });
    expect(readInitialRoute(undefined, { pathname: '/rd-workbench/flow-l3', hash: '' })).toEqual({
      nav: 'projects',
      projTab: 'list',
      flowMode: 'l3',
    });
    expect(readInitialRoute(undefined, { pathname: '/rd-workbench/plm', hash: '' })).toEqual({
      nav: 'plm',
      projTab: 'list',
      flowMode: 'l2',
      plmTab: 'bom',
    });
    expect(readInitialRoute(undefined, { pathname: '/rd-workbench', hash: '#plm' })).toEqual({
      nav: 'plm',
      projTab: 'list',
      flowMode: 'l2',
      plmTab: 'bom',
    });
    expect(readInitialRoute(undefined, { pathname: '/rd-workbench', hash: '#plm/parts' })).toEqual({
      nav: 'plm',
      projTab: 'list',
      flowMode: 'l2',
      plmTab: 'parts',
    });
    expect(readInitialRoute(undefined, { pathname: '/rd-workbench', hash: '#plm/ecn' })).toEqual({
      nav: 'plm',
      projTab: 'list',
      flowMode: 'l2',
      plmTab: 'ecn',
    });
    expect(readInitialRoute(undefined, { pathname: '/rd-workbench/plm', hash: '#plm/sap' })).toEqual({
      nav: 'plm',
      projTab: 'list',
      flowMode: 'l2',
      plmTab: 'sap',
    });
    expect(readInitialRoute(undefined, { pathname: '/rd-workbench', hash: '#waist' })).toEqual({
      nav: 'waist',
      projTab: 'list',
      flowMode: 'l2',
    });
    expect(readInitialRoute(undefined, { pathname: '/rd-workbench', hash: '#ttree' })).toEqual({
      nav: 'ttree',
      projTab: 'list',
      flowMode: 'l2',
    });
    expect(readInitialRoute(undefined, { pathname: '/rd-workbench', hash: '#overview' })).toEqual({
      nav: 'overview',
      projTab: 'list',
      flowMode: 'l2',
    });
    expect(readInitialRoute('ptree', { pathname: '/rd-workbench/plm', hash: '#flow' })).toEqual({
      nav: 'ptree',
      projTab: 'list',
      flowMode: 'l2',
    });
  });

  it('renders the collapsible navigation and tracks the visible current page', () => {
    const selectedLog: string[] = [];

    function Harness() {
      const [activeNav, setActiveNav] = React.useState<NavKey>('projects');
      const [activePlmTab, setActivePlmTab] = React.useState<PlmTabKey>('bom');
      return (
        <WithWorkbenchRole role="rd_member">
          <Sidebar
            activeNav={activeNav}
            activePlmTab={activePlmTab}
            collapsed={false}
            insightsBadgeCount={12}
            onSelectNav={(next) => {
              selectedLog.push(next);
              setActiveNav(next);
            }}
            onSelectPlmTab={(tab) => {
              selectedLog.push(`plm:${tab}`);
              setActiveNav('plm');
              setActivePlmTab(tab);
            }}
            onBrandHome={() => setActiveNav('projects')}
            onToggleSide={() => {}}
          />
        </WithWorkbenchRole>
      );
    }

    act(() => {
      root.render(<Harness />);
    });

    // Keep the 4 collapsible Product Workbench groups in their expected order.
    const leafBtn = container.querySelector<HTMLButtonElement>('button[data-nav-id="insights"]');
    expect(leafBtn?.querySelector('.rd-nav-label')?.textContent?.trim()).toBe('机会洞察');
    const groupEls = Array.from(
      container.querySelectorAll<HTMLElement>('.rd-nav-toggle'),
    );
    const groupLabels = groupEls.map((el) => el.querySelector('.rd-nav-label')?.textContent?.trim());
    expect(groupLabels).toEqual(['经营增长', '产品规划', '研发项目', '工程数据']);

    // Verify the routes within the four collapsible process groups (3 biz + 4 plan + 9 dev + 7 eng = 23).
    const mainButtons = Array.from(
      container.querySelectorAll<HTMLButtonElement>('nav#sideNav .rd-nav-sublist button.ops-nav-btn'),
    );
    expect(mainButtons).toHaveLength(25);
    expect(container.querySelector('[data-nav-id="flow"]')).toBeNull();
    expect(container.querySelector('[data-nav-id="insights:intel"]')).toBeNull();
    expect(mainButtons.map((b) => b.dataset.navId)).toEqual([
      'biz-overview',
      'biz-products',
      'biz-growth',
      'insights',
      'plan-portfolio',
      'plan-roadmap',
      'plan-business-case',
      'rd-dashboard',
      'projects',
      'weekly',
      'tasks',
      'risks',
      'issues',
      'tests',
      'reviews',
      'plan-changes',
      'schedule',
      'timesheet',
      'plm:parts',
      'plm:bom',
      'plm:cad',
      'plm:ecn',
      'eng-prototypes',
      'eng-certs',
      'eng-reuse',
    ]);
    expect(
      mainButtons.map((b) => b.querySelector('.rd-nav-label')?.textContent?.trim()),
    ).toEqual([
      '经营总览',
      '产品目录',
      '上市增长',
      '机会洞察',
      '投资组合',
      '产品路标',
      '商业论证',
      '研发看板',
      '项目清单',
      '项目周会',
      '研发任务',
      '项目风险',
      '问题缺陷',
      '测试验证',
      '阶段评审',
      '计划变更',
      '人员排期',
      '研发工时',
      '物料器件',
      '工程BOM',
      '受控图档',
      '工程变更',
      '样机试制',
      '合规认证',
      '平台复用',
    ]);
    // Open badge displayed on standalone 洞察 leaf
    expect(container.querySelector('[data-insights-badge="true"]')?.textContent?.trim()).toBe('12');

    // 3. Obsolete /admin footer link is completely removed; 系统蓝图 button is present
    expect(container.querySelector('a[href="/admin"]')).toBeNull();
    expect(container.textContent).not.toContain('NocoBase 底座');
    const overviewBtn = container.querySelector<HTMLButtonElement>(
      '.ops-sidebar-foot button[data-nav="overview"]',
    )!;
    expect(overviewBtn).toBeTruthy();
    expect(overviewBtn.textContent?.trim()).toBe('系统蓝图');

    // A selection expands its parent (when in a group) and marks a single current page.
    const sequenceIds = [
      'biz-overview',
      'biz-products',
      'biz-growth',
      'insights',
      'plan-portfolio',
      'plan-roadmap',
      'plan-business-case',
      'rd-dashboard',
      'projects',
      'tasks',
      'risks',
      'issues',
      'tests',
      'reviews',
      'plan-changes',
      'schedule',
      'timesheet',
      'plm:parts',
      'plm:bom',
      'plm:cad',
      'plm:ecn',
      'eng-prototypes',
      'eng-certs',
      'eng-reuse',
    ];
    for (const id of sequenceIds) {
      const btn = container.querySelector<HTMLButtonElement>(`button[data-nav-id="${id}"]`)!;
      act(() => {
        btn.click();
      });
      expect(btn.getAttribute('aria-current')).toBe('page');
      const activeBtns = container.querySelectorAll('button.ops-nav-btn[aria-current="page"]');
      expect(activeBtns).toHaveLength(1);
      expect(btn.closest('ul')?.hidden).toBe(false);
    }

    // Governance links use the same selected-page semantics.
    act(() => {
      overviewBtn.click();
    });
    expect(overviewBtn.getAttribute('aria-current')).toBe('page');
    expect(container.querySelectorAll('button.ops-nav-btn[aria-current="page"]')).toHaveLength(1);

    expect(selectedLog).toEqual([
      'biz-overview',
      'biz-products',
      'biz-growth',
      'insights',
      'plan-portfolio',
      'plan-roadmap',
      'plan-business-case',
      'rd-dashboard',
      'projects',
      'tasks',
      'risks',
      'issues',
      'tests',
      'reviews',
      'plan-changes',
      'schedule',
      'timesheet',
      'plm:parts',
      'plm:bom',
      'plm:cad',
      'plm:ecn',
      'eng-prototypes',
      'eng-certs',
      'eng-reuse',
      'overview',
    ]);
  });

  it('displays updated DomainPage titles for 产品规划 (waist) and 研发流程 (flow)', () => {
    const baseProps = {
      scrolled: false,
      onToggleMobileNav: () => {},
      richProjects: [],
      currentProject: undefined,
      currentWorkflow: undefined,
      roleFilter: 'ALL',
      flowMode: 'l2' as const,
      refreshingProject: false,
      onChangeProject: () => {},
      onRefreshProject: () => {},
      onChangeRoleFilter: () => {},
      onChangeFlowMode: () => {},
      hasWaistSel: false,
      onClearWaist: () => {},
      planning: null,
      ptLine: 'L2',
      ptFamily: 'ALL',
      ptQuery: '',
      onChangePtLine: () => {},
      onChangePtFamily: () => {},
      onChangePtQuery: () => {},
      ttStatus: 'ALL',
      onChangeTtStatus: () => {},
    };

    act(() => {
      root.render(<DomainPage {...baseProps} nav="waist" />);
    });
    expect(container.querySelector('.ops-topbar-title')?.textContent).toBe('产品规划');

    act(() => {
      root.render(<DomainPage {...baseProps} nav="flow" />);
    });
    expect(container.querySelector('.ops-topbar-title')?.textContent).toBe('研发流程');

    const changeMode = vi.fn();
    act(() => root.render(<DomainPage {...baseProps} inset nav="flow" onChangeFlowMode={changeMode} />));
    expect(container.querySelector('#topBar, .ops-topbar')).toBeNull();
    expect(container.querySelector('main h1')?.textContent).toBe('研发流程');
    expect(container.querySelector('main #projSwitcher')).not.toBeNull();
    expect(container.querySelector('main .sw-page-header #projSwitcher')).toBeNull();
    expect(container.querySelector('main .sw-table-toolbar #roleFilterSel')).toBeTruthy();
    expect(container.querySelector('main #btnRefreshProject')).not.toBeNull();
    expect(container.querySelector('main #roleFilterSel')).not.toBeNull();
    act(() => container.querySelector<HTMLButtonElement>('[data-fmode="l3"]')!.click());
    expect(changeMode).toHaveBeenCalledWith('l3');

    const clear = vi.fn();
    act(() => root.render(<DomainPage {...baseProps} inset nav="waist" hasWaistSel onClearWaist={clear} />));
    act(() => container.querySelector<HTMLButtonElement>('main #btnClearWaist')!.click());
    expect(clear).toHaveBeenCalledOnce();
  });

  it('fetches and renders sandboxed full-viewport iframe (allow-scripts + safe popups, zero allow-same-origin & zero allow-top-navigation) when clicking 系统蓝图 and returns via header button', async () => {
    resetOverviewCacheForTest();
    const sampleHtml = '<!doctype html><html><body><h1>示例系统蓝图</h1></body></html>';
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('systemOverview')) {
        return new Response(
          JSON.stringify({
            data: { html: sampleHtml, version: 'v3.2', updatedAt: sample.asOf },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ data: {} }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    function OverviewHarness() {
      const [activeNav, setActiveNav] = React.useState<NavKey>('projects');
      return (
        <WithWorkbenchRole role="rd_member">
          <div>
            <Sidebar
              activeNav={activeNav}
              collapsed={false}
              onSelectNav={setActiveNav}
              onBrandHome={() => setActiveNav('projects')}
              onToggleSide={() => {}}
            />
            {activeNav === 'overview' && (
              <OverviewView userId="7" onBack={() => setActiveNav('projects')} />
            )}
          </div>
        </WithWorkbenchRole>
      );
    }

    await act(async () => {
      root.render(<OverviewHarness />);
    });
    expect(container.querySelector('iframe')).toBeNull();
    expect(container.querySelector('button[data-nav="access"], button[data-nav="admin"]')).toBeNull();

    const overviewBtn = container.querySelector<HTMLButtonElement>('button[data-nav="overview"]')!;
    expect(overviewBtn.textContent?.trim()).toBe('系统蓝图');
    await act(async () => {
      overviewBtn.click();
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(container.querySelector('h1')?.textContent).toBe('系统蓝图');
    const iframe = container.querySelector<HTMLIFrameElement>('iframe[title="产品工作台系统蓝图"]')!;
    expect(iframe).toBeTruthy();
    expect(iframe.className).toContain('rd-blueprint-frame');
    expect(iframe.getAttribute('sandbox')).toBe(
      'allow-scripts allow-popups allow-popups-to-escape-sandbox',
    );
    expect(iframe.getAttribute('sandbox')).not.toContain('allow-same-origin');
    expect(iframe.getAttribute('sandbox')).not.toContain('allow-top-navigation');
    expect(iframe.getAttribute('srcdoc')).toBe(sampleHtml);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const backBtn = container.querySelector<HTMLButtonElement>('button[data-action="blueprint-back"]')!;
    expect(backBtn.textContent?.trim()).toBe('← 返回产品工作台');
    await act(async () => {
      backBtn.click();
    });
    expect(container.querySelector('iframe')).toBeNull();
  });

  it('isolates blueprint cache per userId, renders 403 denied alert without leaking prior user HTML, and keeps return button usable', async () => {
    resetOverviewCacheForTest();
    const userAHtml = '<!doctype html><html><body><h1>用户A系统蓝图</h1></body></html>';
    const userBHtml = '<!doctype html><html><body><h1>用户B系统蓝图</h1></body></html>';
    let mode: 'userA' | 'denied' | 'userB' = 'userA';
    const fetchMock = vi.fn(async () => {
      if (mode === 'denied') {
        return new Response(
          JSON.stringify({
            code: 'FORBIDDEN_BLUEPRINT_ROLE',
            message: '当前角色无权查看系统蓝图',
            error: { code: 'FORBIDDEN_BLUEPRINT_ROLE', message: '当前角色无权查看系统蓝图' },
          }),
          { status: 403, headers: { 'Content-Type': 'application/json' } },
        );
      }
      const html = mode === 'userA' ? userAHtml : userBHtml;
      return new Response(JSON.stringify({ data: { html } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const onBack = vi.fn();

    // 1. User A (rd_member) loads blueprint
    await act(async () => {
      root.render(<OverviewView userId="user-a" onBack={onBack} />);
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(container.querySelector('iframe')?.getAttribute('srcdoc')).toBe(userAHtml);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 2. Switch to unauthorized user C (403) -> MUST NOT leak user A cached HTML
    mode = 'denied';
    await act(async () => {
      root.render(<OverviewView userId="user-c" onBack={onBack} />);
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(container.querySelector('iframe')).toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('当前角色无权查看系统蓝图');
    expect(container.textContent).not.toContain('用户A系统蓝图');

    // Return button remains usable on denied state
    const backBtn = container.querySelector<HTMLButtonElement>('button[data-action="blueprint-back"]')!;
    act(() => {
      backBtn.click();
    });
    expect(onBack).toHaveBeenCalledTimes(1);

    // 3. Switch to user B (authorized) -> cache invalidated, fetches fresh user B HTML
    mode = 'userB';
    await act(async () => {
      root.render(<OverviewView userId="user-b" onBack={onBack} />);
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(container.querySelector('iframe')?.getAttribute('srcdoc')).toBe(userBHtml);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // 4. Unauthorized role via AccessControlProvider (member / insights_viewer) shows denied alert without calling API
    await act(async () => {
      root.render(
        <WithWorkbenchRole role="insights_viewer">
          <OverviewView userId="user-d" onBack={onBack} />
        </WithWorkbenchRole>,
      );
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(container.querySelector('iframe')).toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('当前角色无权查看系统蓝图');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe('2. PlmView sidebar-driven 6-module switching, zero duplicate search & isolated primary CTA', () => {
  it('drives all 6 PLM views from left sidebar with ZERO duplicate search boxes, ZERO redundant primary CTAs, and clean bidirectional sync', { timeout: 60000 }, async () => {
    const { bomRes, summary } = makeBomResponse();
    const parts = bomRes.rows.map((r) => r.part!);
    const vaultFiles = [makeVaultFile()];

    const emptyFeatureResponses: Record<string, unknown> = {
      docTemplateList: { rows: [], sequences: [], total: 0 },
      rmaFeedbackList: { rows: [], total: 0, countsByStatus: {}, countsBySeverity: {} },
      dfmeaProjectOptions: { projects: [] },
      dfmeaList: { rows: [], summary: { total: 0, highRisk: 0 } },
      labMetricsList: { rows: [], total: 0, countsByDomain: {}, countsByResult: {} },
      bomSubstitutesList: { items: [], total: 0, row_summaries: [] },
      exGuardLocksList: { items: [], total: 0 },
      bomSubstituteAuditsList: { items: [], total: 0 },
      firmwareList: { rows: [], total: 0, countsByState: {}, targetMcus: [] },
      sapWritebackList: { rows: [], total: 0, countsByStatus: {}, sapReadOnlyGuard: {} },
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const action = url.match(/plmWorkbench:([^?]+)/)?.[1] ?? '';
      let payload: unknown = emptyFeatureResponses[action] ?? {};
      if (url.includes('plmOverview')) {
        payload = {
          bomSummaries: [summary],
          counters: { totalBomHeaders: 1, totalParts: parts.length },
        };
      } else if (url.includes('plmPartsCatalogTree')) {
        payload = {
          shortcuts: [
            { key: 'all', label: '全部', count: parts.length },
            { key: 'preferred_cbb', label: '优选/CBB', count: 1 },
            { key: 'unclassified', label: '待清洗/未归类', count: 0 },
          ],
          groups: [],
          treeCounts: { all: parts.length, preferred_cbb: 1, unclassified: 0 },
        };
      } else if (url.includes('plmPartsUnifiedQuery')) {
        payload = {
          rows: parts.map((p) => ({
            sap_code: p.sap,
            leaf: 'electronics_other',
            name: p.name,
            rev: p.rev,
            product_type: p.productType ?? '9005',
            product_group: p.productGroup ?? null,
            category: p.category,
            mpn: null,
            spec: p.spec,
            spec_normalized: null,
            reuse_grade: p.reuse,
            preferred_grade: null,
            lifecycle: p.lifecycle,
            has_bom: Boolean(p.hasBom),
            data_source: p.dataSource ?? 'sap_live',
            updated_at: p.updatedAt,
            reuse_count: 1,
            params: {},
          })),
          total: parts.length,
          page: 1,
          pageSize: 50,
          treeCounts: { all: parts.length, preferred_cbb: 1, unclassified: 0 },
          paramTemplates: [],
        };
      } else if (url.includes('plmParts')) {
        payload = { items: parts, total: parts.length, page: 1, pageSize: 50, totalPages: 1 };
      } else if (url.includes('plmWhereUsed')) {
        payload = makeWhereUsed(parts[1]!);
      } else if (url.includes('plmBom')) {
        payload = bomRes;
      } else if (url.includes('plmEcns')) {
        payload = { items: [] };
      } else if (url.includes('plmEcrs')) {
        payload = { items: [] };
      } else if (url.includes('plmSapSync')) {
        payload = { jobs: [], systemBoundaries: [] };
      } else if (url.includes('plmVaultFiles')) {
        payload = { items: vaultFiles };
      } else if (url.includes('plmReleasePkgs')) {
        payload = { items: [] };
      } else if (url.includes('plmSyncHealth')) {
        payload = { sources: [], generatedAt: '2026-04-01T10:00:00Z' };
      } else if (url.includes('plmQualityIssues')) {
        payload = {
          items: [
            {
              id: 1,
              issueNo: 'QI-2026-001',
              title: 'DVT 声学灵敏度偏低',
              material: sample.monitorCode,
              stage: 'DVT',
              severity: '高',
              status: '处理中',
              owner: '测试负责人',
              linkedEcrNo: 'ECR-2026-001',
              updatedAt: '2026-04-01T10:00:00Z',
            },
          ],
          openCount: 1,
          criticalOpenCount: 0,
        };
      } else if (url.includes('plmRequirements')) {
        payload = { items: [], passCount: 0, failCount: 0, pendingCount: 0, passRate: 0 };
      } else if (url.includes('plmCerts')) {
        payload = { items: [], expiringSoonCount: 0, expiredCount: 0 };
      }
      return new Response(JSON.stringify({ data: payload }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const drawerPayloads: Array<PlmDrawerPayload | null> = [];
    const onOpenDrawer = vi.fn((payload: PlmDrawerPayload | null) => {
      drawerPayloads.push(payload);
    });
    const tabChangeLog: PlmTabKey[] = [];

    const onShowParts = vi.fn();

    let setHarnessPlmTab!: (next: PlmTabKey) => void;
    function PlmSidebarHarness() {
      const [activeNav, setActiveNav] = React.useState<NavKey>('plm');
      const [activePlmTab, setActivePlmTab] = React.useState<PlmTabKey>('bom');
      setHarnessPlmTab = setActivePlmTab;
      const [drawer, setDrawer] = React.useState<PlmDrawerPayload | null>(null);
      const handleDrawer = React.useCallback((payload: PlmDrawerPayload | null) => {
        onOpenDrawer(payload);
        setDrawer(payload);
      }, []);
      return (
        <div>
          <Sidebar
            activeNav={activeNav}
            activePlmTab={activePlmTab}
            collapsed={false}
            onSelectNav={setActiveNav}
            onSelectPlmTab={(next) => {
              setActiveNav('plm');
              setActivePlmTab(next);
            }}
            onBrandHome={() => setActiveNav('projects')}
            onToggleSide={() => {}}
          />
          <PlmView
            initialTab={activePlmTab}
            onShowParts={onShowParts}
            drawerOpen={Boolean(drawer)}
            onOpenDrawer={handleDrawer}
            onTabChange={(next) => {
              tabChangeLog.push(next);
              setActivePlmTab(next);
            }}
          />
          {drawer && <aside data-test-drawer="true">{drawer.body}</aside>}
        </div>
      );
    }

    await act(async () => {
      root.render(<WithWorkbenchRole><PlmSidebarHarness /></WithWorkbenchRole>);
    });
    await act(async () => {
      await Promise.resolve();
    });

    const workspace = container.querySelector<HTMLElement>('[data-plm-workspace="true"]')!;
    expect(workspace.dataset.plmActiveTab).toBe('bom');

    // Confirm ZERO duplicate horizontal tab bar & ZERO global topbar search box in PlmView topbar
    const topBar = container.querySelector<HTMLElement>('#topBar')!;
    expect(topBar.querySelector('[role="tablist"]')).toBeNull();
    expect(topBar.querySelector('.cs-tabs-pill')).toBeNull();
    expect(topBar.querySelector('#plmSearch')).toBeNull();
    expect(topBar.querySelector('.ops-topbar-title')?.textContent).toBe('工程BOM');
    // Inner EBOM/Parts toggle pill is removed (split into separate sidebar entries)
    expect(container.querySelector('[data-plm-bom-view-toggle="true"]')).toBeNull();
    await waitFor(() => expect(container.querySelector('[data-plm-ebom-mode]')).toBeTruthy());
    // On EBOM: exactly 1 main search input (#plmBomSearch, excluding shared CategoryTreeSidebar's own tree filter), NO 发起工程变更 button, sole primary CTA = 导入 CAD BOM
    const ebomMainSearchInputs = Array.from(container.querySelectorAll('input[type="search"]')).filter(
      (el) => !el.closest('[data-slot="category-tree-sidebar"]'),
    );
    expect(ebomMainSearchInputs).toHaveLength(1);
    expect(container.querySelector('#btnTopNewEcn')).toBeNull();
    expect(topBar.querySelector('button.cs-btn--primary')?.textContent?.trim()).toBe('导入 CAD BOM');

    // Click BOM row -> switches drawer to part detail
    await waitFor(
      () => expect(container.querySelector('[data-plm-bom-row="201-4142-011"]')).toBeTruthy(),
      { timeout: 5000 },
    );
    const partRow = container.querySelector<HTMLElement>('[data-plm-bom-row="201-4142-011"]')!;
    expect(partRow).toBeTruthy();
    await act(async () => {
      partRow.click();
    });
    expect(drawerPayloads.at(-1)?.swapKey).toBe('plm-part:201-4142-011');

    // Clicking the same BOM row toggles drawer closed
    await act(async () => {
      container.querySelector<HTMLElement>('[data-plm-bom-row="201-4142-011"]')!.click();
    });
    expect(drawerPayloads.at(-1)).toBeNull();

    // Switch to 物料 (plm:parts): ZERO duplicate search boxes, ZERO 发起工程变更 button, sole primary CTA = 新料查重申请
    const partsSideBtn = container.querySelector<HTMLButtonElement>(
      'nav#sideNav button[data-nav-id="plm:parts"]',
    )!;
    await act(async () => {
      partsSideBtn.click();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(workspace.dataset.plmActiveTab).toBe('parts');
    expect(topBar.querySelector('.ops-topbar-title')?.textContent).toBe('物料器件');
    expect(topBar.textContent).not.toContain('器件选型');
    expect(topBar.textContent).not.toContain('参数化选型');
    expect(container.querySelectorAll('[aria-label="物料视图"] [role="tab"] svg')).toHaveLength(0);
    expect(container.querySelectorAll('.sw-cv-toolbar input[type="search"]')).toHaveLength(1);
    expect(container.querySelectorAll('[data-slot="category-tree-sidebar"] input[type="search"]')).toHaveLength(1);
    expect(container.querySelector('[data-plm-parts-catalog="true"]')).toBeTruthy();
    expect(container.textContent).not.toContain('发起工程变更');
    const partsPrimaryBtns = container.querySelectorAll('button.cs-btn--primary');
    expect(partsPrimaryBtns).toHaveLength(1);
    expect(partsPrimaryBtns[0]!.textContent?.trim()).toBe('新料查重申请');

    // Switch through all 6 PLM sub-menus via left sidebar buttons
    const expectedTitles: Record<PlmTabKey, string> = {
      parts: '物料器件',
      bom: '工程BOM',
      ecn: '工程变更',
      cad: '受控图档',
      quality: '质量与合规',
      sap: 'SAP边界',
    };
    for (const tabKey of ['ecn', 'cad', 'quality', 'sap', 'parts', 'bom'] as const) {
      const sideBtn = container.querySelector<HTMLButtonElement>(
        `nav#sideNav button[data-nav-id="plm:${tabKey}"]`,
      );
      if (sideBtn) {
        await act(async () => {
          sideBtn.click();
        });
        expect(sideBtn.getAttribute('aria-current')).toBe('page');
      } else {
        await act(async () => {
          setHarnessPlmTab(tabKey);
        });
      }
      expect(workspace.dataset.plmActiveTab).toBe(tabKey);
      expect(topBar.querySelector('.ops-topbar-title')?.textContent).toBe(expectedTitles[tabKey]);
      const tabGroups = {
        parts: { selector: '[aria-label="物料视图"] [role="tab"]', labels: ['物料台账', '器件选型', '数据治理'] },
        bom: { selector: '[data-plm-ebom-mode]', labels: ['结构树', '替代料', '固件清单', '成本与风险'] },
        ecn: { selector: '[data-plm-change-subtab] button', labels: ['变更申请', '变更执行', '影响与替料'] },
        cad: { selector: '[data-plm-vault-subtab] button', labels: ['图档库', '合并评审', '基线外发'] },
        quality: { selector: '[data-plm-quality-subtab] button', labels: ['质量整改', '需求追踪', '认证与二供', 'RMA试制', 'DFMEA'] },
        sap: { selector: '[data-plm-sap-subtab]', labels: ['抛转预检', '写回与退场'] },
      };
      const { selector, labels } = tabGroups[tabKey];
      await expectTabLabels(selector, labels);
      if (tabKey === 'ecn') {
        const firstChangeTab = container.querySelector<HTMLButtonElement>('[data-plm-change-subtab] button');
        expect(firstChangeTab?.getAttribute('data-plm-subtab')).toBe('ecr');
        expect(firstChangeTab?.getAttribute('aria-selected')).toBe('true');
        expect(firstChangeTab?.dataset.state).toBe('active');
      }
      if (tabKey === 'cad') {
        await expectTabLabels('[data-plm-panel="cad"] .plm-catalog .plm-seg-inline button', ['产品树', '图纸包']);
        expect(container.querySelectorAll('[data-plm-panel="cad"] [role="radiogroup"][aria-label="视图切换"] [role="radio"]')).toHaveLength(2);
        expect(container.querySelectorAll('[data-plm-vault-subtab] [role="tab"]')).toHaveLength(3);
      }
      // Every PLM view has AT MOST 1 main search input (excluding shared CategoryTreeSidebar's own tree filter)
      const mainSearchInputs = Array.from(container.querySelectorAll('input[type="search"]')).filter(
        (el) => !el.closest('[data-slot="category-tree-sidebar"]'),
      );
      expect(mainSearchInputs.length).toBeLessThanOrEqual(1);
    }

    // Open New ECN drawer from topbar on 变更执行 subtab (sole primary CTA)
    const ecnSideBtn = container.querySelector<HTMLButtonElement>(
      'nav#sideNav button[data-nav-id="plm:ecn"]',
    )!;
    await act(async () => {
      ecnSideBtn.click();
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-plm-subtab="ecn"]')!.click();
    });
    const newEcnBtn = container.querySelector<HTMLButtonElement>('#btnTopNewEcn')!;
    expect(newEcnBtn).toBeTruthy();
    expect(container.querySelectorAll('button.cs-btn--primary')).toHaveLength(1);

    // P1-2 regression: typing a search term on 变更 MUST NOT silently filter EBOM or 物料 after tab switch
    const changeSearch = container.querySelector<HTMLInputElement>('[data-plm-ecn-filter] input[type="search"]')!;
    expect(changeSearch).toBeTruthy();
    const nativeInputSetter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!;
    act(() => {
      nativeInputSetter.call(changeSearch, 'ECN-ONLY-FILTER-XYZ');
      changeSearch.dispatchEvent(new Event('input', { bubbles: true }));
    });
    // Switch to EBOM -> all 3 rows stay visible and tree toggle remains enabled
    const bomSideBtnAfterSearch = container.querySelector<HTMLButtonElement>(
      'nav#sideNav button[data-nav-id="plm:bom"]',
    )!;
    await act(async () => {
      bomSideBtnAfterSearch.click();
    });
    await waitFor(
      () => {
        expect(container.querySelectorAll('[data-plm-bom-row]')).toHaveLength(3);
        expect(container.querySelector('[data-slot="grid-tree-toggle"]')).toBeTruthy();
      },
      { timeout: 5000 },
    );
    // Switch to 物料 -> all 3 parts stay visible (not silently filtered to 0)
    await act(async () => {
      partsSideBtn.click();
    });
    await act(async () => {
      await Promise.resolve();
    });
    await waitFor(
      () => {
        expect(container.querySelector('[data-plm-parts-catalog="true"] [data-slot="collection-grid-list"]')).toBeTruthy();
        expect(container.querySelectorAll('[data-plm-parts-catalog="true"] [data-record-id]')).toHaveLength(3);
      },
      { timeout: 10000 },
    );

    // Switch back to 变更 and open New ECN drawer from topbar
    await act(async () => {
      ecnSideBtn.click();
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('#btnTopNewEcn')!.click();
    });
    expect(drawerPayloads.at(-1)?.swapKey).toBe('plm-new-ecn');

    // Internal PLM jump: click Quality issue row -> click linked ECR cross-link -> syncs to ECN & sidebar highlight
    await act(async () => {
      setHarnessPlmTab('quality');
    });
    await act(async () => {
      await Promise.resolve();
    });
    let qualityRow: HTMLElement | null = null;
    await vi.waitFor(
      () => {
        qualityRow = container.querySelector<HTMLElement>('[data-plm-quality-row="QI-2026-001"]');
        expect(qualityRow).toBeTruthy();
      },
      { timeout: 10000 },
    );
    await act(async () => {
      qualityRow!.click();
    });
    await act(async () => { await vi.dynamicImportSettled(); });
    const ecrJumpBtn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[data-test-drawer="true"] button'),
    ).find((b) => b.textContent?.includes('ECR-2026-001'));
    expect(ecrJumpBtn).toBeTruthy();
    await act(async () => {
      ecrJumpBtn!.click();
    });
    expect(tabChangeLog).toContain('ecn');
    expect(workspace.dataset.plmActiveTab).toBe('ecn');
    expect(
      container
        .querySelector<HTMLButtonElement>('nav#sideNav button[data-nav-id="plm:ecn"]')!
        .getAttribute('aria-current'),
    ).toBe('page');

    // Open the additional tab groups reachable from the six PLM views.
    const nestedTabGroups = [
      { page: 'ecn', open: '[data-plm-subtab="impact"]', tabs: '[data-plm-ecn-impact-mount] [role="tab"]', labels: ['影响穿透', '库存处置', '批量替料'] },
      { page: 'quality', open: '[data-plm-subtab="rma_pilot"]', tabs: '[data-plm-panel="quality"] [role="tab"]:not([data-plm-subtab])', labels: ['文档领号', '客诉回流', '试制良率'] },
      { page: 'quality', open: '[data-plm-subtab="dfmea_lab"]', tabs: '[data-plm-panel="quality"] [role="tab"]:not([data-plm-subtab])', labels: ['风险库', '试验指标'] },
      { page: 'quality', open: '[data-plm-subtab="quality"]', tabs: '[aria-label="批量导入类型"] [role="tab"]', labels: ['认证台账', '二供清单'], modal: '[data-plm-quality-bulk-import-btn]' },
      { page: 'sap', open: '[data-plm-sap-subtab="readiness"]', tabs: '[data-testid^="wave4-tab-"]', labels: ['写回双签', '飞书退场', '实机试点'] },
      { page: 'bom', open: '[data-plm-ebom-mode="substitutes"]', tabs: '[data-plm-panel="bom"] [role="tab"]:not([data-plm-ebom-mode])', labels: ['替代料清单', '防爆禁替锁', '审计留痕'] },
      { page: 'bom', open: '[data-plm-ebom-mode="firmware"]', tabs: '[data-plm-panel="bom"] [role="tab"]:not([data-plm-ebom-mode])', labels: ['固件归档', '配套矩阵'] },
    ];
    for (const { page, open, tabs, labels, modal } of nestedTabGroups) {
      const sideBtn = container.querySelector<HTMLButtonElement>(`button[data-nav-id="plm:${page}"]`);
      await act(async () => {
        if (sideBtn) sideBtn.click();
        else setHarnessPlmTab(page as PlmTabKey);
      });
      await act(async () => {
        container.querySelector<HTMLButtonElement>(open)!.click();
      });
      if (modal) {
        await act(async () => {
          container.querySelector<HTMLButtonElement>(modal)!.click();
        });
      }
      await expectTabLabels(tabs, labels);
    }
  });
});

describe('3. PlmBomTree view-mode, tree collapse & filter state', () => {
  it('filters EBOM by redline diff & CAD tool, collapses tree nodes, and switches to Material Master view', async () => {
    const { bomRes, summary } = makeBomResponse();
    const parts = bomRes.rows.map((r) => r.part!);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        const data = url.includes('plmPartsCatalogTree')
          ? {
              shortcuts: [
                { key: 'all', label: '全部', count: parts.length },
                { key: 'preferred_cbb', label: '优选/CBB', count: 1 },
                { key: 'unclassified', label: '待清洗/未归类', count: 0 },
              ],
              groups: [],
              treeCounts: { all: parts.length, preferred_cbb: 1, unclassified: 0 },
            }
          : url.includes('plmPartsUnifiedQuery')
            ? {
                rows: parts.map((p) => ({
                  sap_code: p.sap,
                  leaf: 'electronics_other',
                  name: p.name,
                  rev: p.rev,
                  product_type: p.productType ?? '9005',
                  product_group: p.productGroup ?? null,
                  category: p.category,
                  mpn: null,
                  spec: p.spec,
                  spec_normalized: null,
                  reuse_grade: p.reuse,
                  preferred_grade: null,
                  lifecycle: p.lifecycle,
                  has_bom: Boolean(p.hasBom),
                  data_source: p.dataSource ?? 'sap_live',
                  updated_at: p.updatedAt,
                  reuse_count: 1,
                  params: {},
                })),
                total: parts.length,
                page: 1,
                pageSize: 50,
                treeCounts: { all: parts.length, preferred_cbb: 1, unclassified: 0 },
                paramTemplates: [],
              }
            : { items: parts, total: parts.length, page: 1, pageSize: 50, totalPages: 1 };
        return new Response(
          JSON.stringify({ data }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }),
    );

    const onSelectPart = vi.fn();

    function BomHarness() {
      const [mode, setMode] = React.useState<'tree' | 'parts'>('tree');
      return (
        <PlmBomTree
          bomSummaries={[summary]}
          totalBomHeaders={1}
          bomSelection={{ productId: sample.model }}
          bomResponse={bomRes}
          viewMode={mode}
          searchQuery=""
          selectedSap={null}
          onChangeViewMode={setMode}
          onSelectBom={() => {}}
          onSelectPart={onSelectPart}
        />
      );
    }

    await act(async () => {
      root.render(<BomHarness />);
    });

    // Initially all 3 rows visible
    await waitFor(
      () => expect(container.querySelectorAll('[data-plm-bom-row]')).toHaveLength(3),
      { timeout: 5000 },
    );

    // Collapse root L0 node -> only L0 stays visible
    const toggleBtn = container.querySelector<HTMLButtonElement>('[data-slot="grid-tree-toggle"]')!;
    expect(toggleBtn).toBeTruthy();
    act(() => {
      toggleBtn.click();
    });
    await waitFor(
      () => expect(container.querySelectorAll('[data-plm-bom-row]')).toHaveLength(1),
      { timeout: 5000 },
    );

    // Re-expand root L0 node -> 3 rows back
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-slot="grid-tree-toggle"]')!.click();
    });
    await waitFor(
      () => expect(container.querySelectorAll('[data-plm-bom-row]')).toHaveLength(3),
      { timeout: 5000 },
    );

    // Redline quick filter in HierarchyTreeTable: changed rows and the unchanged root assembly
    const changedBtn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[data-slot="tree-quick-filter"]'),
    ).find((b) => b.textContent?.includes('红线变更'))!;
    expect(changedBtn).toBeTruthy();
    act(() => {
      changedBtn.click();
    });
    expect(changedBtn.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelectorAll('[data-plm-bom-row]')).toHaveLength(3);
    expect(container.querySelectorAll('[data-plm-diff="mod"], [data-plm-diff="add"], [data-plm-diff="del"]')).toHaveLength(2);
    // Toggle off redline quick filter before CAD tool test
    act(() => {
      changedBtn.click();
    });

    // CAD tool filter via solid-1px SingleFacet ("设计工具" -> "OrCAD")
    const cadTrigger = container.querySelector<HTMLButtonElement>('[data-plm-cad-filter="true"] button')!;
    expect(cadTrigger).toBeTruthy();
    await act(async () => {
      cadTrigger.click();
    });
    const cadenceOpt = Array.from(document.querySelectorAll<HTMLElement>('[role="option"], [cmdk-item], button')).find(
      (el) => el.textContent?.trim() === 'OrCAD',
    )!;
    expect(cadenceOpt).toBeTruthy();
    await act(async () => {
      cadenceOpt.click();
    });
    const filteredRows = Array.from(container.querySelectorAll<HTMLElement>('[data-plm-bom-row]')).sort(
      (a, b) =>
        Number(a.closest<HTMLElement>('[row-index]')?.getAttribute('row-index') ?? 0) -
        Number(b.closest<HTMLElement>('[row-index]')?.getAttribute('row-index') ?? 0),
    );
    expect(filteredRows.map((row) => row.dataset.plmBomRow)).toEqual([sample.monitorCode, '301-2730-001']);
    expect(filteredRows[0]!.dataset.plmBomMatch).toBe('false');
    expect(filteredRows[1]!.dataset.plmBomMatch).toBe('true');

    // Render Material Master view directly ('parts') via external prop (toggle pill removed)
    await act(async () => {
      root.render(
        <PlmBomTree
          bomSummaries={[summary]}
          totalBomHeaders={1}
          bomSelection={{ productId: sample.model }}
          bomResponse={bomRes}
          viewMode="parts"
          searchQuery=""
          selectedSap={null}
          onChangeViewMode={() => {}}
          onSelectBom={() => {}}
          onSelectPart={onSelectPart}
        />,
      );
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(container.querySelector('[data-plm-parts-catalog="true"]')).toBeTruthy();
    expect(container.querySelector('[data-slot="category-tree-sidebar"]')).toBeTruthy();
    await waitFor(
      () => {
        expect(container.querySelector('[data-plm-parts-catalog="true"] [data-slot="collection-grid-list"]')).toBeTruthy();
        expect(container.querySelectorAll('[data-plm-parts-catalog="true"] [data-record-id]')).toHaveLength(3);
      },
      { timeout: 10000 },
    );
  });
});

describe('4. PlmDetailContent 3D-present vs 3D-absent card & stale-part upload guard', () => {
  it('renders 3D-present card with STEP tag when matching vault file exists and opens 3D viewer on click', () => {
    const part = makePart();
    const active3d = makeVaultFile();
    const obsolete3d = makeVaultFile({
      fileId: 'vf-obs',
      fileName: 'OLD.step',
      lifecycle: '已作废',
    });
    const onOpen3dViewer = vi.fn();

    act(() => {
      root.render(
        <PlmPartDetailContent
          part={part}
          whereUsed={makeWhereUsed(part)}
          vaultFiles={[obsolete3d, active3d]}
          onToggleCadLock={() => {}}
          onOpen3dViewer={onOpen3dViewer}
        />,
      );
    });

    const card = container.querySelector<HTMLElement>('[data-plm-part-3d-card="has-model"]');
    expect(card).toBeTruthy();
    expect(card?.textContent).toContain('STEP');
    expect(card?.textContent).toContain(sample.housingStep);
    expect(card?.textContent).not.toContain('OLD.step');

    const openBtn = container.querySelector<HTMLButtonElement>(
      `button[data-plm-part-3d-open="${active3d.fileId}"]`,
    )!;
    act(() => {
      openBtn.click();
    });
    expect(onOpen3dViewer).toHaveBeenCalledTimes(1);
    expect(onOpen3dViewer).toHaveBeenCalledWith(active3d);
  });

  it('renders 3D-absent direct-upload card and blocks invalid or 0-byte files', () => {
    const part = makePart({ sap: sample.missingHousing, files: [] });
    const toasts: string[] = [];

    act(() => {
      root.render(
        <WithWorkbenchRole>
  <PlmPartDetailContent
            part={part}
            whereUsed={makeWhereUsed(part)}
            vaultFiles={[]}
            onToggleCadLock={() => {}}
            onOpen3dViewer={() => {}}
            onToast={(m) => toasts.push(m)}
          />
        </WithWorkbenchRole>,
      );
    });

    expect(container.querySelector('[data-plm-part-3d-card="empty"]')).toBeTruthy();
    const input = container.querySelector<HTMLInputElement>(
      `input[data-plm-part-3d-file-input="${part.sap}"]`,
    )!;

    // 1. Non-3D extension blocked
    const badFile = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    Object.defineProperty(input, 'files', { value: [badFile], configurable: true });
    act(() => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('仅支持 STEP');

    // 2. Empty 0-byte STEP file blocked
    const emptyStep = new File([], 'empty.step', { type: 'application/step' });
    Object.defineProperty(input, 'files', { value: [emptyStep], configurable: true });
    act(() => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('0 字节');
    expect(toasts).toHaveLength(2);
  });

  it('enforces stale-part upload guard when switching parts mid-upload', async () => {
    // Pure guard assertions
    expect(
      isDrawer3dUploadStillCurrent({
        mounted: true,
        currentSeq: 2,
        uploadSeq: 2,
        activeSap: 'PART-A',
        targetSap: 'PART-A',
      }),
    ).toBe(true);
    expect(
      isDrawer3dUploadStillCurrent({
        mounted: false,
        currentSeq: 2,
        uploadSeq: 2,
        activeSap: 'PART-A',
        targetSap: 'PART-A',
      }),
    ).toBe(false);
    expect(
      isDrawer3dUploadStillCurrent({
        mounted: true,
        currentSeq: 3,
        uploadSeq: 2,
        activeSap: 'PART-B',
        targetSap: 'PART-A',
      }),
    ).toBe(false);

    // Interactive async race: start upload on PART-A, switch to PART-B before fetch resolves
    let resolveUpload!: (res: Response) => void;
    const uploadPromise = new Promise<Response>((resolve) => {
      resolveUpload = resolve;
    });
    vi.stubGlobal('fetch', vi.fn(() => uploadPromise));

    const partA = makePart({ sap: 'PART-A', name: '零件 A', files: [] });
    const partB = makePart({ sap: 'PART-B', name: '零件 B', files: [] });
    const onOpen3dViewer = vi.fn();

    act(() => {
      root.render(
        <WithWorkbenchRole>
  <PlmPartDetailContent
            part={partA}
            whereUsed={makeWhereUsed(partA)}
            vaultFiles={[]}
            onToggleCadLock={() => {}}
            onOpen3dViewer={onOpen3dViewer}
          />
        </WithWorkbenchRole>,
      );
    });

    const input = container.querySelector<HTMLInputElement>(
      'input[data-plm-part-3d-file-input="PART-A"]',
    )!;
    const stepFile = new File(['ISO-10303-21;END-ISO-10303-21;'], 'part-a.step', {
      type: 'application/step',
    });
    Object.defineProperty(input, 'files', { value: [stepFile], configurable: true });
    act(() => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });

    // Switch drawer to PART-B while PART-A's upload is still in flight
    act(() => {
      root.render(
        <WithWorkbenchRole>
  <PlmPartDetailContent
            part={partB}
            whereUsed={makeWhereUsed(partB)}
            vaultFiles={[]}
            onToggleCadLock={() => {}}
            onOpen3dViewer={onOpen3dViewer}
          />
        </WithWorkbenchRole>,
      );
    });

    // Now resolve PART-A's upload
    await act(async () => {
      resolveUpload(
        new Response(
          JSON.stringify({
            data: { file: makeVaultFile({ sapCode: 'PART-A', fileName: 'part-a.step' }) },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
      await Promise.resolve();
    });

    // Stale upload from PART-A must NOT pop 3D viewer on PART-B
    expect(onOpen3dViewer).not.toHaveBeenCalled();
    expect(container.querySelector('[data-plm-part-detail="PART-B"]')).toBeTruthy();
  });
});

describe('5. FlowView L2/L3 toggle & >6 cell collapse/expand state', () => {
  it('filters the Stage-Gate matrix and opens the exact project and gate in the node drawer', async () => {
    const first: RdProject = {
      id: 'A', n: '甲项目', ln: '产线甲', st: '计划', hasWf: 1, source: 'meegle', fin: 0, tpl: 'PDP',
      lv: '', rt: 0, up: '', tst: 0, ws: null, rel: null, od: 0,
    };
    const second = { ...first, id: 'B', n: '乙项目', ln: '产线乙', st: '验证' };
    const stages = ['计划', '验证'];
    const snapshot = { projects: [first, second], workflows: {
      A: { stages, hidden_dummy: 0, nodes: [
        makeWorkflowNode('same', '甲计划', { st: '计划', t: 'PDCP', s: 'doing' }),
        makeWorkflowNode('next', '甲验证', { t: 'TR4', s: 'not_started' }),
      ] },
      B: { stages, hidden_dummy: 0, nodes: [
        makeWorkflowNode('plan', '乙计划', { st: '计划', t: 'PDCP', bd: 'biz', g: 1 }),
        makeWorkflowNode('same', '乙验证', { t: 'TR4', s: 'doing', dl: 2, dv: [{ n: '乙测试报告', r: 1, f: [] }] }),
      ] },
    } };
    function Harness() {
      const [drawer, setDrawer] = React.useState<{ project?: RdProject; node?: WorkflowNode }>({});
      return <>
        <FlowView snapshot={snapshot} currentProject={first} roleFilter="ALL" flowMode="l2" selectedPkgId={null}
          onSelectPkg={(pkg, map, focus, project) => setDrawer({ project,
            node: map[pkg.id]?.nodes.find(n => !focus || n.k === focus) })} />
        {drawer.node && <IpdFlowNodeDrawers open project={drawer.project} fallbackNode={drawer.node}
          selectedNodeKey={drawer.node.k} onClose={() => setDrawer({})} onDataChanged={() => {}} />}
      </>;
    }
    act(() => { root.render(<Harness />); });
    const matrix = container.querySelector('table[aria-label="阶段门矩阵"]')!;
    expect(matrix.querySelector('thead')?.textContent).toContain('PDCP');
    expect(matrix.querySelector('thead')?.textContent).toContain('TR4');
    expect(Array.from(matrix.querySelectorAll('[data-status]'), b => b.textContent))
      .toEqual(['评审中', '未开始', '已通过', '延期阻塞']);
    expect(container.querySelectorAll('[data-stage]')).toHaveLength(6);
    const stage = container.querySelector<HTMLButtonElement>('[data-stage="验证"]')!;
    expect(stage.textContent).toContain('验证 1');
    expect(stage.querySelector('[data-risk="延期"]')).toBeTruthy();
    fireEvent.click(stage);
    expect(matrix.textContent).not.toContain('甲项目');
    expect(matrix.textContent).toContain('乙项目');
    fireEvent.click(stage);
    const search = container.querySelector('[aria-label="搜索流程项目"]')!;
    fireEvent.change(search, { target: { value: '甲项目' } });
    expect(matrix.textContent).not.toContain('乙项目');
    fireEvent.change(search, { target: { value: '' } });
    await chooseOption(container.querySelector<HTMLElement>('[aria-label="按产研线筛选"]')!, '产线乙');
    expect(matrix.textContent).not.toContain('甲项目');
    fireEvent.click(matrix.querySelector('tbody td button')!);
    expect(container.textContent).toContain('乙测试报告');
    fireEvent.click(matrix.querySelector('[data-pkg="计划|gate|乙计划"]')!);
    expect(container.textContent).not.toContain('乙测试报告');
    expect(container.textContent).toContain('只读');
    fireEvent.click(matrix.querySelector('[data-pkg="验证|gate|乙验证"]')!);
    expect(container.textContent).toContain('乙测试报告');
  });

  it('collapses >6 review items to 6, expands/collapses on click, and toggles L2 vs L3 task list', () => {
    const workflow: WorkflowData = {
      stages: ['计划', '开发', '验证'],
      hidden_dummy: 0,
      nodes: [
        // 9 review gates in 验证 stage (>6 -> collapsible with 3 hidden)
        makeWorkflowNode('g1', '中试评审', { st: '验证', bd: 'gate', g: 1, s: 'doing' }),
        ...Array.from({ length: 8 }, (_, i) =>
          makeWorkflowNode(`g_r_${i}`, `例行核验 ${i + 1}`, {
            st: '验证',
            bd: 'gate',
            g: 1,
            s: 'finished',
          }),
        ),
        // Engineering L2 package with 2 L3 subtasks in 开发 stage
        makeWorkflowNode('eng_1', '原理图设计', {
          st: '开发',
          pk: '硬件开发包',
          bd: 'eng',
          g: 0,
          rl: '硬件工程师',
          s: 'finished',
        }),
        makeWorkflowNode('eng_2', 'PCB 布局评审', {
          st: '开发',
          pk: '硬件开发包',
          bd: 'eng',
          g: 0,
          rl: '硬件工程师',
          s: 'doing',
        }),
      ],
    };

    const selectedCalls: Array<{ pkgId: string; focusKey: string | null }> = [];

    function FlowHarness({ mode }: { mode: 'l2' | 'l3' }) {
      return (
        <FlowView
          workflow={workflow}
          flowMode={mode}
          roleFilter="ALL"
          selectedPkgId={null}
          onSelectPkg={(pkg, _byId, focusKey) =>
            selectedCalls.push({ pkgId: pkg.id, focusKey })
          }
        />
      );
    }

    // L2 mode: >6 collapsed to 6 + no L3 list
    act(() => {
      root.render(<FlowHarness mode="l2" />);
    });

    expect(container.querySelector('.ipd-matrix.is-l3')).toBeNull();
    expect(container.querySelector('.ipd-l3-list')).toBeNull();

    const gateCell = container.querySelector<HTMLElement>('[data-ipd-cell="gate:验证"]')!;
    expect(gateCell.querySelectorAll('button.ipd-gate-btn')).toHaveLength(6);

    const toggleBtn = gateCell.querySelector<HTMLButtonElement>(
      'button[data-ipd-cell-toggle="gate:验证"]',
    )!;
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');
    expect(toggleBtn.textContent).toContain('+ 展开其余 3 项');

    // Expand -> 9 items visible
    act(() => {
      toggleBtn.click();
    });
    expect(gateCell.querySelectorAll('button.ipd-gate-btn')).toHaveLength(9);
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');
    expect(toggleBtn.textContent).toContain('收起其余 3 项');

    // Collapse back -> 6 items visible
    act(() => {
      toggleBtn.click();
    });
    expect(gateCell.querySelectorAll('button.ipd-gate-btn')).toHaveLength(6);

    // Switch to L3 mode -> renders L3 task rows and clicking a row passes focusKey
    act(() => {
      root.render(<FlowHarness mode="l3" />);
    });
    expect(container.querySelector('.ipd-matrix.is-l3')).toBeTruthy();
    const l3Rows = container.querySelectorAll<HTMLElement>('.ipd-l3-row');
    expect(l3Rows).toHaveLength(2);

    const secondRow = container.querySelector<HTMLElement>('.ipd-l3-row[data-node-k="eng_2"]')!;
    act(() => {
      secondRow.click();
    });
    expect(selectedCalls.at(-1)?.focusKey).toBe('eng_2');
  });
});

describe('6. v2.2.62 Real-SAP Default EBOM, Clean Empty States & PR #17 P2 Polish', () => {
  it('auto-loads real sap_live defaultSapBom on PlmView init (zero UNIT-867 requests) and renders clean Chinese empty states', async () => {
    const requestedUrls: string[] = [];
    const realRoot = makePart({
      sap: sample.bomHead,
      name: sample.instrumentName,
      productType: sample.finishedGroup,
      hasBom: true,
    });
    const realChild = makePart({
      sap: sample.bomAssembly,
      name: '128通道麦克风阵列模组',
      productType: sample.structuralGroup,
    });
    const realRows: PlmBomEnrichedRow[] = [
      {
        lvl: 0,
        sap: realRoot.sap,
        parentSap: null,
        qty: 1,
        unit: 'EA',
        hasChildren: true,
        diff: 'same',
        part: realRoot,
      },
      {
        lvl: 1,
        sap: realChild.sap,
        parentSap: realRoot.sap,
        qty: 1,
        unit: 'EA',
        hasChildren: false,
        diff: 'same',
        part: realChild,
      },
    ];
    const realBomRes: PlmBomResponse = {
      bom: {
        id: sample.bomKey,
        bomKey: sample.bomKey,
        productName: sample.instrumentName,
        material: sample.bomHead,
        plant: '1000',
        feishuProjId: '',
        baseRev: 'A.1',
        draftRev: 'A.1',
        sapStatus: '已同步 SAP',
        rows: realRows,
        updatedAt: '2026-04-01T10:00:00Z',
      },
      rows: realRows,
      diffSummary: {
        productId: sample.bomKey,
        productName: sample.instrumentName,
        feishuProjId: '',
        baseRev: 'A.1',
        draftRev: 'A.1',
        sapStatus: '已同步 SAP',
        counts: { total: 2, same: 2, added: 0, modified: 0, removed: 0 },
        rows: realRows,
      },
      maxDepthReached: 1,
    };

    const demo3dFile = makeVaultFile({
      fileId: 'VLT-DEMO-3D-SAMPLE',
      docMasterId: 'DOC-DEMO-3D-SAMPLE',
      sapCode: 'DEMO-3D-SAMPLE',
      fileName: sample.exampleStep,
      uploadedBy: '演示样件',
      note: '[演示样件] 仅供体验浏览器 3D 剖切、爆炸、测距与批注，非公司真实生产图纸',
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedUrls.push(url);
      let payload: unknown = {};
      if (url.includes('plmOverview')) {
        payload = {
          defaultSapBom: {
            bomKey: sample.bomKey,
            material: sample.bomHead,
            materialName: sample.instrumentName,
            plant: '1000',
            productType: sample.finishedGroup,
          },
          bomSummaries: [
            {
              id: sample.bomKey,
              bomKey: sample.bomKey,
              material: sample.bomHead,
              plant: '1000',
              productType: sample.finishedGroup,
              productName: sample.instrumentName,
              baseRev: 'A.1',
              draftRev: 'A.1',
              feishuProjId: '',
              sapStatus: '已同步 SAP',
              rowCount: 2,
              changedCount: 0,
              openEcnCount: 0,
              dataSource: 'sap_live',
            },
          ],
          counters: { totalBomHeaders: 5757, totalParts: 20480 },
        };
      } else if (url.includes('plmBomCatalogTree')) {
        payload = {
          shortcuts: [
            { id: 'all', key: 'all', label: '全部正式 BOM', keywords: ['9001'], count: 2, hitCount: 2 },
            { id: 'finished', key: 'finished', label: '整机成品', keywords: ['9001'], count: 2, hitCount: 2 },
            { id: 'pcba_semi', key: 'pcba_semi', label: 'PCBA 与半成品', keywords: ['9003'], count: 0, hitCount: 0 },
            { id: 'shortcut:drafts', key: 'drafts', label: '研发草稿 BOM', keywords: ['drafts'], count: 0, hitCount: 0 },
          ],
          groups: [
            { id: '9001', label: '整机成品', keywords: ['9001'], count: 2, hitCount: 2, children: [] },
          ],
          items: [
            {
              bomKey: sample.nextKey,
              productId: sample.nextHead,
              productName: '用户手动选择整机 B',
              sapCode: sample.nextHead,
              productType: sample.finishedGroup,
              plant: '1000',
              baseRev: '01',
              lineCount: 12,
              dataSource: 'sap_live',
              isDraft: false,
              draftBomId: null,
              draftStatus: null,
            },
          ],
          total: 2,
          page: 1,
          pageSize: 20,
          treeCounts: { all: 2, finished: 2, pcba_semi: 0, drafts: 0, '9001': 2 },
        };
      } else if (url.includes('plmBomSearch')) {
        payload = { items: [], total: 5757, page: 1, pageSize: 20, totalPages: 288 };
      } else if (url.includes('plmBom')) {
        payload = realBomRes;
      } else if (url.includes('plmParts')) {
        payload = { items: [realRoot, realChild], total: 2, page: 1, pageSize: 100, totalPages: 1 };
      } else if (url.includes('plmEcns')) {
        payload = { items: [] };
      } else if (url.includes('plmEcrs')) {
        payload = { items: [] };
      } else if (url.includes('plmVaultFiles')) {
        payload = { items: [demo3dFile] };
      } else if (url.includes('plmReleasePkgs')) {
        payload = { items: [] };
      } else if (url.includes('plmQualityIssues')) {
        payload = { items: [], openCount: 0, criticalOpenCount: 0 };
      } else if (url.includes('plmRequirements')) {
        payload = { items: [], passCount: 0, failCount: 0, pendingCount: 0, passRate: 0 };
      } else if (url.includes('plmCerts')) {
        payload = { items: [], expiringSoonCount: 0, expiredCount: 0 };
      } else if (url.includes('plmSapSync')) {
        payload = { jobs: [], systemBoundaries: [] };
      } else if (url.includes('plmSyncHealth')) {
        payload = { sources: [], generatedAt: '2026-04-01T10:00:00Z' };
      }
      return new Response(JSON.stringify({ data: payload }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    function CleanPlmHarness() {
      const [tab, setTab] = React.useState<PlmTabKey>('bom');
      return (
        <div>
          <button data-test-switch="ecn" onClick={() => setTab('ecn')}>ecn</button>
          <button data-test-switch="cad" onClick={() => setTab('cad')}>cad</button>
          <button data-test-switch="quality" onClick={() => setTab('quality')}>quality</button>
          <PlmView initialTab={tab} drawerOpen={false} onOpenDrawer={() => {}} onTabChange={setTab} />
        </div>
      );
    }

    await act(async () => {
      root.render(
        <AccessControlProvider skipInitialFetch initialProfile={memberProfile}>
          <CleanPlmHarness />
        </AccessControlProvider>,
      );
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    // Must auto-request the real SAP BOM key and NEVER request legacy UNIT-867
    expect(requestedUrls.some((u) => u.includes('plmBom') && u.includes(sample.bomHead))).toBe(true);
    expect(requestedUrls.some((u) => u.includes(sample.model))).toBe(false);
    await waitFor(
      () => {
        expect(container.querySelector('[data-plm-bom-row="5011001001"]')).toBeTruthy();
        expect(container.querySelector('[data-plm-bom-row="5016002001"]')).toBeTruthy();
      },
      { timeout: 5000 },
    );
    expect(container.textContent).not.toContain(sample.dataRecorder);
    expect(container.textContent).not.toContain(sample.benchModel);

    // ECN tab defaults to 变更申请 (ECR) clean empty state, and 变更执行 (ECN) renders clean empty state
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[data-test-switch="ecn"]')!.click();
    });
    await act(async () => {
      await Promise.resolve();
    });
    await waitFor(() => expect(container.textContent).toContain('暂无设计变更申请'), { timeout: 5000 });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-plm-subtab="ecn"]')!.click();
    });
    await waitFor(() => expect(container.textContent).toContain('暂无工程变更单（ECN）'), { timeout: 5000 });

    // Vault tab displays the clearly labeled [演示样件] badge
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[data-test-switch="cad"]')!.click();
    });
    await act(async () => {
      await Promise.resolve();
    });
    await waitFor(() => expect(container.textContent).toContain('演示样件'), { timeout: 5000 });
    expect(container.textContent).toContain(sample.exampleStep);

    // Quality tab renders clean empty state
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[data-test-switch="quality"]')!.click();
    });
    await act(async () => {
      await Promise.resolve();
    });
    await waitFor(() => expect(container.textContent).toContain('暂无 DVT 质量缺陷记录'), { timeout: 5000 });
  });

  it('P2-1: evaluates explicit #hash before /rd-workbench/<seg> and normalizes sub-paths', () => {
    expect(
      readInitialRoute(undefined, { pathname: '/rd-workbench/flow', hash: '#waist' }),
    ).toEqual({
      nav: 'waist',
      projTab: 'list',
      flowMode: 'l2',
    });
    expect(
      readInitialRoute(undefined, { pathname: '/rd-workbench/projects', hash: '#plm/cad' }),
    ).toEqual({
      nav: 'plm',
      projTab: 'list',
      flowMode: 'l2',
      plmTab: 'cad',
    });
    expect(
      readInitialRoute(undefined, { pathname: '/rd-workbench/plm', hash: '#overview' }),
    ).toEqual({
      nav: 'overview',
      projTab: 'list',
      flowMode: 'l2',
    });
    expect(normalizeWorkbenchPathname('/rd-workbench/flow')).toBe('/rd-workbench');
    expect(normalizeWorkbenchPathname('/rd-workbench/plm/')).toBe('/rd-workbench');
    expect(normalizeWorkbenchPathname('/rd-workbench')).toBe('/rd-workbench');
  });

  it('P2-3: OverviewView rejects non-string html without caching and guards retry state updates on unmount', async () => {
    resetOverviewCacheForTest();
    let callCount = 0;
    let resolveRetry!: (res: Response) => void;
    const retryPromise = new Promise<Response>((resolve) => {
      resolveRetry = resolve;
    });

    const fetchMock = vi.fn(async () => {
      callCount++;
      if (callCount === 1) {
        return new Response(JSON.stringify({ data: { html: null, version: 'v2.3' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return retryPromise;
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      root.render(<OverviewView />);
    });
    await act(async () => {
      await Promise.resolve();
    });

    // Invalid response must NOT render iframe and must surface error + retry button
    expect(container.querySelector('iframe')).toBeNull();
    expect(container.textContent).toContain('系统蓝图加载失败');
    expect(container.textContent).toContain('系统蓝图返回内容无效');

    // Trigger retry, then unmount BEFORE retry resolves -> must not throw or leak state update
    const retryBtn = container.querySelector<HTMLButtonElement>('[role="alert"] button')!;
    await act(async () => {
      retryBtn.click();
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    act(() => {
      root.unmount();
    });

    await act(async () => {
      resolveRetry(
        new Response(
          JSON.stringify({
            data: { html: '<!doctype html><html><body>OK</body></html>', version: 'v2.3' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
      await Promise.resolve();
    });
    // Re-create root so afterEach unmount stays clean
    root = createRoot(container);
  });

  it('PR #21 P1-2: executes initial loadAll only once under async latency and never overwrites a mid-load user BOM selection', async () => {
    const counts = { overview: 0, bomDefault: 0, bomUser: 0, parts: 0 };
    let resolveOverview!: () => void;
    const overviewGate = new Promise<void>((resolve) => {
      resolveOverview = resolve;
    });

    const makeRealBom = (sap: string, name: string): PlmBomResponse => {
      const part = makePart({ sap, name, productType: sample.finishedGroup, hasBom: true });
      const rows: PlmBomEnrichedRow[] = [
        {
          lvl: 0,
          sap,
          parentSap: null,
          qty: 1,
          unit: 'EA',
          hasChildren: false,
          diff: 'same',
          part,
        },
      ];
      return {
        bom: {
          id: `${sap}::1000::1::01`,
          bomKey: `${sap}::1000::1::01`,
          productName: name,
          material: sap,
          plant: '1000',
          feishuProjId: '',
          baseRev: '01',
          draftRev: 'Active',
          sapStatus: 'SAP S/4HANA',
          rows,
          updatedAt: '2026-04-01T10:00:00Z',
        },
        rows,
        diffSummary: {
          productId: `${sap}::1000::1::01`,
          productName: name,
          feishuProjId: '',
          baseRev: '01',
          draftRev: 'Active',
          sapStatus: 'SAP S/4HANA',
          counts: { total: 1, same: 1, added: 0, modified: 0, removed: 0 },
          rows,
        },
        maxDepthReached: 0,
      };
    };

    // Part A: Delayed initial load MUST fetch plmOverview & plmBom exactly once
    const delayedFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      await new Promise((r) => setTimeout(r, 15));
      let payload: unknown = {};
      if (url.includes('plmOverview')) {
        counts.overview++;
        payload = {
          defaultSapBom: {
            bomKey: sample.firstKey,
            material: sample.firstHead,
            materialName: '默认整机 A',
            plant: '1000',
            productType: sample.finishedGroup,
          },
          bomSummaries: [],
          counters: { totalBomHeaders: 2, totalParts: 2 },
        };
      } else if (url.includes('plmParts')) {
        counts.parts++;
        payload = { items: [], total: 0, page: 1, pageSize: 100, totalPages: 1 };
      } else if (url.includes('plmBomCatalogTree')) {
        payload = {
          shortcuts: [
            { id: 'all', key: 'all', label: '全部正式 BOM', keywords: ['9001'], count: 2, hitCount: 2 },
            { id: 'finished', key: 'finished', label: '整机成品', keywords: ['9001'], count: 2, hitCount: 2 },
            { id: 'pcba_semi', key: 'pcba_semi', label: 'PCBA 与半成品', keywords: ['9003'], count: 0, hitCount: 0 },
            { id: 'shortcut:drafts', key: 'drafts', label: '研发草稿 BOM', keywords: ['drafts'], count: 0, hitCount: 0 },
          ],
          groups: [
            { id: '9001', label: '整机成品', keywords: ['9001'], count: 2, hitCount: 2, children: [] },
          ],
          items: [
            {
              bomKey: sample.nextKey,
              productId: sample.nextHead,
              productName: '用户手动选择整机 B',
              sapCode: sample.nextHead,
              productType: sample.finishedGroup,
              plant: '1000',
              baseRev: '01',
              lineCount: 12,
              dataSource: 'sap_live',
              isDraft: false,
              draftBomId: null,
              draftStatus: null,
            },
          ],
          total: 2,
          page: 1,
          pageSize: 20,
          treeCounts: { all: 2, finished: 2, pcba_semi: 0, drafts: 0, '9001': 2 },
        };
      } else if (url.includes('plmBomSearch')) {
        payload = { items: [], total: 2, page: 1, pageSize: 20, totalPages: 1 };
      } else if (url.includes('plmBom')) {
        counts.bomDefault++;
        payload = makeRealBom(sample.firstHead, '默认整机 A');
      } else if (url.includes('plmSapSync')) {
        payload = { jobs: [], systemBoundaries: [] };
      } else {
        payload = { items: [] };
      }
      return new Response(JSON.stringify({ data: payload }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', delayedFetch);

    await act(async () => {
      root.render(
        <AccessControlProvider skipInitialFetch initialProfile={memberProfile}>
          <PlmView initialTab="bom" drawerOpen={false} onOpenDrawer={() => {}} />
        </AccessControlProvider>,
      );
    });
    await act(async () => {
      await vi.waitFor(() => expect(counts.overview).toBe(1));
    });
    await act(async () => {
      await vi.waitFor(() => expect(counts.bomDefault).toBe(1));
    });

    expect(counts.overview).toBe(1);
    expect(counts.parts).toBe(0);
    expect(counts.bomDefault).toBe(1);
    expect(container.querySelector('[data-plm-bom-row="5011000001"]')).toBeTruthy();

    // Part B: User picks a different BOM while initial plmOverview is still in flight -> user choice MUST survive
    act(() => {
      root.unmount();
    });
    root = createRoot(container);

    const raceFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      let payload: unknown = {};
      if (url.includes('plmOverview')) {
        await overviewGate;
        payload = {
          defaultSapBom: {
            bomKey: sample.firstKey,
            material: sample.firstHead,
            materialName: '默认整机 A',
            plant: '1000',
            productType: sample.finishedGroup,
          },
          bomSummaries: [],
          counters: { totalBomHeaders: 2, totalParts: 2 },
        };
      } else if (url.includes('plmBomCatalogTree')) {
        payload = {
          shortcuts: [
            { id: 'all', key: 'all', label: '全部正式 BOM', keywords: ['9001'], count: 2, hitCount: 2 },
            { id: 'finished', key: 'finished', label: '整机成品', keywords: ['9001'], count: 2, hitCount: 2 },
            { id: 'pcba_semi', key: 'pcba_semi', label: 'PCBA 与半成品', keywords: ['9003'], count: 0, hitCount: 0 },
            { id: 'shortcut:drafts', key: 'drafts', label: '研发草稿 BOM', keywords: ['drafts'], count: 0, hitCount: 0 },
          ],
          groups: [
            { id: '9001', label: '整机成品', keywords: ['9001'], count: 2, hitCount: 2, children: [] },
          ],
          items: [
            {
              bomKey: sample.nextKey,
              productId: sample.nextHead,
              productName: '用户手动选择整机 B',
              sapCode: sample.nextHead,
              productType: sample.finishedGroup,
              plant: '1000',
              baseRev: '01',
              lineCount: 12,
              dataSource: 'sap_live',
              isDraft: false,
              draftBomId: null,
              draftStatus: null,
            },
          ],
          total: 2,
          page: 1,
          pageSize: 20,
          treeCounts: { all: 2, finished: 2, pcba_semi: 0, drafts: 0, '9001': 2 },
        };
      } else if (url.includes('plmBomSearch')) {
        payload = {
          items: [
            {
              id: sample.nextKey,
              bomKey: sample.nextKey,
              material: sample.nextHead,
              name: '用户手动选择整机 B',
              plant: '1000',
              productType: sample.finishedGroup,
              itemCount: 12,
              dataSource: 'sap_live',
            },
          ],
          total: 2,
          page: 1,
          pageSize: 20,
          totalPages: 1,
        };
      } else if (url.includes('plmBom')) {
        if (url.includes(sample.nextHead)) {
          counts.bomUser++;
          payload = makeRealBom(sample.nextHead, '用户手动选择整机 B');
        } else {
          counts.bomDefault++;
          payload = makeRealBom(sample.firstHead, '默认整机 A');
        }
      } else if (url.includes('plmSapSync')) {
        payload = { jobs: [], systemBoundaries: [] };
      } else {
        payload = { items: [] };
      }
      return new Response(JSON.stringify({ data: payload }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', raceFetch);
    Object.defineProperty(window, 'innerWidth', { value: 1440, writable: true, configurable: true });

    await act(async () => {
      root.render(
        <AccessControlProvider skipInitialFetch initialProfile={memberProfile}>
          <PlmView initialTab="bom" drawerOpen={false} onOpenDrawer={() => {}} />
        </AccessControlProvider>,
      );
    });

    // Pick 5011000099 from left PlmBomCatalogPane BEFORE overviewGate resolves
    await act(async () => {
      await vi.waitFor(() => {
        expect(container.querySelector('[data-plm-bom-item="5011000099"]')).toBeTruthy();
      });
    });
    const userOpt = container.querySelector<HTMLButtonElement>('[data-plm-bom-item="5011000099"]')!;
    expect(userOpt.textContent).toContain(sample.nextHead);
    await act(async () => {
      userOpt.click();
    });
    await act(async () => {
      await Promise.resolve();
    });

    // Now resolve the delayed initial overview -> MUST NOT overwrite user's 5011000099 selection!
    await act(async () => {
      resolveOverview();
      await new Promise((r) => setTimeout(r, 30));
    });

    expect(counts.bomUser).toBe(1);
    expect(container.querySelector('[data-plm-bom-row="5011000099"]')).toBeTruthy();
    expect(container.querySelector('[data-plm-bom-row="5011000001"]')).toBeNull();
  });

  it('PR #21 P2-5: QualityIssuesTab and RtmTab distinguish truly empty lists from zero-match filter results', () => {
    // Truly empty QualityIssuesTab -> creation CTA
    act(() => {
      root.render(
        <QualityIssuesTab
          loading={false}
          totalCount={0}
          filteredIssues={[]}
          openCount={0}
          criticalOpenCount={0}
          sevFilter="ALL"
          statusFilter="ALL"
          onSevFilterChange={() => {}}
          onStatusFilterChange={() => {}}
          onOpenNewQuality={() => {}}
          onOpenQualityDetail={() => {}}
        />,
      );
    });
    expect(container.textContent).toContain('暂无 DVT 质量缺陷记录，点击右上角');

    // Filtered-out QualityIssuesTab -> filtered empty state (not creation CTA)
    act(() => {
      root.render(
        <QualityIssuesTab
          loading={false}
          totalCount={3}
          filteredIssues={[]}
          openCount={2}
          criticalOpenCount={1}
          sevFilter="S0致命"
          statusFilter="ALL"
          onSevFilterChange={() => {}}
          onStatusFilterChange={() => {}}
          onOpenNewQuality={() => {}}
          onOpenQualityDetail={() => {}}
        />,
      );
    });
    expect(container.textContent).toContain('当前筛选条件下暂无匹配的质量缺陷记录');
    expect(container.textContent).not.toContain('点击右上角');

    // Truly empty RtmTab -> creation CTA
    act(() => {
      root.render(
        <RtmTab
          loading={false}
          totalCount={0}
          filteredRtm={[]}
          rtmStats={{ passCount: 0, failCount: 0, pendingCount: 0, passRate: 0 }}
          busyKey={null}
          onOpenCreateRtm={() => {}}
          onOpenEditRtm={() => {}}
          onQuickResultChange={() => {}}
        />,
      );
    });
    expect(container.textContent).toContain('暂无需求追踪记录，点击右上角');

    // Filtered-out RtmTab -> filtered empty state
    act(() => {
      root.render(
        <RtmTab
          loading={false}
          totalCount={4}
          filteredRtm={[]}
          rtmStats={{ passCount: 3, failCount: 0, pendingCount: 1, passRate: 75 }}
          busyKey={null}
          onOpenCreateRtm={() => {}}
          onOpenEditRtm={() => {}}
          onQuickResultChange={() => {}}
        />,
      );
    });
    expect(container.textContent).toContain('当前筛选条件下暂无匹配的需求追踪条目');
    expect(container.textContent).not.toContain('点击右上角');
  });
});

describe('7. v2.2.63 CbbShelfView & InsightsView interactive behavior', () => {
  it('renders CbbShelfView with unified CBB-SAP metadata, filters cleanly, and jumps to PLM EBOM from detail drawer', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          data: {
            items: [
              {
                id: sample.boardKey,
                sapCode: sample.board,
                name: 'PCBA-核心板-GF-RK3588-CM',
                productType: sample.boardGroup,
                category: 'pcba_semi_HAWA_ROH',
                categoryLabel: '核心 PCBA / 半成品 (HAWA/ROH)',
                dataSource: 'SAP×规划双源',
                inPlanningCatalog: true,
                planningCbbId: sample.boardCbb,
                planningStatus: '现有',
                linkedPlatforms: ['V-IMAGING-RK3588'],
                distinctFinishedCount: 91,
                distinctBomCount: 14,
                preferredStatus: '核心平台件',
                sampleParents: [
                  { sapCode: sample.product, name: sample.productLabel, plant: '1000' },
                ],
              },
              {
                id: sample.componentKey,
                sapCode: sample.component,
                name: '1/2英寸振膜上环-V1.2',
                productType: sample.structuralGroup,
                category: 'struct_HALB',
                categoryLabel: '核心结构/声学件 (HALB)',
                dataSource: 'SAP BOM 示例穿透',
                distinctFinishedCount: 218,
                distinctBomCount: 58,
                preferredStatus: '核心平台件',
                sampleParents: [
                  { sapCode: sample.kit, name: sample.kitLabel, plant: '1000' },
                ],
              },
            ],
            summary: {
              totalModules: 2,
              crossProductReusedCount: 2,
              structHalbCount: 1,
              pcbaSemiCount: 1,
              planningCbbCount: 1,
              topPlatforms: [
                { sapCode: sample.component, name: '1/2英寸振膜上环-V1.2', distinctFinishedCount: 218 },
              ],
            },
            cachedAt: sample.updated,
            fromCache: false,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const jumped: string[] = [];
    function CbbHarness() {
      const [drawer, setDrawer] = React.useState<PlmDrawerPayload | null>(null);
      return (
        <div>
          <CbbShelfView
            onOpenDrawer={setDrawer}
            onJumpToBom={(sap) => jumped.push(sap)}
          />
          {drawer && <aside data-test-drawer="true">{drawer.body}</aside>}
        </div>
      );
    }

    await act(async () => {
      root.render(<CbbHarness />);
    });
    await act(async () => {
      await Promise.resolve();
    });

    const cbbRowIds = () =>
      new Set(
        Array.from(
          container.querySelectorAll<HTMLElement>('[data-cbb-table="true"] [role="row"][row-id]'),
        ).map((el) => el.getAttribute('row-id')),
      );
    expect(cbbRowIds().size).toBe(2);
    expect(container.querySelectorAll('input[type="search"]')).toHaveLength(1);
    expect(container.textContent).toContain(sample.boardCbb);

    // Filter to Planning Center CBB via standard WorkbenchFacetedFilter ("CBB 分类") -> keeps unified CBB-SAP-5013000238
    const cbbFilterBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
      (btn) => btn.textContent?.includes('CBB 分类'),
    )!;
    expect(cbbFilterBtn).toBeTruthy();
    await act(async () => {
      cbbFilterBtn.click();
    });
    const planningOpt = Array.from(document.querySelectorAll<HTMLElement>('[role="option"], [cmdk-item], button')).find(
      (el) => el.textContent?.includes('规划中心 CBB'),
    )!;
    expect(planningOpt).toBeTruthy();
    await act(async () => {
      planningOpt.click();
    });
    expect(cbbRowIds().size).toBe(1);

    // Click row -> opens drawer -> click 1-click jump to EBOM
    act(() => {
      container.querySelector<HTMLElement>(`[data-cbb-table="true"] [role="row"][row-id="${sample.boardKey}"]`)!.click();
    });
    const jumpBtn = container.querySelector<HTMLButtonElement>('button[data-cbb-jump-ebom="5011000010"]')!;
    expect(jumpBtn).toBeTruthy();
    act(() => {
      jumpBtn.click();
    });
    expect(jumped).toEqual([sample.product]);
  });

  it('renders InsightsView, assigns owner & updates status cleanly via Remediation Drawer', async () => {
    let issueState = {
      id: 1,
      issueCode: 'INS-BOM-001',
      title: '产研脱节：IA1604（甲烷检测仪）在售但 SAP 缺料号',
      category: 'sap_bom_gap',
      severity: 'P1',
      sourceSystem: 'SAP×营销×规划',
      productLine: sample.family,
      modelCode: 'IA1604',
      sapCode: '',
      description: '营销在售但 SAP 查无正式 FERT 料号',
      suggestedAction: '补建 SAP 料号与制造 BOM',
      assigneeName: '研发负责人',
      status: 'open',
      resolutionNote: '',
      dueDate: '2026-12-25',
      updatedBy: '三源对账审计',
      createdAt: sample.updated,
      updatedAt: sample.updated,
    };

    const updatePayloads: any[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('insightRecsList')) {
        return Response.json({ data: {
          rows: [], total: 0,
          countsByType: { new_charter: 0, product_upgrade: 0, tech_preresearch: 0, tender_compliance: 0 },
          countsByStatus: { open: 0, adopted: 0, snoozed: 0, dismissed: 0 },
        } });
      }
      if (url.includes('insightsUpdate')) {
        const body = JSON.parse(String(init?.body ?? '{}'));
        updatePayloads.push(body);
        issueState = {
          ...issueState,
          assigneeName: body.assigneeName ?? issueState.assigneeName,
          status: body.status ?? issueState.status,
          resolutionNote: body.resolutionNote ?? issueState.resolutionNote,
        };
        return new Response(JSON.stringify({ data: { ok: true, issue: issueState } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          data: {
            items: [issueState],
            summary: {
              total: 1,
              openTotal: issueState.status === 'closed' ? 0 : 1,
              openP0: 0,
              openP1: issueState.status === 'closed' ? 0 : 1,
              openP0P1: issueState.status === 'closed' ? 0 : 1,
              inProgress: issueState.status === 'in_progress' ? 1 : 0,
              verifying: 0,
              closed: issueState.status === 'closed' ? 1 : 0,
              ignored: 0,
              byCategory: { sap_bom_gap: 1 },
            },
            liveAlerts: [],
            generatedAt: sample.updated,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const summaries: number[] = [];
    function InsightsHarness({ catalog = false }: { catalog?: boolean }) {
      const [drawer, setDrawer] = React.useState<PlmDrawerPayload | null>(null);
      return (
        <div>
          {catalog ? <ProductsDirectoryView onOpenProduct={vi.fn()} initialViewMode="issues"
            apiClient={{ request: async () => ({ data: { items: [], productLines: [], unlinkedProjects: [] } }) } as any}
            reconciliation={{ onOpenDrawer: setDrawer, onSummaryChange: s => summaries.push(s.openP0P1) }} />
            : <InsightsView onOpenDrawer={setDrawer} />}
          {drawer && <aside data-test-drawer="true">{drawer.body}</aside>}
        </div>
      );
    }

    await act(async () => {
      root.render(<WithWorkbenchRole><InsightsHarness /></WithWorkbenchRole>);
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(container.querySelector('.ops-topbar-title')?.textContent).toBe('机会洞察');
    await expectTabLabels('[aria-label="洞察子视图"] [role="tab"]', ['行动建议', '创意需求']);
    expect(container.querySelector('[data-insight-recs-toolbar="true"]')).toBeTruthy();
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-insights-subtab="ideas"]')!.click();
    });
    expect(container.querySelector('[data-insights-reconcile-mount]')).toBeNull();
    await act(async () => {
      root.render(<WithWorkbenchRole><InsightsHarness catalog /></WithWorkbenchRole>);
    });
    expect(container.querySelectorAll('[data-product-reconciliation] .sw-stat-card')).toHaveLength(5);
    expect(container.querySelector('[data-insights-panel] .sw-cv-toolbar')).toBeTruthy();
    expect(container.querySelector('[data-insights-panel] .sw-cv-grid')).toBeTruthy();
    const insightRowIds = new Set(
      Array.from(
        container.querySelectorAll<HTMLElement>('[data-insights-table="true"] [role="row"][row-id]'),
      ).map((el) => el.getAttribute('row-id')),
    );
    expect(insightRowIds.size).toBe(1);
    expect(container.querySelectorAll('input[type="search"]')).toHaveLength(1);
    expect(summaries.at(-1)).toBe(1);

    // Click row to open Remediation Drawer
    act(() => {
      container.querySelector<HTMLElement>('[data-insights-table="true"] [role="row"][row-id="INS-BOM-001"]')!.click();
    });
    const form = container.querySelector<HTMLFormElement>(
      'form[data-insight-remediation-form="INS-BOM-001"]',
    )!;
    expect(form).toBeTruthy();

    // Assign new owner & move status to in_progress
    const assigneeInput = form.querySelector<HTMLInputElement>('#insightAssigneeInput')!;
    const statusSelect = form.querySelector<HTMLButtonElement>('#insightStatusSelect')!;
    const nativeInputSetter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!;

    act(() => {
      nativeInputSetter.call(assigneeInput, sample.lead);
      assigneeInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await chooseOption(statusSelect, 'in_progress');

    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(updatePayloads).toHaveLength(1);
    expect(updatePayloads[0]).toMatchObject({
      issueCode: 'INS-BOM-001',
      assigneeName: sample.lead,
      status: 'in_progress',
    });
    expect(container.textContent).toContain(sample.lead);
    expect(container.textContent).toContain('整改中');
  });

  it('Wave 3 wiring: renders 研发项目 first in IPD Sidebar group, parses query-param deep links, opens Cmd+K palette, and switches PLM substitutes/firmware & Insights/Issues panels', async () => {
    // The standalone workbox hash remains compatible outside the IPD menu.
    const pickedNavs: NavKey[] = [];
    act(() => {
      root.render(
        <Sidebar
          activeNav="projects"
          collapsed={false}
          onSelectNav={(n) => pickedNavs.push(n)}
          onBrandHome={() => {}}
          onToggleSide={() => {}}
        />,
      );
    });
    expect(container.querySelector('[data-nav-group="planning"], [data-nav="workbox"]')).toBeNull();
    const projectsBtn = container.querySelector<HTMLButtonElement>('button[data-nav="projects"]');
    expect(projectsBtn).toBeTruthy();
    expect(projectsBtn?.textContent).toContain('项目');
    const devGroupLabel = container.querySelector('[data-nav-group="dev"]');
    const devButtons = devGroupLabel?.nextElementSibling?.querySelectorAll('button');
    expect(devButtons?.[0]?.getAttribute('data-nav')).toBe('rd-dashboard');
    expect(devButtons?.[1]).toBe(projectsBtn);
    act(() => {
      projectsBtn!.click();
    });
    expect(pickedNavs).toEqual(['projects']);

    // 2. Deep-link query parameter parsing in readInitialRoute
    const rWorkbox = readInitialRoute(undefined, { pathname: '/rd-workbench', hash: '#workbox' });
    expect(rWorkbox.nav).toBe('workbox');
    const rEscalation = readInitialRoute(undefined, {
      pathname: '/rd-workbench',
      hash: '#insights?tab=escalation',
    });
    expect(rEscalation.nav).toBe('insights');
    expect(rEscalation.queryParams?.tab).toBe('escalation');
    const rProj = readInitialRoute(undefined, {
      pathname: '/rd-workbench',
      hash: '#projects?projectId=7000538562&commentId=9',
    });
    expect(rProj.nav).toBe('projects');
    expect(rProj.queryParams?.projectId).toBe(sample.project);
    const rPlmSub = readInitialRoute(undefined, {
      pathname: '/rd-workbench',
      hash: '#plm/bom?subTab=substitutes&productId=5011001234',
    });
    expect(rPlmSub.nav).toBe('plm');
    expect(rPlmSub.plmTab).toBe('bom');
    expect(rPlmSub.plmSubTab).toBe('substitutes');
    expect(rPlmSub.plmProductId).toBe(sample.referenceProduct);

    // 3. Global Cmd+K: DomainPage trigger capsule AND Meta+K open CommandPaletteModal
    function CmdKHarness() {
      const [open, setOpen] = React.useState(false);
      return (
        <div>
          <DomainPage
            nav="workbox"
            scrolled={false}
            onToggleMobileNav={() => {}}
            richProjects={[]}
            currentProject={undefined}
            currentWorkflow={undefined}
            roleFilter="ALL"
            flowMode="l2"
            refreshingProject={false}
            onChangeProject={() => {}}
            onRefreshProject={() => {}}
            onChangeRoleFilter={() => {}}
            onChangeFlowMode={() => {}}
            hasWaistSel={false}
            onClearWaist={() => {}}
            planning={null}
            ptLine="L2"
            ptFamily="ALL"
            ptQuery=""
            onChangePtLine={() => {}}
            onChangePtFamily={() => {}}
            onChangePtQuery={() => {}}
            ttStatus="ALL"
            onChangeTtStatus={() => {}}
            onOpenCommandPalette={() => setOpen(true)}
          />
          <CommandPaletteModal
            open={open}
            onOpenChange={setOpen}
            enableGlobalShortcut
            onSearch={async (q) => ({
              query: q,
              limitPerGroup: 8,
              totalCount: 1,
              groups: {
                actions: [
                  { id: 'action:nav:workbox', group: 'actions', title: '前往 · 个人工作台', navKey: 'workbox' },
                ],
                projects: [],
                tasks: [],
                issues: [],
                parts: [],
              },
            })}
          />
        </div>
      );
    }

    await act(async () => {
      root.render(<CmdKHarness />);
    });
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    const cmdkTrigger = container.querySelector<HTMLButtonElement>('[data-cmdk-trigger="true"]');
    expect(cmdkTrigger).toBeTruthy();
    await act(async () => {
      cmdkTrigger!.click();
      await Promise.resolve();
    });
    expect(container.querySelector('[role="dialog"]')).toBeTruthy();

    // 4. PLM BomTree switches cleanly to 替代料管理 and 固件清单
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('bomSubstitutesList')) {
        return new Response(
          JSON.stringify({
            data: {
              items: [],
              row_summaries: [],
              parent_ex_protected: false,
              total: 0,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('exGuardLocksList') || url.includes('bomSubstituteAuditsList')) {
        return new Response(
          JSON.stringify({ data: { items: [], total: 0 } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('firmwareList')) {
        return new Response(
          JSON.stringify({
            data: {
              rows: [],
              total: 0,
              page: 1,
              pageSize: 50,
              targetMcus: [],
              countsByState: { draft: 0, testing: 0, released: 0, obsolete: 0 },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('hwFwCompatList')) {
        return new Response(
          JSON.stringify({ data: { items: [], total: 0 } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('unifiedDefectsList')) {
        return new Response(
          JSON.stringify({
            data: {
              items: [],
              total: 0,
              countsByOrigin: { ipd: 0, plm_dvt: 0 },
              countsByStatus: { open: 0, analyzing: 0, fixing: 0, verifying: 0, closed: 0 },
              bridgedCount: 0,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('feishuApprovalCardsList')) {
        return new Response(
          JSON.stringify({
            data: {
              items: [],
              total: 0,
              countsByStatus: { pending: 0, approved: 0, rejected: 0, expired: 0, cancelled: 0 },
              countsByDelivery: { dry_run: 0, allowlist_sent: 0, live_sent: 0 },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ data: { items: [], total: 0 } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      root.render(
        <PlmBomTree
          bomSummaries={[]}
          bomSelection={{ productId: sample.referenceProduct }}
          bomResponse={null}
          viewMode="tree"
          searchQuery=""
          selectedSap={null}
          onChangeViewMode={() => {}}
          onSelectBom={() => {}}
          onSelectPart={() => {}}
        />,
      );
    });

    const subTabBtn = container.querySelector<HTMLButtonElement>('[data-plm-ebom-mode="substitutes"]');
    const fwTabBtn = container.querySelector<HTMLButtonElement>('[data-plm-ebom-mode="firmware"]');
    expect(subTabBtn).toBeTruthy();
    expect(fwTabBtn).toBeTruthy();

    await act(async () => {
      subTabBtn!.click();
      await Promise.resolve();
    });
    expect(container.querySelector('[data-plm-bom-substitute-mount="true"]')).toBeTruthy();
    expect(container.textContent).toContain('替代料');

    await act(async () => {
      fwTabBtn!.click();
      await Promise.resolve();
    });
    expect(container.querySelector('[data-plm-firmware-bom-mount="true"]')).toBeTruthy();
    expect(container.textContent).toContain('固件');

    // 5. UnifiedIssuesView renders strict 3-in-1 segmented tabs: 全部 / 软研缺陷 / 研发问题 / 客户投诉
    await act(async () => {
      root.render(
        <UnifiedIssuesView
          initialData={{
            total: 0,
            openCount: 0,
            criticalOpenCount: 0,
            countsBySource: { hardware_dvt: 0, software_bug: 0, customer_complaint: 0, risk: 0 },
            countsBySeverity: { S0: 0, S1: 0, S2: 0, S3: 0 },
            items: [],
          }}
        />,
      );
    });
    await expectTabLabels('[data-slot="saved-views-bar"] .sw-rc-view-strip button', ['全部', '软研缺陷', '研发问题', '客户投诉', '看板'], 'span[title]');
  });
});

describe('Vault Server-Side Pagination UI (4,920 synthetic drawings)', () => {
  function makeVaultFile(idx: number, overrides: Partial<PlmVaultFile> = {}): PlmVaultFile {
    const padded = String(idx).padStart(4, '0');
    return {
      id: idx,
      fileId: `VLT-${padded}`,
      sapCode: `FERT-${padded}`,
      fileName: `受控图纸_${padded}.pdf`,
      fileCategory: 'pdf_2d',
      cadTool: 'AutoCAD',
      version: 'A.1',
      docMasterId: `DOC-${padded}`,
      majorRev: 'A',
      minorIter: 1,
      isLatest: true,
      supersededByFileId: null,
      ecnNo: null,
      mimeType: 'application/pdf',
      sizeBytes: 4096,
      sha256: `sha256-${padded}`,
      lifecycle: '已发布',
      uploadedBy: '结构工程师',
      uploadedByUserId: 'u_struct',
      uploadedAt: '2026-12-01T00:00:00Z',
      note: '',
      ...overrides,
    };
  }

  it('displays synthetic 4,920 total in tab badge and header, paginates pages, resets page on filter/search, and drops stale out-of-order responses', async () => {
    vi.useFakeTimers();
    try {
      const page1Items = Array.from({ length: 50 }, (_, i) => makeVaultFile(i + 1));
      const page2Items = [makeVaultFile(51), makeVaultFile(52)];
      const pdfFilteredItems = [makeVaultFile(901, { fileName: '过滤图纸_PDF.pdf' })];
      const staleSearchItems = [makeVaultFile(801, { fileName: '过时结果_STALE.pdf' })];
      const freshSearchItems = [makeVaultFile(802, { fileName: '最新结果_FRESH.pdf' })];

      const requestedUrls: string[] = [];
      let resolveStaleSearch: ((res: Response) => void) | null = null;

      const fetchMock = vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        requestedUrls.push(url);

        if (url.includes('q=STALE')) {
          return new Promise<Response>((resolve) => {
            resolveStaleSearch = resolve;
          });
        }
        if (url.includes('q=FRESH')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                data: {
                  items: freshSearchItems,
                  files: freshSearchItems,
                  total: 1,
                  totalAll: sample.fileCount,
                  page: 1,
                  pageSize: 50,
                  totalPages: 1,
                },
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            ),
          );
        }
        if (url.includes('fileCategory=pdf_2d')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                data: {
                  items: pdfFilteredItems,
                  files: pdfFilteredItems,
                  total: 12,
                  totalAll: sample.fileCount,
                  page: 1,
                  pageSize: 50,
                  totalPages: 1,
                },
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            ),
          );
        }
        if (url.includes('page=2')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                data: {
                  items: page2Items,
                  files: page2Items,
                  total: sample.fileCount,
                  totalAll: sample.fileCount,
                  page: 2,
                  pageSize: 50,
                  totalPages: sample.pageCount,
                },
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            ),
          );
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: {
                items: page1Items,
                files: page1Items,
                total: sample.fileCount,
                totalAll: sample.fileCount,
                page: 1,
                pageSize: 50,
                totalPages: sample.pageCount,
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      });
      vi.stubGlobal('fetch', fetchMock);

      function VaultPaginationHarness() {
        const [searchQuery, setSearchQuery] = React.useState('');
        const [vaultTotal, setVaultTotal] = React.useState(sample.fileCount);
        return (
          <PlmCadVault
            parts={[]}
            vaultFiles={page1Items}
            vaultTotal={vaultTotal}
            onVaultTotalChange={setVaultTotal}
            releasePkgs={[]}
            subTab="vault"
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            busyFileKey={null}
            onChangeSubTab={() => {}}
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
        );
      }

      await act(async () => {
        root.render(<VaultPaginationHarness />);
      });

      const getPagerButtons = () => {
        const nav = container.querySelector('nav[aria-label="受控电子仓分页"]');
        const buttons = nav ? Array.from(nav.querySelectorAll<HTMLButtonElement>('button')) : [];
        return {
          nav,
          prev: buttons.find((b) => b.textContent?.trim() === '上一页'),
          next: buttons.find((b) => b.textContent?.trim() === '下一页'),
          current: nav?.querySelector('[aria-current="page"]')?.textContent?.trim(),
        };
      };

      // 1. Synthetic count in tab badge, CollectionView count, and standard pagination bar
      expect(container.querySelector('[data-plm-vault-tab-count]')?.textContent).toBe(sample.countText);
      expect(container.querySelector('.sw-cv-count')?.textContent).toContain(String(sample.fileCount));
      expect(getPagerButtons().current).toBe('1');
      expect(getPagerButtons().prev!.disabled).toBe(true);
      expect(getPagerButtons().next!.disabled).toBe(false);

      // 2. Click "下一页" -> requests page=2&pageSize=50 and renders page 2
      await act(async () => {
        getPagerButtons().next!.click();
      });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(requestedUrls.some((u) => u.includes('plmVaultFiles') && u.includes('page=2') && u.includes('pageSize=50'))).toBe(true);
      expect(getPagerButtons().current).toBe('2');
      expect(container.textContent).toContain('受控图纸_0051.pdf');

      // 3. Changing category filter via CollectionView pinned filter ("文件类别") resets to page=1 and updates filtered count while preserving tab badge
      const catTrigger = container.querySelector<HTMLButtonElement>('[data-filter="fileCategory"]')!;
      expect(catTrigger).toBeTruthy();
      await act(async () => {
        catTrigger.click();
      });
      const pdfOption = Array.from(document.querySelectorAll<HTMLElement>('[role="option"], [cmdk-item], button')).find(
        (el) => el.textContent?.includes('工程图 PDF'),
      )!;
      expect(pdfOption).toBeTruthy();
      await act(async () => {
        pdfOption.click();
      });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(
        requestedUrls.some(
          (u) => u.includes('fileCategory=pdf_2d') && u.includes('page=1') && u.includes('pageSize=50'),
        ),
      ).toBe(true);
      expect(container.querySelector('.sw-cv-count')?.textContent).toContain('12');
      expect(container.querySelector('[data-plm-vault-tab-count]')?.textContent).toBe(sample.countText);
      expect(container.textContent).toContain('过滤图纸_PDF.pdf');

      // 4. Debounced search + requestSeqRef out-of-order response guard
      const searchInput = container.querySelector<HTMLInputElement>('input[type="search"][aria-label="搜索受控电子仓"]')!;
      const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;

      await act(async () => {
        nativeSetter.call(searchInput, 'STALE');
        searchInput.dispatchEvent(new Event('input', { bubbles: true }));
        vi.advanceTimersByTime(260);
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(resolveStaleSearch).toBeTruthy();

      await act(async () => {
        nativeSetter.call(searchInput, 'FRESH');
        searchInput.dispatchEvent(new Event('input', { bubbles: true }));
        vi.advanceTimersByTime(260);
      });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(container.textContent).toContain('最新结果_FRESH.pdf');

      // Now resolve the older STALE request AFTER FRESH — must be ignored by requestSeqRef!
      await act(async () => {
        resolveStaleSearch!(
          new Response(
            JSON.stringify({
              data: {
                items: staleSearchItems,
                files: staleSearchItems,
                total: 1,
                totalAll: sample.fileCount,
                page: 1,
                pageSize: 50,
                totalPages: 1,
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(container.textContent).toContain('最新结果_FRESH.pdf');
      expect(container.textContent).not.toContain('过时结果_STALE.pdf');
    } finally {
      vi.useRealTimers();
    }
  });

  it('invalidates in-flight requests during 250ms search debounce window and renders error + retry UI on failure (P2-2)', async () => {
    vi.useFakeTimers();
    try {
      const page1Items = Array.from({ length: 50 }, (_, i) => makeVaultFile(i + 1));
      const stalePage2Items = [makeVaultFile(201, { fileName: '防抖窗口过期第2页.pdf' })];
      const recoveredSearchItems = [makeVaultFile(301, { fileName: '重试成功_RECOVERED.pdf' })];

      let resolvePage2: ((res: Response) => void) | null = null;
      let searchAttempt = 0;

      const fetchMock = vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('q=FAIL_THEN_OK')) {
          searchAttempt += 1;
          if (searchAttempt === 1) {
            return Promise.resolve(
              new Response(
                JSON.stringify({ code: 'VAULT_QUERY_ERROR', message: '数据库查询暂时不可用' }),
                { status: 500, headers: { 'Content-Type': 'application/json' } },
              ),
            );
          }
          return Promise.resolve(
            new Response(
              JSON.stringify({
                data: {
                  items: recoveredSearchItems,
                  files: recoveredSearchItems,
                  total: 1,
                  totalAll: sample.fileCount,
                  page: 1,
                  pageSize: 50,
                  totalPages: 1,
                },
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            ),
          );
        }
        if (url.includes('page=2')) {
          return new Promise<Response>((resolve) => {
            resolvePage2 = resolve;
          });
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: {
                items: page1Items,
                files: page1Items,
                total: sample.fileCount,
                totalAll: sample.fileCount,
                page: 1,
                pageSize: 50,
                totalPages: sample.pageCount,
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      });
      vi.stubGlobal('fetch', fetchMock);

      function ErrorRetryHarness() {
        const [searchQuery, setSearchQuery] = React.useState('');
        return (
          <PlmCadVault
            parts={[]}
            vaultFiles={page1Items}
            vaultTotal={sample.fileCount}
            releasePkgs={[]}
            subTab="vault"
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            busyFileKey={null}
            onChangeSubTab={() => {}}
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
        );
      }

      await act(async () => {
        root.render(<ErrorRetryHarness />);
      });

      // 1. Kick off page=2 request (stays in flight)
      await act(async () => {
        const nextBtn = Array.from(
          container.querySelectorAll<HTMLButtonElement>('nav[aria-label="受控电子仓分页"] button'),
        ).find((b) => b.textContent?.trim() === '下一页')!;
        nextBtn.click();
      });
      expect(resolvePage2).toBeTruthy();

      // 2. Immediately type a search query (BEFORE 250ms debounce fires!) and resolve page=2 during debounce window
      const searchInput = container.querySelector<HTMLInputElement>('input[type="search"][aria-label="搜索受控电子仓"]')!;
      const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      await act(async () => {
        nativeSetter.call(searchInput, 'FAIL_THEN_OK');
        searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => {
        resolvePage2!(
          new Response(
            JSON.stringify({
              data: {
                items: stalePage2Items,
                files: stalePage2Items,
                total: sample.fileCount,
                totalAll: sample.fileCount,
                page: 2,
                pageSize: 50,
                totalPages: sample.pageCount,
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
        await Promise.resolve();
        await Promise.resolve();
      });
      // Page 2 response arriving inside debounce window MUST be ignored!
      expect(container.textContent).not.toContain('防抖窗口过期第2页.pdf');

      // 3. Advance debounce timer -> first search fails with 500 -> visible error alert + retry button
      await act(async () => {
        vi.advanceTimersByTime(260);
      });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(container.querySelector('[role="alert"]')?.textContent).toContain('数据库查询暂时不可用');
      const retryBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="alert"] button')).find(
        (b) => b.textContent?.includes('重试'),
      )!;
      expect(retryBtn).toBeTruthy();

      // 4. Click Retry -> succeeds and clears error alert
      await act(async () => {
        retryBtn.click();
      });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(container.querySelector('[role="alert"]')).toBeNull();
      expect(container.textContent).toContain('重试成功_RECOVERED.pdf');
    } finally {
      vi.useRealTimers();
    }
  });

  it('fetches per-part 3D vault files beyond page 1 in PlmPartDetailContent and paginates released files in PlmReleasePkgCreateDrawer (P1-1)', async () => {
    const deep3dFile = makeVaultFile(65, {
      fileId: 'VLT-3D-DEEP-65',
      sapCode: sample.housing,
      fileName: sample.deepDrawing,
      fileCategory: 'step_3d',
      lifecycle: '已发布',
    });
    const relPage1 = [
      makeVaultFile(10, { fileId: 'VLT-REL-10', fileName: '外发第一页.pdf', lifecycle: '已发布' }),
    ];
    const relPage2 = [
      makeVaultFile(65, { fileId: 'VLT-REL-65', fileName: '外发第65份图纸.pdf', lifecycle: '已发布' }),
    ];

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('plmVaultFiles') && url.includes('sapCode=201-4142-011')) {
        return new Response(
          JSON.stringify({
            data: {
              items: [deep3dFile],
              files: [deep3dFile],
              total: 1,
              totalAll: sample.fileCount,
              page: 1,
              pageSize: 200,
              totalPages: 1,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('plmVaultFiles') && url.includes('lifecycle=')) {
        const isPage2 = url.includes('page=2');
        const items = isPage2 ? relPage2 : relPage1;
        return new Response(
          JSON.stringify({
            data: {
              items,
              files: items,
              total: 65,
              totalAll: sample.fileCount,
              page: isPage2 ? 2 : 1,
              pageSize: 50,
              totalPages: 2,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('plmWhereUsed')) {
        return new Response(
          JSON.stringify({
            data: makeWhereUsed(makePart({ sap: sample.housing })),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ data: {} }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    // 1. PlmPartDetailContent receives EMPTY global vaultFiles[] (simulating deep-page 3D file outside first 50)
    await act(async () => {
      root.render(
        <PlmPartDetailContent
          part={makePart({ sap: sample.housing })}
          vaultFiles={[]}
          onToggleCadLock={() => {}}
          onOpen3dViewer={() => {}}
        />,
      );
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container.textContent).toContain(sample.deepDrawing);

    // 2. PlmReleasePkgCreateDrawer paginates released files beyond first 50 and preserves checked files across pages
    await act(async () => {
      root.render(
        <PlmReleasePkgCreateDrawer
          vaultFiles={[]}
          onCreated={() => {}}
          onCancel={() => {}}
        />,
      );
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container.textContent).toContain('外发第一页.pdf');
    expect(container.textContent).toContain('共 65 份');

    // Check file on page 1
    const cbPage1 = container.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    await act(async () => {
      (cbPage1.previousElementSibling as HTMLButtonElement).click();
    });
    expect(container.textContent).toContain('已选 1');

    // Go to page 2 -> see file #65 and check it too (selection count becomes 2!)
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-plm-pkg-file-next]')!.click();
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container.textContent).toContain('外发第65份图纸.pdf');
    const cbPage2 = container.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    await act(async () => {
      (cbPage2.previousElementSibling as HTMLButtonElement).click();
    });
    expect(container.textContent).toContain('已选 2');
  });

  it('recovers loading & pagination controls when search is typed and cleared within 250ms while page 2 is in flight (P2-2 both vault & release pkg picker)', async () => {
    vi.useFakeTimers();
    try {
      const page1Items = Array.from({ length: 50 }, (_, i) => makeVaultFile(i + 1));
      const page2FirstItems = [makeVaultFile(201, { fileName: '过期第2页.pdf' })];
      const page2RetryItems = [makeVaultFile(202, { fileName: '恢复后第2页.pdf' })];

      let vaultPage2Calls = 0;
      let resolveVaultPage2First: ((res: Response) => void) | null = null;
      let pkgPage2Calls = 0;
      let resolvePkgPage2First: ((res: Response) => void) | null = null;

      const fetchMock = vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('plmVaultFiles') && url.includes('lifecycle=')) {
          if (url.includes('page=2')) {
            pkgPage2Calls += 1;
            if (pkgPage2Calls === 1) {
              return new Promise<Response>((resolve) => {
                resolvePkgPage2First = resolve;
              });
            }
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  data: {
                    items: page2RetryItems,
                    files: page2RetryItems,
                    total: 120,
                    totalAll: sample.fileCount,
                    page: 2,
                    pageSize: 50,
                    totalPages: 3,
                  },
                }),
                { status: 200, headers: { 'Content-Type': 'application/json' } },
              ),
            );
          }
          return Promise.resolve(
            new Response(
              JSON.stringify({
                data: {
                  items: [makeVaultFile(1, { fileName: '外发第一页.pdf' })],
                  files: [makeVaultFile(1, { fileName: '外发第一页.pdf' })],
                  total: 120,
                  totalAll: sample.fileCount,
                  page: 1,
                  pageSize: 50,
                  totalPages: 3,
                },
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            ),
          );
        }

        if (url.includes('plmVaultFiles') && url.includes('page=2')) {
          vaultPage2Calls += 1;
          if (vaultPage2Calls === 1) {
            return new Promise<Response>((resolve) => {
              resolveVaultPage2First = resolve;
            });
          }
          return Promise.resolve(
            new Response(
              JSON.stringify({
                data: {
                  items: page2RetryItems,
                  files: page2RetryItems,
                  total: sample.fileCount,
                  totalAll: sample.fileCount,
                  page: 2,
                  pageSize: 50,
                  totalPages: sample.pageCount,
                },
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            ),
          );
        }

        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: {
                items: page1Items,
                files: page1Items,
                total: sample.fileCount,
                totalAll: sample.fileCount,
                page: 1,
                pageSize: 50,
                totalPages: sample.pageCount,
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      });
      vi.stubGlobal('fetch', fetchMock);

      // Part A: PlmCadVault / PlmVaultPanel
      function RevertVaultHarness() {
        const [searchQuery, setSearchQuery] = React.useState('');
        return (
          <PlmCadVault
            parts={[]}
            vaultFiles={page1Items}
            vaultTotal={sample.fileCount}
            releasePkgs={[]}
            subTab="vault"
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            busyFileKey={null}
            onChangeSubTab={() => {}}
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
        );
      }

      await act(async () => {
        root.render(<RevertVaultHarness />);
      });

      const getVaultPager = () => {
        const nav = container.querySelector('nav[aria-label="受控电子仓分页"]');
        const buttons = nav ? Array.from(nav.querySelectorAll<HTMLButtonElement>('button')) : [];
        return {
          prev: buttons.find((b) => b.textContent?.trim() === '上一页')!,
          next: buttons.find((b) => b.textContent?.trim() === '下一页')!,
        };
      };

      // 1. Go to page 2 (in flight)
      await act(async () => {
        getVaultPager().next.click();
      });
      expect(resolveVaultPage2First).toBeTruthy();

      // 2. Type "A" then clear back to "" within 250ms
      const searchInput = container.querySelector<HTMLInputElement>('input[type="search"][aria-label="搜索受控电子仓"]')!;
      const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      await act(async () => {
        nativeSetter.call(searchInput, 'A');
        searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => {
        vi.advanceTimersByTime(100);
        nativeSetter.call(searchInput, '');
        searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      });

      // 3. Resolve original stale page 2 AND let re-issued page 2 settle
      await act(async () => {
        resolveVaultPage2First!(
          new Response(
            JSON.stringify({
              data: {
                items: page2FirstItems,
                files: page2FirstItems,
                total: sample.fileCount,
                totalAll: sample.fileCount,
                page: 2,
                pageSize: 50,
                totalPages: sample.pageCount,
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      // Loading MUST NOT stay stuck: Next & Prev buttons are enabled and fresh page 2 rendered!
      expect(vaultPage2Calls).toBe(2);
      expect(container.textContent).toContain('恢复后第2页.pdf');
      expect(container.textContent).not.toContain('过期第2页.pdf');
      expect(getVaultPager().next.disabled).toBe(false);
      expect(getVaultPager().prev.disabled).toBe(false);

      // Part B: PlmReleasePkgCreateDrawer
      await act(async () => {
        root.render(
          <PlmReleasePkgCreateDrawer vaultFiles={[]} onCreated={() => {}} onCancel={() => {}} />,
        );
      });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      // Go to page 2 (in flight)
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-plm-pkg-file-next]')!.click();
      });
      expect(resolvePkgPage2First).toBeTruthy();

      // Type "B" then clear back to "" within 250ms
      const pkgSearch = container.querySelector<HTMLInputElement>('[data-plm-pkg-file-search]')!;
      await act(async () => {
        nativeSetter.call(pkgSearch, 'B');
        pkgSearch.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => {
        vi.advanceTimersByTime(100);
        nativeSetter.call(pkgSearch, '');
        pkgSearch.dispatchEvent(new Event('input', { bubbles: true }));
      });

      await act(async () => {
        resolvePkgPage2First!(
          new Response(
            JSON.stringify({
              data: {
                items: page2FirstItems,
                files: page2FirstItems,
                total: 120,
                totalAll: sample.fileCount,
                page: 2,
                pageSize: 50,
                totalPages: 3,
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(pkgPage2Calls).toBe(2);
      expect(container.textContent).toContain('恢复后第2页.pdf');
      expect(
        container.querySelector<HTMLButtonElement>('[data-plm-pkg-file-next]')!.disabled,
      ).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('preserves 503 error banner and retry action when search is typed and cleared within 100ms after failed page 2 (Round-3 P2 both vault & release pkg picker)', async () => {
    vi.useFakeTimers();
    try {
      const page1Items = Array.from({ length: 50 }, (_, i) => makeVaultFile(i + 1));
      const recoveredPage2Items = [makeVaultFile(250, { fileName: '503重试恢复第2页.pdf' })];
      let vaultPage2Attempt = 0;
      let pkgPage2Attempt = 0;

      const fetchMock = vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('plmVaultFiles') && url.includes('lifecycle=')) {
          if (url.includes('page=2')) {
            pkgPage2Attempt += 1;
            if (pkgPage2Attempt === 1) {
              return Promise.resolve(
                new Response(
                  JSON.stringify({ code: 'UPSTREAM_503', message: '外发选件服务暂时不可用 (503)' }),
                  { status: 503, headers: { 'Content-Type': 'application/json' } },
                ),
              );
            }
            return Promise.resolve(
              new Response(
                JSON.stringify({
                  data: {
                    items: recoveredPage2Items,
                    files: recoveredPage2Items,
                    total: 120,
                    totalAll: sample.fileCount,
                    page: 2,
                    pageSize: 50,
                    totalPages: 3,
                  },
                }),
                { status: 200, headers: { 'Content-Type': 'application/json' } },
              ),
            );
          }
          return Promise.resolve(
            new Response(
              JSON.stringify({
                data: {
                  items: [makeVaultFile(1, { fileName: '外发第一页.pdf' })],
                  files: [makeVaultFile(1, { fileName: '外发第一页.pdf' })],
                  total: 120,
                  totalAll: sample.fileCount,
                  page: 1,
                  pageSize: 50,
                  totalPages: 3,
                },
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            ),
          );
        }

        if (url.includes('plmVaultFiles') && url.includes('page=2')) {
          vaultPage2Attempt += 1;
          if (vaultPage2Attempt === 1) {
            return Promise.resolve(
              new Response(
                JSON.stringify({ code: 'UPSTREAM_503', message: '电子仓分页服务暂时不可用 (503)' }),
                { status: 503, headers: { 'Content-Type': 'application/json' } },
              ),
            );
          }
          return Promise.resolve(
            new Response(
              JSON.stringify({
                data: {
                  items: recoveredPage2Items,
                  files: recoveredPage2Items,
                  total: sample.fileCount,
                  totalAll: sample.fileCount,
                  page: 2,
                  pageSize: 50,
                  totalPages: sample.pageCount,
                },
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            ),
          );
        }

        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: {
                items: page1Items,
                files: page1Items,
                total: sample.fileCount,
                totalAll: sample.fileCount,
                page: 1,
                pageSize: 50,
                totalPages: sample.pageCount,
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      });
      vi.stubGlobal('fetch', fetchMock);

      const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;

      // Part A: PlmCadVault / PlmVaultPanel
      function Vault503Harness() {
        const [searchQuery, setSearchQuery] = React.useState('');
        return (
          <PlmCadVault
            parts={[]}
            vaultFiles={page1Items}
            vaultTotal={sample.fileCount}
            releasePkgs={[]}
            subTab="vault"
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            busyFileKey={null}
            onChangeSubTab={() => {}}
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
        );
      }

      await act(async () => {
        root.render(<Vault503Harness />);
      });

      // 1. Page 2 fails with 503 -> error alert + retry button visible
      await act(async () => {
        const nextBtn = Array.from(
          container.querySelectorAll<HTMLButtonElement>('nav[aria-label="受控电子仓分页"] button'),
        ).find((b) => b.textContent?.trim() === '下一页')!;
        nextBtn.click();
      });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(container.querySelector('[role="alert"]')?.textContent).toContain('503');
      expect(
        Array.from(container.querySelectorAll<HTMLButtonElement>('[role="alert"] button')).find((b) =>
          b.textContent?.includes('重试'),
        ),
      ).toBeTruthy();

      // 2. Type and clear search within 100ms, then advance past 250ms debounce
      const vaultSearch = container.querySelector<HTMLInputElement>('input[type="search"][aria-label="搜索受控电子仓"]')!;
      await act(async () => {
        nativeSetter.call(vaultSearch, 'X');
        vaultSearch.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => {
        vi.advanceTimersByTime(100);
        nativeSetter.call(vaultSearch, '');
        vaultSearch.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => {
        vi.advanceTimersByTime(300);
        await Promise.resolve();
      });

      // Error banner & Retry button MUST STILL BE VISIBLE!
      expect(container.querySelector('[role="alert"]')?.textContent).toContain('503');
      const vaultRetryBtn = Array.from(
        container.querySelectorAll<HTMLButtonElement>('[role="alert"] button'),
      ).find((b) => b.textContent?.includes('重试'))!;
      expect(vaultRetryBtn).toBeTruthy();

      // 3. Click Retry -> recovers page 2 cleanly
      await act(async () => {
        vaultRetryBtn.click();
      });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(container.querySelector('[role="alert"]')).toBeNull();
      expect(container.textContent).toContain('503重试恢复第2页.pdf');

      // Part B: PlmReleasePkgCreateDrawer
      await act(async () => {
        root.render(
          <PlmReleasePkgCreateDrawer vaultFiles={[]} onCreated={() => {}} onCancel={() => {}} />,
        );
      });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      // 1. Page 2 fails with 503 -> error alert + retry button visible
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-plm-pkg-file-next]')!.click();
      });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(container.querySelector('[data-plm-pkg-file-error]')?.textContent).toContain('503');
      expect(container.querySelector('[data-plm-pkg-file-retry]')).toBeTruthy();

      // 2. Type and clear search within 100ms, then advance past 250ms debounce
      const pkgSearch = container.querySelector<HTMLInputElement>('[data-plm-pkg-file-search]')!;
      await act(async () => {
        nativeSetter.call(pkgSearch, 'Y');
        pkgSearch.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => {
        vi.advanceTimersByTime(100);
        nativeSetter.call(pkgSearch, '');
        pkgSearch.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => {
        vi.advanceTimersByTime(300);
        await Promise.resolve();
      });

      // Error banner & Retry button MUST STILL BE VISIBLE!
      expect(container.querySelector('[data-plm-pkg-file-error]')?.textContent).toContain('503');
      const pkgRetryBtn = container.querySelector<HTMLButtonElement>('[data-plm-pkg-file-retry]')!;
      expect(pkgRetryBtn).toBeTruthy();

      // 3. Click Retry -> recovers page 2 cleanly
      await act(async () => {
        pkgRetryBtn.click();
      });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(container.querySelector('[data-plm-pkg-file-error]')).toBeNull();
      expect(container.textContent).toContain('503重试恢复第2页.pdf');
    } finally {
      vi.useRealTimers();
    }
  });
});
