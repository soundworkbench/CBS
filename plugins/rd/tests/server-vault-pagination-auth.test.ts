import { sample } from './fixtures/engineering-sample';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import {
  extractRoleNames,
  hasAnyRole,
  isAuthorizedForSync,
  resolveEffectiveRoleNames,
} from '../src/server/auth-helpers';
import { createPartMasterActions } from '../src/server/part-master/actions';
import { createDrawingPkgActions } from '../src/server/plugin-drawing-pkg-actions';
import { createPlmCoreActions } from '../src/server/plugin-plm-actions';
import { createPlmVaultAndP3Actions } from '../src/server/plugin-vault-p3-actions';
import {
  escapeVaultLikePattern,
  listVaultFiles,
  VAULT_DEFAULT_PAGE_SIZE,
  VAULT_MAX_PAGE_SIZE,
} from '../src/server/plm/vault-version-service';

function makeInMemoryVaultDb(rows: Record<string, any>[]) {
  const store = new Map<string, Record<string, any>[]>([
    ['rd_plm_files', rows],
    ['rd_plm_drawing_packages', []],
    ['rd_plm_package_signoffs', []],
  ]);

  const getRows = (name: string) => {
    if (!store.has(name)) store.set(name, []);
    return store.get(name)!;
  };

  const makeModel = (name: string) => ({
    async findAll(opts?: { where?: Record<string, any>; order?: [string, string][] }) {
      let list = [...getRows(name)];
      if (opts?.where) {
        list = list.filter((r) =>
          Object.entries(opts.where!).every(([k, v]) => r[k] === v),
        );
      }
      if (opts?.order?.[0]?.[0] === 'id' && opts.order[0][1] === 'DESC') {
        list.sort((a, b) => Number(b.id ?? 0) - Number(a.id ?? 0));
      }
      return list;
    },
    async findOne(opts?: { where?: Record<string, any> }) {
      const list = await this.findAll(opts);
      return list[0] ?? null;
    },
    async create(data: Record<string, any>) {
      const list = getRows(name);
      const row = { id: list.length + 1, ...data };
      list.push(row);
      return row;
    },
    async update(values: Record<string, any>, opts?: { where?: Record<string, any> }) {
      let count = 0;
      for (const row of getRows(name)) {
        const match =
          !opts?.where || Object.entries(opts.where).every(([k, v]) => row[k] === v);
        if (match) {
          Object.assign(row, values);
          count += 1;
        }
      }
      return [count];
    },
  });

  return {
    sequelize: {
      getDialect: () => 'sqlite',
      async transaction<T>(fn: (tx: any) => Promise<T>) {
        return fn({ LOCK: { UPDATE: 'UPDATE' } });
      },
    },
    getCollection(name: string) {
      return { name, model: makeModel(name) };
    },
    _rows: getRows,
  } as any;
}

describe('Vault Server-Side Pagination & Search (4,920 synthetic drawings)', () => {
  it('paginates 4,920 vault files accurately without 500-row truncation and supports filters & edge cases', async () => {
    const TOTAL_SEEDED = sample.fileCount;
    const rows: Record<string, any>[] = [];
    for (let i = 1; i <= TOTAL_SEEDED; i++) {
      const padded = String(i).padStart(4, '0');
      const isSpecialPkg = i <= 15;
      rows.push({
        id: i,
        file_id: `VLT-${padded}`,
        sap_code: isSpecialPkg ? 'FERT-2730' : `HALB-${padded}`,
        file_name: isSpecialPkg
          ? `腔体零件_${padded}_100%受控.pdf`
          : `结构图纸_${padded}.step`,
        file_category: isSpecialPkg ? 'pdf_2d' : 'step_3d',
        cad_tool: isSpecialPkg ? 'AutoCAD' : 'SolidWorks',
        version: 'A.1',
        doc_master_id: `DOC-${padded}`,
        drawing_no: isSpecialPkg ? `DWG-AC-${padded}` : `DWG-ME-${padded}`,
        drawing_package_id: isSpecialPkg ? 'DP-2026-AC01' : null,
        major_rev: 'A',
        minor_iter: 1,
        is_latest: i % 10 !== 0,
        lifecycle: i % 3 === 0 ? 'WIP' : '已发布',
        size_bytes: 1024 * i,
        sha256: `sha256-${padded}`,
        storage_key: `vault/${padded}.bin`,
        uploaded_by: '结构工程师',
        uploaded_at: new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString(),
        note: '',
      });
    }

    const db = makeInMemoryVaultDb(rows);

    // 1. Default pagination: page=1, pageSize=50, exact total=4920, totalAll=4920, totalPages=99
    const page1 = await listVaultFiles(db);
    expect(page1.total).toBe(sample.fileCount);
    expect(page1.totalAll).toBe(sample.fileCount);
    expect(page1.page).toBe(1);
    expect(page1.pageSize).toBe(VAULT_DEFAULT_PAGE_SIZE);
    expect(page1.totalPages).toBe(sample.pageCount);
    expect(page1.items).toHaveLength(50);
    expect(page1.files).toEqual(page1.items);
    expect(page1.items[0]?.fileId).toBe(sample.lastFile);
    expect(page1.items[49]?.fileId).toBe(sample.firstPageTail);

    // 2. Last page (page 99) has exact remainder 20 rows (4920 - 98 * 50 = 20)
    const lastPage = await listVaultFiles(db, { page: sample.pageCount, pageSize: 50 });
    expect(lastPage.total).toBe(sample.fileCount);
    expect(lastPage.page).toBe(sample.pageCount);
    expect(lastPage.totalPages).toBe(sample.pageCount);
    expect(lastPage.items).toHaveLength(20);
    expect(lastPage.items[19]?.fileId).toBe('VLT-0001');

    // 3. Out-of-bounds page returns empty items while preserving accurate total & totalPages
    const oobPage = await listVaultFiles(db, { page: 999, pageSize: 50 });
    expect(oobPage.items).toEqual([]);
    expect(oobPage.files).toEqual([]);
    expect(oobPage.total).toBe(sample.fileCount);
    expect(oobPage.totalAll).toBe(sample.fileCount);
    expect(oobPage.totalPages).toBe(sample.pageCount);
    expect(oobPage.page).toBe(999);

    // 4. Negative/zero page & oversized pageSize (> 200 hard cap) are safely clamped
    const clamped = await listVaultFiles(db, { page: -3, pageSize: 5000 });
    expect(clamped.page).toBe(1);
    expect(clamped.pageSize).toBe(VAULT_MAX_PAGE_SIZE);
    expect(clamped.items).toHaveLength(200);
    expect(clamped.totalPages).toBe(Math.ceil(sample.fileCount / 200));

    const badPageSize = await listVaultFiles(db, { page: 0, pageSize: -10 });
    expect(badPageSize.page).toBe(1);
    expect(badPageSize.pageSize).toBe(50);
    expect(badPageSize.items).toHaveLength(50);

    // 5. Alias filters (category, lifecycleState, status, search, latestOnly) preserve totalAll=4920
    const byPkgAndCategory = await listVaultFiles(db, {
      category: 'pdf_2d',
      lifecycleState: '已发布',
      search: 'DP-2026-AC01',
      latestOnly: true,
    });
    // Out of 1..15: i%3 !== 0 excludes 3,6,9,12,15 (10 left); latestOnly excludes i=10 -> 9 items
    expect(byPkgAndCategory.total).toBe(9);
    expect(byPkgAndCategory.totalAll).toBe(sample.fileCount);
    expect(byPkgAndCategory.items).toHaveLength(9);

    // 6. Search matches drawing_no and literal '%' without wildcard explosion
    const byDrawingNo = await listVaultFiles(db, { search: 'DWG-AC-0007' });
    expect(byDrawingNo.total).toBe(1);
    expect(byDrawingNo.items[0]?.fileId).toBe('VLT-0007');

    const byLiteralPercent = await listVaultFiles(db, { search: '100%受控' });
    expect(byLiteralPercent.total).toBe(15);
    expect(byLiteralPercent.totalAll).toBe(sample.fileCount);

    // 7. Action handler passes through query aliases (page, pageSize, category, status, search)
    const actions = createPlmVaultAndP3Actions(db);
    const ctx: any = {
      db,
      headers: {},
      request: {
        query: {
          page: '2',
          pageSize: '5',
          category: 'pdf_2d',
          status: '已发布',
          search: sample.monitorCode,
        },
        headers: {},
      },
      action: { params: {} },
      state: { currentUser: { id: 22, roles: ['rd_viewer'] }, currentRole: 'rd_viewer' },
      status: 200,
      body: undefined,
    };
    await actions.plmVaultFiles!(ctx, async () => {});
    expect(ctx.status).toBe(200);
    expect(ctx.body.data.total).toBe(10);
    expect(ctx.body.data.totalAll).toBe(sample.fileCount);
    expect(ctx.body.data.page).toBe(2);
    expect(ctx.body.data.pageSize).toBe(5);
    expect(ctx.body.data.totalPages).toBe(2);
    expect(ctx.body.data.items).toHaveLength(5);
    expect(ctx.body.data.files).toHaveLength(5);
  });

  it('escapes PostgreSQL LIKE wildcards (%, _, \\) and uses a single-snapshot CTE query (P2-1)', async () => {
    expect(escapeVaultLikePattern('100%_raw\\path')).toBe('100\\%\\_raw\\\\path');

    const capturedQueries: Array<{ sql: string; bind?: unknown[] }> = [];
    const pgMockDb = {
      sequelize: {
        getDialect: () => 'postgres',
        async query(sql: string, opts?: { bind?: unknown[] }) {
          capturedQueries.push({ sql, bind: opts?.bind });
          return [
            [
              {
                total: 12,
                total_all: sample.fileCount,
                rows: [
                  {
                    id: 77,
                    file_id: 'VLT-0077',
                    sap_code: sample.monitorCode,
                    file_name: '100%_raw\\drawing.pdf',
                    file_category: 'pdf_2d',
                    cad_tool: 'AutoCAD',
                    version: 'A.1',
                    doc_master_id: 'DOC-0077',
                    drawing_no: 'DWG-0077',
                    drawing_package_id: 'DP-2026-01',
                    lifecycle: '已发布',
                    size_bytes: 2048,
                    sha256: 'abc',
                    uploaded_by: '结构工程师',
                    uploaded_at: '2026-12-01T00:00:00Z',
                  },
                ],
              },
            ],
          ];
        },
      },
    } as any;

    const hostileInput = "100%_test\\'; DROP TABLE rd_plm_files; --";
    const res = await listVaultFiles(pgMockDb, {
      category: 'pdf_2d',
      status: '已发布',
      search: hostileInput,
      page: 6,
      pageSize: 500, // exceeds hard cap 200
    });

    expect(res.total).toBe(12);
    expect(res.totalAll).toBe(sample.fileCount);
    expect(res.page).toBe(6);
    expect(res.pageSize).toBe(200);
    expect(res.totalPages).toBe(1);
    expect(res.items).toHaveLength(1);
    expect(res.files).toHaveLength(1);

    // P2-1: All 3 values (total, totalAll, paged rows) come from 1 single CTE snapshot query!
    expect(capturedQueries).toHaveLength(1);
    const selectQ = capturedQueries[0]!;
    // Never interpolates raw user input into SQL text
    expect(selectQ.sql).not.toContain('DROP TABLE');
    // Uses ESCAPE '\' on ILIKE predicates and searches drawing_no & drawing_package_id
    expect(selectQ.sql).toContain("ESCAPE '\\'");
    expect(selectQ.sql).toContain('drawing_no');
    expect(selectQ.sql).toContain('机密');
    expect(selectQ.sql).toContain('待核');
    expect(selectQ.sql).toContain('drawing_package_id');
    expect(selectQ.sql).toContain('LIMIT $4 OFFSET $5');
    expect(selectQ.bind).toEqual([
      'pdf_2d',
      '已发布',
      "%100\\%\\_test\\\\'; DROP TABLE rd\\_plm\\_files; --%",
      200,
      1000, // (page 6 - 1) * 200
    ]);
  });
});

describe('Active-Role Narrowing & Anti-Spoofing (X-Role: mcp_readonly)', () => {
  it('narrows active role within assigned roles and blocks forged X-Role / currentRole fail-closed', () => {
    // 1. User owning [root, mcp_readonly] narrowed via X-Role: mcp_readonly (even when currentRole=root)
    expect(
      extractRoleNames({
        headers: { 'X-Role': 'mcp_readonly' },
        state: {
          currentUser: { id: 1, roles: ['root', 'mcp_readonly'] },
          currentRole: 'root',
        },
      } as any),
    ).toEqual(['mcp_readonly']);

    // 2. Sequelize object role format [{ name: 'root' }, { name: 'mcp_readonly' }] + currentRole narrowing
    expect(
      extractRoleNames({
        headers: {},
        state: {
          currentUser: {
            id: 1,
            roles: [{ name: 'root' }, { name: 'mcp_readonly' }],
          },
          currentRole: 'mcp_readonly',
        },
      } as any),
    ).toEqual(['mcp_readonly']);

    // 3. Explicit X-Role: root when user genuinely owns root -> ['root']
    expect(
      extractRoleNames({
        headers: { 'x-role': 'root' },
        state: {
          currentUser: { id: 1, roles: ['root', 'mcp_readonly'] },
          currentRole: 'root',
        },
      } as any),
    ).toEqual(['root']);

    // 4. No active role specified -> returns all assigned roles
    expect(
      extractRoleNames({
        headers: {},
        state: {
          currentUser: { id: 1, roles: ['root', 'mcp_readonly'] },
        },
      } as any),
    ).toEqual(['root', 'mcp_readonly']);

    // 5. Ordinary user spoofing X-Role: root or admin -> fail closed []
    expect(
      extractRoleNames({
        headers: { 'X-Role': 'root' },
        state: {
          currentUser: { id: 2, roles: ['member'] },
          currentRole: 'member',
        },
      } as any),
    ).toEqual([]);

    expect(
      extractRoleNames({
        headers: { 'X-Role': 'admin' },
        state: {
          currentUser: { id: 2, roles: ['member'] },
        },
      } as any),
    ).toEqual([]);

    // 6. Spoofed ctx.state.currentRole not in assigned roles -> fail closed []
    expect(
      extractRoleNames({
        headers: {},
        state: {
          currentUser: { id: 2, roles: ['member'] },
          currentRole: 'root',
        },
      } as any),
    ).toEqual([]);

    // 7. Revoked user (roles: []) forging X-Role: root -> fail closed []
    expect(
      extractRoleNames({
        headers: { 'X-Role': 'root' },
        state: {
          currentUser: { id: 3, roles: [] },
          currentRole: 'root',
        },
      } as any),
    ).toEqual([]);

    // 8. Misconfigured X-Role: mcp_readonly on root-only user -> fail closed [] (never silently elevates to root)
    expect(
      extractRoleNames({
        headers: { 'X-Role': 'mcp_readonly' },
        state: {
          currentUser: { id: 1, roles: ['root'] },
          currentRole: 'root',
        },
      } as any),
    ).toEqual([]);

    // 9. Unauthenticated or missing user.roles spoofing X-Role: root -> fail closed []
    expect(
      extractRoleNames({
        headers: { 'X-Role': 'root' },
        state: {},
      } as any),
    ).toEqual([]);

    expect(
      extractRoleNames({
        headers: { 'X-Role': 'root' },
        state: { currentUser: { id: 99 }, currentRole: 'member' },
      } as any),
    ).toEqual([]);

    // 10. hasAnyRole respects narrowing
    expect(
      hasAnyRole(
        {
          headers: { 'X-Role': 'mcp_readonly' },
          state: { currentUser: { id: 1, roles: ['root', 'admin', 'mcp_readonly'] } },
        } as any,
        ['root', 'admin'],
      ),
    ).toBe(false);
  });

  it('enforces 403 on isAuthorizedForSync when multi-role DB user narrows to X-Role: mcp_readonly or spoofs root', async () => {
    const dbRolesByUser: Record<number, string[]> = {
      1: ['root', 'mcp_readonly'],
      2: ['member'],
    };

    const makeAuthCtx = (userId: number, xRole?: string) =>
      ({
        headers: {
          Authorization: `Bearer api-key-user-${userId}`,
          ...(xRole ? { 'X-Role': xRole } : {}),
        },
        request: { headers: {} },
        state: {},
        auth: {
          async check() {
            return { id: userId, username: `user_${userId}` };
          },
        },
        db: {
          getRepository(name: string) {
            if (name !== 'rolesUsers') return null;
            return {
              async find({ filter }: { filter: { userId: number } }) {
                return (dbRolesByUser[filter.userId] ?? []).map((roleName) => ({
                  userId: filter.userId,
                  roleName,
                }));
              },
            };
          },
        },
      }) as any;

    // User 1 ([root, mcp_readonly]) explicitly narrowed to mcp_readonly -> DENIED
    expect(await isAuthorizedForSync(makeAuthCtx(1, 'mcp_readonly'), {})).toBe(false);
    // User 1 ([root, mcp_readonly]) explicitly using root -> ALLOWED
    expect(await isAuthorizedForSync(makeAuthCtx(1, 'root'), {})).toBe(true);
    // User 2 ([member]) spoofing X-Role: root -> DENIED
    expect(await isAuthorizedForSync(makeAuthCtx(2, 'root'), {})).toBe(false);
  });

  it('blocks drawingPkgRelease with 403 when user owning [root, doc_control, mcp_readonly] narrows to X-Role: mcp_readonly or member spoofs doc_control', async () => {
    const db = makeInMemoryVaultDb([]);
    db._rows('rd_plm_drawing_packages').push({
      id: 1,
      package_code: 'DP-TEST-001',
      product_code: sample.model,
      product_name: sample.productName,
      package_name: '试产图纸包',
      version: 'V1.0',
      stage_stamp: 'trial',
      status: 'approved',
      craft_folders_json: ['压铸件'],
      file_count: 1,
      owner_user_id: 'uid-owner-other',
      owner_name: '结构工程师',
      created_by_user_id: 'uid-owner-other',
      signoff_round: 1,
      sign_before_download: true,
      lock_version: 1,
    });

    const actions = createDrawingPkgActions(db);

    // 1. Multi-role admin narrowed to X-Role: mcp_readonly -> 403 FORBIDDEN_NOT_PACKAGE_OWNER
    const narrowedCtx: any = {
      db,
      headers: { 'X-Role': 'mcp_readonly' },
      request: {
        body: { package_code: 'DP-TEST-001' },
        query: {},
        headers: { 'X-Role': 'mcp_readonly' },
      },
      action: { params: { values: { package_code: 'DP-TEST-001' } } },
      state: {
        currentUser: {
          id: '1',
          nickname: '系统管理员',
          roles: ['root', 'doc_control', 'mcp_readonly'],
        },
        currentRole: 'mcp_readonly',
      },
      status: 200,
      body: undefined,
    };
    await actions.drawingPkgRelease!(narrowedCtx, async () => {});
    expect(narrowedCtx.status).toBe(403);
    expect(narrowedCtx.body.code).toBe('FORBIDDEN_WRITE_ROLE');

    // 2. Ordinary member spoofing X-Role: doc_control -> 403 FORBIDDEN_WRITE_ROLE
    const spoofedCtx: any = {
      db,
      headers: { 'X-Role': 'doc_control' },
      request: {
        body: { package_code: 'DP-TEST-001' },
        query: {},
        headers: { 'X-Role': 'doc_control' },
      },
      action: { params: { values: { package_code: 'DP-TEST-001' } } },
      state: {
        currentUser: {
          id: '2',
          nickname: '普通成员',
          roles: ['member'],
        },
        currentRole: 'member',
      },
      status: 200,
      body: undefined,
    };
    await actions.drawingPkgRelease!(spoofedCtx, async () => {});
    expect(spoofedCtx.status).toBe(403);
    expect(spoofedCtx.body.code).toBe('FORBIDDEN_WRITE_ROLE');
  });

  it('supports NocoBase __union__ + currentRoles mode and fails closed on API-token escalation & missing role profile (P1-2)', () => {
    // 1. NocoBase union role mode (__union__ + middleware-verified currentRoles) preserves legitimate doc_control
    expect(
      extractRoleNames({
        headers: { 'X-Role': '__union__' },
        state: {
          currentUser: { id: 10, roles: [{ name: 'doc_control' }, { name: 'rd_engineer' }] },
          currentRole: '__union__',
          currentRoles: [{ name: 'doc_control' }, { name: 'rd_engineer' }],
        },
      } as any),
    ).toEqual(['doc_control', 'rd_engineer']);

    // 2. Union mode with explicit read-only X-Role narrowing still narrows cleanly
    expect(
      extractRoleNames({
        headers: { 'X-Role': 'mcp_readonly' },
        state: {
          currentUser: { id: 1, roles: ['root', 'mcp_readonly'] },
          currentRole: '__union__',
          currentRoles: ['root', 'mcp_readonly'],
        },
      } as any),
    ).toEqual(['mcp_readonly']);

    // 3. API Token pinned to mcp_readonly CANNOT escape via X-Role: root OR X-Role: __union__
    expect(
      extractRoleNames({
        headers: { 'X-Role': 'root' },
        state: {
          currentUser: { id: 1, roles: ['root', 'mcp_readonly'] },
          currentRole: 'mcp_readonly',
        },
      } as any),
    ).toEqual([]);

    expect(
      extractRoleNames({
        headers: { 'X-Role': '__union__' },
        state: {
          currentUser: { id: 1, roles: ['root', 'mcp_readonly'] },
          currentRole: 'mcp_readonly',
        },
      } as any),
    ).toEqual([]);

    // 4. Missing role profile (no currentUser.roles AND no currentRoles) ALWAYS fails closed even if stateRole === headerRole!
    expect(
      extractRoleNames({
        headers: { 'X-Role': 'root' },
        state: {
          currentUser: { id: 99 },
          currentRole: 'root',
        },
      } as any),
    ).toEqual([]);

    expect(
      extractRoleNames({
        headers: {},
        state: {
          currentUser: { id: 99 },
          currentRole: 'root',
        },
      } as any),
    ).toEqual([]);

    // 5. Union mode (__union__) WITHOUT middleware-verified currentRoles MUST fail closed ([]), never widening to all assigned roles!
    expect(
      extractRoleNames({
        headers: { 'X-Role': '__union__' },
        state: {
          currentUser: { id: 10, roles: ['doc_control', 'rd_engineer'] },
          currentRole: '__union__',
        },
      } as any),
    ).toEqual([]);

    expect(
      extractRoleNames({
        headers: {},
        state: {
          currentUser: { id: 10, roles: ['doc_control', 'rd_engineer'] },
          currentRole: '__union__',
        },
      } as any),
    ).toEqual([]);
  });

  it('blocks ALL vault & drawing-pkg write handlers with 403 and ZERO DB/disk writes when narrowed to mcp_readonly (P0)', async () => {
    const tmpVaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-p0-ro-'));
    const prevVaultDir = process.env.RD_PLM_VAULT_DIR;
    process.env.RD_PLM_VAULT_DIR = tmpVaultDir;

    try {
      const db = makeInMemoryVaultDb([
        {
          id: 1,
          file_id: 'VLT-EXISTING-1',
          sap_code: sample.monitorCode,
          file_name: 'existing.pdf',
          file_category: 'pdf_2d',
          version: 'A.1',
          doc_master_id: 'DOC-EXISTING-1',
          lifecycle: 'WIP',
          uploaded_by: '其他工程师',
          uploaded_by_user_id: 'u-other',
          storage_key: 'seed/existing.pdf',
        },
      ]);
      db._rows('rolesUsers').push(
        { userId: 1, roleName: 'root' }, { userId: 1, roleName: 'mcp_readonly' },
        { userId: 10, roleName: 'doc_control' }, { userId: 10, roleName: 'rd_engineer' },
      );
      const vaultActions = createPlmVaultAndP3Actions(db);
      const drawingActions = createDrawingPkgActions(db);

      const makeNarrowedCtx = (body: Record<string, unknown>, mode: 'header' | 'api_token') =>
        ({
          db,
          headers: mode === 'header' ? { 'X-Role': 'mcp_readonly' } : {},
          request: {
            method: 'POST',
            body,
            query: {},
            headers: mode === 'header' ? { 'X-Role': 'mcp_readonly' } : {},
          },
          action: { params: { values: body } },
          state: {
            currentUser: {
              id: 1,
              nickname: '系统管理员',
              roles: [{ name: 'root' }, { name: 'mcp_readonly' }],
            },
            currentRole: 'mcp_readonly',
          },
          status: 200,
          body: undefined,
        }) as any;

      const samplePdfB64 = Buffer.from('%PDF-1.4\nTEST\n%%EOF\n').toString('base64');

      // Test every vault write handler under both header-narrowed and API-token-pinned mcp_readonly
      for (const mode of ['header', 'api_token'] as const) {
        const upCtx = makeNarrowedCtx(
          {
            sapCode: sample.monitorCode,
            fileName: 'blocked.pdf',
            fileCategory: 'pdf_2d',
            contentBase64: samplePdfB64,
          },
          mode,
        );
        await vaultActions.plmVaultUpload!(upCtx, async () => {});
        expect(upCtx.status).toBe(403);
        expect(upCtx.body.code).toBe('FORBIDDEN_WRITE_ROLE');

        const initCtx = makeNarrowedCtx(
          {
            sapCode: sample.monitorCode,
            fileName: 'blocked.step',
            fileCategory: 'step_3d',
            totalSize: 1024,
            totalChunks: 1,
          },
          mode,
        );
        await vaultActions.plmVaultUploadInit!(initCtx, async () => {});
        expect(initCtx.status).toBe(403);

        const chunkCtx = makeNarrowedCtx(
          {
            uploadId: '00000000-0000-0000-0000-000000000000',
            chunkIndex: 0,
            chunkBase64: samplePdfB64,
          },
          mode,
        );
        await vaultActions.plmVaultUploadChunk!(chunkCtx, async () => {});
        expect(chunkCtx.status).toBe(403);

        const completeCtx = makeNarrowedCtx(
          { uploadId: '00000000-0000-0000-0000-000000000000' },
          mode,
        );
        await vaultActions.plmVaultUploadComplete!(completeCtx, async () => {});
        expect(completeCtx.status).toBe(403);

        const relCtx = makeNarrowedCtx(
          { fileId: 'VLT-EXISTING-1', action: 'release' },
          mode,
        );
        await vaultActions.plmVaultRelease!(relCtx, async () => {});
        expect(relCtx.status).toBe(403);

        const pkgCreateCtx = makeNarrowedCtx(
          { supplierName: '测试外协厂', fileIds: ['VLT-EXISTING-1'] },
          mode,
        );
        await vaultActions.plmReleasePkgCreate!(pkgCreateCtx, async () => {});
        expect(pkgCreateCtx.status).toBe(403);

        const dpCreateCtx = makeNarrowedCtx(
          {
            package_code: 'DP-RO-BLOCKED',
            product_code: sample.model,
            product_name: sample.productName,
            package_name: '非法创建',
          },
          mode,
        );
        await drawingActions.drawingPkgCreate!(dpCreateCtx, async () => {});
        expect(dpCreateCtx.status).toBe(403);
      }

      // Assert ZERO DB mutations and ZERO disk files written!
      expect(db._rows('rd_plm_files')).toHaveLength(1);
      expect(db._rows('rd_plm_files')[0]?.lifecycle).toBe('WIP');
      expect(db._rows('rd_plm_drawing_packages')).toHaveLength(0);
      expect(fs.readdirSync(tmpVaultDir)).toHaveLength(0);

      // Legitimate rd_engineer (or union-mode doc_control) upload SUCCEEDS!
      const okCtx: any = {
        db,
        headers: { 'X-Role': '__union__' },
        request: {
          method: 'POST',
          body: {
            sapCode: sample.monitorCode,
            fileName: 'allowed_union.pdf',
            fileCategory: 'pdf_2d',
            contentBase64: samplePdfB64,
          },
          query: {},
          headers: { 'X-Role': '__union__' },
        },
        action: {
          params: {
            values: {
              sapCode: sample.monitorCode,
              fileName: 'allowed_union.pdf',
              fileCategory: 'pdf_2d',
              contentBase64: samplePdfB64,
            },
          },
        },
        state: {
          currentUser: { id: 10, nickname: '文控管理员', roles: ['doc_control', 'rd_engineer'] },
          currentRole: '__union__',
          currentRoles: ['doc_control', 'rd_engineer'],
        },
        status: 200,
        body: undefined,
      };
      await vaultActions.plmVaultUpload!(okCtx, async () => {});
      expect(okCtx.status).toBe(201);
      expect(db._rows('rd_plm_files')).toHaveLength(2);
    } finally {
      if (prevVaultDir === undefined) delete process.env.RD_PLM_VAULT_DIR;
      else process.env.RD_PLM_VAULT_DIR = prevVaultDir;
      fs.rmSync(tmpVaultDir, { recursive: true, force: true });
    }
  });

  it('blocks part-master plmPartEngineeringUpdate with 403 when narrowed to mcp_readonly without re-merging DB root role (P0)', async () => {
    const db = makeInMemoryVaultDb([]);
    db._rows('rd_plm_parts').push({
      id: 1,
      sap_code: sample.documentPart,
      name: 'MEMS 麦克风',
      mfr_brand: 'Knowles',
      eng_lock_version: 1,
    });
    db._rows('rolesUsers').push(
      { userId: 'uid-admin-1', roleName: 'root' },
      { userId: 'uid-admin-1', roleName: 'mcp_readonly' },
    );

    const actions = createPartMasterActions(db);
    const narrowedCtx: any = {
      db,
      headers: { 'X-Role': 'mcp_readonly' },
      request: {
        method: 'POST',
        query: { sap_code: sample.documentPart },
        body: { expectedLockVersion: 1, mfr_brand: 'TamperedBrand' },
        headers: { 'X-Role': 'mcp_readonly' },
      },
      action: { params: { sap_code: sample.documentPart } },
      state: {
        currentUser: {
          id: 'uid-admin-1',
          nickname: '系统管理员',
          roles: ['root', 'mcp_readonly'],
        },
        currentRole: 'mcp_readonly',
      },
      status: 200,
      body: null,
    };

    await actions.plmPartEngineeringUpdate!(narrowedCtx, async () => {});
    expect(narrowedCtx.status).toBe(403);
    expect(db._rows('rd_plm_parts')[0]?.mfr_brand).toBe('Knowles');
  });

  it('guards core PLM write handlers (plmCreatePart, plmUpdatePart, plmCadLock, plmCreateEcn, plmSapSync POST, etc.) via host loggedIn + setCurrentRole middleware contract (P0)', async () => {
    const db = makeInMemoryVaultDb([]);
    db._rows('rolesUsers').push({ userId: 1, roleName: 'rd_engineer' }, { userId: 1, roleName: 'mcp_readonly' });
    db._rows('rd_plm_parts').push({
      id: 1,
      sap_code: sample.coreProduct,
      name: '核心测试件',
      rev: 'A.1',
      tool: 'SolidWorks',
      category: '结构件',
      reuse_grade: '专用件',
      lifecycle: 'WIP',
      spec: '原规格',
      unit: 'PCS',
      used_in_json: [],
      avl_json: [],
    });
    db._rows('rd_plm_cad_files').push({
      id: 1,
      sap_code: sample.coreProduct,
      file_name: 'CORE_01.sldprt',
      file_type: '原生零件',
      category: 'native',
      rev: 'A.1',
      tool: 'SolidWorks',
      lock_state: 'controlled',
      checked_out_by: null,
      locked_by_user_id: null,
    });

    const coreActions = createPlmCoreActions(db);

    // Simulates NocoBase 2.2.57 AllowManager (`loggedIn` passes any authenticated user) + `setCurrentRole` middleware
    const invokeViaHostMiddleware = async (
      actionName: string,
      opts: {
        method?: string;
        body?: Record<string, unknown>;
        assignedRoles: string[];
        activeRole: string;
        verifiedCurrentRoles?: string[];
        headerRole?: string;
      },
    ) => {
      const handler = coreActions[actionName];
      if (!handler) throw new Error(`Missing core PLM action ${actionName}`);
      const headers = opts.headerRole ? { 'X-Role': opts.headerRole } : {};
      const ctx: any = {
        db,
        headers,
        request: {
          method: opts.method ?? 'POST',
          body: opts.body ?? {},
          query: {},
          headers,
        },
        action: { params: { values: opts.body ?? {} } },
        state: {
          currentUser: {
            id: 1,
            nickname: '系统管理员',
            roles: opts.assignedRoles.map((name) => ({ name })),
          },
          currentRole: opts.activeRole,
          currentRoles: opts.verifiedCurrentRoles ?? [opts.activeRole],
        },
        status: 200,
        body: undefined,
      };
      // NocoBase loggedIn ACL check succeeds because currentUser exists; handler must enforce effective write role!
      await handler(ctx, async () => {});
      return ctx;
    };

    const writeCases: Array<{ action: string; body: Record<string, unknown> }> = [
      {
        action: 'plmCreatePart',
        body: { sap: sample.readOnlyProduct, name: '非法建档', rev: 'A.1', tool: 'SolidWorks', category: '结构件' },
      },
      {
        action: 'plmUpdatePart',
        body: { sap: sample.coreProduct, spec: '被只读角色篡改' },
      },
      {
        action: 'plmCadLock',
        body: { sap: sample.coreProduct, fileName: 'CORE_01.sldprt', action: 'checkout' },
      },
      {
        action: 'plmCreateEcn',
        body: { title: '非法 ECN', affectedSaps: [sample.coreProduct] },
      },
      {
        action: 'plmTransitionEcn',
        body: { id: 'ECN-1', action: 'submit' },
      },
      {
        action: 'plmSapSync',
        body: { targetType: 'part', targetId: sample.coreProduct, mode: 'dry_run' },
      },
      {
        action: 'plmPartRequestCreate',
        body: { proposedName: '非法新料申请', productType: sample.structuralGroup },
      },
      {
        action: 'plmBaselineFreeze',
        body: { productId: sample.coreProduct, stageTag: 'EVT' },
      },
      {
        action: 'plmEcrCreate',
        body: { title: '非法 ECR', reasonType: '设计优化', affectedMaterials: [sample.coreProduct] },
      },
    ];

    // 1. All core PLM write endpoints strictly return 403 under mcp_readonly (with 0 DB mutations!)
    for (const tc of writeCases) {
      const res = await invokeViaHostMiddleware(tc.action, {
        body: tc.body,
        assignedRoles: ['root', 'mcp_readonly'],
        activeRole: 'mcp_readonly',
        verifiedCurrentRoles: ['mcp_readonly'],
        headerRole: 'mcp_readonly',
      });
      expect(res.status, `${tc.action} must return 403 for mcp_readonly`).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN_WRITE_ROLE');
    }
    expect(db._rows('rd_plm_parts')).toHaveLength(1);
    expect(db._rows('rd_plm_parts')[0]?.spec).toBe('原规格');
    expect(db._rows('rd_plm_cad_files')[0]?.lock_state).toBe('controlled');

    // 2. Authorized rd_engineer succeeds on plmCreatePart & plmCadLock
    const createOk = await invokeViaHostMiddleware('plmCreatePart', {
      body: {
        sap: sample.writableProduct,
        name: '授权新建物料',
        rev: 'A.1',
        tool: 'SolidWorks',
        category: '结构件',
        reuse: '专用件',
        lifecycle: 'WIP',
        spec: '正常规格',
      },
      assignedRoles: ['rd_engineer'],
      activeRole: 'rd_engineer',
      verifiedCurrentRoles: ['rd_engineer'],
    });
    expect(createOk.status).toBe(201);
    expect(db._rows('rd_plm_parts')).toHaveLength(2);

    const lockOk = await invokeViaHostMiddleware('plmCadLock', {
      body: { sap: sample.coreProduct, fileName: 'CORE_01.sldprt', action: 'checkout', note: '正常检出' },
      assignedRoles: ['rd_engineer'],
      activeRole: 'rd_engineer',
      verifiedCurrentRoles: ['rd_engineer'],
    });
    expect(lockOk.status).toBe(200);
    expect(db._rows('rd_plm_cad_files')[0]?.lock_state).toBe('checked_out');
  });

  it('fails closed (403 / []) when active role is absent even if DB rolesUsers or currentUser.roles has admin/engineer roles (Round-3 P1)', async () => {
    const db = makeInMemoryVaultDb([]);
    db._rows('rd_plm_parts').push({
      id: 1,
      sap_code: sample.documentPart,
      name: 'MEMS 麦克风',
      mfr_brand: 'Knowles',
      eng_lock_version: 1,
    });
    db._rows('rolesUsers').push(
      { userId: 'uid-missing-ctx', roleName: 'root' },
      { userId: 'uid-missing-ctx', roleName: 'rd_engineer' },
    );

    // 1. Authenticated userId only (no roles, no currentRole, no currentRoles) -> MUST NOT fall back to DB rolesUsers
    const userIdOnlyCtx: any = {
      db,
      headers: {},
      request: { method: 'POST', query: { sap_code: sample.documentPart }, body: {}, headers: {} },
      action: { params: { sap_code: sample.documentPart } },
      state: {
        currentUser: { id: 'uid-missing-ctx', nickname: '系统管理员' },
      },
      status: 200,
      body: undefined,
    };
    expect(await resolveEffectiveRoleNames(userIdOnlyCtx, db)).toEqual([]);

    // 2. currentUser.roles present ([root, mcp_readonly]) but NO active role (currentRole/currentRoles/X-Role all absent) -> fail closed []
    const noActiveRoleCtx: any = {
      db,
      headers: {},
      request: { method: 'POST', query: { sap_code: sample.documentPart }, body: {}, headers: {} },
      action: { params: { sap_code: sample.documentPart } },
      state: {
        currentUser: { id: 'uid-missing-ctx', nickname: '系统管理员', roles: ['root', 'mcp_readonly'] },
      },
      status: 200,
      body: undefined,
    };
    expect(await resolveEffectiveRoleNames(noActiveRoleCtx, db)).toEqual([]);

    // 3. Core PLM, Vault upload, and Part Master write endpoints all return 403 for both contexts with 0 DB mutations
    const coreActions = createPlmCoreActions(db);
    const vaultActions = createPlmVaultAndP3Actions(db);
    const partMasterActions = createPartMasterActions(db);

    for (const baseCtx of [userIdOnlyCtx, noActiveRoleCtx]) {
      const partCreateCtx = {
        ...baseCtx,
        action: {
          params: {
            values: { sap: sample.inactiveProduct, name: '无激活角色建档', rev: 'A.1', tool: 'SolidWorks', category: '结构件' },
          },
        },
        status: 200,
        body: undefined,
      };
      await coreActions.plmCreatePart!(partCreateCtx, async () => {});
      expect(partCreateCtx.status).toBe(403);
      expect(partCreateCtx.body.code).toBe('FORBIDDEN_WRITE_ROLE');

      const vaultUpCtx = {
        ...baseCtx,
        action: {
          params: {
            values: {
              sapCode: sample.documentPart,
              fileName: 'blocked.pdf',
              fileCategory: 'pdf_2d',
              contentBase64: Buffer.from('%PDF-1.4\n%%EOF\n').toString('base64'),
            },
          },
        },
        status: 200,
        body: undefined,
      };
      await vaultActions.plmVaultUpload!(vaultUpCtx, async () => {});
      expect(vaultUpCtx.status).toBe(403);
      expect(vaultUpCtx.body.code).toBe('FORBIDDEN_WRITE_ROLE');

      const pmUpdateCtx = {
        ...baseCtx,
        request: {
          method: 'POST',
          query: { sap_code: sample.documentPart },
          body: { expectedLockVersion: 1, mfr_brand: 'UnauthorizedBrand' },
          headers: {},
        },
        action: { params: { sap_code: sample.documentPart } },
        status: 200,
        body: undefined,
      };
      await partMasterActions.plmPartEngineeringUpdate!(pmUpdateCtx, async () => {});
      expect(pmUpdateCtx.status).toBe(403);
    }

    expect(db._rows('rd_plm_parts')).toHaveLength(1);
    expect(db._rows('rd_plm_parts')[0]?.mfr_brand).toBe('Knowles');
    expect(db._rows('rd_plm_files')).toHaveLength(0);
  });
});
