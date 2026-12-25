// @vitest-environment jsdom
import { chooseOption } from './rd-select';
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PartSpecBatchBar } from '../src/client/plm/PartSpecBatchBar';
import { PlmPartsMasterTable } from '../src/client/plm/PlmBomTables';
import type { PlmPart } from '../src/shared/plm';

const api = vi.hoisted(() => ({ role:'rd_member', request:vi.fn() }));
vi.mock('../src/client/api/workbenchApi', () => ({ requestAction:api.request }));
vi.mock('../src/client/access-control/AccessControlContext', () => ({
  useWorkbenchRoleAccess: (roles: readonly string[]) => roles.includes(api.role),
}));
afterEach(() => { cleanup(); api.request.mockReset(); });

it('restricts batch triggers, defaults to all_cleansable, and supports switching scope by option value', async () => {
  const onChanged = vi.fn();
  const bar = render(<PartSpecBatchBar onChanged={onChanged} />);
  for (const role of ['rd_member','rd_viewer','rd_builder','doc_control']) {
    api.role = role;
    bar.rerender(<PartSpecBatchBar onChanged={onChanged} />);
    expect(screen.queryByRole('button')).toBeNull();
  }
  api.role = 'plm_admin';
  bar.rerender(<PartSpecBatchBar onChanged={onChanged} />);
  const scopeSelect = screen.getByRole('combobox', { name: '批量解析范围' });
  expect(scopeSelect.dataset.value).toBe('all_cleansable');

  const data = { scanned:2,matched:2,written:0,skippedApproved:0,duplicateMpnGroups:1 };
  api.request
    .mockResolvedValueOnce({data})
    .mockResolvedValueOnce({data})
    .mockResolvedValueOnce({data:{...data,written:2}})
    .mockResolvedValueOnce({data:{...data,images:1,failed:0,warnings:[],status:'rate_limited'}});

  fireEvent.click(screen.getByText('预演规则解析'));
  await screen.findByText(/重复型号 1 组/);

  // Switch scope by option value 't1_cbb_electronic'
  await chooseOption(scopeSelect, 't1_cbb_electronic');
  expect(scopeSelect.dataset.value).toBe('t1_cbb_electronic');

  fireEvent.click(screen.getByText('预演规则解析'));
  expect(screen.getByText('批量写入待复核草稿').hasAttribute('disabled')).toBe(true);
  await screen.findByText(/预演/);
  expect(onChanged).not.toHaveBeenCalled();

  fireEvent.click(screen.getByText('批量写入待复核草稿'));
  await screen.findByText(/写入 2/);

  fireEvent.click(screen.getByText(/DigiKey 批量补图/));
  await screen.findByText(/目录限流/);

  expect(onChanged).toHaveBeenCalledTimes(2);
  expect(api.request.mock.calls.map(([arg]) => arg)).toMatchObject([
    {action:'partSpecsBatchParse',method:'POST',data:{scope:'all_cleansable',mode:'dry_run'}},
    {action:'partSpecsBatchParse',method:'POST',data:{scope:'t1_cbb_electronic',mode:'dry_run'}},
    {action:'partSpecsBatchParse',method:'POST',data:{scope:'t1_cbb_electronic',mode:'apply'}},
    {action:'partSpecsBatchEnrichExternal',method:'POST',data:{limit:15}},
  ]);
});

it('renders draft spec preview, batch-approve checkboxes for external_draft and pending_review, and cleansing progress chips', async () => {
  api.role = 'plm_admin';
  const onCleansing = vi.fn();
  const base = {
    rev: 'A.1', tool: '采购标准件', category: '电子', reuse: '优选标准件', lifecycle: '已发布',
    lockLabel: '已受控', sapSyncStatus: '已同步', shape: 'pcb', owner: '工程师', spec: '',
    unit: 'PCS', files: [], avl: [], usedIn: [], history: [], updatedAt: '',
  } as unknown as PlmPart;
  const parts: PlmPart[] = [
    {
      ...base, sap: 'P-EXT', name: '电容', cleansingStatus: 'external_draft',
      specDraft: { id: 1, expected_lock_version: 1, confidence: 0.98, specNormalized: '0603 100nF 50V X7R', source: 'digikey_v4', conflictsCount: 0 },
    },
    {
      ...base, sap: 'P-RULE', name: '电阻', cleansingStatus: 'pending_review',
      specDraft: { id: 2, expected_lock_version: 1, confidence: 0.98, specNormalized: '0603 10kΩ ±1%', source: 'rule', conflictsCount: 0 },
    },
    {
      ...base, sap: 'P-CONF', name: '冲突件', cleansingStatus: 'pending_review',
      specDraft: { id: 3, expected_lock_version: 1, confidence: 0.98, specNormalized: 'bad', source: 'rule', conflictsCount: 1 },
    },
  ];
  render(
    <PlmPartsMasterTable
      cleansingMode
      cleansing={['review', 'pending']}
      cleansingSummary={{ cleansableTotal: 100, excludedTotal: 50, approved: 20, externalDraft: 10, pendingReview: 30, conflict: 2, pending: 38 }}
      onCleansing={onCleansing}
      partItems={parts}
      partsLoading={false}
      partsError={null}
      selectedSap={null}
      totalParts={3}
      currentPage={1}
      totalPages={1}
      pageStart={1}
      pageEnd={3}
      onRetry={() => {}}
      onSelectPart={() => {}}
      onJumpToBom={() => {}}
      onPrevPage={() => {}}
      onNextPage={() => {}}
    />,
  );
  expect(await screen.findByText('0603 100nF 50V X7R')).toBeTruthy();
  expect(screen.getByText('0603 10kΩ ±1%')).toBeTruthy();
  expect(screen.getAllByText('草稿').length).toBeGreaterThanOrEqual(2);
  expect(screen.getByText('官方目录')).toBeTruthy();
  expect(screen.getAllByText('规则解析').length).toBeGreaterThanOrEqual(1);
  expect(screen.getByLabelText('选择核准 P-EXT')).toBeTruthy();
  expect(screen.getByLabelText('选择核准 P-RULE')).toBeTruthy();
  expect(screen.queryByLabelText('选择核准 P-CONF')).toBeNull();
  expect(screen.getByText(/已排除非采购件 50/)).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: /待复核 30/ }));
  expect(onCleansing).toHaveBeenCalledWith(['pending_review']);
});
