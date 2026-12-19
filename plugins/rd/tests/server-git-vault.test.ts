import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  READONLY_REST_COLLECTION_NAMES,
  RESTRICTED_REST_COLLECTION_NAMES,
} from '../src/server/collections';
import {
  buildGitVaultDdlStatements,
  checkGitVaultEngine,
  createGitVaultActions,
  formatLfsPointer,
  GIT_VAULT_ACTION_NAMES,
  GIT_VAULT_COLLECTION_NAMES,
  GIT_VAULT_COLLECTIONS,
  GIT_VAULT_INDEX_NAMES,
  parseLfsPointer,
  registerGitVaultCollections,
  registerOidIndexEntry,
  resolveAuthorizedOidFile,
  sniffEncryptedHeader,
} from '../src/server/git-vault';
import { createMockAccessDb, makeAccessCtx } from './fixtures/access-control-db';

vi.mock('@nocobase/database', () => ({ defineCollection: (c: unknown) => c }));

function createGitVaultTestFixture(rolesUsers: Array<{ userId: number; roleName: string }>) {
  const { db } = createMockAccessDb({ rolesUsers });
  registerGitVaultCollections(db);

  const tables: Record<string, any[]> = {
    rd_plm_vault_branches: [],
    rd_plm_vault_locks: [],
    rd_plm_vault_merge_requests: [],
    rd_plm_vault_oid_index: [],
    rd_access_audit_logs: [],
  };
  let seq = 1;

  const matches = (where?: Record<string, unknown>) => (row: any) => {
    if (!where) return true;
    return Object.entries(where).every(([k, v]) => row[k] === v);
  };

  for (const name of Object.keys(tables)) {
    const col = db.getCollection(name) ?? db.collection({ name, fields: [] });
    const list = tables[name]!;
    Object.assign(col.model, {
      findAll: async ({ where }: any = {}) => list.filter(matches(where)).map((r) => ({ ...r })),
      findOne: async ({ where }: any = {}) => {
        const hit = list.find(matches(where));
        return hit ? { ...hit } : null;
      },
      create: async (values: any) => {
        if (name === 'rd_plm_vault_locks' && values.active_key) {
          if (list.some((r) => r.active_key === values.active_key)) {
            const err: any = new Error('duplicate key value violates unique constraint');
            err.original = { code: '23505' };
            throw err;
          }
        }
        const row = { id: seq++, ...values };
        list.push(row);
        return { ...row };
      },
      update: async (values: any, { where }: any = {}) => {
        let count = 0;
        for (let i = 0; i < list.length; i += 1) {
          if (matches(where)(list[i])) {
            list[i] = { ...list[i], ...values };
            count += 1;
          }
        }
        return [count];
      },
    });
  }

  return { db, tables };
}

describe('PLM Headless Bare Git+LFS Controlled Vault (Phase 2A)', () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = mkdtempSync(path.join(tmpdir(), 'swb-git-vault-'));
  });

  afterEach(() => {
    rmSync(tempRoot, { recursive: true, force: true });
  });

  it('enforces <= 55-byte PG index names, REST 403 restriction, and idempotent PostgreSQL DDL', async () => {
    expect(GIT_VAULT_COLLECTION_NAMES).toEqual([
      'rd_plm_vault_branches',
      'rd_plm_vault_locks',
      'rd_plm_vault_merge_requests',
      'rd_plm_vault_oid_index',
    ]);
    for (const colName of GIT_VAULT_COLLECTION_NAMES) {
      expect(RESTRICTED_REST_COLLECTION_NAMES).toContain(colName);
      expect(READONLY_REST_COLLECTION_NAMES as readonly string[]).not.toContain(colName);
    }
    for (const idxName of GIT_VAULT_INDEX_NAMES) {
      expect(Buffer.byteLength(idxName, 'utf8')).toBeLessThanOrEqual(55);
    }
    for (const def of GIT_VAULT_COLLECTIONS) {
      for (const idx of def.indexes ?? []) {
        expect(idx.name).toBeTruthy();
        expect(Buffer.byteLength(idx.name!, 'utf8')).toBeLessThanOrEqual(55);
      }
    }

    // Verify idempotent DDL execution in real PGlite
    const { PGlite } = await import('@electric-sql/pglite');
    const pg = new PGlite();
    try {
      const statements = buildGitVaultDdlStatements();
      for (const sql of statements) await pg.exec(sql);
      // Re-run idempotently
      for (const sql of statements) await pg.exec(sql);
      const res = await pg.query<{ tablename: string }>(
        `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'rd_plm_vault_%' ORDER BY tablename`,
      );
      expect(res.rows.map((r) => r.tablename)).toEqual([
        'rd_plm_vault_branches',
        'rd_plm_vault_locks',
        'rd_plm_vault_merge_requests',
        'rd_plm_vault_oid_index',
      ]);
    } finally {
      await pg.close();
    }
  });

  it('degrades safely when PLM_GIT_VAULT_ROOT is unset or git binary is missing', async () => {
    const unsetStatus = await checkGitVaultEngine({});
    expect(unsetStatus.available).toBe(false);
    expect(unsetStatus.configured).toBe(false);

    const missingGitStatus = await checkGitVaultEngine(
      { PLM_GIT_VAULT_ROOT: tempRoot },
      'nonexistent-git-binary-xyz',
    );
    expect(missingGitStatus.available).toBe(false);
    expect(missingGitStatus.gitAvailable).toBe(false);

    const { db } = createGitVaultTestFixture([{ userId: 10, roleName: 'rd_member' }]);
    const actions = createGitVaultActions(db, { env: {} });
    const ctx: any = makeAccessCtx(db, { user: { id: 10 }, query: { spaceKey: 'SPACE-A' } });
    await actions.plmVaultSpaceOverview(ctx, async () => {});
    expect(ctx.status).toBe(200);
    expect(ctx.body.data.engine.available).toBe(false);
  });

  it('formats standard Git LFS v1 pointer (<140B) and sniffs encrypted headers in first 64 bytes', () => {
    const sha = 'a'.repeat(64);
    const pointer = formatLfsPointer(sha, 104857600);
    expect(Buffer.byteLength(pointer, 'utf8')).toBeLessThan(140);
    expect(parseLfsPointer(pointer)).toEqual({ oidSha256: sha, sizeBytes: 104857600 });

    expect(sniffEncryptedHeader(Buffer.from('ESAFENET-V3-LOCKED-HEADER\0\x01')).isEncrypted).toBe(true);
    expect(sniffEncryptedHeader(Buffer.from('CDG\0ENCRYPTED-CAD-DATA')).isEncrypted).toBe(true);
    expect(sniffEncryptedHeader(Buffer.from('ISO-10303-21;\nHEADER;\n')).isEncrypted).toBe(false);
  });

  it('executes real git plumbing: CAS 409, exclusive lock 409, encrypted header 422, binary decisions, four-party signoff & baseline tag traceback', async () => {
    const { db, tables } = createGitVaultTestFixture([
      { userId: 101, roleName: 'rd_member' },
      { userId: 102, roleName: 'rd_member' },
      { userId: 201, roleName: 'doc_control' },
      { userId: 301, roleName: 'rd_builder' },
      { userId: 401, roleName: 'rd_viewer' },
    ]);
    const actions = createGitVaultActions(db, { env: { PLM_GIT_VAULT_ROOT: tempRoot } });
    expect(Object.keys(actions)).toEqual([...GIT_VAULT_ACTION_NAMES]);

    const invoke = async (
      action: (typeof GIT_VAULT_ACTION_NAMES)[number],
      userId: number,
      opts: { body?: Record<string, unknown>; query?: Record<string, string> } = {},
    ): Promise<{ status: number; body: any }> => {
      const ctx: any = makeAccessCtx(db, { user: { id: userId }, body: opts.body, query: opts.query });
      await actions[action](ctx, async () => {});
      return ctx;
    };

    // 1. Create feature branch (auto-initializes bare repo & main)
    const brRes = await invoke('plmVaultBranchCreate', 101, {
      body: { spaceKey: 'ACOUSTIC-X1', branchName: 'feat/housing-r2', packageCode: 'PKG-X1-001' },
    });
    expect(brRes.status).toBe(201);
    const baseHeadOid = brRes.body.data.branch.head_oid as string;
    expect(baseHeadOid).toMatch(/^[0-9a-f]{40}$/);

    // 2. Commit initial files on main: 2 binary CAD (.step) + 1 text JSON
    const mainA = await invoke('plmVaultCommitFile', 201, {
      body: {
        spaceKey: 'ACOUSTIC-X1',
        branchName: 'main',
        filePath: 'mech/housing.step',
        message: 'Initial housing CAD on main',
        packageCode: 'PKG-X1-001',
        fileId: 'F-HOUSING-1',
        contentBase64: Buffer.from('ISO-10303-21;\n/* main housing v1 */').toString('base64'),
      },
    });
    expect(mainA.status).toBe(201);
    expect(mainA.body.data.isBinary).toBe(true);
    expect(mainA.body.data.lfsPointer.oidSha256).toMatch(/^[0-9a-f]{64}$/);

    const mainB = await invoke('plmVaultCommitFile', 201, {
      body: {
        spaceKey: 'ACOUSTIC-X1',
        branchName: 'main',
        filePath: 'mech/gasket.step',
        message: 'Initial gasket CAD on main',
        packageCode: 'PKG-X1-001',
        fileId: 'F-GASKET-1',
        contentBase64: Buffer.from('ISO-10303-21;\n/* main gasket v1 */').toString('base64'),
      },
    });
    expect(mainB.status).toBe(201);
    const mainGasketOid = mainB.body.data.lfsPointer.oidSha256 as string;

    const mainText = await invoke('plmVaultCommitFile', 201, {
      body: {
        spaceKey: 'ACOUSTIC-X1',
        branchName: 'main',
        filePath: 'bom/spec.json',
        message: 'Initial spec JSON on main',
        contentText: '{\n  "rev": "A",\n  "material": "Al6061"\n}\n',
      },
    });
    expect(mainText.status).toBe(201);
    const mainHeadAfterSeed = mainText.body.data.commitOid as string;

    // 3. CAS conflict 409: commit with stale expectedHeadOid
    const casConflict = await invoke('plmVaultCommitFile', 201, {
      body: {
        spaceKey: 'ACOUSTIC-X1',
        branchName: 'main',
        filePath: 'bom/spec.json',
        message: 'Stale CAS push',
        expectedHeadOid: baseHeadOid,
        contentText: '{"rev": "stale"}\n',
      },
    });
    expect(casConflict.status).toBe(409);
    expect(casConflict.body.code).toBe('CAS_CONFLICT');

    // 4. Encrypted header upload interception -> 422 ENCRYPTED_HEADER_BLOCKED
    const encRes = await invoke('plmVaultCommitFile', 101, {
      body: {
        spaceKey: 'ACOUSTIC-X1',
        branchName: 'feat/housing-r2',
        filePath: 'mech/housing.step',
        message: 'Accidental encrypted upload',
        contentBase64: Buffer.from('ESAFENET-LOCKED-BINARY-PAYLOAD-0001').toString('base64'),
      },
    });
    expect(encRes.status).toBe(422);
    expect(encRes.body.code).toBe('ENCRYPTED_HEADER_BLOCKED');

    // 5. Exclusive lock 409: user 101 locks mech/housing.step; user 102 cannot lock or commit it
    const lockRes = await invoke('plmVaultFileLock', 101, {
      body: { spaceKey: 'ACOUSTIC-X1', branchName: 'feat/housing-r2', filePath: 'mech/housing.step', reason: '修改腔体壁厚' },
    });
    expect(lockRes.status).toBe(201);
    const lockToken = lockRes.body.data.lock.lock_token as string;

    const lockConflict = await invoke('plmVaultFileLock', 102, {
      body: { spaceKey: 'ACOUSTIC-X1', branchName: 'feat/housing-r2', filePath: 'mech/housing.step' },
    });
    expect(lockConflict.status).toBe(409);
    expect(lockConflict.body.code).toBe('FILE_LOCK_CONFLICT');

    const commitByOther = await invoke('plmVaultCommitFile', 102, {
      body: {
        spaceKey: 'ACOUSTIC-X1',
        branchName: 'feat/housing-r2',
        filePath: 'mech/housing.step',
        message: 'Overwrite while locked by 101',
        contentBase64: Buffer.from('ISO-10303-21;\n/* intruder */').toString('base64'),
      },
    });
    expect(commitByOther.status).toBe(409);
    expect(commitByOther.body.code).toBe('FILE_LOCK_CONFLICT');

    // Non-owner rd_member cannot unlock -> 403
    const badUnlock = await invoke('plmVaultFileUnlock', 102, { body: { lockToken } });
    expect(badUnlock.status).toBe(403);

    // Owner commits on feat/housing-r2 while holding lock -> 201
    const featA = await invoke('plmVaultCommitFile', 101, {
      body: {
        spaceKey: 'ACOUSTIC-X1',
        branchName: 'feat/housing-r2',
        filePath: 'mech/housing.step',
        message: 'Update housing CAD on feature branch',
        packageCode: 'PKG-X1-001',
        fileId: 'F-HOUSING-2',
        contentBase64: Buffer.from('ISO-10303-21;\n/* feature housing v2 */').toString('base64'),
      },
    });
    expect(featA.status).toBe(201);
    const featHousingOid = featA.body.data.lfsPointer.oidSha256 as string;

    const featB = await invoke('plmVaultCommitFile', 101, {
      body: {
        spaceKey: 'ACOUSTIC-X1',
        branchName: 'feat/housing-r2',
        filePath: 'mech/gasket.step',
        message: 'Experimental gasket CAD on feature branch',
        packageCode: 'PKG-X1-001',
        fileId: 'F-GASKET-2',
        contentBase64: Buffer.from('ISO-10303-21;\n/* feature gasket v2 */').toString('base64'),
      },
    });
    expect(featB.status).toBe(201);

    const featText = await invoke('plmVaultCommitFile', 101, {
      body: {
        spaceKey: 'ACOUSTIC-X1',
        branchName: 'feat/housing-r2',
        filePath: 'bom/spec.json',
        message: 'Update spec JSON to rev B',
        contentText: '{\n  "rev": "B",\n  "material": "Al6061-T6"\n}\n',
      },
    });
    expect(featText.status).toBe(201);

    // Owner unlocks cleanly
    const unlockRes = await invoke('plmVaultFileUnlock', 101, { body: { lockToken } });
    expect(unlockRes.status).toBe(200);
    expect(unlockRes.body.data.lock.status).toBe('released');

    // 6. Diff branch vs main
    const diffRes = await invoke('plmVaultBranchDiff', 401, {
      query: { spaceKey: 'ACOUSTIC-X1', sourceBranch: 'feat/housing-r2', targetBranch: 'main' },
    });
    expect(diffRes.status).toBe(200);
    expect(diffRes.body.data.binaryFiles.sort()).toEqual(['mech/gasket.step', 'mech/housing.step']);
    expect(diffRes.body.data.textFiles).toEqual(['bom/spec.json']);
    const textEntry = diffRes.body.data.files.find((f: any) => f.path === 'bom/spec.json');
    expect(textEntry.textDiff.addedLines).toBeGreaterThan(0);

    // 7. Create Merge Request, record binary decisions (take_branch for housing, keep_main for gasket)
    const mrRes = await invoke('plmVaultMergeRequestCreate', 101, {
      body: {
        spaceKey: 'ACOUSTIC-X1',
        sourceBranch: 'feat/housing-r2',
        targetBranch: 'main',
        title: '腔体升级 Rev2 合并评审',
      },
    });
    expect(mrRes.status).toBe(201);
    const mrCode = mrRes.body.data.mergeRequest.mr_code as string;

    const decRes = await invoke('plmVaultMergeRequestDecide', 101, {
      body: {
        mrCode,
        decisions: [
          { filePath: 'mech/housing.step', decision: 'take_branch', note: '采纳新版腔体' },
          { filePath: 'mech/gasket.step', decision: 'keep_main', note: '保留主干已验证密封圈' },
        ],
      },
    });
    expect(decRes.status).toBe(200);

    // Publish before four-party signoff -> 409 SIGNOFF_INCOMPLETE
    const earlyPublish = await invoke('plmVaultMergeRequestPublish', 201, {
      body: { mrCode, baselineTag: 'baseline/ACOUSTIC-X1/v1.0.0' },
    });
    expect(earlyPublish.status).toBe(409);
    expect(earlyPublish.body.code).toBe('SIGNOFF_INCOMPLETE');

    // Four-party signoff
    for (const [party, uid] of [
      ['design', 101],
      ['review', 102],
      ['quality', 201],
      ['doc_control', 201],
    ] as const) {
      const sRes = await invoke('plmVaultMergeRequestSignoff', uid, {
        body: { mrCode, party, decision: 'approved', comment: `${party} ok` },
      });
      expect(sRes.status).toBe(200);
    }

    // Non-privileged rd_member cannot publish -> 403
    const memberPublish = await invoke('plmVaultMergeRequestPublish', 101, {
      body: { mrCode, baselineTag: 'baseline/ACOUSTIC-X1/v1.0.0' },
    });
    expect(memberPublish.status).toBe(403);

    // Doc control publishes baseline Tag
    const pubRes = await invoke('plmVaultMergeRequestPublish', 201, {
      body: {
        mrCode,
        baselineTag: 'baseline/ACOUSTIC-X1/v1.0.0',
        expectedTargetHeadOid: mainHeadAfterSeed,
      },
    });
    expect(pubRes.status).toBe(200);
    expect(pubRes.body.data.baselineTag).toBe('baseline/ACOUSTIC-X1/v1.0.0');

    // 8. Baseline Tag traceback verifies take_branch vs keep_main binary decisions!
    const tagTrace = await invoke('plmVaultBranchDiff', 401, {
      query: { spaceKey: 'ACOUSTIC-X1', tag: 'baseline/ACOUSTIC-X1/v1.0.0' },
    });
    expect(tagTrace.status).toBe(200);
    const byPath = new Map(tagTrace.body.data.entries.map((e: any) => [e.path, e]));
    expect((byPath.get('mech/housing.step') as any).lfsPointer.oidSha256).toBe(featHousingOid);
    expect((byPath.get('mech/gasket.step') as any).lfsPointer.oidSha256).toBe(mainGasketOid);
    expect(byPath.has('bom/spec.json')).toBe(true);

    // Overview with tag also lists baselineTags & tagSnapshot
    const overviewRes = await invoke('plmVaultSpaceOverview', 401, {
      query: { spaceKey: 'ACOUSTIC-X1', tag: 'baseline/ACOUSTIC-X1/v1.0.0' },
    });
    expect(overviewRes.status).toBe(200);
    expect(overviewRes.body.data.baselineTags.map((t: any) => t.tagName)).toContain('baseline/ACOUSTIC-X1/v1.0.0');
    expect(overviewRes.body.data.tagSnapshot.entries).toHaveLength(3);

    // 9. Security posture: non-admin strictly 403; admin 200
    for (const nonAdminId of [101, 201, 401]) {
      const denied = await invoke('plmVaultSecurityPosture', nonAdminId, {
        query: { spaceKey: 'ACOUSTIC-X1' },
      });
      expect(denied.status).toBe(403);
      expect(denied.body.code).toBe('ADMIN_REQUIRED');
    }

    const adminPosture = await invoke('plmVaultSecurityPosture', 301, {
      query: { spaceKey: 'ACOUSTIC-X1' },
    });
    expect(adminPosture.status).toBe(200);
    expect(adminPosture.body.data.metrics.blockedEncryptedUploads).toBe(1);
    expect(adminPosture.body.data.metrics.publishedBaselines).toBe(1);
    expect(tables.rd_access_audit_logs.length).toBeGreaterThanOrEqual(8);
  });

  it('enforces OID cross-package 403 isolation and read-only fd symlink protection', async () => {
    const { db, tables } = createGitVaultTestFixture([
      { userId: 101, roleName: 'rd_member' },
      { userId: 301, roleName: 'rd_builder' },
    ]);
    const actorMember = {
      userId: '101',
      numericUserId: 101,
      roleLabel: '研发成员',
      effectiveRoles: ['rd_member'],
      rolesVerifiedFromDb: true,
    };

    const storageRoot = path.join(tempRoot, 'vault-blobs');
    mkdirSync(path.join(storageRoot, 'pkg-a'), { recursive: true });
    const blobContent = Buffer.from('ISO-10303-21;\n/* controlled package A step */');
    const relPath = 'pkg-a/housing.step';
    writeFileSync(path.join(storageRoot, relPath), blobContent);
    const { createHash } = await import('node:crypto');
    const sha256 = createHash('sha256').update(blobContent).digest('hex');

    await registerOidIndexEntry(
      db,
      {
        spaceKey: 'ACOUSTIC-X1',
        oidSha256: sha256,
        rootId: 'test_root',
        relPath,
        sizeBytes: blobContent.byteLength,
        packageCode: 'PKG-A',
        fileId: 'FILE-A-1',
        fileName: 'housing.step',
        confidentiality: 'internal',
      },
      actorMember,
    );

    // Same package authorized read via read-only fd succeeds
    const ok = await resolveAuthorizedOidFile(
      db,
      { spaceKey: 'ACOUSTIC-X1', packageCode: 'PKG-A', oidSha256: sha256 },
      actorMember,
      { customRoots: { test_root: storageRoot } },
    );
    expect(ok.actualSha256).toBe(sha256);
    expect(ok.buffer.equals(blobContent)).toBe(true);

    // Cross-package OID access -> 403 OID_CROSS_PACKAGE_FORBIDDEN!
    await expect(
      resolveAuthorizedOidFile(
        db,
        { spaceKey: 'ACOUSTIC-X1', packageCode: 'PKG-B', oidSha256: sha256 },
        actorMember,
        { customRoots: { test_root: storageRoot } },
      ),
    ).rejects.toMatchObject({ status: 403, code: 'OID_CROSS_PACKAGE_FORBIDDEN' });

    // Empty packageCode (attempting OID-only access) -> 403 PACKAGE_SCOPE_REQUIRED
    await expect(
      resolveAuthorizedOidFile(
        db,
        { spaceKey: 'ACOUSTIC-X1', packageCode: '', oidSha256: sha256 },
        actorMember,
        { customRoots: { test_root: storageRoot } },
      ),
    ).rejects.toMatchObject({ status: 403, code: 'PACKAGE_SCOPE_REQUIRED' });

    // Symlink escape attempt -> 403 SYMLINK_BLOCKED via O_NOFOLLOW
    const outsideFile = path.join(tempRoot, 'outside-secret.txt');
    writeFileSync(outsideFile, 'outside');
    const symlinkRel = 'pkg-a/escape.step';
    symlinkSync(outsideFile, path.join(storageRoot, symlinkRel));
    const outsideSha = createHash('sha256').update('outside').digest('hex');

    await registerOidIndexEntry(
      db,
      {
        spaceKey: 'ACOUSTIC-X1',
        oidSha256: outsideSha,
        rootId: 'test_root',
        relPath: symlinkRel,
        sizeBytes: 7,
        packageCode: 'PKG-A',
        fileId: 'FILE-SYM-1',
        fileName: 'escape.step',
        confidentiality: 'internal',
      },
      actorMember,
    );

    await expect(
      resolveAuthorizedOidFile(
        db,
        { spaceKey: 'ACOUSTIC-X1', packageCode: 'PKG-A', oidSha256: outsideSha },
        actorMember,
        { customRoots: { test_root: storageRoot } },
      ),
    ).rejects.toMatchObject({ status: 403, code: 'SYMLINK_BLOCKED' });

    // Cross-package denial was audited in rd_access_audit_logs
    expect(
      tables.rd_access_audit_logs.some(
        (a) => a.after_json?.action === 'plmVaultOidAccess' && a.after_json?.reason === 'cross_package_oid_denied',
      ),
    ).toBe(true);
  });
});
