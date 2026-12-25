// @vitest-environment jsdom
import React from 'react';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { AccountRecord } from '../src/client/api';
import {
  AccountGovernancePanel,
  buildDecisionGraph,
  CollaboratorTeamPanel,
  DecisionOrgchartPanel,
  DEFAULT_EXPORT_COLUMNS,
  GovernedAccountsCollection,
  SafeMergeDialog,
  type GovernedAccountFilters,
  type SafeMergePreviewResponse,
} from '../src/client/modules/account-governance';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeAccount(overrides: Partial<AccountRecord> = {}): AccountRecord {
  return {
    id: '201',
    accountCode: 'AC-000201',
    name: '示例声学研究院',
    legalEntityName: '示例声学研究所有限公司',
    creditCode: '91310000MA1FL0001X',
    erpBpCode: 'BP-201',
    parentGroupId: null,
    bgName: '智能传感事业群',
    bgRegionFocus: '华东',
    buName: '工业检测 BU',
    ownershipType: 'wholly_owned',
    entityIsolated: false,
    grade: 'A',
    status: 'active',
    region: 'cn-east',
    productLine: 'line_alpha',
    department: '华东大区',
    team: '一组',
    ownerId: '10',
    ownerName: '示例销售',
    lastFollowAt: '2026-12-20T08:00:00.000Z',
    version: 3,
    mergedIntoId: null,
    createdBy: '10',
    createdAt: '2026-10-01T08:00:00.000Z',
    updatedAt: '2026-12-20T08:00:00.000Z',
    isGroup: false,
    childCount: 0,
    signable: true,
    isolation: null,
    erpSummary: {
      readOnly: true,
      bpCode: 'BP-201',
      historicalDealAmount: 1_500_000,
      activeDealCount: 4,
      lastDealAt: '2026-11-15T08:00:00.000Z',
      hasOverseasDeal: false,
      domesticPoolAllowed: false,
      poolLocks: ['RECENT_DEAL'],
      receivable180d: 320_000,
    },
    ...overrides,
  };
}

function makePreview(overrides: Partial<SafeMergePreviewResponse> = {}): SafeMergePreviewResponse {
  return {
    allowed: true,
    source: { id: '201', version: 3 },
    target: { id: '202', version: 5 },
    sourceVersion: 3,
    targetVersion: 5,
    sourceWillDeactivate: true,
    differences: [
      { field: 'creditCode', sourceFilled: true, targetFilled: false, keep: 'source' },
      { field: 'erpBpCode', sourceFilled: true, targetFilled: true, keep: 'target' },
      { field: 'historicalDealAmount', sourceFilled: true, targetFilled: true, keep: 'combined' },
    ],
    migration: {
      contacts: 2,
      leads: 1,
      deals: 1,
      drafts: 0,
      files: 0,
      recordings: 1,
      attachments: 1,
      collaborators: 1,
      partnerLinks: 0,
      aliases: 0,
    },
    conflicts: [],
    teamChanges: [{ member: 'M1', accessLevel: 'readonly' }],
    previewDigest: 'digest-abc-123',
    expiresAt: Date.now() + 300_000,
    ...overrides,
  };
}

beforeEach(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= vi.fn();
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('decision orgchart (masked read-only reporting graph)', () => {
  it('places multiple roots in parallel at level 0, advances subordinates by depth, and isolates unlinked contacts', () => {
    const graph = buildDecisionGraph({
      nodes: [
        { code: 'C1', role: '决策人' },
        { code: 'C2', role: '技术' },
        { code: 'C3', role: '采购' },
        { code: 'C4', role: '决策人' },
        { code: 'C5', role: '财务' },
        { code: 'C6', role: null },
      ],
      edges: [
        { from: 'C1', to: 'C2' },
        { from: 'C2', to: 'C3' },
        { from: 'C4', to: 'C5' },
      ],
      repairRequired: false,
    });

    expect(graph.rootCount).toBe(2);
    expect(graph.unlinkedCount).toBe(1);
    expect(graph.nodes.find(n => n.id === 'C1')).toMatchObject({ level: 0, group: '顶层决策' });
    expect(graph.nodes.find(n => n.id === 'C4')).toMatchObject({ level: 0, group: '顶层决策' });
    expect(graph.nodes.find(n => n.id === 'C2')).toMatchObject({ level: 1, group: '第 2 层' });
    expect(graph.nodes.find(n => n.id === 'C3')).toMatchObject({ level: 2, group: '第 3 层' });
    expect(graph.nodes.find(n => n.id === 'C5')).toMatchObject({ level: 1, group: '第 2 层' });
    expect(graph.nodes.find(n => n.id === 'C6')).toMatchObject({ level: 3, group: '未关联汇报' });
    expect(graph.edges).toEqual([
      { source: 'C1', target: 'C2' },
      { source: 'C2', target: 'C3' },
      { source: 'C4', target: 'C5' },
    ]);
  });

  it('loads decisionOrgchart on expand, renders RelationGraph with repair notice, and handles 403 revocation', async () => {
    const onRevoked = vi.fn();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('decisionOrgchart') && url.includes('accountId=201')) {
        return jsonResponse({
          nodes: [
            { code: 'C1', role: '决策人' },
            { code: 'C2', role: '技术' },
            { code: 'C3', role: '采购' },
          ],
          edges: [{ from: 'C1', to: 'C2' }],
          repairRequired: true,
        });
      }
      return jsonResponse({ code: 'FORBIDDEN', message: '无权访问' }, 403);
    });
    vi.stubGlobal('fetch', fetchMock);

    const { rerender } = render(
      <DecisionOrgchartPanel accountId="201" onRevoked={onRevoked} />,
    );

    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '展开汇报关系' }));

    await waitFor(() => {
      expect(screen.getByText('C1')).toBeTruthy();
      expect(screen.getByText('C2')).toBeTruthy();
      expect(screen.getByText('C3')).toBeTruthy();
    });
    expect(screen.getByRole('alert').textContent).toContain('历史异常或断裂的汇报关系边');
    expect(document.querySelector('[data-slot="relation-graph"]')).toBeTruthy();

    rerender(<DecisionOrgchartPanel accountId="999" onRevoked={onRevoked} />);
    await waitFor(() => {
      expect(onRevoked).toHaveBeenCalledTimes(1);
    });
  });
});

describe('collaborator team management', () => {
  it('allows authorized owner/admin to add and remove collaborators and clears state on 403 revocation', async () => {
    const onMutated = vi.fn();
    const onRevoked = vi.fn();
    const requests: Array<{ url: string; body: unknown }> = [];
    let failNext = false;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        requests.push({ url, body });
        if (failNext) {
          return jsonResponse({ code: 'FORBIDDEN', message: '授权已撤回' }, 403);
        }
        if (url.includes('setCollaborator')) {
          return jsonResponse({ accountId: '201', userId: '7', accessLevel: 'readonly' });
        }
        if (url.includes('removeCollaborator')) {
          return jsonResponse({ accountId: '201', userId: '8', removed: true });
        }
        return jsonResponse({}, 404);
      }),
    );

    render(
      <CollaboratorTeamPanel
        accountId="201"
        collaborators={[{ userId: '8', userName: '成员1', accessLevel: 'collaborate' }]}
        readOnly={false}
        canManageCollaborators={true}
        onMutated={onMutated}
        onRevoked={onRevoked}
      />,
    );

    expect(screen.getByText('成员1')).toBeTruthy();
    expect(document.querySelectorAll('select')).toHaveLength(0);

    fireEvent.change(screen.getByLabelText('新增协作成员编号'), { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: '添加协作成员' }));

    await waitFor(() => {
      expect(requests[0]).toEqual({
        url: '/api/crmWorkbench:setCollaborator',
        body: { accountId: '201', userId: '7', accessLevel: 'readonly' },
      });
      expect(onMutated).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole('button', { name: '移除成员' }));
    await waitFor(() => {
      expect(requests[1]).toEqual({
        url: '/api/crmWorkbench:removeCollaborator',
        body: { accountId: '201', userId: '8' },
      });
    });

    failNext = true;
    fireEvent.change(screen.getByLabelText('新增协作成员编号'), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: '添加协作成员' }));
    await waitFor(() => {
      expect(onRevoked).toHaveBeenCalledTimes(1);
      expect(screen.getByText('授权状态已变更，页面已清除失权内容。')).toBeTruthy();
    });
  });

  it('hides all write controls for crm_global_viewer read-only session', () => {
    render(
      <CollaboratorTeamPanel
        accountId="201"
        collaborators={[{ userId: null, userName: '成员1', accessLevel: 'readonly' }]}
        readOnly={true}
        canManageCollaborators={false}
        onMutated={vi.fn()}
      />,
    );

    expect(screen.getByText('成员1')).toBeTruthy();
    expect(screen.getByText('只读视图')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '添加协作成员' })).toBeNull();
    expect(screen.queryByRole('button', { name: '移除成员' })).toBeNull();
    expect(screen.queryByLabelText('新增协作成员编号')).toBeNull();
  });
});

describe('safe merge dialog with preview and ConfirmDangerDialog', () => {
  it('previews diffs, requires ConfirmDangerDialog with bound versions/digest, cancels with zero writes, and surfaces 409 conflicts', async () => {
    const onMerged = vi.fn();
    const onOpenChange = vi.fn();
    const preview = makePreview();
    const calls: Array<{ url: string; body: unknown }> = [];
    let previewConflictCode: string | null = null;
    let commitConflictCode: string | null = null;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        calls.push({ url, body });
        if (url.includes('previewMergeAccounts')) {
          if (previewConflictCode) {
            return jsonResponse({ code: previewConflictCode, message: 'conflict' }, 409);
          }
          return jsonResponse(preview);
        }
        if (url.includes('mergeAccounts')) {
          if (commitConflictCode) {
            return jsonResponse({ code: commitConflictCode, message: 'expired' }, 409);
          }
          return jsonResponse({
            account: { id: '202', version: 6 },
            mergedId: '201',
            migrated: preview.migration,
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    render(
      <SafeMergeDialog
        open={true}
        onOpenChange={onOpenChange}
        sourceAccountId="201"
        sourceAccountName="示例声学研究院"
        readOnly={false}
        canMerge={true}
        onMerged={onMerged}
      />,
    );

    // 1. Conflict on preview (e.g. isolated entity)
    previewConflictCode = 'ENTITY_ISOLATED';
    fireEvent.change(screen.getByLabelText('目标保留客户编号 *'), { target: { value: '202' } });
    fireEvent.click(screen.getByRole('button', { name: '预览差异' }));
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('合资、高校科研或已开启实体隔离的客户禁止合并');
    });
    expect(screen.queryByRole('button', { name: '进入二次确认' })).toBeNull();

    // 2. Valid preview -> open ConfirmDangerDialog -> cancel = zero commit calls
    previewConflictCode = null;
    fireEvent.click(screen.getByRole('button', { name: '预览差异' }));
    await waitFor(() => {
      expect(screen.getByText(/来源档案「示例声学研究院」将停用/)).toBeTruthy();
      expect(screen.getByText('联系人 2')).toBeTruthy();
      expect(screen.getByText('已绑定双端版本：来源 v3 / 目标 v5')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: '进入二次确认' }));
    const confirmDialog = await screen.findByRole('alertdialog');
    expect(confirmDialog.textContent).toContain('#202');
    fireEvent.click(within(confirmDialog).getByRole('button', { name: '取消' }));
    expect(calls.filter(c => c.url.includes('mergeAccounts'))).toHaveLength(0);

    // 3. Commit with 409 PREVIEW_EXPIRED clears stale preview
    commitConflictCode = 'PREVIEW_EXPIRED';
    fireEvent.click(screen.getByRole('button', { name: '进入二次确认' }));
    const confirmDialog2 = await screen.findByRole('alertdialog');
    fireEvent.click(within(confirmDialog2).getByRole('button', { name: '确认执行合并' }));
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('合并预览已过期或数据已变化');
      expect(document.querySelector('[data-slot="safe-merge-preview"]')).toBeNull();
    });

    // 4. Re-preview and commit successfully with confirmed + previewDigest + expiresAt
    commitConflictCode = null;
    fireEvent.click(screen.getByRole('button', { name: '预览差异' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '进入二次确认' })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: '进入二次确认' }));
    const confirmDialog3 = await screen.findByRole('alertdialog');
    fireEvent.click(within(confirmDialog3).getByRole('button', { name: '确认执行合并' }));

    await waitFor(() => {
      expect(onMerged).toHaveBeenCalledWith({ mergedId: '201', targetId: '202' });
    });
    const lastCommit = calls.filter(c => c.url.includes('mergeAccounts')).at(-1);
    expect(lastCommit?.body).toEqual({
      sourceId: '201',
      targetId: '202',
      sourceVersion: 3,
      targetVersion: 5,
      confirmed: true,
      previewDigest: preview.previewDigest,
      expiresAt: preview.expiresAt,
    });
  });

  it('disables candidate selector during preview, rejects stale/mismatched preview target, and displays target ID in confirmation', async () => {
    let resolvePreviewA: ((res: Response) => void) | null = null;
    const previewA = makePreview({
      source: { id: '201', version: 3 },
      target: { id: '202', version: 5 },
      previewDigest: 'digest-target-a',
    });
    const previewB = makePreview({
      source: { id: '201', version: 3 },
      target: { id: '203', version: 7 },
      targetVersion: 7,
      previewDigest: 'digest-target-b',
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = init?.body ? JSON.parse(String(init.body)) as { targetId?: string } : undefined;
      if (url.includes('previewMergeAccounts')) {
        if (body?.targetId === '202') {
          return new Promise<Response>(resolve => {
            resolvePreviewA = resolve;
          });
        }
        return jsonResponse(previewB);
      }
      if (url.includes('mergeAccounts')) {
        return jsonResponse({
          account: { id: '203', version: 8 },
          mergedId: '201',
          migrated: previewB.migration,
        });
      }
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    const onMerged = vi.fn();
    const candidates = [
      { id: '202', label: '目标客户A' },
      { id: '203', label: '目标客户B' },
    ];

    const { rerender } = render(
      <SafeMergeDialog
        open={true}
        onOpenChange={vi.fn()}
        sourceAccountId="201"
        sourceAccountName="示例声学研究院"
        candidates={candidates}
        readOnly={false}
        canMerge={true}
        onMerged={onMerged}
      />,
    );

    const trigger = screen.getByRole('combobox', { name: '目标保留客户' });
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole('option', { name: '目标客户A' }));
    fireEvent.click(screen.getByRole('button', { name: '预览差异' }));

    // While preview request for target A is in flight, candidate selector must be disabled
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: '目标保留客户' })).toHaveProperty('disabled', true);
    });

    // If dialog is closed and reopened while target A preview is still in flight, stale response A is ignored
    rerender(
      <SafeMergeDialog
        open={false}
        onOpenChange={vi.fn()}
        sourceAccountId="201"
        sourceAccountName="示例声学研究院"
        candidates={candidates}
        readOnly={false}
        canMerge={true}
        onMerged={onMerged}
      />,
    );
    rerender(
      <SafeMergeDialog
        open={true}
        onOpenChange={vi.fn()}
        sourceAccountId="201"
        sourceAccountName="示例声学研究院"
        candidates={candidates}
        readOnly={false}
        canMerge={true}
        onMerged={onMerged}
      />,
    );

    resolvePreviewA?.(jsonResponse(previewA));
    await waitFor(() => {
      expect(document.querySelector('[data-slot="safe-merge-preview"]')).toBeNull();
    });

    // Now select target B, preview, and verify target B name & ID appear in preview and ConfirmDangerDialog
    const trigger2 = screen.getByRole('combobox', { name: '目标保留客户' });
    fireEvent.click(trigger2);
    fireEvent.click(await screen.findByRole('option', { name: '目标客户B' }));
    fireEvent.click(screen.getByRole('button', { name: '预览差异' }));

    await waitFor(() => {
      expect(screen.getByText(/目标档案 「目标客户B」（#203）/)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: '进入二次确认' }));
    const confirmDialog = await screen.findByRole('alertdialog');
    expect(confirmDialog.textContent).toContain('目标客户B');
    expect(confirmDialog.textContent).toContain('#203');

    fireEvent.click(within(confirmDialog).getByRole('button', { name: '确认执行合并' }));
    await waitFor(() => {
      expect(onMerged).toHaveBeenCalledWith({ mergedId: '201', targetId: '203' });
    });
  });

  it('renders nothing for crm_global_viewer read-only session', () => {
    const { container } = render(
      <SafeMergeDialog
        open={true}
        onOpenChange={vi.fn()}
        sourceAccountId="201"
        sourceAccountName="示例声学研究院"
        readOnly={true}
        canMerge={true}
        onMerged={vi.fn()}
      />,
    );
    expect(container.innerHTML).toBe('');
  });
});

describe('GovernedAccountsCollection (CollectionView + server CSV export + read-only viewer)', () => {
  it('preserves 5 columns, disables local AG Grid download, routes export to server, and downloads zero bytes on 429/503', async () => {
    const onDownloadCsv = vi.fn();
    const exportPayloads: unknown[] = [];
    let exportStatus = 200;
    let exportBody: unknown = {
      exportId: 'exp-1',
      columns: ['客户名称'],
      total: 1,
      filename: 'crm-accounts-2026-12-25.csv',
      csv: '\uFEFF"客户名称"\r\n"示例声学研究院"',
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('exportAccounts')) {
          exportPayloads.push(init?.body ? JSON.parse(String(init.body)) : undefined);
          return jsonResponse(exportBody, exportStatus);
        }
        return jsonResponse({}, 404);
      }),
    );

    const filters: GovernedAccountFilters = { keyword: '声学', grade: 'A' };
    render(
      <GovernedAccountsCollection
        items={[makeAccount()]}
        filters={filters}
        onFiltersChange={vi.fn()}
        authorizedProductLines={['line_alpha']}
        readOnly={false}
        canExport={true}
        canMerge={true}
        canManageCollaborators={true}
        onMutated={vi.fn()}
        onDownloadCsv={onDownloadCsv}
      />,
    );

    // 5 columns preserved & local AG Grid CSV export button strictly absent
    for (const heading of ['客户主体', '健康与保护', '成交与在途商机', '最近跟进摘要', '负责人']) {
      expect(screen.getByText(heading)).toBeTruthy();
    }
    expect(document.querySelector('[data-slot="grid-export-csv"]')).toBeNull();
    expect(document.querySelectorAll('select')).toHaveLength(0);

    // Successful server-side masked CSV export
    fireEvent.click(screen.getByRole('button', { name: '导出当前视图 CSV' }));
    await waitFor(() => {
      expect(onDownloadCsv).toHaveBeenCalledWith(
        'crm-accounts-2026-12-25.csv',
        '\uFEFF"客户名称"\r\n"示例声学研究院"',
      );
    });
    expect(exportPayloads[0]).toMatchObject({
      view: 'personal',
      keyword: '声学',
      grade: 'A',
      visibleColumns: [...DEFAULT_EXPORT_COLUMNS],
    });

    // 429 row/daily limit -> zero bytes downloaded
    onDownloadCsv.mockClear();
    exportStatus = 429;
    exportBody = { code: 'EXPORT_ROW_LIMIT', message: 'limit' };
    fireEvent.click(screen.getByRole('button', { name: '导出当前视图 CSV' }));
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('超过单次导出上限');
    });
    expect(onDownloadCsv).not.toHaveBeenCalled();

    // 503 audit failure -> zero bytes downloaded
    exportStatus = 503;
    exportBody = { code: 'AUDIT_UNAVAILABLE', message: 'audit failed' };
    fireEvent.click(screen.getByRole('button', { name: '导出当前视图 CSV' }));
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('审计写入不可用');
    });
    expect(onDownloadCsv).not.toHaveBeenCalled();
  });

  it('enforces crm_global_viewer read-only mode: hides export and merge, allows decision orgchart view', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes('decisionOrgchart')) {
          return jsonResponse({
            nodes: [{ code: 'C1', role: '决策人' }],
            edges: [],
            repairRequired: false,
          });
        }
        return jsonResponse({}, 403);
      }),
    );

    render(
      <GovernedAccountsCollection
        items={[makeAccount({ ownerName: null, ownerId: '' })]}
        filters={{ keyword: '' }}
        onFiltersChange={vi.fn()}
        readOnly={true}
        canExport={false}
        canMerge={false}
        canManageCollaborators={false}
        onMutated={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: '导出当前视图 CSV' })).toBeNull();
    expect(screen.queryByRole('button', { name: '台账更多操作' })).toBeNull();
    expect(document.querySelector('[data-slot="grid-export-csv"]')).toBeNull();

    // Also verify AccountGovernancePanel read-only posture for crm_global_viewer
    cleanup();
    render(
      <AccountGovernancePanel
        accountId="201"
        accountName="示***院"
        detail={null}
        readOnly={true}
        canMerge={false}
        onMutated={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: '客户治理更多操作' })).toBeNull();
    expect(screen.queryByRole('button', { name: '添加协作成员' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '展开汇报关系' }));
    await waitFor(() => {
      expect(screen.getByText('C1')).toBeTruthy();
    });
  });

  it('keeps account-governance client module free of emoji, native select, hardcoded hex colors, and *_ROLES arrays', () => {
    const dir = resolve(process.cwd(), 'src/client/modules/account-governance');
    const files = readdirSync(dir).filter(name => /\.(ts|tsx)$/.test(name));
    expect(files.length).toBeGreaterThanOrEqual(5);
    for (const file of files) {
      const content = readFileSync(resolve(dir, file), 'utf8');
      expect(content).not.toMatch(/\p{Extended_Pictographic}/u);
      expect(content).not.toMatch(/<select[\s>]/);
      expect(content).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(content).not.toMatch(/\b[A-Z0-9_]+_ROLES\b/);
    }
  });
});
