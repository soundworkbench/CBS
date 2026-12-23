// @vitest-environment jsdom
import React from 'react';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { computeQmsCapabilities } from '../src/shared/roles';
import type { QmsDecisionProof, QmsSupplierFreeze, QmsSupplierScorecard } from '../src/shared/types';
import { computeProofSha256, verifyProofRecord } from '../src/server/services/decisionProof';
import { SupplierQualityPage } from '../src/client/pages/SupplierQualityPage';

beforeAll(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const card: QmsSupplierScorecard = {
  id: 4, scorecardCode: 'SSC-A', periodKey: '2026-Q1', supplierCode: 'V-A', supplierName: '样件供应商甲',
  lotCount: 4, passedLotCount: 3, lotPassRatePct: 75, sampleQty: 1000, defectQty: 1, dppm: 1000,
  scarTotal: 1, scarOnTimeCount: 0, scarOnTimeRatePct: 0, compositeScore: 66, grade: 'D',
  trustLevel: 'certified_rule', plmRiskLevel: 'normal', computedBy: '测试员', computedAt: '2026-04-01T00:00:00Z',
  snapshotJson: { start: '2026-01-01T00:00:00Z', end: '2026-04-01T00:00:00Z', overdueOpen: 1, supplierCodeConflict: false },
  rowVersion: 2,
};
const insufficient: QmsSupplierScorecard = {
  ...card, id: 5, scorecardCode: 'SSC-B', supplierCode: 'V-B', supplierName: '样件供应商乙',
  lotCount: 0, passedLotCount: 0, sampleQty: 0, defectQty: 0, lotPassRatePct: null, dppm: null, compositeScore: null,
  grade: 'insufficient_sample', trustLevel: 'empirical_estimate',
};
const pending: QmsSupplierFreeze = {
  id: 16, freezeCode: 'SFR-A', scorecardId: card.id, supplierCode: card.supplierCode, supplierName: card.supplierName,
  partSapCode: null, targetRiskLevel: 'frozen', freezePreferred: true, reason: '整改逾期', status: 'pending',
  requestedBy: '测试工程师', approvedBy: null, approvedAt: null, plmSyncStatus: 'pending', plmRiskId: null,
  proofId: null, proofCode: null, rowVersion: 7,
};

function mount(
  role: string,
  options: { degraded?: boolean; mismatch?: boolean; scorecards?: QmsSupplierScorecard[] } = {},
) {
  let item = pending;
  const proof: QmsDecisionProof = {
    id: 9, proofCode: 'PRF-A', decisionType: 'supplier_freeze', subjectType: 'qms_supplier_freezes',
    subjectId: options.mismatch ? 99 : item.id, subjectCode: item.freezeCode, ruleVersion: 'v1',
    trustLevel: 'constitutional_proven', verdict: 'pass', issuedBy: '测试管理员', issuedAt: card.computedAt,
    inputSnapshotJson: { ...item }, checksJson: { decision: 'approved', separateApprover: true, rowVersion: 7 },
    canonicalSha256: '',
  };
  proof.canonicalSha256 = computeProofSha256(proof);
  const posts = vi.fn();
  const requests = vi.fn(async (url: string, init: RequestInit) => {
    const [action, query] = url.replace('/api/qmsWorkbench:', '').split('?');
    const params = new URLSearchParams(query);
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    if (init.method === 'POST') posts(action, body);
    const json = (data: unknown) => Response.json({ data });
    switch (action) {
      case 'listSupplierScorecards': {
        const page = Number(params.get('page'));
        if (options.scorecards) {
          const periodKey = params.get('periodKey') ?? '';
          const items = page === 1 ? options.scorecards.map(row => ({ ...row, periodKey })) : [];
          return json({ items, page, pageSize: options.scorecards.length, total: options.scorecards.length });
        }
        const row = page === 1 ? card : insufficient;
        return json({ items: [{ ...row, periodKey: params.get('periodKey') }], page, pageSize: 1, total: 2 });
      }
      case 'computeSupplierScorecards': return json({ items: [card, insufficient], periodKey: body.periodKey, total: 2 });
      case 'listSupplierFreezes': {
        const items = params.has('status') && params.get('status') !== item.status ? [] : [item];
        return json({ items, page: 1, pageSize: 20, total: items.length });
      }
      case 'listPlmSupplierRisks': return json({ degraded: !!options.degraded, items: [
        { id: 1, supplierCode: 'V-A', riskLevel: 'restricted', partSapCode: 'P-A' },
        { id: 2, supplierCode: 'V-B', riskLevel: 'frozen', partSapCode: 'P-B' },
      ] });
      case 'createSupplierFreeze':
        item = { ...pending, ...body };
        return json({ item });
      case 'decideSupplierFreeze':
        item = { ...item, rowVersion: 8, status: body.decision,
          ...(body.decision === 'approved' ? { proofId: proof.id, proofCode: proof.proofCode, plmSyncStatus: 'deferred' } : {}) };
        return json({ item });
      case 'getDecisionProof': return json({ item: proof });
      case 'verifyDecisionProof': return json(verifyProofRecord(proof));
      default: throw new Error('未知请求 ' + action);
    }
  });
  vi.stubGlobal('fetch', requests);
  vi.stubGlobal('crypto', webcrypto);
  render(<SupplierQualityPage capabilities={computeQmsCapabilities([role])} />);
  return { posts, requests };
}

const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const button = (name: string) => screen.getByRole('button', { name });
const switchTab = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));

async function openFreeze() {
  switchTab('冻结审批');
  fireEvent.click(await screen.findByRole('button', { name: pending.freezeCode }));
  return within(screen.getByRole('dialog'));
}

describe('供应绩效', () => {
  it('双页签、季度卷算、跨页关键字筛选与样本不足标识', async () => {
    const { posts, requests } = mount('qms_engineer');
    expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['绩效评分', '冻结审批']);
    change('统计周期', '2026-Q5');
    expect((button('执行周期卷算') as HTMLButtonElement).disabled).toBe(true);
    change('统计周期', '2026-Q1');
    fireEvent.click(button('执行周期卷算'));
    await screen.findByText('2026-Q1 卷算完成，共 2 家供应商');
    expect(posts).toHaveBeenCalledWith('computeSupplierScorecards', { periodKey: '2026-Q1' });
    const row = await screen.findByRole('row', { name: /样件供应商乙/ });
    expect(row.textContent).toContain('样本不足参考');
    expect(row.textContent).toContain('经验参考或估算');
    expect(row.textContent).not.toMatch(/[A-D] 级/);
    expect(requests.mock.calls.some(([url]) => url.includes('periodKey=2026-Q1&page=2'))).toBe(true);
    change('搜索绩效评分', 'v-b');
    expect(screen.queryByText(card.supplierName)).toBeNull();
    expect(button(insufficient.supplierName)).toBeTruthy();
    switchTab('冻结审批');
    await screen.findByText('待审批');
    switchTab('绩效评分');
    expect((screen.getByLabelText('统计周期') as HTMLInputElement).value).toBe('2026-Q1');
    expect((screen.getByLabelText('搜索绩效评分') as HTMLInputElement).value).toBe('v-b');
    await screen.findByRole('button', { name: insufficient.supplierName });
    expect(screen.queryByText(card.supplierName)).toBeNull();
    change('搜索绩效评分', '');
    await screen.findByText('75.00%');
  });

  it('切页签保留绩效评分筛选条件与页码，表格无嵌套按钮且数值列表头右对齐', async () => {
    const pagedCards: QmsSupplierScorecard[] = [
      ...Array.from({ length: 22 }, (_, index) => ({
        ...card,
        id: 100 + index,
        scorecardCode: `SSC-D-${index + 1}`,
        supplierCode: `V-D-${String(index + 1).padStart(2, '0')}`,
        supplierName: `预警供应商${String(index + 1).padStart(2, '0')}`,
        grade: 'D' as const,
      })),
      insufficient,
    ];
    mount('qms_engineer', { scorecards: pagedCards });
    await screen.findByRole('button', { name: '预警供应商01' });

    const scoresTable = screen.getByRole('table', { name: '绩效评分' });
    expect(scoresTable.querySelectorAll('button button')).toHaveLength(0);
    expect(document.querySelector('.qms-table-shell')).toBeNull();
    expect(document.querySelector('[data-supplier-detail]')).toBeNull();
    for (const label of ['实测批次', '批合格率', 'DPPM', 'SCAR 及时率', '综合分']) {
      expect(within(scoresTable).getByRole('columnheader', { name: label }).getAttribute('align')).toBe('right');
    }

    change('统计周期', '2026-Q2');
    await screen.findByRole('button', { name: '预警供应商01' });
    fireEvent.click(screen.getByRole('button', { name: /绩效等级/ }));
    fireEvent.click(await screen.findByRole('option', { name: /D 级预警/ }));
    expect(screen.queryByText(insufficient.supplierName)).toBeNull();
    change('搜索绩效评分', '预警供应商');
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    await screen.findByRole('button', { name: '预警供应商21' });
    expect(screen.queryByText('预警供应商01')).toBeNull();

    switchTab('冻结审批');
    await screen.findByText('待审批');
    const freezesTable = screen.getByRole('table', { name: '冻结审批' });
    expect(freezesTable.querySelectorAll('button button')).toHaveLength(0);

    switchTab('绩效评分');
    await screen.findByRole('button', { name: '预警供应商21' });
    expect((screen.getByLabelText('统计周期') as HTMLInputElement).value).toBe('2026-Q2');
    expect((screen.getByLabelText('搜索绩效评分') as HTMLInputElement).value).toBe('预警供应商');
    expect(screen.getByRole('button', { name: /绩效等级：\s*D 级预警/ })).toBeTruthy();
    expect(screen.queryByText('预警供应商01')).toBeNull();
    expect(screen.queryByText(insufficient.supplierName)).toBeNull();
  });

  it('点行显示公式、快照和对应供应商风险，在原抽屉内提交冻结申请', async () => {
    const { posts, requests } = mount('qms_engineer');
    fireEvent.click(await screen.findByText('66.00'));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(/综合分 =/)).toBeTruthy();
    expect(dialog.getByText('逾期未关闭 1')).toBeTruthy();
    await dialog.findByText('P-A · 限制选型');
    expect(dialog.queryByText(/P-B/)).toBeNull();
    expect(requests.mock.calls.some(([url]) => url.includes('listPlmSupplierRisks?supplierCode=V-A&activeOnly=true'))).toBe(true);
    fireEvent.click(dialog.getByRole('button', { name: '发起优选冻结' }));
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    change('申请原因', pending.reason);
    fireEvent.click(dialog.getByRole('button', { name: '提交申请' }));
    await screen.findByText('已提交申请 SFR-A');
    expect(posts).toHaveBeenCalledWith('createSupplierFreeze', {
      scorecardId: 4, supplierName: card.supplierName, supplierCode: 'V-A', reason: pending.reason,
      targetRiskLevel: 'frozen', freezePreferred: true,
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('管理员携带版本批准，可远端验签、断网复算及导出 JSON', async () => {
    const { posts, requests } = mount('qms_admin');
    const dialog = await openFreeze();
    expect(dialog.getByText(pending.reason)).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: '批准冻结' }));
    await dialog.findByText('供应商冻结');
    expect(posts).toHaveBeenCalledWith('decideSupplierFreeze', { id: 16, rowVersion: 7, decision: 'approved' });
    expect(dialog.getByText('可离线复核裁决凭证')).toBeTruthy();
    expect(dialog.getByText('PRF-A')).toBeTruthy();
    expect(dialog.getByText(/待远端切流同步/)).toBeTruthy();
    expect(dialog.queryByRole('button', { name: '批准冻结' })).toBeNull();
    expect(dialog.queryByText(/supplier_freeze|approved|frozen/)).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: '复算验签' }));
    await dialog.findByText(/验签通过/);
    expect(requests.mock.calls.some(([url]) => url.endsWith('verifyDecisionProof?id=9'))).toBe(true);
    requests.mockClear();
    fireEvent.click(dialog.getByRole('button', { name: '离线验签复算' }));
    await dialog.findByText(/验签通过/);
    const download = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function(this: HTMLAnchorElement) {
      download(this.download);
    });
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL() { return 'blob:test'; }
      static revokeObjectURL() {}
    });
    fireEvent.click(dialog.getByRole('button', { name: '导出 JSON' }));
    expect(download).toHaveBeenCalledWith('PRF-A.json');
    expect(requests).not.toHaveBeenCalled();
  });

  it('拒绝验签或导出其他申请的凭证', async () => {
    mount('root', { mismatch: true });
    const dialog = await openFreeze();
    fireEvent.click(dialog.getByRole('button', { name: '批准冻结' }));
    await dialog.findByText(/与当前申请不匹配/);
    expect(dialog.queryByRole('button', { name: '导出 JSON' })).toBeNull();
  });

  it('管理员驳回不产生凭证', async () => {
    const { posts } = mount('admin');
    const dialog = await openFreeze();
    fireEvent.click(dialog.getByRole('button', { name: '驳回' }));
    await dialog.findByText('已驳回');
    expect(posts).toHaveBeenCalledWith('decideSupplierFreeze', { id: 16, rowVersion: 7, decision: 'rejected' });
    expect(dialog.queryByText('可离线复核裁决凭证')).toBeNull();
  });

  it.each(['qms_engineer', 'qms_viewer', 'qms_auditor'])('%s 不展示审批操作', async role => {
    mount(role);
    const dialog = await openFreeze();
    expect(dialog.getByText(pending.reason)).toBeTruthy();
    expect(dialog.queryByRole('button', { name: '批准冻结' })).toBeNull();
    expect(dialog.queryByRole('button', { name: '驳回' })).toBeNull();
  });

  it('只读用户看到降级提示，不能卷算和申请', async () => {
    mount('qms_viewer', { degraded: true });
    expect(screen.queryByRole('button', { name: '执行周期卷算' })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: card.supplierName }));
    const dialog = within(screen.getByRole('dialog'));
    await dialog.findByText(/风险查询已降级/);
    expect(dialog.queryByRole('button', { name: '发起优选冻结' })).toBeNull();
    expect(dialog.queryByText('暂无生效中的预警')).toBeNull();
  });
});
