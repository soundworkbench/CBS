// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { setAccessControlApiClient } from '../src/client/access-control/accessControlApi';
import { IpdGovernanceConfigPanel } from '../src/client/admin-config/IpdGovernanceConfigPanel';
import { CreateProjectWizard } from '../src/client/ipd/CreateProjectWizard';
import { Step1DeliverablesView } from '../src/client/ipd/FormalReviewFlowSteps';
import { DEFAULT_IPD_TEMPLATES } from '../src/client/ipd/ipdClientTypes';
import { setIpdApiClient } from '../src/client/ipd/ipdEngineApi';
import { defaults } from '../src/server/admin-config/runtime';
import { PRODUCT_DEV_FLOW_DELIVERABLES, PRODUCT_DEV_FLOW_NODES } from '../src/shared/ipd/productDevFlowTemplate';
import { referenceAccept } from '../src/shared/ipd/reviewReferences';
import type { IpdTemplate } from '../src/shared/ipd/types';

afterEach(() => {
  cleanup();
  setAccessControlApiClient(null);
  setIpdApiClient(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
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

it('uploads, replaces and unlinks a PMO reference through template save, without deleting any file', async () => {
  const settings = defaults();
  const template: IpdTemplate = {
    ...DEFAULT_IPD_TEMPLATES[0], criteria: [], guardrails: [],
    nodes: PRODUCT_DEV_FLOW_NODES.filter(n => n.nodeKey === 'node_1_13'),
    deliverables: PRODUCT_DEV_FLOW_DELIVERABLES.filter(d => d.key === 'pdf26_1_13_1'),
  };
  const saves: IpdTemplate[] = [];
  const request = vi.fn(async ({ url, data }: { url: string; data?: any }) => {
    if (url === 'plmWorkbench:ipdTemplateAdminList') return { data: [template] };
    if (url === 'workbenchShell:attachmentsRegister') {
      return { data: { data: { id: 'file-' + data.filename, filename: data.filename, sizeBytes: 3, mimeType: data.mimeType } } };
    }
    if (url === 'plmWorkbench:ipdTemplateAdminSave') {
      saves.push(data);
      return { data: { ...data, lockVersion: saves.length } };
    }
    return { data: [] };
  });
  setAccessControlApiClient({ request } as any);
  render(<IpdGovernanceConfigPanel aiPolicy={settings.ipd_ai_prereview_policy} aiVersion={1}
    escalationPolicy={settings.escalation_policy} escalationVersion={1} busy={false} onSavePolicy={vi.fn()} />);
  const summary = await screen.findByText('评审交付件 · 参考模板');
  fireEvent.click(summary);
  const editor = within(summary.closest('details')!);
  const file = editor.getByLabelText('选择参考模板文件');
  expect(file.getAttribute('accept')).toBe(referenceAccept);
  const select = (filename: string) => fireEvent.change(file, { target: { files: [new File(['abc'], filename)] } });
  const save = async (version: number) => {
    fireEvent.click(screen.getByText('保存流程模板'));
    await within(screen.getByLabelText('IPD 流程模板与评审要素管理')).findByText('v' + version);
    return saves[version - 1].deliverables[0].referenceTemplate;
  };
  fireEvent.click(editor.getByText('上传参考模板'));
  select('测试.zip');
  await editor.findByRole('alert');
  expect(request.mock.calls.some(([req]) => req.url === 'workbenchShell:attachmentsRegister')).toBe(false);
  select('首次.doc');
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
  expect(editor.queryByText('更新.xlsx')).toBeNull();
  expect(await save(3)).toBeNull();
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
