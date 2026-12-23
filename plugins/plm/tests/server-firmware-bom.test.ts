import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import {
  createFirmwareBomActions,
  ensureFirmwareBomTables,
  FIRMWARE_BOM_ACTION_NAMES,
  FIRMWARE_BOM_COLLECTION_NAMES,
  FIRMWARE_BOM_COLLECTIONS,
  FIRMWARE_BOM_INDEX_NAMES,
  registerFirmwareBomCollections,
} from '../src/server/firmware-bom/index';

const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);
const SHA_C = 'c'.repeat(64);
const SHA_D = 'd'.repeat(64);

function matchesWhere(row: Record<string, any>, where?: Record<string, any>): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (Array.isArray(v)) {
      if (!v.includes(row[k])) return false;
    } else if (row[k] !== v) {
      return false;
    }
  }
  return true;
}

function createMockDb(options: {
  dialect?: 'postgres' | 'sqlite';
  userRoles?: Array<{ userId: number | string; roleName: string }>;
  omitRolesCollection?: boolean;
  plmParts?: Array<Record<string, any>>;
} = {}) {
  const collections = new Map<string, any>();
  const tables = new Map<string, Array<Record<string, any>>>();
  const executedSql: Array<{ sql: string; bind?: unknown[] }> = [];
  const lockCalls: Array<{ table: string; op: string; lock: unknown }> = [];
  const findAllCalls: Array<{ table: string; where?: Record<string, any> }> = [];
  const updateCalls: Array<{ table: string; where: Record<string, any> }> = [];
  let autoId = 1;
  let txCount = 0;

  if (options.userRoles) {
    tables.set(
      'rolesUsers',
      options.userRoles.map((r) => ({ ...r })),
    );
  }
  if (options.plmParts) {
    tables.set(
      'rd_plm_parts',
      options.plmParts.map((p) => ({ ...p })),
    );
  }

  function makeModel(name: string) {
    const getRows = () => {
      if (!tables.has(name)) tables.set(name, []);
      return tables.get(name)!;
    };
    const wrap = (row: Record<string, any>) => ({
      ...row,
      toJSON: () => structuredClone(row),
    });

    return {
      async findAll(opts: Record<string, any> = {}) {
        findAllCalls.push({ table: name, where: opts.where ? structuredClone(opts.where) : undefined });
        if (opts.lock) lockCalls.push({ table: name, op: 'findAll', lock: opts.lock });
        let rows = getRows().filter((r) => matchesWhere(r, opts.where));
        if (Array.isArray(opts.order)) {
          rows = [...rows].sort((a, b) => {
            for (const [field, dir] of opts.order) {
              const av = a[field];
              const bv = b[field];
              const mult = String(dir).toUpperCase() === 'DESC' ? -1 : 1;
              if (av === bv) continue;
              if (av === undefined || av === null) return 1 * mult;
              if (bv === undefined || bv === null) return -1 * mult;
              return (av > bv ? 1 : -1) * mult;
            }
            return 0;
          });
        }
        return rows.map(wrap);
      },
      async findOne(opts: Record<string, any> = {}) {
        if (opts.lock) lockCalls.push({ table: name, op: 'findOne', lock: opts.lock });
        const found = getRows().find((r) => matchesWhere(r, opts.where));
        return found ? wrap(found) : null;
      },
      async create(values: Record<string, any>) {
        const now = new Date('2026-12-10T05:00:00.000Z');
        const row = {
          id: autoId++,
          createdAt: now,
          updatedAt: now,
          ...structuredClone(values),
        };
        getRows().push(row);
        return wrap(row);
      },
      async update(values: Record<string, any>, opts: Record<string, any> = {}) {
        updateCalls.push({ table: name, where: structuredClone(opts.where ?? {}) });
        let count = 0;
        const rows = getRows();
        for (let i = 0; i < rows.length; i++) {
          if (matchesWhere(rows[i]!, opts.where)) {
            rows[i] = { ...rows[i]!, ...structuredClone(values), updatedAt: new Date() };
            count += 1;
          }
        }
        return [count];
      },
      async destroy(opts: Record<string, any> = {}) {
        const rows = getRows();
        const remaining = rows.filter((r) => !matchesWhere(r, opts.where));
        const removed = rows.length - remaining.length;
        tables.set(name, remaining);
        return removed;
      },
    };
  }

  const db: any = {
    sequelize: {
      getDialect: () => options.dialect ?? 'postgres',
      async query(sql: string, opts?: { bind?: unknown[] }) {
        executedSql.push({ sql, bind: opts?.bind });
        return [[], {}];
      },
      async transaction<T>(fn: (t: any) => Promise<T>): Promise<T> {
        txCount += 1;
        const tx = { id: txCount, LOCK: { UPDATE: 'UPDATE' } };
        return fn(tx);
      },
    },
    collection(def: any) {
      const col = { name: def.name, def, model: makeModel(def.name) };
      collections.set(def.name, col);
      return col;
    },
    getCollection(name: string) {
      return collections.get(name);
    },
    getRepository(name: string) {
      const col = collections.get(name);
      if (!col) return undefined;
      return {
        async find(opts: any = {}) {
          return col.model.findAll({ where: opts.filter });
        },
      };
    },
    _tables: tables,
    _executedSql: executedSql,
    _lockCalls: lockCalls,
    _findAllCalls: findAllCalls,
    _updateCalls: updateCalls,
    _getTxCount: () => txCount,
  };

  registerFirmwareBomCollections(db);
  if (!options.omitRolesCollection && options.userRoles) {
    db.collection({ name: 'rolesUsers', fields: [] });
  }
  if (options.plmParts) {
    db.collection({ name: 'rd_plm_parts', fields: [] });
  }
  return db;
}

function createActionCtx(
  db: any,
  opts: {
    user?: Record<string, any> | null;
    currentRole?: string;
    headers?: Record<string, string>;
    query?: Record<string, string>;
    body?: Record<string, any>;
  } = {},
) {
  return {
    db,
    headers: opts.headers ?? {},
    request: {
      method: opts.body ? 'POST' : 'GET',
      query: opts.query ?? {},
      body: opts.body ?? {},
      headers: opts.headers ?? {},
    },
    action: {
      params: {
        values: opts.body,
      },
    },
    state: {
      currentUser: opts.user ?? undefined,
      currentRole: opts.currentRole,
    },
    status: 200,
    body: undefined as any,
  };
}

async function invokeAction(
  actions: Record<string, any>,
  name: string,
  ctx: any,
): Promise<{ status: number; body: any }> {
  await actions[name](ctx, async () => {});
  return { status: ctx.status, body: ctx.body };
}

describe('Wave 3 Lane F: Embedded Firmware Archive & HW-FW Software BOM (Server)', () => {
  it('registers all 3 collections, executes idempotent Postgres DDL including partial unique uq_rd_hw_fw_default_ship, and enforces index names <= 60 bytes', async () => {
    const db = createMockDb({ dialect: 'postgres' });
    expect(FIRMWARE_BOM_COLLECTIONS).toHaveLength(3);
    expect(FIRMWARE_BOM_COLLECTION_NAMES).toEqual([
      'rd_plm_firmware_releases',
      'rd_plm_hw_fw_compat',
      'rd_plm_firmware_audits',
    ]);

    for (const idxName of FIRMWARE_BOM_INDEX_NAMES) {
      expect(Buffer.byteLength(idxName, 'utf8')).toBeLessThanOrEqual(60);
    }
    for (const col of FIRMWARE_BOM_COLLECTIONS) {
      for (const idx of col.indexes ?? []) {
        expect(idx.name).toBeTruthy();
        expect(Buffer.byteLength(idx.name!, 'utf8')).toBeLessThanOrEqual(60);
      }
    }

    const res = await ensureFirmwareBomTables(db);
    expect(res.executed).toBeGreaterThanOrEqual(18);
    const sqlTexts = db._executedSql.map((x: any) => x.sql);
    expect(sqlTexts.some((s: string) => s.includes('uq_rd_fw_code_version'))).toBe(true);
    expect(sqlTexts.some((s: string) => s.includes('uq_rd_hw_fw_compat_tuple'))).toBe(true);
    expect(
      sqlTexts.some(
        (s: string) =>
          s.includes('uq_rd_hw_fw_default_ship') && s.includes(`WHERE "compat_status" = 'default_ship'`),
      ),
    ).toBe(true);
    expect(sqlTexts.every((s: string) => s.includes('IF NOT EXISTS'))).toBe(true);

    const sqliteDb = createMockDb({ dialect: 'sqlite' });
    const sqliteRes = await ensureFirmwareBomTables(sqliteDb);
    expect(sqliteRes.executed).toBe(0);
  });

  it('keeps every backend source file under 600 lines', () => {
    const serverDir = path.resolve(__dirname, '../src/server/firmware-bom');
    for (const file of fs.readdirSync(serverDir)) {
      if (!file.endsWith('.ts')) continue;
      const lines = fs.readFileSync(path.join(serverDir, file), 'utf8').split(/\r?\n/).length;
      expect(lines, `${file} must be strictly < 600 lines`).toBeLessThan(600);
    }
  });

  it('enforces Fail-Closed 401/403 across unauthenticated, guest-only DB role, 0-role DB account, and missing rolesUsers table (P1-2)', async () => {
    const db = createMockDb({
      userRoles: [
        { userId: 99, roleName: 'guest' },
        { userId: 98, roleName: 'anonymous' },
      ],
    });
    const actions = createFirmwareBomActions({ db });

    for (const actionName of FIRMWARE_BOM_ACTION_NAMES) {
      const unauthRes = await invokeAction(actions, actionName, createActionCtx(db, { user: null }));
      expect(unauthRes.status, `${actionName} anonymous must be 401`).toBe(401);

      // DB role is ONLY `guest` (no `isGuest: true` flag!) -> MUST BE 401
      const guestRoleRes = await invokeAction(
        actions,
        actionName,
        createActionCtx(db, {
          user: { id: 99, username: 'external_visitor', roles: ['admin'] },
          headers: { 'x-role': 'admin' },
          currentRole: 'admin',
        }),
      );
      expect(guestRoleRes.status, `${actionName} guest-only DB role must be 401`).toBe(401);

      // Authenticated user with 0 DB roles -> MUST BE 403
      const zeroRoleRes = await invokeAction(
        actions,
        actionName,
        createActionCtx(db, {
          user: { id: 777, username: 'revoked_user', roles: ['admin'] },
          headers: { 'x-role': 'admin' },
        }),
      );
      expect(zeroRoleRes.status, `${actionName} 0-role account must be 403`).toBe(403);
    }

    // Missing rolesUsers collection in DB MUST Fail-Closed (403), NEVER fallback to user.roles
    const noRoleDb = createMockDb({ omitRolesCollection: true });
    const noRoleActions = createFirmwareBomActions({ db: noRoleDb });
    const failClosedRes = await invokeAction(
      noRoleActions,
      'firmwareList',
      createActionCtx(noRoleDb, {
        user: { id: 1, username: 'spoofed', roles: ['admin', 'plm_admin'] },
        headers: { 'x-role': 'admin' },
      }),
    );
    expect(failClosedRes.status).toBe(403);
  });

  it('enforces DB-backed RBAC (403 for member even with spoofed X-Role) and zero-PII actor names (P2-4)', async () => {
    const db = createMockDb({
      userRoles: [
        { userId: 10, roleName: 'member' },
        { userId: 20, roleName: 'plm_admin' },
      ],
    });
    const actions = createFirmwareBomActions({ db });

    const createRes = await invokeAction(
      actions,
      'firmwareUpsert',
      createActionCtx(db, {
        user: { id: 10, nickname: 'dev.test@example.com', username: 'dev.test@example.com' },
        body: {
          firmware_code: 'FW-LAB1500-DSP',
          version: 'v2.4.1',
          target_mcu: 'Zynq-7020',
          firmware_kind: 'dsp',
          file_name: 'lab1500_dsp_v2.4.1.bin',
          file_size_bytes: 2048576,
          sha256: SHA_A.toUpperCase(),
        },
      }),
    );
    expect(createRes.status).toBe(201);
    const fw = createRes.body.data;
    expect(fw.sha256).toBe(SHA_A);
    expect(fw.created_by_name).toBe('研发工程师');

    const testRes = await invokeAction(
      actions,
      'firmwareTransition',
      createActionCtx(db, {
        user: { id: 10, nickname: '嵌入式工程师' },
        body: { id: fw.id, target_state: 'testing', expected_lock_version: 1 },
      }),
    );
    expect(testRes.status).toBe(200);

    // Spoofed admin header & currentRole rejected with 403
    const spoofedReleaseRes = await invokeAction(
      actions,
      'firmwareTransition',
      createActionCtx(db, {
        user: { id: 10, nickname: '嵌入式工程师', roles: ['admin'] },
        currentRole: 'admin',
        headers: { 'x-role': 'admin' },
        body: { id: fw.id, target_state: 'released', expected_lock_version: 2 },
      }),
    );
    expect(spoofedReleaseRes.status).toBe(403);

    // Canonical DB plm_admin succeeds
    const releaseRes = await invokeAction(
      actions,
      'firmwareTransition',
      createActionCtx(db, {
        user: { id: 20, nickname: 'PLM管理员' },
        body: { id: fw.id, target_state: 'released', expected_lock_version: 2 },
      }),
    );
    expect(releaseRes.status).toBe(200);
    expect(releaseRes.body.data.lifecycle_state).toBe('released');
    expect(releaseRes.body.data.released_by_name).toBe('PLM管理员');
  });

  it('rejects invalid SHA-256, invalid SemVer, empty/negative/unsafe file_size_bytes, and missing expected_lock_version (P2-2)', async () => {
    const db = createMockDb({ userRoles: [{ userId: 1, roleName: 'rd_builder' }] });
    const actions = createFirmwareBomActions({ db });
    const user = { id: 1, nickname: '研发构建工程师' };

    for (const [label, body, expectedCode] of [
      [
        'bad sha',
        {
          firmware_code: 'FW-BAD-SHA',
          version: 'v1.0.0',
          target_mcu: 'STM32H7',
          firmware_kind: 'mcu',
          file_name: 'a.bin',
          file_size_bytes: 1024,
          sha256: 'bad-sha',
        },
        'INVALID_SHA256',
      ],
      [
        'bad semver',
        {
          firmware_code: 'FW-BAD-VER',
          version: 'v1.2',
          target_mcu: 'STM32H7',
          firmware_kind: 'mcu',
          file_name: 'a.bin',
          file_size_bytes: 1024,
          sha256: SHA_A,
        },
        'INVALID_FIRMWARE_VERSION',
      ],
      [
        'empty file size string',
        {
          firmware_code: 'FW-EMPTY-SIZE',
          version: 'v1.0.0',
          target_mcu: 'STM32H7',
          firmware_kind: 'mcu',
          file_name: 'a.bin',
          file_size_bytes: '',
          sha256: SHA_A,
        },
        'INVALID_FILE_SIZE',
      ],
      [
        'unsafe huge integer file size',
        {
          firmware_code: 'FW-HUGE-SIZE',
          version: 'v1.0.0',
          target_mcu: 'STM32H7',
          firmware_kind: 'mcu',
          file_name: 'a.bin',
          file_size_bytes: 1e21,
          sha256: SHA_A,
        },
        'INVALID_FILE_SIZE',
      ],
      [
        'negative file size',
        {
          firmware_code: 'FW-NEG-SIZE',
          version: 'v1.0.0',
          target_mcu: 'STM32H7',
          firmware_kind: 'mcu',
          file_name: 'a.bin',
          file_size_bytes: -1,
          sha256: SHA_A,
        },
        'INVALID_FILE_SIZE',
      ],
    ] as const) {
      const res = await invokeAction(actions, 'firmwareUpsert', createActionCtx(db, { user, body }));
      expect(res.status, label).toBe(400);
      expect(res.body.code, label).toBe(expectedCode);
    }

    // Create valid draft then verify missing expected_lock_version is rejected on edit & transition
    const created = await invokeAction(
      actions,
      'firmwareUpsert',
      createActionCtx(db, {
        user,
        body: {
          firmware_code: 'FW-LOCK-CHECK',
          version: 'v1.0.0',
          target_mcu: 'STM32H7',
          firmware_kind: 'mcu',
          file_name: 'a.bin',
          file_size_bytes: 1024,
          sha256: SHA_A,
        },
      }),
    );
    const id = created.body.data.id;

    const editNoLock = await invokeAction(
      actions,
      'firmwareUpsert',
      createActionCtx(db, {
        user,
        body: {
          id,
          firmware_code: 'FW-LOCK-CHECK',
          version: 'v1.0.0',
          target_mcu: 'STM32H7',
          firmware_kind: 'mcu',
          file_name: 'a2.bin',
          file_size_bytes: 1024,
          sha256: SHA_A,
        },
      }),
    );
    expect(editNoLock.status).toBe(400);
    expect(editNoLock.body.code).toBe('EXPECTED_LOCK_VERSION_REQUIRED');

    const transNoLock = await invokeAction(
      actions,
      'firmwareTransition',
      createActionCtx(db, { user, body: { id, target_state: 'testing' } }),
    );
    expect(transNoLock.status).toBe(400);
    expect(transNoLock.body.code).toBe('EXPECTED_LOCK_VERSION_REQUIRED');
  });

  it('blocks obsoleting firmware still referenced as active default_ship (P0-1) and protects released firmware immutability', async () => {
    const db = createMockDb({ userRoles: [{ userId: 1, roleName: 'admin' }] });
    const actions = createFirmwareBomActions({ db });
    const admin = { id: 1, nickname: '系统管理员' };

    const created = await invokeAction(
      actions,
      'firmwareUpsert',
      createActionCtx(db, {
        user: admin,
        body: {
          firmware_code: 'FW-LAB7200-MCU',
          version: 'v1.5.0',
          target_mcu: 'STM32H7',
          firmware_kind: 'mcu',
          file_name: 'lab7200_mcu_v1.5.0.bin',
          file_size_bytes: 512000,
          sha256: SHA_A,
        },
      }),
    );
    const fwId = created.body.data.id;

    await invokeAction(
      actions,
      'firmwareTransition',
      createActionCtx(db, {
        user: admin,
        body: { id: fwId, target_state: 'testing', expected_lock_version: 1 },
      }),
    );
    await invokeAction(
      actions,
      'firmwareTransition',
      createActionCtx(db, {
        user: admin,
        body: { id: fwId, target_state: 'released', expected_lock_version: 2 },
      }),
    );

    // Released firmware is immutable on edit and reverse transition
    const tamperRes = await invokeAction(
      actions,
      'firmwareUpsert',
      createActionCtx(db, {
        user: admin,
        body: {
          id: fwId,
          firmware_code: 'FW-LAB7200-MCU',
          version: 'v1.5.0',
          target_mcu: 'STM32H7',
          firmware_kind: 'mcu',
          file_name: 'tampered.bin',
          file_size_bytes: 512000,
          sha256: SHA_B,
          expected_lock_version: 3,
        },
      }),
    );
    expect(tamperRes.status).toBe(409);
    expect(tamperRes.body.code).toBe('FIRMWARE_IMMUTABLE');

    const reverseRes = await invokeAction(
      actions,
      'firmwareTransition',
      createActionCtx(db, {
        user: admin,
        body: { id: fwId, target_state: 'testing', expected_lock_version: 3 },
      }),
    );
    expect(reverseRes.status).toBe(409);
    expect(reverseRes.body.code).toBe('FIRMWARE_IMMUTABLE');

    // Pin firmware as default_ship
    const compatRes = await invokeAction(
      actions,
      'hwFwCompatUpsert',
      createActionCtx(db, {
        user: admin,
        body: {
          product_sap_code: '7019997200',
          hw_board_sap_code: '7069997199',
          hw_rev: 'V1.0',
          firmware_release_id: fwId,
          compat_status: 'default_ship',
        },
      }),
    );
    expect(compatRes.status).toBe(200);
    const compatId = compatRes.body.data.id;

    // P0-1: Attempt to obsolete while still active default_ship -> MUST BE 409 FIRMWARE_ACTIVE_DEFAULT_SHIP
    const blockedObsolete = await invokeAction(
      actions,
      'firmwareTransition',
      createActionCtx(db, {
        user: admin,
        body: { id: fwId, target_state: 'obsolete', expected_lock_version: 3 },
      }),
    );
    expect(blockedObsolete.status).toBe(409);
    expect(blockedObsolete.body.code).toBe('FIRMWARE_ACTIVE_DEFAULT_SHIP');
    expect(blockedObsolete.body.affected_compats).toHaveLength(1);
    expect(blockedObsolete.body.affected_compats[0].compat_id).toBe(compatId);

    // Demote compat to verified (with expected_lock_version), then obsolete succeeds!
    const demoteRes = await invokeAction(
      actions,
      'hwFwCompatUpsert',
      createActionCtx(db, {
        user: admin,
        body: {
          id: compatId,
          product_sap_code: '7019997200',
          hw_board_sap_code: '7069997199',
          hw_rev: 'V1.0',
          firmware_release_id: fwId,
          compat_status: 'verified',
          expected_lock_version: 1,
        },
      }),
    );
    expect(demoteRes.status).toBe(200);

    const okObsolete = await invokeAction(
      actions,
      'firmwareTransition',
      createActionCtx(db, {
        user: admin,
        body: { id: fwId, target_state: 'obsolete', expected_lock_version: 3 },
      }),
    );
    expect(okObsolete.status).toBe(200);
    expect(okObsolete.body.data.lifecycle_state).toBe('obsolete');
  });

  it('validates & enriches rd_plm_parts (P1-3), uses Postgres advisory lock for default_ship switch (P1-1), and queries firmwares by targeted IDs (P2-3)', async () => {
    const db = createMockDb({
      userRoles: [{ userId: 2, roleName: 'rd_builder' }],
      plmParts: [
        {
          sap_code: '7019991500',
          name: 'LAB1500 测试设备整机',
          product_type: 'FERT',
          rev: 'B.1',
          lifecycle: '已发布',
          sap_deletion_flag: false,
        },
        {
          sap_code: '7069991499',
          name: 'LAB1500 主控 DSP PCBA',
          product_type: 'HALB',
          rev: 'V1.2',
          lifecycle: '已发布',
          sap_deletion_flag: false,
        },
        {
          sap_code: '7069991401',
          name: '旧版停用采集板 PCBA',
          product_type: 'HALB',
          rev: 'V1.0',
          lifecycle: '已停用/冻结',
          sap_deletion_flag: true,
        },
        {
          sap_code: '7049999899',
          name: '贴片电阻 10K 0603',
          product_type: 'ROH',
          rev: 'A.0',
          lifecycle: '已发布',
          sap_deletion_flag: false,
        },
      ],
    });
    const actions = createFirmwareBomActions({ db });
    const builder = { id: 2, nickname: '研发构建工程师' };

    const makeFw = async (
      code: string,
      ver: string,
      kind: 'dsp' | 'mcu',
      sha: string,
      release: boolean,
    ) => {
      const c = await invokeAction(
        actions,
        'firmwareUpsert',
        createActionCtx(db, {
          user: builder,
          body: {
            firmware_code: code,
            version: ver,
            target_mcu: kind === 'dsp' ? 'Zynq-7020' : 'STM32H7',
            firmware_kind: kind,
            file_name: `${code.toLowerCase()}_${ver}.bin`,
            file_size_bytes: 102400,
            sha256: sha,
          },
        }),
      );
      const id = c.body.data.id;
      if (release) {
        await invokeAction(
          actions,
          'firmwareTransition',
          createActionCtx(db, {
            user: builder,
            body: { id, target_state: 'testing', expected_lock_version: 1 },
          }),
        );
        await invokeAction(
          actions,
          'firmwareTransition',
          createActionCtx(db, {
            user: builder,
            body: { id, target_state: 'released', expected_lock_version: 2 },
          }),
        );
      }
      return id;
    };

    const draftDspId = await makeFw('FW-LAB1500-DSP', 'v3.0.0-rc.1', 'dsp', SHA_A, false);
    const dspV1Id = await makeFw('FW-LAB1500-DSP', 'v2.1.0', 'dsp', SHA_B, true);
    const dspV2Id = await makeFw('FW-LAB1500-DSP', 'v2.2.0', 'dsp', SHA_C, true);
    const mcuV1Id = await makeFw('FW-LAB1500-MCU', 'v1.4.0', 'mcu', SHA_D, true);

    // P1-3: Non-existent product_sap_code -> 400 PART_NOT_FOUND
    const missingPartRes = await invokeAction(
      actions,
      'hwFwCompatUpsert',
      createActionCtx(db, {
        user: builder,
        body: {
          product_sap_code: '7019000001',
          hw_board_sap_code: '7069991499',
          hw_rev: 'V1.2',
          firmware_release_id: dspV1Id,
          compat_status: 'verified',
        },
      }),
    );
    expect(missingPartRes.status).toBe(400);
    expect(missingPartRes.body.code).toBe('PART_NOT_FOUND');

    // P1-3: ROH resistor as product_sap_code -> 400 INVALID_PRODUCT_PART_TYPE
    const wrongProductTypeRes = await invokeAction(
      actions,
      'hwFwCompatUpsert',
      createActionCtx(db, {
        user: builder,
        body: {
          product_sap_code: '7049999899',
          hw_board_sap_code: '7069991499',
          hw_rev: 'V1.2',
          firmware_release_id: dspV1Id,
          compat_status: 'verified',
        },
      }),
    );
    expect(wrongProductTypeRes.status).toBe(400);
    expect(wrongProductTypeRes.body.code).toBe('INVALID_PRODUCT_PART_TYPE');

    // P1-3: ROH resistor as hw_board_sap_code -> 400 INVALID_BOARD_PART_TYPE
    const wrongBoardTypeRes = await invokeAction(
      actions,
      'hwFwCompatUpsert',
      createActionCtx(db, {
        user: builder,
        body: {
          product_sap_code: '7019991500',
          hw_board_sap_code: '7049999899',
          hw_rev: 'V1.2',
          firmware_release_id: dspV1Id,
          compat_status: 'verified',
        },
      }),
    );
    expect(wrongBoardTypeRes.status).toBe(400);
    expect(wrongBoardTypeRes.body.code).toBe('INVALID_BOARD_PART_TYPE');

    // P1-3: default_ship on frozen/SAP-deleted board -> 409 PART_INACTIVE_OR_DELETED
    const frozenBoardDefaultRes = await invokeAction(
      actions,
      'hwFwCompatUpsert',
      createActionCtx(db, {
        user: builder,
        body: {
          product_sap_code: '7019991500',
          hw_board_sap_code: '7069991401',
          hw_rev: 'V1.0',
          firmware_release_id: dspV1Id,
          compat_status: 'default_ship',
        },
      }),
    );
    expect(frozenBoardDefaultRes.status).toBe(409);
    expect(frozenBoardDefaultRes.body.code).toBe('PART_INACTIVE_OR_DELETED');

    // Unreleased firmware as default_ship -> 409 FIRMWARE_NOT_RELEASED
    const badDefault = await invokeAction(
      actions,
      'hwFwCompatUpsert',
      createActionCtx(db, {
        user: builder,
        body: {
          product_sap_code: '7019991500',
          hw_board_sap_code: '7069991499',
          hw_rev: 'V1.2',
          firmware_release_id: draftDspId,
          compat_status: 'default_ship',
        },
      }),
    );
    expect(badDefault.status).toBe(409);
    expect(badDefault.body.code).toBe('FIRMWARE_NOT_RELEASED');

    // Set DSP v2.1.0 & MCU v1.4.0 default_ship, then switch DSP to v2.2.0
    await invokeAction(
      actions,
      'hwFwCompatUpsert',
      createActionCtx(db, {
        user: builder,
        body: {
          product_sap_code: '7019991500',
          hw_board_sap_code: '7069991499',
          hw_rev: 'V1.2',
          firmware_release_id: dspV1Id,
          compat_status: 'default_ship',
        },
      }),
    );
    await invokeAction(
      actions,
      'hwFwCompatUpsert',
      createActionCtx(db, {
        user: builder,
        body: {
          product_sap_code: '7019991500',
          hw_board_sap_code: '7069991499',
          hw_rev: 'V1.2',
          firmware_release_id: mcuV1Id,
          compat_status: 'default_ship',
        },
      }),
    );
    const dsp2Res = await invokeAction(
      actions,
      'hwFwCompatUpsert',
      createActionCtx(db, {
        user: builder,
        body: {
          product_sap_code: '7019991500',
          hw_board_sap_code: '7069991499',
          hw_rev: 'V1.2',
          firmware_release_id: dspV2Id,
          compat_status: 'default_ship',
        },
      }),
    );
    expect(dsp2Res.status).toBe(200);
    expect(dsp2Res.body.data.firmware_kind).toBe('dsp');

    // P1-1: Verify Postgres pg_advisory_xact_lock was called with slot key
    expect(
      db._executedSql.some(
        (q: any) =>
          q.sql.includes('pg_advisory_xact_lock') &&
          q.bind?.[0] === 'rd_plm_hw_fw_default_ship' &&
          q.bind?.[1] === '7019991500::7069991499::V1.2::dsp',
      ),
    ).toBe(true);

    // Record blocked_incompatible on frozen legacy board 7069991401
    const cBlocked = await invokeAction(
      actions,
      'hwFwCompatUpsert',
      createActionCtx(db, {
        user: builder,
        body: {
          product_sap_code: '7019991500',
          hw_board_sap_code: '7069991401',
          hw_rev: 'V1.0',
          firmware_release_id: draftDspId,
          compat_status: 'blocked_incompatible',
          notes: '晶振引脚变更，禁止刷写',
        },
      }),
    );
    expect(cBlocked.status).toBe(200);

    // Clear findAll call trace before productSoftwareBomGet to verify targeted ID lookup (P2-3)
    db._findAllCalls.length = 0;
    const bomRes = await invokeAction(
      actions,
      'productSoftwareBomGet',
      createActionCtx(db, {
        user: builder,
        query: { product_sap_code: '7019991500' },
      }),
    );
    expect(bomRes.status).toBe(200);
    const bom = bomRes.body.data;
    expect(bom.product_part?.part_name).toBe('LAB1500 测试设备整机');
    const boardActive = bom.boards.find((b: any) => b.hw_board_sap_code === '7069991499');
    expect(boardActive.board_part?.part_name).toBe('LAB1500 主控 DSP PCBA');
    expect(boardActive.default_ship_entries.map((e: any) => e.firmware.version).sort()).toEqual([
      'v1.4.0',
      'v2.2.0',
    ]);
    expect(boardActive.verified_entries.map((e: any) => e.firmware.version)).toEqual(['v2.1.0']);

    // P1-3: Frozen board triggers INACTIVE_OR_DELETED_PART warning alongside BLOCKED_INCOMPATIBLE_FIRMWARE error
    expect(bom.alerts.some((a: any) => a.code === 'INACTIVE_OR_DELETED_PART')).toBe(true);
    expect(bom.alerts.some((a: any) => a.code === 'BLOCKED_INCOMPATIBLE_FIRMWARE')).toBe(true);

    // P2-3: Firmware lookup inside productSoftwareBomGet MUST filter by `where.id` (no full-table scan)
    const fwQueryCall = db._findAllCalls.find((c: any) => c.table === 'rd_plm_firmware_releases');
    expect(Array.isArray(fwQueryCall?.where?.id)).toBe(true);

    // Delete requires expected_lock_version
    const delNoLock = await invokeAction(
      actions,
      'hwFwCompatDelete',
      createActionCtx(db, { user: builder, body: { id: cBlocked.body.data.id } }),
    );
    expect(delNoLock.status).toBe(400);

    const delOk = await invokeAction(
      actions,
      'hwFwCompatDelete',
      createActionCtx(db, {
        user: builder,
        body: { id: cBlocked.body.data.id, expected_lock_version: 1 },
      }),
    );
    expect(delOk.status).toBe(200);
  });
});
