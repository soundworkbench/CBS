// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PartSpecBatchBar } from '../src/client/plm/PartSpecBatchBar';

const api = vi.hoisted(() => ({ role:'rd_member', request:vi.fn() }));
vi.mock('../src/client/api/workbenchApi', () => ({ requestAction:api.request }));
vi.mock('../src/client/access-control/AccessControlContext', () => ({
  useWorkbenchRoleAccess: (roles: readonly string[]) => roles.includes(api.role),
}));
afterEach(cleanup);

it('restricts batch triggers and reports preview and writes separately', async () => {
  const onChanged = vi.fn();
  const bar = render(<PartSpecBatchBar onChanged={onChanged} />);
  for (const role of ['rd_member','rd_viewer','rd_builder','doc_control']) {
    api.role = role;
    bar.rerender(<PartSpecBatchBar onChanged={onChanged} />);
    expect(screen.queryByRole('button')).toBeNull();
  }
  api.role = 'plm_admin';
  bar.rerender(<PartSpecBatchBar onChanged={onChanged} />);
  const data = { scanned:2,matched:2,written:0,skippedApproved:0,duplicateMpnGroups:1 };
  api.request.mockResolvedValueOnce({data}).mockResolvedValueOnce({data:{...data,written:2}})
    .mockResolvedValueOnce({data:{...data,images:1,failed:0,warnings:[],status:'rate_limited'}});
  fireEvent.click(screen.getByText('预演 T1 核心电子料解析'));
  expect(screen.getByText('批量写入待复核草稿').hasAttribute('disabled')).toBe(true);
  await screen.findByText(/重复型号 1 组/);
  expect(onChanged).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('批量写入待复核草稿'));
  await screen.findByText(/写入 2/);
  fireEvent.click(screen.getByText(/DigiKey 批量补图/));
  await screen.findByText(/目录限流/);
  expect(onChanged).toHaveBeenCalledTimes(2);
  expect(api.request.mock.calls.map(([arg]) => arg)).toMatchObject([
    {action:'partSpecsBatchParse',method:'POST',data:{scope:'t1_cbb_electronic',mode:'dry_run'}},
    {action:'partSpecsBatchParse',method:'POST',data:{scope:'t1_cbb_electronic',mode:'apply'}},
    {action:'partSpecsBatchEnrichExternal',method:'POST',data:{limit:15}},
  ]);
});
