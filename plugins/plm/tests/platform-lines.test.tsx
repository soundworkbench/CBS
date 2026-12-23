// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { WithWorkbenchRole } from './fixtures/workbench-access';
import { createMockAccessDb, makeAccessCtx } from './fixtures/access-control-db';
import { chooseOption } from './rd-select';
import { setAccessControlApiClient } from '../src/client/access-control/accessControlApi';
import { IntelIntakeModal } from '../src/client/intel-intake/IntelIntakeModal';
import { CreateProjectWizard } from '../src/client/ipd/CreateProjectWizard';
import { createConfigActions } from '../src/server/admin-config/actions';
import { defaults } from '../src/server/admin-config/runtime';
import { canonicalLineNames, readPlatformLines } from '../src/server/platform-lines';
import { assembleFourLevelTree } from '../src/server/product-workbench/product-catalog-service';
import { projectLineNames, signalLineLabel, signalLines } from '../src/shared/product-lines';

vi.mock('@nocobase/database', () => ({ defineCollection: (c: unknown) => c }));

afterEach(() => {
  cleanup();
  setAccessControlApiClient(null);
});

const item = (code: string, label: string, order: number, enabled = true) => ({ code, label, order, enabled });
const items = [item('L2', '乙线', 2), item('IM', '示例组', 3), item('L1', '甲线', 1), item('L3', '停用线', 0, false)];
const enabled = [{ code: 'L1', label: '甲线' }, { code: 'L2', label: '乙线' }, { code: 'IM', label: '示例组' }];
const database = (rows: unknown) => ({ sequelize: { query: async () => [rows] } }) as any;

it('reads enabled platform lines in order from JSON or text payloads', async () => {
  expect(await readPlatformLines(database([{ payload: { items } }]))).toEqual(enabled);
  expect(await readPlatformLines(database([{ payload: JSON.stringify({ items }) }]))).toEqual(enabled);
});

it('falls back when the dictionary is absent, empty, invalid or fully disabled', async () => {
  const missing = { sequelize: { query: async () => { throw new Error('no such table'); } } } as any;
  const off = [{ payload: { items: [item('L1', '甲线', 1, false)] } }];
  for (const db of [{} as any, missing, database([]), database([{ payload: { items: [] } }]),
    database([{ payload: { items: [{ code: 'L1' }] } }]), database([{ payload: '{' }]), database(off)]) {
    expect(await readPlatformLines(db)).toEqual([]);
  }
  expect(projectLineNames([])).toEqual(['数采传感', '声像噪声', '电声异响']);
  expect(projectLineNames([{ code: 'X', label: '长'.repeat(81) }])).toEqual(projectLineNames());
  expect(signalLines).toEqual(['EL', 'IM', 'DA', 'SHARED']);
  expect(signalLineLabel('IM', [])).toBe('IM · 光学成像');
  expect(canonicalLineNames([]).name('L1')).toBe('电声产品线');
});

it('names canonical lines by exact code and resolves the names back', () => {
  const names = canonicalLineNames(enabled);
  expect([names.name('L1'), names.name('L2'), names.name('L3')]).toEqual(['甲线', '乙线', '噪声产品线']);
  expect(names.code('乙线')).toBe('L2');
  expect(names.code('示例组')).toBeUndefined();
  const { canonicalLines } = assembleFourLevelTree([], [], [], [], names.name);
  expect(canonicalLines.map(line => line.lineCode)).toEqual(['L1', 'L2', 'L3', 'L4', 'L5']);
  expect(canonicalLines[0].displayName).toBe('甲线');
});

it('returns platform lines from the runtime settings action only to permitted roles', async () => {
  for (const [roleName, status] of [['rd_member', 200], ['mcp_readonly', 403]] as const) {
    const { db } = createMockAccessDb({ rolesUsers: [{ userId: 7, roleName }] });
    const query = db.sequelize.query;
    db.sequelize.query = async (sql: string, ...rest: unknown[]) => sql.includes('wb_platform_configs')
      ? [[{ payload: { items } }]] : (query as any)?.call(db.sequelize, sql, ...rest);
    const ctx = makeAccessCtx(db, { user: { id: 7 } });
    await createConfigActions(db).adminConfigRuntime(ctx, async () => {});
    expect(ctx.status).toBe(status);
    expect((ctx.body as any).data?.platform_lines).toEqual(status === 200 ? enabled : undefined);
  }
});

it('offers platform lines in the project wizard and renames intel lines', async () => {
  setAccessControlApiClient({ request: vi.fn(async () => ({
    data: { ...defaults(), platform_lines: enabled },
  })) } as any);
  render(<WithWorkbenchRole>
    <CreateProjectWizard open apiClient={{ request: vi.fn(async () => ({ data: {} })) } as any} onClose={vi.fn()} onSubmit={vi.fn()} />
  </WithWorkbenchRole>);
  await waitFor(() => expect(screen.getByTestId('wizard-select-line').getAttribute('data-value')).toBe('甲线'));
  await chooseOption(screen.getByTestId('wizard-select-line'), '乙线');
  expect(screen.getByTestId('wizard-select-line').getAttribute('data-value')).toBe('乙线');
  cleanup();

  render(<WithWorkbenchRole>
    <IntelIntakeModal open saving={false} error={null} onClose={vi.fn()} onSubmit={vi.fn()} />
  </WithWorkbenchRole>);
  expect(await screen.findByText('示例组')).toBeTruthy();
});
