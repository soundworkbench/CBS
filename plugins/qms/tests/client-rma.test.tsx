// @vitest-environment jsdom
import React from 'react';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { computeQmsCapabilities } from '../src/shared/roles';
import type { QmsRmaCase, QmsRmaExternalReport } from '../src/shared/rma';
import type { QmsDecisionProof } from '../src/shared/inspection';
import { computeProofSha256 } from '../src/server/services/decisionProof';
import { RmaPage } from '../src/client/pages/RmaPage';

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

const now = '2026-01-02T00:00:00.000Z';
const image = 'data:image/png;base64,YQ==';
const sample: QmsRmaCase = {
  id: 41, rmaCode: 'RMA-41', title: '外壳松动', sourceChannel: 'customer_complaint', severity: 'single_unit',
  slaHours: 72, slaDueAt: now, serialNo: 'SN-A', partCode: 'P-A', partName: '外壳', lotNo: 'LOT-A',
  affectedProductsJson: ['样机甲'], exProof: true, plmExLocked: true, customerRef: 'DEMO', blameCategory: 'pending',
  status: 'open', teardownNotes: '', internalMemo: '仅供内部的成本明细',
  evidenceMediaJson: [{ id: 'locked', kind: 'image', title: '受控照片', locked: true, previewDataUrl: image, capturedAt: now }],
  linkedCapaId: null, linkedCapaCode: null, linkedPlmIssueCode: 'ISS-A', externalReportJson: null,
  proofId: null, proofCode: null, ownerName: '测试员', createdBy: '测试员', closedAt: null,
  rowVersion: 7, createdAt: now, updatedAt: now,
};
const report: QmsRmaExternalReport = {
  rmaCode: sample.rmaCode, partName: sample.partName, serialNo: sample.serialNo, blameCategory: 'pending',
  rootCauseSummary: '装配偏差，已脱敏', preventiveAction: '增加复检', issuedAt: now,
};

function mount(role = 'qms_admin', tamper = false) {
  let item = sample;
  const proof: QmsDecisionProof = {
    id: 8, proofCode: 'PRF-A', decisionType: 'rma_external_report', subjectType: 'qms_rma_cases',
    subjectId: sample.id, subjectCode: sample.rmaCode, ruleVersion: 'v1', trustLevel: 'constitutional_proven',
    verdict: 'pass', inputSnapshotJson: { ...report }, checksJson: { exVerified: true, capaClosed: false },
    issuedBy: '测试员', issuedAt: now, canonicalSha256: '',
  };
  proof.canonicalSha256 = computeProofSha256(proof);
  if (tamper) proof.checksJson.capaClosed = true;
  const posts = vi.fn();
  const requests = vi.fn(async (url: string, init: RequestInit) => {
    const [action, query] = url.replace('/api/qmsWorkbench:', '').split('?');
    const params = new URLSearchParams(query);
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    if (init.method === 'POST') posts(action, body);
    const json = (data: unknown) => Response.json({ data });
    switch (action) {
      case 'listRmaCases': {
        const status = params.get('status');
        const items = status && status !== item.status ? [] : [item];
        return json({ items, total: items.length, page: 1, pageSize: 20 });
      }
      case 'getRmaCase': return json({ item, syncEvents: [] });
      case 'createRmaCase':
        item = { ...sample, ...body };
        return json({ item });
      case 'updateRmaTeardown':
        item = { ...item, ...body, rowVersion: item.rowVersion + 1 };
        return json({ item });
      case 'escalateRmaToCapa':
        item = { ...item, status: 'capa_linked', linkedCapaId: 81, linkedCapaCode: 'CAPA-A', rowVersion: item.rowVersion + 1 };
        return json({ item, capa: { id: 81 } });
      case 'generateRmaExternalReport':
        item = { ...item, proofId: 8, proofCode: 'PRF-A', externalReportJson: report,
          status: 'report_ready', rowVersion: item.rowVersion + 1 };
        return json({ report: { ...report, internalMemo: sample.internalMemo }, proofId: 8, proofCode: 'PRF-A' });
      case 'getDecisionProof': return json({ item: proof });
      case 'syncPlmEscalatedIssues': return json({ createdCount: 2, deferred: false });
      case 'backfillPlmQualityIssue': return json({ deferred: true });
      case 'recordRmaStatusSync': return json({ item: { id: 4, summary: body.summary, eventType: 'status_sync', createdAt: now } });
      default: throw new Error('意外请求 ' + action);
    }
  });
  vi.stubGlobal('fetch', requests);
  vi.stubGlobal('crypto', webcrypto);
  render(<RmaPage capabilities={computeQmsCapabilities([role])} />);
  return { posts, requests };
}

const button = (name: string) => screen.getByRole('button', { name });
const change = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const switchTab = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));

async function selectFilter(label: string, option: string) {
  fireEvent.click(screen.getByRole('button', { name: new RegExp('^' + label) }));
  fireEvent.click(await screen.findByRole('option', { name: option }));
}

function mountPagedLedger() {
  const allItems: QmsRmaCase[] = Array.from({ length: 25 }, (_, index) => ({
    ...sample,
    id: 101 + index,
    rmaCode: `RMA-${101 + index}`,
    title: `客诉项-${101 + index}`,
    status: 'teardown',
  }));
  const listUrls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    listUrls.push(url);
    const params = new URLSearchParams(url.split('?')[1]);
    const page = Number(params.get('page') ?? '1');
    const pageSize = Number(params.get('pageSize') ?? '20');
    const status = params.get('status');
    const matches = allItems.filter(item => !status || item.status === status);
    const items = matches.slice((page - 1) * pageSize, page * pageSize);
    return Response.json({ data: { items, total: matches.length, page, pageSize } });
  }));
  render(<RmaPage capabilities={computeQmsCapabilities(['qms_admin'])} />);
  const queries = () => listUrls.map(url => Object.fromEntries(new URLSearchParams(url.split('?')[1])));
  return { allItems, listUrls, queries };
}

async function openCase() {
  fireEvent.click(await screen.findByRole('button', { name: sample.rmaCode }));
  await screen.findByText('PLM 防爆锁定 · 不可降级');
  return within(screen.getByRole('dialog'));
}

describe('客诉客退', () => {
  it('切换台账双视图和拆检看板，受控证据不进入图片元素', async () => {
    const { requests } = mount();
    expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['客诉台账', '拆检看板']);
    await screen.findByText(sample.title);
    change('搜索客诉台账', '外壳');
    await waitFor(() => expect(requests.mock.calls.some(([url]) => url.includes('keyword=' + encodeURIComponent('外壳')))).toBe(true));
    fireEvent.click(screen.getByRole('radio', { name: '卡片视图' }));
    const grid = await screen.findByRole('list', { name: '客诉证据网格' });
    expect(grid.querySelector('[data-slot="encrypted-fallback-card"][data-state="encrypted"]')).toBeTruthy();
    expect(within(grid).getByText('严重级别').nextElementSibling?.textContent).toBe('单台故障');
    expect(within(grid).getByText('SLA').nextElementSibling?.textContent).toBe('72h');
    expect(within(grid).getByText('归责定性').nextElementSibling?.textContent).toBe('待定性');
    fireEvent.click(screen.getByRole('radio', { name: '列表视图' }));
    expect(screen.getByRole('table', { name: '客诉台账' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: '拆检看板' }));
    expect(screen.getAllByRole('heading', { level: 2 }).map(el => el.textContent))
      .toEqual(['待分诊', '拆检分析', '已转纠正', '待发报告']);
    fireEvent.click(await screen.findByRole('button', { name: /RMA-41.*外壳松动/ }));
    await screen.findByRole('list', { name: '证据缩略图' });
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(document.querySelector('img')).toBeNull();
    expect(document.querySelector('[data-state="encrypted"]:not([data-compact])')).toBeTruthy();
  });

  it('校验客户代号，登记后直接展示防爆锁和受影响整机', async () => {
    const { posts } = mount('qms_engineer');
    fireEvent.click(button('登记客诉'));
    change('客诉标题', '退件分析');
    change('料号', 'P-A');
    expect(screen.getByText(/SLA 72h/)).toBeTruthy();
    expect(screen.getByText(/严禁填写手机号或邮箱/)).toBeTruthy();
    for (const invalid of ['qa@example.com', '0'.repeat(11)]) {
      change('脱敏客户代号', invalid);
      expect(screen.getByRole('alert').textContent).toContain('客户代号格式不合规');
      fireEvent.click(button('提交客诉'));
      expect(posts).not.toHaveBeenCalled();
    }
    change('脱敏客户代号', 'TEST_A');
    fireEvent.click(button('提交客诉'));
    await screen.findByText('受影响整机：样机甲');
    expect(screen.getByText('PLM 防爆锁定 · 不可降级')).toBeTruthy();
    expect(posts).toHaveBeenCalledWith('createRmaCase', expect.objectContaining({ customerRef: 'TEST_A', severity: 'single_unit' }));
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
  });

  it('粘贴图片、保留锁定证据并携带版本保存，转 CAPA 后允许回填及回传', async () => {
    const { posts } = mount();
    fireEvent.click(button('同步研发升级'));
    await screen.findByText('新增 CAPA 2 单');
    const dialog = await openCase();
    fireEvent.paste(dialog.getByLabelText('证据标题'), {
      clipboardData: { files: [new File(['a'], '现场.png', { type: 'image/png' })] },
    });
    await dialog.findByAltText('待添加图片');
    fireEvent.click(button('添加证据'));
    change('拆检记录', '复查连接件');
    fireEvent.click(button('保存拆检'));
    await dialog.findByText('拆检与证据已保存');
    expect(posts).toHaveBeenCalledWith('updateRmaTeardown', {
      id: 41, rowVersion: 7, status: 'open', blameCategory: 'pending', teardownNotes: '复查连接件',
      evidenceMediaJson: [sample.evidenceMediaJson[0], expect.objectContaining({ title: '现场.png', previewDataUrl: image })],
    });
    fireEvent.click(button('一键转 8D/CAPA'));
    await dialog.findByText('已转入纠正预防');
    expect(dialog.getByText('关联 CAPA · CAPA-A')).toBeTruthy();
    expect(posts).toHaveBeenCalledWith('escalateRmaToCapa', { id: 41, rowVersion: 8 });
    fireEvent.click(button('回填研发缺陷'));
    await dialog.findByText(/回填已延后/);
    expect(posts).toHaveBeenCalledWith('backfillPlmQualityIssue', { capaId: 81 });
    change('售后进度', '已发替换件');
    fireEvent.click(button('回传售后进度'));
    await dialog.findByText('售后进度 · 已发替换件');
  });

  it.each([false, true])('展示白名单报告并本地复算签发摘要，篡改状态 %s', async tamper => {
    const { posts, requests } = mount('qms_admin', tamper);
    const dialog = await openCase();
    change('对外根因摘要', '装配偏差');
    change('对外预防措施', '增加复检');
    fireEvent.click(button('生成脱敏对外报告'));
    const verify = await dialog.findByRole('button', { name: '离线验签复算' });
    expect(posts).toHaveBeenCalledWith('generateRmaExternalReport', {
      id: 41, rowVersion: 7, rootCauseSummary: '装配偏差', preventiveAction: '增加复检',
    });
    expect(dialog.getByText('根因摘要：装配偏差，已脱敏')).toBeTruthy();
    expect(dialog.getByText('PRF-A')).toBeTruthy();
    expect(document.body.textContent).not.toContain(sample.internalMemo);
    expect(button('导出 JSON')).toBeTruthy();
    requests.mockClear();
    fireEvent.click(verify);
    await dialog.findByText(tamper ? /验签不通过/ : /验签通过/);
    expect(requests).not.toHaveBeenCalled();
  });

  it('只读身份可查阅详情，隐匿全部写入入口', async () => {
    mount('qms_viewer');
    for (const name of ['登记客诉', '同步研发升级']) expect(screen.queryByRole('button', { name })).toBeNull();
    const dialog = await openCase();
    for (const name of ['添加证据', '保存拆检', '一键转 8D/CAPA', '回填研发缺陷', '生成脱敏对外报告', '回传售后进度']) {
      expect(dialog.queryByRole('button', { name })).toBeNull();
    }
    expect((dialog.getByLabelText('拆检记录') as HTMLTextAreaElement).readOnly).toBe(true);
  });

  it('服务端分页保留记录 ID 与总数，翻页 page=1 -> page=2 不二次切片', async () => {
    const { allItems, listUrls } = mountPagedLedger();
    await screen.findByText('客诉项-101');
    expect(screen.getByText(/^(?:(?:共|筛选出)\s*)?25\s*[项条]$/)).toBeTruthy();
    const table1 = screen.getByRole('table', { name: '客诉台账' });
    const idsPage1 = Array.from(table1.querySelectorAll<HTMLElement>('[data-record-id]')).map(el => el.dataset.recordId);
    expect(idsPage1).toEqual(allItems.slice(0, 20).map(item => String(item.id)));
    expect(screen.queryByText('客诉项-121')).toBeNull();

    fireEvent.click(button('下一页'));
    await screen.findByText('客诉项-121');
    const page2Call = listUrls.find(url => url.includes('page=2') && url.includes('pageSize=20'));
    expect(page2Call).toBeTruthy();
    const table2 = screen.getByRole('table', { name: '客诉台账' });
    const idsPage2 = Array.from(table2.querySelectorAll<HTMLElement>('[data-record-id]')).map(el => el.dataset.recordId);
    expect(idsPage2).toEqual(allItems.slice(20, 25).map(item => String(item.id)));
    expect(screen.getByText(/^(?:(?:共|筛选出)\s*)?25\s*[项条]$/)).toBeTruthy();
  });

  it('看板沿用台账筛选并独立翻页，返回时恢复卡片视图和原页码', async () => {
    const { listUrls, queries } = mountPagedLedger();
    await screen.findByText('客诉项-101');
    change('搜索客诉台账', '客诉项');
    await selectFilter('严重级别', '单台故障');
    await selectFilter('归责定性', '待定性');
    fireEvent.click(button('下一页'));
    await screen.findByText('客诉项-121');
    fireEvent.click(screen.getByRole('radio', { name: '卡片视图' }));
    const filters = { keyword: '客诉项', severity: 'single_unit', blameCategory: 'pending', pageSize: '20' };
    expect(queries().at(-1)).toEqual({ ...filters, page: '2' });

    listUrls.length = 0;
    switchTab('拆检看板');
    await screen.findByText('客诉项-101');
    const statuses = ['open', 'triage', 'teardown', 'capa_linked', 'report_ready'];
    expect(queries()).toHaveLength(statuses.length);
    for (const status of statuses) expect(queries()).toContainEqual({ ...filters, status, page: '1' });
    fireEvent.click(button('下一页'));
    await screen.findByText('客诉项-121');
    expect(queries().slice(statuses.length)).toEqual([{ ...filters, status: 'teardown', page: '2' }]);
    fireEvent.click(button('上一页'));
    await screen.findByText('客诉项-101');

    switchTab('客诉台账');
    const grid = await screen.findByRole('list', { name: '客诉证据网格' });
    expect(within(grid).getByText('客诉项-121')).toBeTruthy();
    expect(queries().at(-1)).toEqual({ ...filters, page: '2' });
    expect((screen.getByLabelText('搜索客诉台账') as HTMLInputElement).value).toBe('客诉项');
    expect(screen.getByRole('button', { name: /^严重级别/ }).textContent).toContain('单台故障');
    expect(screen.getByRole('button', { name: /^归责定性/ }).textContent).toContain('待定性');
  });

  it('拆检分析状态只请求匹配的泳道，已结案不发请求且可单独清除状态', async () => {
    const { listUrls, queries } = mountPagedLedger();
    await screen.findByText('客诉项-101');
    change('搜索客诉台账', '客诉项');
    await selectFilter('状态', '拆检分析');
    listUrls.length = 0;
    switchTab('拆检看板');
    const lane = screen.getByRole('heading', { name: '拆检分析' }).closest('section')!;
    await within(lane).findByText('客诉项-101');
    expect(queries().map(query => query.status)).toEqual(['teardown']);
    expect(screen.getAllByText('当前状态筛选为「拆检分析」，本泳道无交集')).toHaveLength(3);
    switchTab('客诉台账');
    await screen.findByText('客诉项-101');
    expect(queries().at(-1)?.status).toBe('teardown');
    await selectFilter('状态', '已结案');
    await screen.findByText('没有匹配的记录');
    listUrls.length = 0;
    switchTab('拆检看板');
    expect(screen.getByText('当前状态筛选为「已结案」，不在拆检泳道内')).toBeTruthy();
    expect(listUrls).toHaveLength(0);
    fireEvent.click(button('清除状态筛选'));
    await screen.findByText('客诉项-101');
    expect(queries()).toHaveLength(5);
    expect(queries().every(query => query.keyword === '客诉项' && query.page === '1')).toBe(true);
    expect(screen.queryByText(/本泳道无交集/)).toBeNull();
  });

  it('服务端单值分面筛选（severity/blameCategory/status）与重置', async () => {
    const seenParams: URLSearchParams[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const params = new URLSearchParams(url.split('?')[1] ?? '');
      seenParams.push(params);
      return Response.json({ data: { items: [sample], total: 1, page: 1, pageSize: 20 } });
    }));
    render(<RmaPage capabilities={computeQmsCapabilities(['qms_admin'])} />);
    await screen.findByText(sample.title);

    // Select severity = ex_safety, then select a second severity = batch_failure -> must normalize to single latest value
    fireEvent.click(screen.getByRole('button', { name: /^严重级别/ }));
    fireEvent.click(await screen.findByRole('option', { name: '防爆安全' }));
    await waitFor(() => {
      const last = seenParams.at(-1);
      expect(last?.get('severity')).toBe('ex_safety');
      expect(last?.get('page')).toBe('1');
    });
    fireEvent.click(screen.getByRole('option', { name: '批量失效' }));
    await waitFor(() => {
      const last = seenParams.at(-1);
      expect(last?.get('severity')).toBe('batch_failure');
      expect(last?.get('severity')).not.toContain(',');
      expect(last?.get('page')).toBe('1');
    });

    // Select blameCategory = design_defect
    fireEvent.click(screen.getByRole('button', { name: /^归责定性/ }));
    fireEvent.click(await screen.findByRole('option', { name: '设计缺陷' }));
    await waitFor(() => {
      const last = seenParams.at(-1);
      expect(last?.get('severity')).toBe('batch_failure');
      expect(last?.get('blameCategory')).toBe('design_defect');
      expect(last?.get('page')).toBe('1');
    });

    // Select status = teardown
    fireEvent.click(screen.getByRole('button', { name: /^状态/ }));
    fireEvent.click(await screen.findByRole('option', { name: '拆检分析' }));
    await waitFor(() => {
      const last = seenParams.at(-1);
      expect(last?.get('severity')).toBe('batch_failure');
      expect(last?.get('blameCategory')).toBe('design_defect');
      expect(last?.get('status')).toBe('teardown');
      expect(last?.get('page')).toBe('1');
    });

    // Reset all filters
    fireEvent.click(button('重置'));
    await waitFor(() => {
      const last = seenParams.at(-1);
      expect(last?.get('severity')).toBeNull();
      expect(last?.get('blameCategory')).toBeNull();
      expect(last?.get('status')).toBeNull();
      expect(last?.get('page')).toBe('1');
    });
  });

  it('快速连续搜索 A -> B 时中止旧请求且迟到响应不覆盖新结果', async () => {
    let signalA: AbortSignal | undefined;
    let resolveA!: (res: Response) => void;
    const caseA: QmsRmaCase = { ...sample, id: 901, rmaCode: 'RMA-901', title: '迟到的A结果' };
    const caseB: QmsRmaCase = { ...sample, id: 902, rmaCode: 'RMA-902', title: '搜索B命中' };
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      const params = new URLSearchParams(url.split('?')[1] ?? '');
      const keyword = params.get('keyword');
      if (keyword === 'A') {
        signalA = init?.signal ?? undefined;
        return new Promise<Response>(resolve => { resolveA = resolve; });
      }
      if (keyword === 'B') {
        return Promise.resolve(Response.json({ data: { items: [caseB], total: 1, page: 1, pageSize: 20 } }));
      }
      return Promise.resolve(Response.json({ data: { items: [sample], total: 1, page: 1, pageSize: 20 } }));
    }));
    render(<RmaPage capabilities={computeQmsCapabilities(['qms_admin'])} />);
    await screen.findByText(sample.title);

    change('搜索客诉台账', 'A');
    await waitFor(() => expect(signalA).toBeDefined());
    expect(signalA?.aborted).toBe(false);

    change('搜索客诉台账', 'B');
    await waitFor(() => expect(signalA?.aborted).toBe(true));
    await screen.findByText('搜索B命中');

    resolveA(Response.json({ data: { items: [caseA], total: 1, page: 1, pageSize: 20 } }));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(screen.getByText('搜索B命中')).toBeTruthy();
    expect(screen.queryByText('迟到的A结果')).toBeNull();
  });

  it('请求失败展示错误提示并支持点击重试恢复', async () => {
    let attempts = 0;
    vi.stubGlobal('fetch', vi.fn(async () => {
      attempts += 1;
      if (attempts === 1) {
        return Response.json({ error: { code: 'SERVER_ERROR', message: '客诉服务暂时异常' } }, { status: 500 });
      }
      return Response.json({ data: { items: [sample], total: 1, page: 1, pageSize: 20 } });
    }));
    render(<RmaPage capabilities={computeQmsCapabilities(['qms_admin'])} />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('客诉服务暂时异常');

    fireEvent.click(button('重试'));
    await screen.findByText(sample.title);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(attempts).toBe(2);
  });

  it('表格无嵌套 button，缩略图 onError 正常降级为 EncryptedFallbackCard', async () => {
    const unlocked: QmsRmaCase = {
      ...sample,
      id: 42,
      rmaCode: 'RMA-42',
      title: '外观划痕',
      evidenceMediaJson: [{ id: 'img-1', kind: 'image', title: '外观照片', locked: false, previewDataUrl: image, capturedAt: now }],
    };
    vi.stubGlobal('fetch', vi.fn(async () =>
      Response.json({ data: { items: [unlocked], total: 1, page: 1, pageSize: 20 } }),
    ));
    render(<RmaPage capabilities={computeQmsCapabilities(['qms_admin'])} />);
    await screen.findByText('外观划痕');
    const table = screen.getByRole('table', { name: '客诉台账' });
    expect(table.querySelector('button button')).toBeNull();
    expect(screen.getByRole('button', { name: 'RMA-42' })).toBeTruthy();

    const previewBtn = screen.getByRole('button', { name: '查看证据 RMA-42' });
    const img = within(previewBtn).getByRole('img', { name: '外观照片' });
    fireEvent.error(img);
    expect(within(previewBtn).queryByRole('img')).toBeNull();
    const fallback = previewBtn.querySelector('[data-slot="encrypted-fallback-card"][data-state="unavailable"]');
    expect(fallback).toBeTruthy();
    expect(previewBtn.textContent).toContain('无预览');
  });
});
