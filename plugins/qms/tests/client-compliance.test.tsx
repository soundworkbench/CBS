// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { computeQmsCapabilities } from '../src/shared/roles';
import { AuditsPage } from '../src/client/pages/AuditsPage';
import { DocumentsPage } from '../src/client/pages/DocumentsPage';

beforeAll(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const doc = {
  id: 7, rowVersion: 5, docCode: 'DOC-A', title: '检验程序', revision: 'B', status: 'draft',
  docLevel: 'procedure', plmFileId: 'FILE-A', plmDocRev: 'R2', reviewCycleDays: 90, contentSummary: '新版摘要',
};
const old = { ...doc, id: 6, revision: 'A', status: 'obsolete', title: '历史程序', contentSummary: '旧版正文禁止呈现' };
const plan = {
  id: 12, rowVersion: 4, auditCode: 'AUD-A', title: '年度监督', auditType: 'external_surveillance',
  status: 'in_progress', standardSet: 'combined', plannedDate: '2026-05-01', closureRatePct: 62.5,
  readOnlyPackEnabled: true, packEvidenceCodesJson: ['DOC-A', 'PROOF-A'],
  checklistJson: [{ clauseCode: '7.5', clauseTitle: '成文信息控制', result: 'pending' }],
};
const finding = {
  id: 21, rowVersion: 8, findingCode: 'AFD-A', auditCode: plan.auditCode, clauseCode: '7.5',
  severity: 'major_nc', status: 'open', description: '缺少签批', createdBy: '内部人员信息',
};

function fixture(enabled = true) {
  const posts = vi.fn();
  const reads = vi.fn();
  let linked = false;
  const audit = { ...plan, readOnlyPackEnabled: enabled };
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const [action, query] = url.replace('/api/qmsWorkbench:', '').split('?');
    const params = new URLSearchParams(query);
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    if (init.method === 'POST') posts(action, body);
    else reads(action, Object.fromEntries(params));
    const json = (data: unknown) => Response.json({ data });
    const list = (...items: unknown[]) => json({ items, total: items.length, page: 1, pageSize: 20 });
    switch (action) {
      case 'listControlledDocs': return params.get('dueReviewOnly') === 'true'
        ? list({ ...doc, status: 'effective', nextReviewAt: '2020-03-01' }) : list(old, doc);
      case 'getControlledDoc': return params.get('id') === '6'
        ? json({ obsoleteBlocked: true, item: old, replacement: doc })
        : json({ obsoleteBlocked: false, item: doc });
      case 'createControlledDoc': return json({ item: { ...doc, ...body } });
      case 'publishControlledDoc': return json({ item: { ...doc, status: 'effective' }, training: { dispatchedCount: 3 } });
      case 'listAudits': return list(audit);
      case 'getAudit': return json({ item: audit, findings: [finding] });
      case 'createAudit':
      case 'updateAuditChecklist': return json({ item: { ...audit, ...body } });
      case 'listAuditFindings': return list(linked ? { ...finding, status: 'capa_linked', linkedCapaCode: 'CAPA-A' } : finding);
      case 'createAuditFinding': return json({ item: { ...finding, ...body } });
      case 'escalateFindingToCapa':
        linked = true;
        return json({ item: { ...finding, linkedCapaCode: 'CAPA-A' }, capa: { capaCode: 'CAPA-A' } });
      case 'getAuditReadOnlyPack': return json({
        audit, findings: [finding], documents: [doc, { ...doc, docCode: 'DOC-AB', title: '未列入白名单' }],
        decisionProofs: [{ proofCode: 'PROOF-A', decisionType: 'inspection_release', verdict: 'pass',
          trustLevel: 'certified_rule', ruleVersion: 'V2', issuedAt: '2026-04-29', canonicalSha256: '摘要指纹',
          inputSnapshotJson: '内部快照' }, { proofCode: 'PROOF-AB' }],
      });
      default: throw new Error(action);
    }
  });
  return { reads, posts };
}

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const tab = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const capabilities = (role: string) => computeQmsCapabilities([role]);

describe('体系文件', () => {
  it('只读文库与复审提醒切换，作废版本只显示降级卡片，原抽屉打开现行版', async () => {
    const { reads, posts } = fixture();
    render(<DocumentsPage capabilities={capabilities('qms_viewer')} />);
    expect(screen.getAllByRole('tab').map(t => t.textContent)).toEqual(['受控文库', '复审提醒']);
    expect(screen.queryByRole('button', { name: '新建受控文件' })).toBeNull();
    await screen.findByText('FILE-A · R2');
    tab('复审提醒');
    await screen.findByText('已超期');
    expect(reads).toHaveBeenCalledWith('listControlledDocs', expect.objectContaining({ dueReviewOnly: 'true' }));
    tab('受控文库');
    fireEvent.click(await screen.findByText('历史程序'));
    const warning = await screen.findByText('该旧版已作废回收，普通成员禁止查看/下载正文');
    expect(warning.closest('[data-slot="encrypted-fallback-card"]')).toBeTruthy();
    expect(document.body.textContent).not.toContain(old.contentSummary);
    click('查看现行版本');
    await screen.findByText('新版摘要');
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: '签批生效并作废旧版' })).toBeNull();
    expect(posts).not.toHaveBeenCalled();
  });

  it('管理员带详情版本号签批并触发培训', async () => {
    const { posts } = fixture();
    render(<DocumentsPage capabilities={capabilities('qms_admin')} />);
    const row = await screen.findByRole('row', { name: /检验程序/ });
    fireEvent.click(within(row).getByRole('button', { name: 'DOC-A' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: '同步触发培训签收' }));
    click('签批生效并作废旧版');
    await screen.findByText(/已派发 3 项培训签收/);
    expect(posts).toHaveBeenCalledWith('publishControlledDoc', { id: 7, rowVersion: 5, triggerTraining: true });
  });

  it('切换复审提醒与受控文库时保留兼容筛选并恢复原条件，且无嵌套按钮', async () => {
    const { reads } = fixture();
    const { container } = render(<DocumentsPage capabilities={capabilities('qms_engineer')} />);
    await screen.findByText('FILE-A · R2');
    expect(container.querySelector('.qms-table-shell')).toBeNull();
    expect(container.querySelector('button button')).toBeNull();

    fireEvent.change(screen.getByRole('searchbox', { name: '搜索受控文库' }), { target: { value: '检验' } });
    fireEvent.click(screen.getByRole('button', { name: '层级' }));
    fireEvent.click(await screen.findByRole('option', { name: '程序文件' }));
    fireEvent.click(screen.getByRole('button', { name: '状态' }));
    fireEvent.click(await screen.findByRole('option', { name: '草稿' }));
    await screen.findByText('FILE-A · R2');
    expect(reads).toHaveBeenLastCalledWith('listControlledDocs', expect.objectContaining({
      keyword: '检验', docLevel: 'procedure', status: 'draft', page: '1',
    }));

    tab('复审提醒');
    await screen.findByText('已锁定生效状态（30 天内待复审）');
    expect(screen.getByRole('searchbox', { name: '搜索复审提醒' })).toHaveProperty('value', '检验');
    expect(screen.queryByRole('button', { name: /状态/ })).toBeNull();
    const dueCall = reads.mock.calls.at(-1)?.[1] as Record<string, string>;
    expect(dueCall).toMatchObject({ dueReviewOnly: 'true', keyword: '检验', docLevel: 'procedure', page: '1' });
    expect(dueCall.status).toBeUndefined();
    expect(container.querySelector('button button')).toBeNull();

    tab('受控文库');
    await screen.findByText('FILE-A · R2');
    expect(screen.getByRole('searchbox', { name: '搜索受控文库' })).toHaveProperty('value', '检验');
    expect(reads).toHaveBeenLastCalledWith('listControlledDocs', expect.objectContaining({
      keyword: '检验', docLevel: 'procedure', status: 'draft', page: '1',
    }));
  });

  it('工程师可新建草稿并提交成对图档基线', async () => {
    const { posts } = fixture();
    render(<DocumentsPage capabilities={capabilities('qms_engineer')} />);
    click('新建受控文件');
    change('文件编号', 'DOC-C');
    change('版本', 'C');
    change('标题', '受控手册');
    change('PLM 图档编号', 'FILE-C');
    expect((screen.getByRole('button', { name: '保存草稿' }) as HTMLButtonElement).disabled).toBe(true);
    change('PLM 图档版本', 'V1');
    click('保存草稿');
    await screen.findByText(/已保存草稿 DOC-C/);
    expect(posts).toHaveBeenCalledWith('createControlledDoc', expect.objectContaining({
      docCode: 'DOC-C', revision: 'C', plmFileId: 'FILE-C', plmDocRev: 'V1',
    }));
  });
});

describe('内外审核', () => {
  it('三个页签，计划抽屉条款打标并保存迎审白名单与开关', async () => {
    const { posts } = fixture(false);
    render(<AuditsPage capabilities={capabilities('qms_engineer')} />);
    expect(screen.getAllByRole('tab').map(t => t.textContent)).toEqual(['审核计划', '不符合项', '迎审资料']);
    const row = await screen.findByRole('row', { name: /年度监督/ });
    expect(row.textContent).toContain('62.5%');
    fireEvent.click(row);
    fireEvent.keyDown(await screen.findByLabelText('条款打标 7.5'), { key: 'ArrowDown' });
    fireEvent.click(await screen.findByRole('option', { name: '符合' }));
    change('白名单证据编号', 'DOC-C\nPROOF-A\nDOC-C');
    fireEvent.click(screen.getByRole('checkbox', { name: '启用只读迎审资料包' }));
    click('保存检查表与迎审配置');
    await screen.findByText(/已保存检查表与迎审配置/);
    expect(posts).toHaveBeenCalledWith('updateAuditChecklist', { id: 12, rowVersion: 4, readOnlyPackEnabled: true,
      packEvidenceCodesJson: ['DOC-C', 'PROOF-A'], checklistJson: [{ ...plan.checklistJson[0], result: 'conform' }] });
  });

  it('新建计划，登记不符合项并按发现项版本转入 CAPA', async () => {
    const { posts } = fixture();
    render(<AuditsPage capabilities={capabilities('qms_engineer')} />);
    click('新建审核计划');
    change('项目名称', '过程审核');
    change('计划日期', '2026-06-01');
    click('保存审核计划');
    await screen.findByText(/已新建审核计划/);
    expect(posts).toHaveBeenCalledWith('createAudit', expect.objectContaining({ title: '过程审核', plannedDate: '2026-06-01' }));
    tab('不符合项');
    click('登记不符合项');
    fireEvent.change(await screen.findByLabelText('问题描述'), { target: { value: '缺少签批' } });
    click('保存不符合项');
    await screen.findByText(/已登记不符合项/);
    expect(posts).toHaveBeenCalledWith('createAuditFinding', expect.objectContaining({
      auditId: 12, clauseCode: '7.5', rowVersion: 4, description: '缺少签批',
    }));
    const row = await screen.findByRole('row', { name: /严重不符合/ });
    fireEvent.click(within(row).getByRole('button', { name: '转为 8D/CAPA' }));
    await screen.findByText('CAPA-A');
    expect(posts).toHaveBeenCalledWith('escalateFindingToCapa', { findingId: 21, rowVersion: 8 });
    expect(screen.queryByRole('button', { name: '转为 8D/CAPA' })).toBeNull();
  });

  it('外审员仅能读取资料包白名单内的文档与凭证，无写操作', async () => {
    const { posts, reads } = fixture();
    render(<AuditsPage capabilities={capabilities('qms_auditor')} />);
    expect(screen.queryByRole('button', { name: '新建审核计划' })).toBeNull();
    tab('不符合项');
    await screen.findByText('严重不符合');
    expect(screen.queryByRole('button', { name: /登记不符合项|转为/ })).toBeNull();
    tab('迎审资料');
    await screen.findByText(/摘要指纹/);
    expect(reads).toHaveBeenCalledWith('getAuditReadOnlyPack', { id: '12' });
    expect(screen.getByText('新版摘要')).toBeTruthy();
    expect(screen.getByText('缺少签批')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/内部快照|内部人员信息|未列入白名单|PROOF-AB|major_nc|inspection_release/);
    expect(screen.queryByRole('button')).toBeNull();
    expect(posts).not.toHaveBeenCalled();
  });

  it('未开启迎审时隔离资料，管理员在迎审页也看不到写按钮', async () => {
    const { reads } = fixture(false);
    render(<AuditsPage capabilities={capabilities('qms_admin')} />);
    tab('迎审资料');
    await screen.findByText(/受控资料已隔离/);
    expect(reads).not.toHaveBeenCalledWith('getAuditReadOnlyPack', expect.anything());
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('切页签动态切换页首主动作、撤除多余工具条且两张表零嵌套按钮', async () => {
    fixture();
    const { container } = render(<AuditsPage capabilities={capabilities('qms_engineer')} />);
    await screen.findByRole('row', { name: /年度监督/ });
    const header = container.querySelector('header');
    expect(header).toBeTruthy();
    expect(within(header!).getByRole('button', { name: '新建审核计划' })).toBeTruthy();
    expect(within(header!).queryByRole('button', { name: '登记不符合项' })).toBeNull();
    expect(container.querySelector('.qms-table-shell')).toBeNull();
    expect(container.querySelector('button button')).toBeNull();
    const closureHeader = screen.getByRole('columnheader', { name: '整改闭环率' });
    expect(closureHeader.getAttribute('align')).toBe('right');

    tab('不符合项');
    await screen.findByRole('row', { name: /严重不符合/ });
    expect(within(header!).getByRole('button', { name: '登记不符合项' })).toBeTruthy();
    expect(within(header!).queryByRole('button', { name: '新建审核计划' })).toBeNull();
    expect(container.querySelector('[data-slot="workbench-data-table-toolbar"]')).toBeNull();
    expect(container.querySelector('button button')).toBeNull();

    tab('迎审资料');
    await screen.findByText(/摘要指纹/);
    expect(within(header!).queryByRole('button')).toBeNull();
  });
});
