import { PGlite } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import type { ActionContext, ServerApplication } from '@nocobase/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import PluginQmsWorkbench, { buildAllQmsDdlStatements, createQmsActions, createQmsRestGuardMiddleware } from '../src/server';
import { hostPlmBridge, type PlmBridge } from '../src/server/plm-bridge';

vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

const roles = ['', 'qms_admin', 'qms_qe', 'qms_sqe', 'qms_doc_ctrl', 'qms_viewer', 'member', 'qms_qa_mgr', 'root', 'admin'];
const pg = new PGlite();
const db = {
  collection: vi.fn(),
  getCollection: (name: string) => name === 'rolesUsers' ? {
    model: { findAll: async ({ where }: { where: { userId: number } }) => [{ roleName: roles[where.userId] }] },
  } : undefined,
  sequelize: {
    getDialect: () => 'postgres',
    query: async (sql: string, opts?: { bind?: unknown[] }) => {
      const result = await pg.query(sql, opts?.bind ?? []);
      return [result.rows, result];
    },
    transaction: async <T>(callback: (tx: unknown) => Promise<T>) => {
      await pg.exec('BEGIN');
      try {
        const result = await callback({});
        await pg.exec('COMMIT');
        return result;
      } catch (err) {
        await pg.exec('ROLLBACK');
        throw err;
      }
    },
  },
} as unknown as Database;

const release = {
  fileId: 'FILE-A', docMasterId: 'DOC-TEST', sapCode: 'PART-A', majorRev: 'A', minorIter: 1,
  ecnNo: null, fileCategory: 'pdf_2d', releasedAt: '2026-01-01T00:00:00.000Z', lifecycle: '已发布',
};
const second = { ...release, fileId: 'FILE-B', minorIter: 2 };
const cursorA = release.releasedAt + '|FILE-A';
const cursorB = release.releasedAt + '|FILE-B';
const ecr = vi.fn(async (params: Record<string, unknown>) => ({
  ok: true, capaCode: params.capaCode, idempotencyKey: params.idempotencyKey,
  ecr: { ecrNo: 'ECR-TEST', status: '审批中' },
}));
let ecnStatus = '审批中';
const bridge = vi.fn<PlmBridge>(async (name, params) => {
  switch (name) {
    case 'qmsPartSafetyProfile':
      if (params.sapCode === 'OFFLINE') throw new Error('offline');
      return { isExProof: true, signals: ['防爆证书'] };
    case 'plmWhereUsed':
      if (params.sap === 'NO-BOM') throw new Error('unavailable');
      return { usedInProducts: ['TOP-A 整机'], topLevelProducts: [{ material: 'TOP-A', name: '整机' }] };
    case 'qmsCapaCreateEcr': return ecr(params);
    case 'plmEcns':
      return { items: [{ id: 'ECN-TEST-2', status: '已生效' }, { id: 'ECN-TEST', status: ecnStatus }] };
    case 'plmDocReleasesSince':
      if (!params.cursor) return { ok: true, items: [release], hasMore: true, nextCursor: cursorA };
      if (params.cursor === cursorA) return { ok: true, items: [second], hasMore: false, nextCursor: cursorB };
      return { ok: true, items: [], hasMore: false, nextCursor: null };
  }
});
const actions = createQmsActions(db, () => bridge);

function context(id: number, values: Record<string, unknown>, method = 'POST'): ActionContext {
  const claimedRoles = ['root', 'admin'].includes(roles[id]) ? [] : ['root', 'qms_admin'];
  return {
    state: { currentUser: { id, roles: claimedRoles } },
    action: { resourceName: 'qmsWorkbench', params: {} },
    request: { method, query: method === 'GET' ? values : {}, body: method === 'POST' ? values : {} },
    status: 0, body: undefined,
  };
}

async function call(name: keyof typeof actions, params: Record<string, unknown>, id = 2, status = 200, handlers = actions) {
  const ctx = context(id, params, name === 'lookupPartPlmContext' ? 'GET' : 'POST');
  await handlers[name](ctx, async () => {});
  expect(ctx.status, JSON.stringify(ctx.body)).toBe(status);
  expect(ctx.withoutDataWrapping).toBe(true);
  return ctx.body;
}

describe('QMS PLM bridge', () => {
  beforeAll(async () => {
    for (const sql of buildAllQmsDdlStatements()) await pg.exec(sql);
  }, 20_000);
  afterAll(async () => { await pg.close(); }, 20_000);

  it.each(['root', 'admin'])('allows verified %s without QMS grants to use all three PLM actions', async (role) => {
    const id = roles.indexOf(role);
    const capaCode = `CAPA-HOST-${id}`;
    const ecrNo = `ECR-HOST-${id}`;
    const hostActions = createQmsActions(db, () => async (name, params) => {
      if (name === 'qmsCapaCreateEcr') {
        return { ok: true, capaCode: params.capaCode, idempotencyKey: params.idempotencyKey, ecr: { ecrNo, status: '审批中' } };
      }
      if (name === 'plmDocReleasesSince') return { ok: true, items: [], hasMore: false, nextCursor: null };
      return bridge(name, params);
    });
    expect(await call('lookupPartPlmContext', { partCode: 'PART-A' }, id)).toMatchObject({ exProof: true });
    const { item } = await call('createCapa', {
      capaCode, title: '工艺整改', partCode: 'PART-A',
    }, id, 201) as { item: { id: number } };
    expect(await call('launchCapaEcr', { capaId: item.id, expectedVersion: 1 }, id, 200, hostActions))
      .toMatchObject({ item: { linkedEcrNo: ecrNo, rowVersion: 2 } });
    expect(await call('syncPlmDocReleases', {}, id, 200, hostActions)).toEqual({ createdCount: 0, dispatchedCount: 0 });
    expect((await pg.query('SELECT entity_type FROM qms_audit_logs WHERE actor_user_id = $1 ORDER BY id DESC LIMIT 2', [id])).rows)
      .toEqual([{ entity_type: 'qms_plm_sync_cursors' }, { entity_type: 'qms_capa' }]);
  }, 20_000);

  it('denies PLM writes to a member claiming admin roles and a read-only viewer', async () => {
    for (const id of [6, 5]) {
      await call('launchCapaEcr', { capaId: 1, expectedVersion: 1 }, id, 403);
      await call('syncPlmDocReleases', {}, id, 403);
    }
  }, 20_000);

  it('isolates host action parameters, response and verified principal', async () => {
    const outer = context(2, { actor: 'ignored' });
    const mergeParams = vi.fn();
    const execute = vi.fn(async (inner: ActionContext) => {
      expect(inner.state.currentUser).toBe(outer.state.currentUser);
      expect(inner.request).toMatchObject({ method: 'GET', query: { sapCode: 'PART-A' }, body: {} });
      inner.status = 200;
      inner.body = { data: { isExProof: true } };
    });
    const getAction = vi.fn(() => ({ clone: () => ({ execute, mergeParams, setContext: vi.fn() }) }));
    const app = { resourceManager: { getAction } } as unknown as ServerApplication;
    const dispatch = hostPlmBridge(app, outer)!;
    expect(await dispatch('qmsPartSafetyProfile', { sapCode: 'PART-A' })).toEqual({ isExProof: true });
    expect(getAction).toHaveBeenCalledWith('rdWorkbench', 'qmsPartSafetyProfile');
    expect(mergeParams).toHaveBeenCalledWith({ sapCode: 'PART-A' });
    expect(outer.status).toBe(0);
    expect(outer.body).toBeUndefined();
  }, 20_000);

  it('locks PLM safety hits through partial updates and preserves local creation offline', async () => {
    const partCode = 'PART-A';
    await call('lookupPartPlmContext', { partCode }, 6, 403);
    expect(await call('lookupPartPlmContext', { partCode }, 5)).toEqual({
      exProof: true, evidence: ['防爆证书'], affectedProducts: ['TOP-A 整机'],
    });
    expect(bridge).toHaveBeenCalledWith('plmWhereUsed', { sap: partCode, refresh: 'true' });
    const input = { title: '来料验证', partCode, isExplosionProof: false, ncrCode: 'NCR-TEST' };
    const created = await call('createNcr', input, 2, 201);
    expect(created).toMatchObject({ item: { isExplosionProof: true, whereUsedSummary: 'TOP-A 整机' } });
    const { item } = created as { item: { id: number } };
    expect(await call('updateNcr', { id: item.id, expectedVersion: 1, isExplosionProof: false }, 1))
      .toMatchObject({ item: { isExplosionProof: true, rowVersion: 2 } });
    const other = await call('createNcr', { ...input, partCode: 'OFFLINE', ncrCode: 'NCR-LOCAL' }, 2, 201);
    expect(other).toMatchObject({ item: { isExplosionProof: false } });
    expect(await call('updateNcr', {
      id: (other as { item: { id: number } }).item.id, expectedVersion: 1, partCode: 'NO-BOM', isExplosionProof: false,
    })).toMatchObject({ item: { isExplosionProof: true } });
    expect(await call('recordLotResult', { scarId: 1, passed: true, lotNo: '   ' }, 3, 400))
      .toMatchObject({ error: { message: '来料批次号不能为空' } });
  }, 20_000);

  it('checks version before ECR submission, links once and requires the exact live ECN', async () => {
    const created = await call('createCapa', {
      capaCode: 'CAPA-TEST', title: '工艺整改', partCode: 'PART-A', occurrenceCause: '定位偏差',
      permanentActions: '调整定位', effectivenessNote: '检验合格', requiresEcn: true,
      linkedEcnCode: 'ECN-TEST', linkedEcnStatus: 'released',
    }, 2, 201) as { item: { id: number } };
    const input = { capaId: created.item.id, expectedVersion: 1 };
    await call('launchCapaEcr', input, 3, 403);
    await call('launchCapaEcr', { capaId: input.capaId }, 2, 400);
    expect(await call('launchCapaEcr', input)).toMatchObject({
      item: { linkedEcrNo: 'ECR-TEST', rowVersion: 2 }, status: '审批中',
    });
    expect(ecr).toHaveBeenCalledWith(expect.objectContaining({
      capaCode: 'CAPA-TEST', idempotencyKey: 'CAPA-TEST', targetMaterials: ['PART-A', 'TOP-A'],
      title: '工艺整改', rootCause: '定位偏差',
    }));
    expect(await call('launchCapaEcr', input, 2, 409)).toMatchObject({ error: { code: 'VERSION_CONFLICT' } });
    input.expectedVersion = 2;
    expect(await call('launchCapaEcr', input)).toMatchObject({ idempotent: true, item: { rowVersion: 2 } });
    expect(ecr).toHaveBeenCalledTimes(1);
    expect((await pg.query(`SELECT actor_user_id FROM qms_audit_logs WHERE after_json->>'linkedEcrNo' = 'ECR-TEST'`)).rows)
      .toEqual([{ actor_user_id: 2 }]);
    expect(await call('closeCapa', input, 2, 409)).toMatchObject({ error: { code: 'ECN_NOT_RELEASED' } });
    expect(bridge).toHaveBeenCalledWith('plmEcns', { q: 'ECN-TEST', refresh: 'true' });
    ecnStatus = '已生效';
    expect(await call('closeCapa', input)).toMatchObject({ item: { status: 'closed', rowVersion: 3 } });
  }, 20_000);

  it('deduplicates host events and catch-up pages, retains the last cursor and denies native REST', async () => {
    const plugin = new PluginQmsWorkbench();
    plugin.db = db;
    const on = vi.fn<(name: string, listener: (data: unknown) => Promise<void>) => void>();
    const off = vi.fn();
    plugin.app = { db, on, off, resourceManager: { use: vi.fn() }, resourcer: { define: vi.fn() }, acl: { allow: vi.fn() } };
    await plugin.load();
    await call('upsertTrainingSubscription', {
      docPattern: 'DOC-*', targetGroup: '检验岗', assigneeUserIds: ['2', '5'],
    }, 4);
    const listener = on.mock.calls.find(([name]) => name === 'rd.plm.docReleased')![1];
    await listener({ ...release, eventType: 'rd.plm.docReleased' });
    await listener(release);
    expect((await pg.query('SELECT doc_code, doc_version, source, published_by_user_id FROM qms_training_docs')).rows)
      .toEqual([{ doc_code: 'DOC-TEST', doc_version: 'A.1', source: 'plm_drawing', published_by_user_id: null }]);
    expect((await pg.query('SELECT id FROM qms_training_tasks')).rows).toHaveLength(2);
    await call('syncPlmDocReleases', {}, 2, 403);
    expect(await call('syncPlmDocReleases', {}, 4)).toEqual({ createdCount: 1, dispatchedCount: 2 });
    expect(await call('syncPlmDocReleases', {}, 7)).toEqual({ createdCount: 0, dispatchedCount: 0 });
    expect(bridge).toHaveBeenCalledWith('plmDocReleasesSince', { cursor: cursorB });
    expect((await pg.query('SELECT last_cursor FROM qms_plm_sync_cursors')).rows).toEqual([{ last_cursor: cursorB }]);
    expect((await pg.query('SELECT id FROM qms_training_tasks')).rows).toHaveLength(4);
    const ctx = context(1, {});
    ctx.action = { resourceName: 'qms_plm_sync_cursors' };
    await createQmsRestGuardMiddleware(db)(ctx, async () => { throw new Error('unexpected native REST access'); });
    expect(ctx.status).toBe(403);
    await plugin.afterDisable();
    expect(off).toHaveBeenLastCalledWith('rd.plm.docReleased', listener);
  }, 20_000);
});
