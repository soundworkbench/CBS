import { describe, expect, it, vi } from 'vitest';
import { createPlmCoreActions } from '../src/server/plugin-plm-actions';
import { scanZeroPiiStrict } from '../src/server/pii-guard';

vi.mock('@nocobase/database', () => ({ defineCollection: (definition: unknown) => definition }));

const item = { bom_key: 'BOARD-A', item_no: '0010', child_material: 'CAP', ref_des: 'C1,C2' };

function fixture(roleName = 'rd_engineer') {
  const rows = [
    { ...item, id: 1, ref_des: null },
    { ...item, id: 2, item_no: '0020' },
    { ...item, id: 3, child_material: 'RES', ref_des: 'R1' },
    { ...item, id: 4, bom_key: 'BOARD-B', ref_des: 'C9' },
  ];
  const matches = (row: Record<string, unknown>, where: Record<string, unknown>) =>
    Object.entries(where).every(([field, value]) => row[field] === value);
  const tx = { LOCK: { UPDATE: 'UPDATE' } };
  const model = {
    findAll: vi.fn(async ({ where }) =>
      rows.filter(row => where[Symbol.for('or')].some((key: typeof item) => matches(row, key)))),
    update: vi.fn(async (patch, { where }) => {
      const selected = rows.filter(row => matches(row, where));
      selected.forEach(row => Object.assign(row, patch));
      return [selected.length];
    }),
  };
  const audit = vi.fn(async (_entry, _options) => ({}));
  const collections: Record<string, unknown> = {
    rolesUsers: { model: { findAll: async () => [{ roleName }] } },
    rd_plm_bom_rows: { model },
    rd_access_audit_logs: { model: { create: audit } },
  };
  const db = {
    getCollection: (name: string) => collections[name],
    sequelize: {
      transaction: vi.fn(async work => {
        const snapshot = structuredClone(rows);
        try {
          return await work(tx);
        } catch (error) {
          rows.splice(0, rows.length, ...snapshot);
          throw error;
        }
      }),
    },
  };
  const action = createPlmCoreActions(db as any).plmBomRefDesBatchUpdate!;
  async function invoke(items: unknown[], role: string | null = roleName, method = 'POST') {
    const ctx: any = {
      db, request: { method, body: { items } },
      state: role ? {
        currentUser: { id: 71, nickname: 'synthetic-actor', roles: [role] },
        currentRole: role, currentRoles: [role],
      } : {},
    };
    await action(ctx, async () => {});
    return ctx;
  }
  return { invoke, rows, model, audit, tx, transaction: db.sequelize.transaction };
}

describe('plmBomRefDesBatchUpdate', () => {
  it('blocks anonymous, read-only and stale elevated sessions before starting a transaction', async () => {
    const f = fixture('rd_viewer');
    expect((await f.invoke([item], null)).status).toBe(401);
    expect((await f.invoke([item])).status).toBe(403);
    expect((await f.invoke([item], 'root')).status).toBe(403);
    expect(f.transaction).not.toHaveBeenCalled();
  });

  it('requires POST and validates the entire batch before writing', async () => {
    const f = fixture();
    expect((await f.invoke([item], 'rd_engineer', 'GET')).status).toBe(405);
    for (const items of [[], Array(201).fill(item), [item, { ...item, item_no: ' ' }],
      [{ ...item, qty: 4 }], [{ ...item, ref_des: 'R'.repeat(2001) }]]) {
      expect((await f.invoke(items)).status).toBe(400);
    }
    expect(f.transaction).not.toHaveBeenCalled();
    expect((await f.invoke(Array(200).fill(item))).body.data).toEqual({ updated: 1, skipped: 199, not_found: 0 });
  });

  it('changes only the named rows, supports null and audits counts in the same transaction', async () => {
    const f = fixture();
    const res = await f.invoke([
      { ...item, ref_des: ' C1,C2 ' }, { ...item, item_no: '0020' },
      { ...item, child_material: 'RES', ref_des: null }, { ...item, bom_key: 'MISSING' },
    ]);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ updated: 2, skipped: 1, not_found: 1 });
    expect(f.rows.map(row => row.ref_des)).toEqual(['C1,C2', 'C1,C2', null, 'C9']);
    expect(f.model.update).toHaveBeenCalledTimes(2);
    for (const [, opts] of f.model.update.mock.calls) expect(opts.transaction).toBe(f.tx);
    expect(f.audit).toHaveBeenCalledTimes(1);
    const [entry, opts] = f.audit.mock.calls[0]!;
    expect(opts.transaction).toBe(f.tx);
    expect(entry).toEqual({
      event_type: 'sensitive_action', target_identifier: 'plmBomRefDesBatchUpdate',
      actor_role_label: 'PLM', after_json: res.body.data, reason: expect.any(String), created_at: expect.any(Date),
    });
    expect(scanZeroPiiStrict(entry)).toEqual([]);
    expect(JSON.stringify(entry)).not.toMatch(/synthetic-actor|BOARD-A|C1,C2|R1/);
  });

  it('rolls back on concurrent changes or failed audit without exposing the database error', async () => {
    const f = fixture();
    f.model.update.mockResolvedValueOnce([0]);
    expect((await f.invoke([item])).status).toBe(409);
    expect(f.audit).not.toHaveBeenCalled();
    f.audit.mockRejectedValueOnce(new Error('internal-value'));
    const failed = await f.invoke([item]);
    expect(failed.status).toBe(500);
    expect(JSON.stringify(failed.body)).not.toContain('internal-value');
    expect(f.rows[0]!.ref_des).toBeNull();
  });
});
