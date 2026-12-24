// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { AccessControlProvider } from '../src/client/access-control/AccessControlContext';
import { computeWorkbenchCapabilities } from '../src/shared/access-control';
import { EcrQuickSignoff } from '../src/client/plm/EcrQuickSignoff';
import { PlmEcrDetailContent } from '../src/client/plm/PlmEcrDetail';
import { PlmView } from '../src/client/plm/PlmView';
import { usePlmEcrActions } from '../src/client/plm/usePlmEcrActions';
import { signoffPlmEcrNode } from '../src/client/plm/plmApi';
import { inspectOptions } from './rd-select';
import { SAMPLE_ECR } from './ecr-sample';

vi.mock('../src/client/plm/plmApi', async original => ({
  ...await original<typeof import('../src/client/plm/plmApi')>(),
  fetchPlmEcrs: vi.fn(async () => ({ total: 0, items: [] })),
  fetchPlmParts: vi.fn(async () => ({ total: 0, items: [] })),
  signoffPlmEcrNode: vi.fn(async () => ({ ecr: SAMPLE_ECR, signedNode: SAMPLE_ECR.reviewNodes![0] })),
}));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

function profile(role: string, userId = 'u_dqe') {
  return { userId, roles: [role], ...computeWorkbenchCapabilities([role], { rolesVerifiedFromDb: true }) };
}

const mine = SAMPLE_ECR.reviewNodes![0];
const other = { ...mine, nodeId: 'other', roleLabel: '其他复核', assigneeUserId: 'u_other' };
const ecr = { ...SAMPLE_ECR, reviewNodes: [other, mine, { ...mine, nodeId: 'done', status: 'approved' as const }] };

function Detail({ record = ecr }: { record?: typeof ecr }) {
  const { handleSignoffEcrNode } = usePlmEcrActions({
    setEcrs: vi.fn(), setEcns: vi.fn(), setTab: vi.fn(), setChangeSubTab: vi.fn(), setActiveDrawer: vi.fn(),
  });
  return <PlmEcrDetailContent ecr={record} onTransition={vi.fn()} onSignoffNode={handleSignoffEcrNode} />;
}

it('only lists the signed-in member’s pending assignments even for identical names', async () => {
  const { container } = render(
    <AccessControlProvider initialProfile={profile('rd_member')}><Detail /></AccessControlProvider>,
  );
  const box = within(container.querySelector<HTMLElement>('[data-plm-ecr-quick-signoff]')!);
  expect(box.queryByRole('checkbox')).toBeNull();
  const options = await inspectOptions(box.getByRole('combobox'));
  expect(options.map(option => option.value)).toEqual(['n_dqe']);
  fireEvent.click(box.getByText('同意变更'));
  await waitFor(() => expect(signoffPlmEcrNode).toHaveBeenCalledExactlyOnceWith({
    ecrNo: ecr.ecrNo, nodeId: 'n_dqe', decision: 'approved', comment: undefined,
  }));
});

it('shows a hint without controls when there are no personal assignments', () => {
  const { container } = render(
    <AccessControlProvider initialProfile={profile('rd_member', 'u_new')}><Detail /></AccessControlProvider>,
  );
  const box = within(container.querySelector<HTMLElement>('[data-plm-ecr-quick-signoff]')!);
  expect(box.getByText(/当前没有分配给本人的可签节点/)).toBeTruthy();
  expect(box.queryByRole('combobox')).toBeNull();
  expect(box.queryByRole('button')).toBeNull();
  expect(box.queryByText(/其他复核/)).toBeNull();
});

it.each([
  ['rd_member', { applicantUserId: 'u_new' }, true, /本人为申请人或提交人/],
  ['rd_member', { submittedByUserId: 'u_new' }, true, /本人为申请人或提交人/],
  ['rd_viewer', {}, true, /当前角色缺少工程变更签批权限/],
  ['rd_member', {}, false, /当前账号尚未关联企业通讯录/],
  ['rd_member', {}, true, /当前没有分配给本人的可签节点/],
])('explains why %s cannot sign (%j, linked: %s)', (role, fields, directoryLinked, message) => {
  const record = { ...ecr, ...fields, signoffScope: { userId: 'u_new', nodeIds: [], directoryLinked },
    reviewNodes: [{ ...other, assigneeUserId: null, assigneeMemberKey: 'a'.repeat(64) }] };
  const { container } = render(
    <AccessControlProvider initialProfile={profile(role, 'u_new')}><Detail record={record} /></AccessControlProvider>,
  );
  const box = within(container.querySelector<HTMLElement>('[data-plm-ecr-quick-signoff]')!);
  expect(box.getByText(message)).toBeTruthy();
  expect(box.queryByRole('button')).toBeNull();
});

it('reports when every node is already signed', () => {
  const record = { ...ecr, reviewNodes: [{ ...mine, status: 'approved' as const }] };
  const { getByText } = render(
    <AccessControlProvider initialProfile={profile('rd_member', 'u_new')}>
      <EcrQuickSignoff ecr={record} signingNode={false} onSignoffNode={vi.fn()} />
    </AccessControlProvider>,
  );
  expect(getByText('当前无待签节点')).toBeTruthy();
});

it('respects server directory ownership and rejects stale hints from a different user', async () => {
  const record = { ...ecr, signoffScope: { userId: 'u_dqe', nodeIds: ['other'] },
    reviewNodes: [{ ...other, assigneeUserId: null, assigneeMemberKey: 'a'.repeat(64) }, mine] };
  const { getByRole, queryByRole, rerender } = render(
    <AccessControlProvider initialProfile={profile('rd_member')}><Detail record={record} /></AccessControlProvider>,
  );
  expect((await inspectOptions(getByRole('combobox'))).map(o => o.value)).toEqual(['other']);
  rerender(<AccessControlProvider key="changed" initialProfile={profile('rd_member', 'u_new')}>
    <Detail record={record} />
  </AccessControlProvider>);
  expect(queryByRole('combobox')).toBeNull();
});

it.each(['admin', 'rd_builder'])('requires explicit proxy mode and reason for %s', async role => {
  const { container } = render(
    <AccessControlProvider initialProfile={profile(role)}><Detail /></AccessControlProvider>,
  );
  const { getByRole, getByLabelText, getByText } = within(container.querySelector<HTMLElement>('[data-plm-ecr-quick-signoff]')!);
  const ids = async () => (await inspectOptions(getByRole('combobox'))).map(o => o.value);
  expect(await ids()).toEqual(['n_dqe']);
  const toggle = getByLabelText('授权代签');
  fireEvent.click(toggle);
  expect(await ids()).toEqual(['other']);
  const reason = getByLabelText(/代签原因/);
  fireEvent.change(reason, { target: { value: '   ' } });
  for (const text of ['同意变更', '不予变更']) {
    const button = getByText(text) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
  }
  expect(signoffPlmEcrNode).not.toHaveBeenCalled();
  fireEvent.change(reason, { target: { value: '  休假交接  ' } });
  fireEvent.click(getByText('不予变更'));
  await waitFor(() => expect(signoffPlmEcrNode).toHaveBeenCalledExactlyOnceWith({
    ecrNo: ecr.ecrNo, nodeId: 'other', decision: 'rejected', comment: undefined,
    isProxySignoff: true, proxyReason: '休假交接',
  }));
  await waitFor(() => expect((toggle as HTMLInputElement).checked).toBe(false));
});

it.each(['rd_member', 'rd_builder', 'rd_viewer'])('keeps one creation action in the empty page header for %s', async role => {
  const open = vi.fn();
  const { container, getByRole, findByText } = render(
    <AccessControlProvider initialProfile={profile(role)}>
      <PlmView initialTab="ecn" onOpenDrawer={open} />
    </AccessControlProvider>,
  );
  await findByText(/^暂无设计变更申请/);
  const button = getByRole('button', { name: '+ 发起变更申请' }) as HTMLButtonElement;
  expect(container.querySelector('#topBar [data-plm-new-ecr]')).toBe(button);
  expect(button.disabled).toBe(role === 'rd_viewer');
  fireEvent.click(button);
  if (role === 'rd_viewer') {
    expect(document.getElementById(button.getAttribute('aria-describedby')!)?.textContent).toContain('无工程变更发起权限');
    expect(container.textContent).not.toContain('点击右上角');
    expect(open).not.toHaveBeenCalledWith(expect.objectContaining({ swapKey: 'plm-new-ecr' }));
  } else {
    await waitFor(() => expect(open).toHaveBeenCalledWith(expect.objectContaining({ swapKey: 'plm-new-ecr' })));
  }
});
