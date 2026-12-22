import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createGitVaultActions } from '../src/server/git-vault/actions';
import { buildGitVaultDdlStatements } from '../src/server/git-vault/ddl';
import type { getVaultPosture } from '../src/server/git-vault/posture';
import { getVaultSecurityPosture } from '../src/server/git-vault/service';
import { createMockAccessDb, makeAccessCtx } from './fixtures/access-control-db';

vi.mock('@nocobase/database', () => ({ defineCollection: (c: unknown) => c }));

const roles = ['rd_builder', 'doc_control', 'plm_admin', 'rd_member', 'rd_viewer', 'admin', 'root', 'rd_admin'];
const { db, state } = createMockAccessDb({
  rolesUsers: roles.map((roleName, i) => ({ roleName, userId: i + 1 })),
});
const pg = new PGlite();
const query = vi.fn(async (sql: string, opts?: Record<string, unknown>) =>
  [(await pg.query(sql, opts?.bind as unknown[])).rows, {}]);
const actions = createGitVaultActions(db, { env: {} });

async function invoke(role: string | null, spaceKey?: string) {
  const ctx = makeAccessCtx(db, {
    user: role ? { id: roles.indexOf(role) + 1, roles: ['rd_builder'] } : null,
    query: spaceKey ? { spaceKey } : {},
  });
  await actions.plmVaultPosture(ctx, async () => {});
  return { status: ctx.status, data: (ctx.body as { data?: Awaited<ReturnType<typeof getVaultPosture>> }).data };
}

beforeAll(async () => {
  db.sequelize.query = query;
  for (const sql of buildGitVaultDdlStatements()) await pg.exec(sql);
  await pg.exec(`
    CREATE TABLE rd_plm_files (file_id text PRIMARY KEY, drawing_package_id text, sha256 text);
    CREATE TABLE rd_plm_drawing_packages (package_code text PRIMARY KEY, product_code text, product_name text);
    CREATE TABLE rd_access_audit_logs (
      id bigserial PRIMARY KEY, created_at timestamptz, event_type text DEFAULT 'sensitive_action',
      actor_role_label text DEFAULT '研发成员', target_identifier text DEFAULT '', after_json jsonb
    );
    INSERT INTO rd_plm_drawing_packages VALUES ('P1','A','产品甲'),('P2','A','产品甲'),('P3','B','产品乙');
    INSERT INTO rd_plm_files VALUES
      ('F1','P1',repeat('a',64)), ('F2','P2',repeat('b',64)), ('F3','P3',repeat('c',64)), ('F4',NULL,NULL);
    INSERT INTO rd_plm_vault_oid_index (space_key,package_code,oid_sha256,root_id,rel_path,is_encrypted_legacy)
    VALUES ('A','P1',repeat('a',64),'r','a',false), ('A','P2',repeat('b',64),'r','b',true),
           ('A','P1',repeat('b',64),'r','b',false), ('B','P3',repeat('c',64),'r','c',false);
    INSERT INTO rd_access_audit_logs (created_at,target_identifier,after_json) VALUES
      (now() - interval '8 days','A:file','{"action":"plmVaultCommitFile","allowed":false,"reason":"encrypted_header_blocked"}'),
      (now() - interval '1 hour','B:file','{"action":"plmVaultCommitFile","allowed":false,"reason":"encrypted_header_blocked"}'),
      (now(),'A:P1:object','{"action":"plmVaultOidAccess","allowed":false,"reason":"cross_package_oid_denied","filePath":"private-path"}'),
      (now(),'A','{"action":"plmVaultPosture","allowed":true}'),
      (now(),'A','{"action":"unrelated","allowed":false}');
    INSERT INTO rd_access_audit_logs (created_at,after_json)
      SELECT now() - interval '2 hours',
             '{"action":"plmVaultCommitFile","spaceKey":"A","allowed":false,"reason":"encrypted_header_blocked"}'::jsonb
      FROM generate_series(1,21);
  `);
});
afterAll(async () => { await pg.close(); });

describe('plmVaultPosture', () => {
  it('counts files once across packages and keeps unverified inventory separate', async () => {
    const { status, data } = await invoke('rd_builder');
    expect(status).toBe(200);
    expect(data?.inventorySummary).toMatchObject({
      totalFiles: 4, plaintextReadyCount: 2, encryptedPendingCount: 1, unverifiedCount: 1,
      readyRate: 0.5, blockedUploads7d: 22,
    });
    expect(data?.inventorySummary.byProduct).toHaveLength(3);
    expect(data?.inventorySummary.byProduct[0]).toEqual({
      productKey: 'A', productName: '产品甲', totalCount: 2, plaintextCount: 1,
      pendingEncryptedCount: 1, unverifiedCount: 0, readyRate: 0.5,
    });
    expect(data?.metrics).toEqual({
      totalIndexedOids: 4, legacyEncryptedOids: 1, controlledPlainOids: 3, activeExclusiveLocks: 0,
      publishedBaselines: 0, blockedEncryptedUploads: 23, blockedCrossPackageOids: 1,
    });
    expect(data?.engine.configured).toBe(false);
    expect(data?.recentSecurityEvents).toHaveLength(20);
    expect(data?.recentSecurityEvents[0]).toMatchObject({ reason: 'cross_package_oid_denied', actorRoleLabel: '研发成员' });
    expect(JSON.stringify(data)).not.toMatch(/private-path|unrelated|A:P1:object/);
  });

  it('scopes files and denials to the requested space', async () => {
    const { status, data } = await invoke('doc_control', 'B');
    expect(status).toBe(200);
    expect(data?.inventorySummary).toMatchObject({ totalFiles: 1, readyRate: 1, blockedUploads7d: 1 });
    expect(data?.recentSecurityEvents).toHaveLength(1);
  });

  it('has no readiness percentage for an empty inventory', async () => {
    const { status, data } = await invoke('plm_admin', 'EMPTY');
    expect(status).toBe(200);
    expect(data?.inventorySummary).toEqual({
      totalFiles: 0, plaintextReadyCount: 0, encryptedPendingCount: 0,
      unverifiedCount: 0, readyRate: null, blockedUploads7d: 0, byProduct: [],
    });
    expect(data?.recentSecurityEvents).toEqual([]);
  });

  it.each(['rd_member', 'rd_viewer', 'root', 'admin', 'rd_admin', null])('denies %s before SQL even with forged roles', async role => {
    query.mockClear();
    expect(await invoke(role)).toEqual({ status: role ? 403 : 401, data: undefined });
    expect(query).not.toHaveBeenCalled();
    if (role) expect(state.auditLogs.at(-1)?.after_json).toMatchObject({ action: 'plmVaultPosture', allowed: false });
  });
});

describe('getVaultSecurityPosture dual-space audit isolation', () => {
  it('isolates blockedEncryptedUploads and blockedCrossPackageOids per spaceKey (A=1, B=0)', async () => {
    const tables: Record<string, Record<string, unknown>[]> = {
      rd_plm_vault_oid_index: [
        { space_key: 'SPACE-A', is_encrypted_legacy: false },
        { space_key: 'SPACE-B', is_encrypted_legacy: false },
      ],
      rd_plm_vault_locks: [],
      rd_plm_vault_merge_requests: [],
      rd_access_audit_logs: [
        {
          id: 1,
          event_type: 'sensitive_action',
          target_identifier: 'SPACE-A:cad/motor.step',
          after_json: {
            action: 'plmVaultCommitFile',
            spaceKey: 'SPACE-A',
            allowed: false,
            reason: 'encrypted_header_blocked',
          },
        },
        {
          id: 2,
          event_type: 'sensitive_action',
          target_identifier: 'SPACE-A:PKG-1:deadbeef1234',
          after_json: {
            action: 'plmVaultOidAccess',
            allowed: false,
            reason: 'cross_package_oid_denied',
          },
        },
      ],
    };

    const mockDb = {
      getCollection: (name: string) => ({
        model: {
          findAll: async (opts?: { where?: Record<string, unknown> }) => {
            const rows = tables[name] ?? [];
            const where = opts?.where;
            if (!where || Object.keys(where).length === 0) return rows;
            return rows.filter((row) =>
              Object.entries(where).every(([k, v]) => row[k] === v),
            );
          },
          create: async (row: Record<string, unknown>) => {
            tables[name] = tables[name] ?? [];
            tables[name].push(row);
            return row;
          },
        },
      }),
    } as any;

    const adminActor = {
      userId: '1',
      numericUserId: 1,
      roleLabel: 'admin',
      effectiveRoles: ['rd_builder'],
      rolesVerifiedFromDb: true,
    };

    const postureA = await getVaultSecurityPosture(mockDb, { spaceKey: 'SPACE-A' }, adminActor, { env: {} });
    const postureB = await getVaultSecurityPosture(mockDb, { spaceKey: 'SPACE-B' }, adminActor, { env: {} });
    const postureAll = await getVaultSecurityPosture(mockDb, {}, adminActor, { env: {} });

    expect(postureA.metrics.blockedEncryptedUploads).toBe(1);
    expect(postureA.metrics.blockedCrossPackageOids).toBe(1);
    expect(postureB.metrics.blockedEncryptedUploads).toBe(0);
    expect(postureB.metrics.blockedCrossPackageOids).toBe(0);
    expect(postureAll.metrics.blockedEncryptedUploads).toBe(1);
    expect(postureAll.metrics.blockedCrossPackageOids).toBe(1);
  });
});
