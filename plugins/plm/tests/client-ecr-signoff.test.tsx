// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { SignoffPage } from '../src/client/plm/SignoffPage';
import { signoffTarget } from '../src/client/components/workbenchPanels';
import { preloadRoute } from '../src/client/components/RdWorkbenchApp';
import { SignoffReminderRules } from '../src/client/collab-ops/SignoffReminderRules';

afterEach(cleanup);

it('selects only explicit signoff routes, preserving ordinary ECR navigation', () => {
  expect(signoffTarget('/rd/plm/ecn/signoff/ECR%2D1', '')).toBe('ECR-1');
  expect(signoffTarget('/rd/plm/ecn', '?ecrId=23&mode=signoff')).toBe('23');
  expect(signoffTarget('/rd/plm/changes', '?ecrId=23&mode=signoff')).toBe('23');
  expect(signoffTarget('/rd/plm/changes/', '?mode=signoff&ecrId=ECR%2D1')).toBe('ECR-1');
  expect(signoffTarget('/rd/plm/changes', '?ecrId=23')).toBeUndefined();
  expect(signoffTarget('/rd/plm/bom', '?ecrId=23&mode=signoff')).toBeUndefined();
  expect(signoffTarget('/rd/plm/ecn', '?ecrId=23')).toBeUndefined();
});

it('preloads personal signoff on changes links and the original overview on its own route', async () => {
  expect(await preloadRoute('/rd/plm/changes?ecrId=23&mode=signoff')).toBe(SignoffPage);
  expect(await preloadRoute('/rd/overview')).toBe((await import('../src/client/components/OverviewView')).OverviewView);
});

it('posts the personal decision and updates all reviewers without fetching workbench data', async () => {
  const node = { nodeId: 'n1', status: 'pending', mine: true, assigneeName: '测试甲', roleLabel: '质量' };
  const ecr = { ecrNo: 'ECR-1', title: '样品换料', status: 'in_review', beforeChangeDesc: '原材料',
    targetMaterials: [], affectedProducts: [], reviewNodes: [node,
      { ...node, nodeId: 'n2', mine: false, assigneeName: '测试乙' }] };
  const request = vi.fn(async ({ method }) => {
    if (method === 'post') node.status = 'approved';
    return { data: { data: method === 'post' ? { ok: true } : ecr } };
  });
  const ui = render(<SignoffPage client={{ request } as any} ecrId="ECR-1" />);
  expect(await ui.findByText('原材料')).toBeTruthy();
  expect(ui.getByText('预计周期').nextElementSibling?.textContent).toBe('—');
  expect(ui.getByText('测试乙')).toBeTruthy();
  expect(ui.getAllByRole('button')).toHaveLength(2);
  fireEvent.change(ui.getByLabelText('会签意见'), { target: { value: '检查通过' } });
  fireEvent.click(ui.getByRole('button', { name: '同意变更' }));
  await ui.findByText('本人已签批');
  expect(request).toHaveBeenNthCalledWith(2, expect.objectContaining({
    url: 'plmWorkbench:plmEcrSignoffDecision', data: { ecrNo: 'ECR-1', nodeId: 'n1', decision: 'approved', comment: '检查通过' },
  }));
  expect(request).toHaveBeenCalledTimes(3);
  expect(ui.queryAllByRole('button')).toHaveLength(0);
});

it.each([undefined, null, {}])('renders an empty audit list for incomplete logs (%j)', async logs => {
  const request = vi.fn(async () => ({ data: { data: {
    enabled: false, rule: { version: 0, dry_run: true, daily: true, immediate: true }, logs,
  } } }));
  const ui = render(<SignoffReminderRules client={{ request } as any} />);
  expect(await ui.findByText('暂无记录')).toBeTruthy();
  expect(ui.getByText('保存规则')).toBeTruthy();
});

it('keeps reminder controls spaced and the audit heading aligned outside the scroll area', async () => {
  const request = vi.fn(async () => ({ data: { data: {
    enabled: false, rule: { version: 1, dry_run: true, daily: true, immediate: true }, logs: [],
  } } }));
  const ui = render(<SignoffReminderRules client={{ request } as any} />);
  const audit = await ui.findByRole('heading', { name: '催办审计记录' });
  const card = ui.getByRole('heading', { name: '工程变更会签催办' }).closest('section')!;
  expect(card.style.padding).toBe('20px');
  expect(card.style.borderRadius).toBe('8px');
  expect(card.style.gap).toBe('16px');
  expect(ui.getAllByRole('switch')).toHaveLength(7);
  expect(ui.getByRole('switch', { name: '启用部门通告', checked: false })).toBeTruthy();
  expect(ui.getByRole('switch', { name: '部门通告仅预演', checked: true })).toBeTruthy();
  expect(ui.getByRole('switch', { name: '任务指派通知', checked: false })).toBeTruthy();
  expect(ui.getByRole('switch', { name: '任务指派仅预演', checked: true })).toBeTruthy();
  const switches = ui.getAllByRole('switch', { name: /^(发起会签时提醒|定时催办（北京时间 09:00）|仅预演)$/ });
  expect(switches).toHaveLength(3);
  const row = switches[0].closest('label')!.parentElement!;
  expect(parseFloat(row.style.gap)).toBeGreaterThanOrEqual(12);
  for (const control of switches) {
    const label = control.closest('label')!;
    expect(label.parentElement).toBe(row);
    expect(label.style.gap).toBe('8px');
  }
  expect(ui.getByRole('group', { name: '催办频率' }).style.padding).toBe('12px');
  expect(audit.parentElement).toBe(card);
  const collectionView = audit.nextElementSibling as HTMLElement;
  expect(collectionView.getAttribute('data-slot')).toBe('collection-view');
  expect(collectionView.textContent).toContain('暂无记录');
});

it('defaults legacy rules to workdays and saves both frequency choices', async () => {
  const rule = { version: 1, dry_run: true, daily: true, immediate: true };
  const request = vi.fn(async ({ data }) => ({ data: { data: {
    enabled: false, rule: data ? { ...data, version: data.version + 1 } : rule, logs: [],
  } } }));
  const ui = render(<SignoffReminderRules client={{ request } as any} />);
  expect(await ui.findByRole('radio', { name: '仅工作日', checked: true })).toBeTruthy();
  fireEvent.click(ui.getByLabelText('每日'));
  fireEvent.click(ui.getByText('保存规则'));
  await ui.findByText('催办规则已保存');
  expect(request).toHaveBeenNthCalledWith(2, expect.objectContaining({
    url: 'plmWorkbench:plmEcrReminderConfigure', data: { ...rule, workdaysOnly: false },
  }));
  expect(ui.getByRole('radio', { name: '每日', checked: true })).toBeTruthy();
  fireEvent.click(ui.getByLabelText('仅工作日'));
  fireEvent.click(ui.getByText('保存规则'));
  await ui.findByText('催办规则已保存');
  expect(request).toHaveBeenNthCalledWith(3, expect.objectContaining({
    data: { ...rule, version: 2, workdaysOnly: true },
  }));
});

it('uses the preview-only action from the administration panel', async () => {
  const request = vi.fn(async ({ method }) => ({ data: { data: method === 'post' ? { pending: 3 } : {
    enabled: false, rule: { version: 0, dry_run: true, daily: true, immediate: true }, logs: [],
  } } }));
  const ui = render(<SignoffReminderRules client={{ request } as any} />);
  fireEvent.click(await ui.findByText('预演未签催办'));
  await waitFor(() => expect(ui.getByText(/待签 3 个节点/)).toBeTruthy());
  expect(request).toHaveBeenNthCalledWith(2, expect.objectContaining({ data: { dry_run: true } }));
});
