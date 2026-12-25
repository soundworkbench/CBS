// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { setAccessControlApiClient } from '../src/client/access-control/accessControlApi';
import { AccessControlProvider } from '../src/client/access-control/AccessControlContext';
import { ConfigCenter } from '../src/client/admin-config/ConfigCenter';
import { IpdGovernanceConfigPanel } from '../src/client/admin-config/IpdGovernanceConfigPanel';
import { ReviewsView } from '../src/client/ipd-ops/ReviewsView';
import { CreateProjectWizard } from '../src/client/ipd/CreateProjectWizard';
import { Step1DeliverablesView } from '../src/client/ipd/FormalReviewFlowSteps';
import { DEFAULT_IPD_TEMPLATES } from '../src/client/ipd/ipdClientTypes';
import { setIpdApiClient } from '../src/client/ipd/ipdEngineApi';
import { defaults } from '../src/server/admin-config/runtime';
import { computeWorkbenchCapabilities } from '../src/shared/access-control/types';
import { PRODUCT_DEV_FLOW_DELIVERABLES, PRODUCT_DEV_FLOW_NODES } from '../src/shared/ipd/productDevFlowTemplate';
import { referenceAccept } from '../src/shared/ipd/reviewReferences';
import type { IpdTemplate } from '../src/shared/ipd/types';
import { chooseOption } from './rd-select';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  setAccessControlApiClient(null);
  setIpdApiClient(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each(['rd_pmo', ' PMO ', 'admin', 'rd_member'])('gates the review reference shortcut for %s', role => {
  const profile = { userId: 'test', roles: [role], ...computeWorkbenchCapabilities([role]) };
  if (role === ' PMO ') profile.standardRoles = [];
  const navigate = vi.fn();
  setAccessControlApiClient({ request: vi.fn().mockResolvedValue({ data: {} }) } as any);
  render(<AccessControlProvider initialProfile={profile}>
    <ReviewsView onNavigatePath={navigate} initialFlows={{
      items: [], total: 0, facets: {
        byStage: { 概念: 0, 计划: 0, 开发: 0, 验证: 0, 试产: 0, 发布: 0 },
        byStatus: { not_started: 0, in_progress: 0, pre_review: 0, done: 0, blocked: 0 },
        byApprovalStatus: { none: 0, pending: 0, approved: 0, rejected: 0, expired: 0, cancelled: 0 },
        byVetoStatus: { pass: 0, veto_blocked: 0, pending: 0 },
      },
    }} />
  </AccessControlProvider>);
  const button = screen.queryByRole('button', { name: '参考模板管理' });
  if (role === 'rd_member') {
    expect(button).toBeNull();
    return;
  }
  expect(button?.closest('header')?.textContent).toContain('阶段评审');
  fireEvent.click(button!);
  expect(navigate).toHaveBeenCalledWith('/plm/admin?tab=config&section=governance&focus=review-references');
});

it('restores the saved governance template, opens configured files and focuses empty references on direct entry', async () => {
  const base: IpdTemplate = {
    ...DEFAULT_IPD_TEMPLATES[0], criteria: [], guardrails: [],
    nodes: PRODUCT_DEV_FLOW_NODES.filter(n => n.nodeKey === 'node_1_13'),
    deliverables: PRODUCT_DEV_FLOW_DELIVERABLES.filter(d => d.key === 'pdf26_1_13_1'),
  };
  const configured = { ...base, templateKey: 'custom', name: '合成流程',
    deliverables: [{ ...base.deliverables[0], referenceTemplate: { attachmentId: 'sample', fileName: '示例.doc' } }] };
  const request = vi.fn(async ({ url, data }: { url: string; data?: IpdTemplate }) => {
    if (url === 'plmWorkbench:adminConfigList') return { data: { settings: defaults(), versions: {}, history: [] } };
    if (url === 'plmWorkbench:ipdTemplateAdminList') return { data: [base, configured] };
    if (url === 'plmWorkbench:ipdTemplateAdminSave') return { data: { ...data, lockVersion: 2 } };
    throw new Error(url);
  });
  setAccessControlApiClient({ request } as any);
  const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView');
  window.history.replaceState({ saved: true }, '', '/plm/admin?tab=config&section=governance&focus=review-references#config');
  const page = render(<ConfigCenter />);
  const empty = await screen.findByText('已配置 0 份');
  expect(empty.closest('details')?.open).toBe(true);
  expect(scroll).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
  fireEvent.click(screen.getByText('变更回退'));
  expect(Object.fromEntries(new URLSearchParams(window.location.search))).toEqual({
    tab: 'config', template: base.templateKey,
  });
  expect(screen.getByText('暂无变更记录')).toBeTruthy();
  fireEvent.click(screen.getByText('研发治理'));
  await chooseOption(await screen.findByLabelText('选择流程模板'), 'custom');
  fireEvent.click(screen.getByText('保存流程模板'));
  await screen.findByText('已保存流程模板：合成流程');
  const query = new URLSearchParams(window.location.search);
  expect(Object.fromEntries(query)).toEqual({ tab: 'config', section: 'governance', template: 'custom' });
  expect(window.location.hash).toBe('#config');
  expect(window.history.state).toEqual({ saved: true });
  page.unmount();
  render(<ConfigCenter />);
  const badge = await screen.findByText('已配置 1 份');
  expect(screen.getByLabelText('选择流程模板').getAttribute('data-value')).toBe('custom');
  expect(badge.closest('summary')).toBeTruthy();
  expect(badge.getAttribute('data-tone')).toBe('ok');
  const details = badge.closest('details')!;
  expect(details.open).toBe(true);
  expect(within(details).getByText('示例.doc')).toBeTruthy();
  expect(within(details).getByText('参考模板')).toBeTruthy();
});

it('orders the nine fallback and shuffled wizard cards with separate descriptions', () => {
  const descriptions = [
    '自主创新产品开发', '市场跟随/产品仿制开发', '现有产品迭代优化', '客户需求定制开发',
    '前沿技术探索验证', '独立软件研发', '公共模块复用开发', '公共研发支撑、专项支援与非立项研发任务',
    '旧 7 阶段标准模板（立项至发布MP）',
  ];
  expect(DEFAULT_IPD_TEMPLATES.map(t => t.description)).toEqual(descriptions);
  expect(DEFAULT_IPD_TEMPLATES.map(t => t.sortOrder)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  render(<CreateProjectWizard open defaultName="合成项目" onClose={vi.fn()}
    templates={[...DEFAULT_IPD_TEMPLATES].reverse()} />);
  fireEvent.click(screen.getByTestId('wizard-btn-next'));
  const cards = screen.getAllByTestId(/^wizard-template-/);
  expect(cards[7].firstElementChild?.textContent).toBe('公共研发任务流程（3阶段·3节点）');
  expect(cards[8].dataset.testid).toBe('wizard-template-ipd_v1_standard');
  expect(cards.map(card => card.lastElementChild?.textContent)).toEqual(descriptions);
  expect(cards[0].getAttribute('aria-pressed')).toBe('true');
  expect(cards[0].parentElement?.style.gridTemplateColumns).toBe('repeat(2, minmax(0, 1fr))');
  for (const card of cards) expect(card.firstElementChild?.textContent).toMatch(/\d+阶段·\d+节点/);
});

it('autosaves uploads, replacements and unlinks without deleting files or saving other draft edits', async () => {
  const settings = defaults();
  const template: IpdTemplate = {
    ...DEFAULT_IPD_TEMPLATES[0], criteria: [], guardrails: [],
    nodes: PRODUCT_DEV_FLOW_NODES.filter(n => n.nodeKey === 'node_1_13'),
    deliverables: PRODUCT_DEV_FLOW_DELIVERABLES.filter(d => d.key === 'pdf26_1_13_1'),
  };
  const saves: { referenceTemplate: unknown; lockVersion: number }[] = [];
  let failRemoval = true;
  const request = vi.fn(async ({ url, data }: { url: string; data?: any }) => {
    if (url === 'plmWorkbench:ipdTemplateAdminList') return { data: [template] };
    if (url === 'workbenchShell:attachmentsRegister') {
      return { data: { data: { id: 'file-' + data.filename, filename: data.filename, sizeBytes: 3, mimeType: data.mimeType } } };
    }
    if (url === 'plmWorkbench:ipdTemplateReferenceSave') {
      if (data.referenceTemplate === null && failRemoval) {
        failRemoval = false;
        throw new Error('模板已更新，请刷新后重试');
      }
      saves.push(data);
      return { data: { referenceTemplate: data.referenceTemplate, lockVersion: saves.length } };
    }
    if (url === 'plmWorkbench:ipdTemplateAdminSave') return { data: { ...data, lockVersion: data.lockVersion + 1 } };
    return { data: [] };
  });
  setAccessControlApiClient({ request } as any);
  render(<IpdGovernanceConfigPanel aiPolicy={settings.ipd_ai_prereview_policy} aiVersion={1}
    escalationPolicy={settings.escalation_policy} escalationVersion={1} busy={false} onSavePolicy={vi.fn()} />);
  const summary = await screen.findByText('评审交付件 · 参考模板');
  fireEvent.change(screen.getByLabelText('模板级阻断阈值'), { target: { value: '9' } });
  fireEvent.click(summary);
  const editor = within(summary.closest('details')!);
  const file = editor.getByLabelText('选择参考模板文件');
  expect(file.getAttribute('accept')).toBe(referenceAccept);
  const select = (filename: string) => fireEvent.change(file, { target: { files: [new File(['abc'], filename)] } });
  const save = async (version: number) => {
    await within(screen.getByLabelText('IPD 流程模板与评审要素管理')).findByText('v' + version);
    expect(editor.getByText('已自动保存')).toBeTruthy();
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      url: 'plmWorkbench:ipdTemplateReferenceSave', method: 'POST',
      data: { templateKey: template.templateKey, deliverableKey: 'pdf26_1_13_1',
        lockVersion: version - 1, referenceTemplate: saves[version - 1].referenceTemplate },
    }));
    expect(request.mock.calls.some(([req]) => req.url === 'plmWorkbench:ipdTemplateAdminSave')).toBe(false);
    return saves[version - 1].referenceTemplate;
  };
  fireEvent.click(editor.getByText('上传参考模板'));
  select('测试.zip');
  await editor.findByRole('alert');
  expect(request.mock.calls.some(([req]) => req.url === 'workbenchShell:attachmentsRegister')).toBe(false);
  select('首次.doc');
  expect(editor.getByText('保存中…')).toBeTruthy();
  expect(screen.getByText('保存流程模板').hasAttribute('disabled')).toBe(true);
  await editor.findByText('首次.doc');
  expect(editor.getByText('参考模板')).toBeTruthy();
  expect(request).toHaveBeenCalledWith(expect.objectContaining({
    url: 'workbenchShell:attachmentsRegister', method: 'POST',
    data: expect.objectContaining({ filename: '首次.doc', contentBase64: 'YWJj', visibility: 'domain',
      domain: 'plm_review_ref_templates', entityId: template.templateKey, mimeType: 'application/octet-stream' }),
  }));
  expect(await save(1)).toMatchObject({ attachmentId: 'file-首次.doc', fileName: '首次.doc' });
  fireEvent.click(editor.getByText('替换'));
  select('更新.xlsx');
  await editor.findByText('更新.xlsx');
  expect(await save(2)).toMatchObject({ fileName: '更新.xlsx' });
  fireEvent.click(editor.getByText('移除'));
  expect((await editor.findByRole('alert')).textContent).toContain('未保存，模板已更新');
  expect(editor.getByText('更新.xlsx')).toBeTruthy();
  fireEvent.click(editor.getByText('移除'));
  expect(await save(3)).toBeNull();
  expect(editor.queryByText('更新.xlsx')).toBeNull();
  fireEvent.click(screen.getByText('保存流程模板'));
  await screen.findByText('已保存流程模板：' + template.name);
  expect(request).toHaveBeenCalledWith(expect.objectContaining({
    url: 'plmWorkbench:ipdTemplateAdminSave', method: 'POST',
    data: expect.objectContaining({ lockVersion: 3, maxRegularFailBeforeBlock: 9,
      deliverables: [expect.objectContaining({ referenceTemplate: undefined })] }),
  }));
  expect(request.mock.calls.some(([req]) => req.url === 'workbenchShell:attachmentsDelete')).toBe(false);
});

it('downloads the reference in Step 1 using its original filename without treating it as submitted', async () => {
  const request = vi.fn().mockResolvedValue({ data: new Blob(['sample']) });
  setIpdApiClient({ request } as any);
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const url = class extends URL {
    static createObjectURL = () => 'blob:sample';
    static revokeObjectURL = vi.fn();
  };
  vi.stubGlobal('URL', url);
  vi.useFakeTimers();
  try {
    render(<Step1DeliverablesView projectId="TEST" readonly savingKey={null} onNext={vi.fn()} onVerify={vi.fn()}
      onDeleteAttachment={vi.fn()} onUpload={vi.fn()} onDownloadError={vi.fn()} deliverables={[{
        id: null, nodeKey: 'node_1_13', projectId: 'TEST', deliverableName: '产品开发项目任务书',
        isRequired: true, status: 'pending', lastVerifiedStatus: 'pending', artifactKind: 'document', artifactRefId: '',
        contentMarkdown: null, artifactUrl: null, aiDraftMeta: null, updatedAt: null, lockVersion: 0,
        referenceTemplate: { attachmentId: 'sample', fileName: '产品开发任务书.docx' },
      }]} />);
    expect(screen.getByText('参考模板')).toBeTruthy();
    expect(screen.getByText('产品开发任务书.docx')).toBeTruthy();
    expect(screen.getByText('暂未上传附件')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '下载参考模板' }));
    await vi.runAllTimersAsync();
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      url: 'workbenchShell:attachmentsGet', params: { id: 'sample' }, responseType: 'blob',
    }));
    expect(click).toHaveBeenCalledOnce();
    expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe('产品开发任务书.docx');
    expect(url.revokeObjectURL).toHaveBeenCalledWith('blob:sample');
  } finally {
    vi.useRealTimers();
  }
});
