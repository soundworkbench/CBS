import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PDFDocument } from 'pdf-lib';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import {
  analyzeDxfDiff,
  analyzeEcadDiff,
  createDrawingDiffActions,
  DRAWING_DIFF_ACTION_NAMES,
  DRAWING_DIFF_COLLECTION_NAMES,
  DRAWING_DIFF_COLLECTIONS,
  DRAWING_DIFF_CONSTRAINT_NAMES,
  DRAWING_DIFF_DDL_STATEMENTS,
  DRAWING_DIFF_INDEX_NAMES,
  DRAWING_DIFF_RESTRICTED_REST_COLLECTION_NAMES,
  enforceSummarySerializationCap,
  ensureDrawingDiffTables,
  registerDrawingDiffCollections,
  RESTRICTED_REST_COLLECTION_NAMES,
} from '../src/server/drawing-diff/index';

const ORIGINAL_VAULT_DIR = process.env.RD_PLM_VAULT_DIR;
const TEMP_DIRS: string[] = [];

afterEach(() => {
  if (ORIGINAL_VAULT_DIR === undefined) delete process.env.RD_PLM_VAULT_DIR;
  else process.env.RD_PLM_VAULT_DIR = ORIGINAL_VAULT_DIR;
  while (TEMP_DIRS.length > 0) {
    const dir = TEMP_DIRS.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }
});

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
  userRoles?: Array<{ userId?: number | string; user_id?: number | string; roleName?: string; role_name?: string }>;
  useUsersRepoFallback?: boolean;
  usersWithRoles?: Array<{ id: number; roles: Array<{ name: string }> }>;
  files?: Array<Record<string, any>>;
  packages?: Array<Record<string, any>>;
  signoffs?: Array<Record<string, any>>;
  certs?: Array<Record<string, any>>;
  parts?: Array<Record<string, any>>;
  bomHeaders?: Array<Record<string, any>>;
  bomRows?: Array<Record<string, any>>;
} = {}) {
  const collections = new Map<string, any>();
  const tables = new Map<string, Array<Record<string, any>>>();
  const executedSql: string[] = [];
  const lockCalls: Array<{ table: string; op: string; lock: unknown }> = [];
  const findAllCounts = new Map<string, number>();
  const findAllOptsLog: Array<{ table: string; opts: Record<string, any> }> = [];
  let autoId = 100;
  let txCount = 0;

  if (options.userRoles && !options.useUsersRepoFallback) {
    tables.set('rolesUsers', options.userRoles.map((r) => ({ ...r })));
  }
  if (options.usersWithRoles) {
    tables.set('users', options.usersWithRoles.map((u) => ({ ...u })));
  }
  tables.set('rd_plm_files', (options.files ?? []).map((f) => ({ ...f })));
  tables.set('rd_plm_drawing_packages', (options.packages ?? []).map((p) => ({ ...p })));
  tables.set('rd_plm_package_signoffs', (options.signoffs ?? []).map((s) => ({ ...s })));
  tables.set('rd_plm_compliance_certs', (options.certs ?? []).map((c) => ({ ...c })));
  tables.set('rd_plm_parts', (options.parts ?? []).map((p) => ({ ...p })));
  tables.set('rd_plm_bom_headers', (options.bomHeaders ?? []).map((h) => ({ ...h })));
  tables.set('rd_plm_bom_rows', (options.bomRows ?? []).map((r) => ({ ...r })));
  tables.set('rd_ipd_issues', []);
  tables.set('rd_plm_quality_issues', []);
  tables.set('rd_plm_ecrs', []);
  tables.set('rd_plm_ecns', []);
  tables.set('rd_plm_cad_files', []);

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
        findAllCounts.set(name, (findAllCounts.get(name) ?? 0) + 1);
        findAllOptsLog.push({ table: name, opts: structuredClone(opts) });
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
        if (typeof opts.offset === 'number' || typeof opts.limit === 'number') {
          const start = typeof opts.offset === 'number' ? opts.offset : 0;
          const end = typeof opts.limit === 'number' ? start + opts.limit : undefined;
          rows = rows.slice(start, end);
        }
        return rows.map(wrap);
      },
      async findOne(opts: Record<string, any> = {}) {
        if (opts.lock) lockCalls.push({ table: name, op: 'findOne', lock: opts.lock });
        const found = getRows().find((r) => matchesWhere(r, opts.where));
        return found ? wrap(found) : null;
      },
      async create(values: Record<string, any>) {
        const now = new Date('2026-12-10T08:00:00.000Z');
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
        let count = 0;
        const rows = getRows();
        for (let i = 0; i < rows.length; i += 1) {
          if (matchesWhere(rows[i]!, opts.where)) {
            rows[i] = { ...rows[i]!, ...structuredClone(values), updatedAt: new Date() };
            count += 1;
          }
        }
        return [count];
      },
    };
  }

  const db: any = {
    sequelize: {
      getDialect: () => options.dialect ?? 'postgres',
      async query(sql: string) {
        executedSql.push(sql);
        return [[], {}];
      },
      async transaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
        txCount += 1;
        return fn({ id: txCount, LOCK: { UPDATE: 'UPDATE' } });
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
      if (name === 'users' && tables.has('users')) {
        return {
          async findOne(opts: any = {}) {
            const found = tables.get('users')!.find((u) => u.id === Number(opts.filterByTk));
            return found ? { ...found, toJSON: () => structuredClone(found) } : null;
          },
        };
      }
      const col = collections.get(name);
      if (!col) return undefined;
      return {
        async find(opts: any = {}) {
          return col.model.findAll({ where: opts.filter });
        },
        async findOne(opts: any = {}) {
          return col.model.findOne({ where: opts.filter ?? { id: opts.filterByTk } });
        },
      };
    },
  };

  for (const colName of [
    'rd_plm_files',
    'rd_plm_drawing_packages',
    'rd_plm_package_signoffs',
    'rd_plm_compliance_certs',
    'rd_plm_parts',
    'rd_plm_bom_headers',
    'rd_plm_bom_rows',
    'rd_ipd_issues',
    'rd_plm_quality_issues',
    'rd_plm_ecrs',
    'rd_workbox_audit_logs',
    'rd_plm_ecns',
    'rd_plm_cad_files',
  ]) {
    db.collection({ name: colName });
  }
  if (!options.useUsersRepoFallback) {
    db.collection({ name: 'rolesUsers' });
  }
  registerDrawingDiffCollections(db);

  return { db, tables, executedSql, lockCalls, findAllCounts, findAllOptsLog };
}

function makeCtx(options: {
  db: any;
  user?: Record<string, any> | null;
  headers?: Record<string, string>;
  query?: Record<string, any>;
  body?: Record<string, any>;
  currentRole?: string;
}) {
  const responseHeaders: Record<string, string> = {};
  const ctx: any = {
    db: options.db,
    headers: options.headers ?? {},
    request: {
      headers: options.headers ?? {},
      query: options.query ?? {},
      body: options.body ?? {},
    },
    action: {
      params: {
        ...(options.query ?? {}),
        ...(options.body ? { values: options.body } : {}),
      },
    },
    state: {
      ...(options.user !== undefined ? { currentUser: options.user } : {}),
      ...(options.currentRole ? { currentRole: options.currentRole } : {}),
    },
    status: 200,
    body: undefined,
    responseHeaders,
    set(k: string, v: string) {
      responseHeaders[k.toLowerCase()] = v;
    },
  };
  return ctx;
}

describe('Server 2D/ECAD Drawing Diff, Security & Review Hardening', () => {
  it('enforces <=60B indexes, BIGINT FKs, linked_defect_table, restricted REST alias, and <600 lines per server file', async () => {
    expect(DRAWING_DIFF_COLLECTION_NAMES).toEqual(['rd_plm_2d_markups', 'rd_plm_diff_sessions']);
    expect(RESTRICTED_REST_COLLECTION_NAMES).toEqual(DRAWING_DIFF_RESTRICTED_REST_COLLECTION_NAMES);
    expect(DRAWING_DIFF_ACTION_NAMES).toContain('drawingDiffPreview');

    for (const idx of DRAWING_DIFF_INDEX_NAMES) {
      expect(Buffer.byteLength(idx, 'utf8')).toBeLessThanOrEqual(60);
    }
    for (const con of DRAWING_DIFF_CONSTRAINT_NAMES) {
      expect(Buffer.byteLength(con, 'utf8')).toBeLessThanOrEqual(60);
    }

    const markupsCol = DRAWING_DIFF_COLLECTIONS.find((c) => c.name === 'rd_plm_2d_markups')!;
    const fieldTypes = Object.fromEntries((markupsCol.fields ?? []).map((f: any) => [f.name, f.type]));
    expect(fieldTypes.base_file_id).toBe('bigInt');
    expect(fieldTypes.compare_file_id).toBe('bigInt');
    expect(fieldTypes.linked_defect_id).toBe('bigInt');
    expect(fieldTypes.linked_defect_table).toBe('string');
    expect(fieldTypes.linked_ecr_id).toBe('bigInt');
    expect(fieldTypes.author_user_id).toBe('bigInt');

    const { db: pgDb, executedSql } = createMockDb({ dialect: 'postgres' });
    const res1 = await ensureDrawingDiffTables(pgDb);
    expect(res1.executed).toBe(DRAWING_DIFF_DDL_STATEMENTS.length);
    const allSql = executedSql.join('\n');
    expect(allSql).toContain('linked_defect_table');
    expect(allSql).toContain('ck_rd_2d_mk_defect_pair');
    expect(allSql).toContain('REFERENCES "rd_plm_files" ("id")');
    expect(allSql).toContain('REFERENCES "rd_plm_ecrs" ("id")');

    const { db: sqliteDb } = createMockDb({ dialect: 'sqlite' });
    expect((await ensureDrawingDiffTables(sqliteDb)).executed).toBe(0);

    const serverDir = path.resolve(__dirname, '../src/server/drawing-diff');
    for (const file of fs.readdirSync(serverDir).filter((f) => f.endsWith('.ts'))) {
      const lines = fs.readFileSync(path.join(serverDir, file), 'utf8').split('\n').length;
      expect(lines, `${file} exceeds 600 lines`).toBeLessThan(600);
    }
  });

  it('[P0] enforces combined 5MiB budget, pin_nets key cap, CSV/netlist expansion caps, and 512KiB summary serialization cap', async () => {
    const { db } = createMockDb({
      files: [
        { id: 1, file_id: 'F1', file_name: 'a.csv', sap_code: '7006136', version: 'A.1', signoff_locked: false },
        { id: 2, file_id: 'F2', file_name: 'b.csv', sap_code: '7006136', version: 'A.2', signoff_locked: false },
      ],
      userRoles: [{ userId: 10, roleName: 'hw_engineer' }],
    });
    const actions = createDrawingDiffActions(db);

    // 1. Mixed base_content (3MB) + compare_content (3MB) exceeds combined 5MB -> 413
    const ctxCombined = makeCtx({
      db,
      user: { id: 10 },
      body: {
        base_file_id: 1,
        compare_file_id: 2,
        drawing_kind: 'ecad_sch',
        base_content: 'A'.repeat(3 * 1024 * 1024),
        compare_content: 'B'.repeat(3 * 1024 * 1024),
      },
    });
    await actions.drawingDiffAnalyze(ctxCombined, async () => {});
    expect(ctxCombined.status).toBe(413);
    expect(ctxCombined.body.code).toBe('PAYLOAD_TOO_LARGE');

    // 2. pin_nets > 256 keys rejected
    const hugePinNets: Record<string, string> = {};
    for (let i = 0; i < 300; i += 1) hugePinNets[`P${i}`] = `NET_${i}`;
    const ctxPinBomb = makeCtx({
      db,
      user: { id: 10 },
      body: {
        base_file_id: 1,
        compare_file_id: 2,
        drawing_kind: 'ecad_sch',
        base_ecad_items: [{ refdes: 'U1', value: 'FPGA', footprint: 'BGA', pin_nets: hugePinNets }],
        compare_ecad_items: [],
      },
    });
    await actions.drawingDiffAnalyze(ctxPinBomb, async () => {});
    expect(ctxPinBomb.status).toBe(400);

    // 3. Single-row CSV amplification (> 20,000 refs) rejected with 413
    const refs = Array.from({ length: 20_050 }, (_, i) => `R${i}`).join(' ');
    expect(() => analyzeEcadDiff(`RefDes,Value,Footprint,Nets\n"${refs}",10k,0603,GND`, '')).toThrow(
      /20000/,
    );

    // 4. Net-edge amplification (> 100,000 total edges) rejected with 413
    const netsPerRow = Array.from({ length: 100 }, (_, i) => `N${i}`).join(';');
    const manyRows = ['RefDes,Value,Footprint,Nets'];
    for (let i = 0; i < 1100; i += 1) manyRows.push(`U${i},IC,QFN,${netsPerRow}`);
    expect(() => analyzeEcadDiff(manyRows.join('\n'), '')).toThrow(/100000/);

    // 5. Summary serialization cap trims oversized diff_summary_json <= maxBytes
    const bigItems = Array.from({ length: 400 }, (_, i) => ({
      refdes: `R${i}`,
      change_type: 'added' as const,
      changed_fields: [],
      base_value: null,
      compare_value: 'X'.repeat(180),
      base_footprint: null,
      compare_footprint: 'Y'.repeat(180),
      base_nets: [],
      compare_nets: ['NET_LONG_NAME_1', 'NET_LONG_NAME_2'],
      summary: 'Z'.repeat(180),
    }));
    const capped = enforceSummarySerializationCap(
      {
        kind: 'ecad_sch',
        analysis_source: 'inline',
        has_visual_preview: false,
        base_preview_url: null,
        compare_preview_url: null,
        analyzed_at: '2026-12-10T00:00:00.000Z',
        base_file: {
          id: 1, file_id: 'F1', file_name: 'a', sap_code: '7006', doc_master_id: null,
          drawing_no: null, version: 'A.1', major_rev: 'A', minor_iter: 1, lifecycle: 'WIP',
          size_bytes: 10, sha256_short: 'abc', drawing_package_id: null, signoff_locked: false,
        },
        compare_file: {
          id: 2, file_id: 'F2', file_name: 'b', sap_code: '7006', doc_master_id: null,
          drawing_no: null, version: 'A.2', major_rev: 'A', minor_iter: 2, lifecycle: 'WIP',
          size_bytes: 12, sha256_short: 'def', drawing_package_id: null, signoff_locked: false,
        },
        version_chain: {
          same_doc_master: true, same_sap_code: true, version_progression: 'upgrade',
          size_delta_bytes: 2, sha256_changed: true, page_count_hint: 1,
          base_page_count: null, compare_page_count: null,
        },
        ecad: {
          base_count: 0, compare_count: 400, added_count: 400, removed_count: 0,
          value_changed_count: 0, footprint_changed_count: 0, net_changed_count: 0,
          placement_changed_count: 0, unchanged_count: 0, placement_data_present: false,
          analysis_scope: 'bom_netlist_only', items: bigItems, truncated: false,
        },
        warnings: [],
      },
      16 * 1024,
    );
    expect(Buffer.byteLength(JSON.stringify(capped), 'utf8')).toBeLessThanOrEqual(16 * 1024);
    expect(capped.summary_truncated).toBe(true);
    expect(capped.ecad!.added_count).toBe(400);

    // 6. Hard cap also trims oversized DXF layer_diffs & entity_type_deltas, and rejects impossible maxBytes
    const hugeLayers = Array.from({ length: 500 }, (_, i) => ({
      layer: `LAYER_WITH_LONG_NAME_${i}`,
      base_count: 1,
      compare_count: 2,
      delta: 1,
      change_type: 'modified' as const,
    }));
    const hugeTypes: Record<string, { base: number; compare: number; delta: number }> = {};
    for (let i = 0; i < 200; i += 1) hugeTypes[`CUSTOM_ENTITY_${i}`] = { base: 1, compare: 2, delta: 1 };
    const cappedDxf = enforceSummarySerializationCap(
      {
        ...capped,
        ecad: undefined,
        dxf: {
          base_entity_total: 500, compare_entity_total: 1000, added_entity_count: 500,
          removed_entity_count: 0, unchanged_entity_count: 500, base_layer_count: 500,
          compare_layer_count: 500, entity_type_deltas: hugeTypes, layer_diffs: hugeLayers,
          changed_entities: [], truncated: false,
        },
      },
      4096,
    );
    expect(Buffer.byteLength(JSON.stringify(cappedDxf), 'utf8')).toBeLessThanOrEqual(4096);
    expect(cappedDxf.summary_truncated).toBe(true);
    expect(() => enforceSummarySerializationCap(cappedDxf, 64)).toThrow(/超出上限/);

    // 7. Combined vault file pair exceeding 5 MiB (3 MiB + 3 MiB) rejected with 413
    const tmpVault = fs.mkdtempSync(path.join(os.tmpdir(), 'soundworkbench-vault-cap-'));
    TEMP_DIRS.push(tmpVault);
    process.env.RD_PLM_VAULT_DIR = tmpVault;
    fs.writeFileSync(path.join(tmpVault, 'big-a.dxf'), '0\nEOF\n' + ' '.repeat(3 * 1024 * 1024));
    fs.writeFileSync(path.join(tmpVault, 'big-b.dxf'), '0\nEOF\n' + ' '.repeat(3 * 1024 * 1024));
    const { db: bigDb } = createMockDb({
      files: [
        { id: 1, file_id: 'B1', file_name: 'big-a.dxf', sap_code: '7001', version: 'A.1', storage_key: 'big-a.dxf', signoff_locked: false },
        { id: 2, file_id: 'B2', file_name: 'big-b.dxf', sap_code: '7001', version: 'B.1', storage_key: 'big-b.dxf', signoff_locked: false },
      ],
      userRoles: [{ userId: 10, roleName: 'me_engineer' }],
    });
    const bigActions = createDrawingDiffActions(bigDb);
    const ctxBigVault = makeCtx({
      db: bigDb,
      user: { id: 10 },
      body: { base_file_id: 1, compare_file_id: 2, drawing_kind: 'dxf_2d' },
    });
    await bigActions.drawingDiffAnalyze(ctxBigVault, async () => {});
    expect(ctxBigVault.status).toBe(413);
    expect(ctxBigVault.body.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('[P1-4] detects DXF LINE endpoint / LWPOLYLINE vertex changes and PCB placement (X/Y/layer/rotation) changes', () => {
    // Reproduces Codex geometry-check.log: LINE moves ONLY endpoint (11/21)
    const dxfLineA = '0\nSECTION\n2\nENTITIES\n0\nLINE\n8\nOUTLINE\n10\n0\n20\n0\n11\n10\n21\n0\n0\nENDSEC\n0\nEOF';
    const dxfLineB = '0\nSECTION\n2\nENTITIES\n0\nLINE\n8\nOUTLINE\n10\n0\n20\n0\n11\n25.5\n21\n0\n0\nENDSEC\n0\nEOF';
    const lineDiff = analyzeDxfDiff(dxfLineA, dxfLineB);
    expect(lineDiff.added_entity_count).toBe(1);
    expect(lineDiff.removed_entity_count).toBe(1);
    expect(lineDiff.unchanged_entity_count).toBe(0);

    // LWPOLYLINE vertex movement
    const polyA = '0\nSECTION\n2\nENTITIES\n0\nLWPOLYLINE\n8\nBOARD\n10\n0\n20\n0\n10\n50\n20\n0\n10\n50\n20\n30\n0\nENDSEC\n0\nEOF';
    const polyB = '0\nSECTION\n2\nENTITIES\n0\nLWPOLYLINE\n8\nBOARD\n10\n0\n20\n0\n10\n50\n20\n0\n10\n55\n20\n30\n0\nENDSEC\n0\nEOF';
    const polyDiff = analyzeDxfDiff(polyA, polyB);
    expect(polyDiff.added_entity_count).toBe(1);
    expect(polyDiff.removed_entity_count).toBe(1);

    // LWPOLYLINE 2nd segment bulge (group code 42) change (Codex re-review case!)
    const bulgeA =
      '0\nSECTION\n2\nENTITIES\n0\nLWPOLYLINE\n8\nARCSEG\n10\n0\n20\n0\n42\n0.0\n10\n10\n20\n0\n42\n0.25\n10\n20\n20\n10\n0\nENDSEC\n0\nEOF';
    const bulgeB =
      '0\nSECTION\n2\nENTITIES\n0\nLWPOLYLINE\n8\nARCSEG\n10\n0\n20\n0\n42\n0.0\n10\n10\n20\n0\n42\n0.75\n10\n20\n20\n10\n0\nENDSEC\n0\nEOF';
    const bulgeDiff = analyzeDxfDiff(bulgeA, bulgeB);
    expect(bulgeDiff.added_entity_count).toBe(1);
    expect(bulgeDiff.removed_entity_count).toBe(1);
    expect(bulgeDiff.unchanged_entity_count).toBe(0);

    // Legacy POLYLINE + VERTEX + SEQEND vertex move (Codex re-review case!)
    const legacyA =
      '0\nSECTION\n2\nENTITIES\n0\nPOLYLINE\n8\nOLD\n0\nVERTEX\n10\n0\n20\n0\n0\nVERTEX\n10\n10\n20\n5\n0\nSEQEND\n0\nENDSEC\n0\nEOF';
    const legacyB =
      '0\nSECTION\n2\nENTITIES\n0\nPOLYLINE\n8\nOLD\n0\nVERTEX\n10\n0\n20\n0\n0\nVERTEX\n10\n18\n20\n5\n0\nSEQEND\n0\nENDSEC\n0\nEOF';
    const legacyDiff = analyzeDxfDiff(legacyA, legacyB);
    expect(legacyDiff.added_entity_count).toBe(1);
    expect(legacyDiff.removed_entity_count).toBe(1);
    expect(legacyDiff.unchanged_entity_count).toBe(0);

    // Reproduces Codex geometry-check.log: PCB component moves ONLY X/Y/rotation
    const pcbBase = [{ refdes: 'U1', value: 'STM32', footprint: 'LQFP100', layer: 'TOP', x: 10.0, y: 20.0, rotation: 0 }];
    const pcbComp = [{ refdes: 'U1', value: 'STM32', footprint: 'LQFP100', layer: 'TOP', x: 14.5, y: 20.0, rotation: 90 }];
    const pcbDiff = analyzeEcadDiff(pcbBase, pcbComp);
    expect(pcbDiff.placement_changed_count).toBe(1);
    expect(pcbDiff.unchanged_count).toBe(0);
    expect(pcbDiff.placement_data_present).toBe(true);
    expect(pcbDiff.analysis_scope).toBe('bom_netlist_and_placement');
    expect(pcbDiff.items[0]!.change_type).toBe('placement_changed');
    expect(pcbDiff.items[0]!.changed_fields).toContain('placement');

    // BOM-only CSV explicitly labels scope as bom_netlist_only
    const bomOnly = analyzeEcadDiff('RefDes,Value,Footprint\nR1,10k,0603', 'RefDes,Value,Footprint\nR1,4.7k,0603');
    expect(bomOnly.placement_data_present).toBe(false);
    expect(bomOnly.analysis_scope).toBe('bom_netlist_only');
  });

  it('[P1-1 & P2-3] eliminates candidate search oracle on locked files, uses batch auth, and blocks conversion before full signoff', async () => {
    const files = [
      {
        id: 10,
        file_id: 'VLT-SECRET-A',
        file_name: 'top-secret-measurement-A1.pdf',
        sap_code: '7001000023',
        doc_master_id: 'DOC-SECRET-01',
        drawing_no: 'DWG-SECRET-777',
        version: 'A.1',
        major_rev: 'A',
        minor_iter: 1,
        size_bytes: 50000,
        sha256: '1'.repeat(64),
        drawing_package_id: 'PKG-UNFINISHED',
        signoff_locked: true,
      },
      {
        id: 11,
        file_id: 'VLT-OPEN-A',
        file_name: 'public-bracket-A1.pdf',
        sap_code: '7001000246',
        doc_master_id: 'DOC-OPEN-01',
        drawing_no: 'DWG-OPEN-111',
        version: 'A.1',
        major_rev: 'A',
        minor_iter: 1,
        size_bytes: 20000,
        sha256: '2'.repeat(64),
        drawing_package_id: 'PKG-RELEASED',
        signoff_locked: true,
      },
    ];
    const packages = [
      { package_code: 'PKG-UNFINISHED', status: 'in_signoff', sign_before_download: true, signoff_round: 1 },
      { package_code: 'PKG-RELEASED', status: 'released', sign_before_download: true, signoff_round: 1 },
    ];
    const signoffs = [
      { package_id: 'PKG-UNFINISHED', round: 1, signer_user_id: '50', decision: 'pending' },
      { package_id: 'PKG-RELEASED', round: 1, signer_user_id: '50', decision: 'approved' },
    ];

    const { db, findAllCounts, findAllOptsLog } = createMockDb({
      files,
      packages,
      signoffs,
      userRoles: [
        { userId: 101, roleName: 'rd_engineer' },
        { userId: 202, roleName: 'doc_control' },
      ],
    });
    const actions = createDrawingDiffActions(db);

    // Search oracle test: probing by secret filename, secret drawing_no, or secret sap_code returns 0 matches!
    for (const query of [{ q: 'top-secret' }, { q: 'DWG-SECRET-777' }, { sap_code: '7001000023' }]) {
      const ctxProbe = makeCtx({ db, user: { id: 101 }, query });
      await actions.drawingDiffCandidates(ctxProbe, async () => {});
      expect(ctxProbe.status).toBe(200);
      expect(ctxProbe.body.data.total).toBe(0);
    }

    // Unfiltered browse redacts ALL sensitive metadata on locked file & uses bounded DB limit + projection
    findAllCounts.clear();
    findAllOptsLog.length = 0;
    const ctxBrowse = makeCtx({ db, user: { id: 101 }, query: { page: '1', pageSize: '1' } });
    await actions.drawingDiffCandidates(ctxBrowse, async () => {});
    expect(ctxBrowse.body.data.total).toBe(2);
    expect(ctxBrowse.body.data.rows.length).toBe(1);
    expect(ctxBrowse.body.data.hasMore).toBe(true);
    expect(findAllCounts.get('rd_plm_drawing_packages')).toBe(1);
    expect(findAllCounts.get('rd_plm_package_signoffs')).toBe(1);
    const fileQuery = findAllOptsLog.find((l) => l.table === 'rd_plm_files')!;
    expect(fileQuery.opts.limit).toBeGreaterThan(0);
    expect(fileQuery.opts.attributes).not.toContain('storage_key');
    expect(fileQuery.opts.attributes).not.toContain('sha256');

    // 403 locked rejection NEVER leaks package_code (P1-1 disclosure convergence)
    const ctxLockedErr = makeCtx({
      db,
      user: { id: 101 },
      body: { base_file_id: 10, compare_file_id: 11, drawing_kind: 'pdf_2d' },
    });
    await actions.drawingDiffAnalyze(ctxLockedErr, async () => {});
    expect(ctxLockedErr.status).toBe(403);
    expect(JSON.stringify(ctxLockedErr.body)).not.toContain('PKG-UNFINISHED');
    expect(ctxLockedErr.body.package_code).toBeUndefined();

    const ctxBrowseAll = makeCtx({ db, user: { id: 101 } });
    await actions.drawingDiffCandidates(ctxBrowseAll, async () => {});
    const lockedRow = ctxBrowseAll.body.data.rows.find((r: any) => r.id === 10);
    expect(lockedRow.accessible).toBe(false);
    expect(lockedRow.sap_code).toBe('');
    expect(lockedRow.doc_master_id).toBeNull();
    expect(lockedRow.drawing_package_id).toBeNull();
    expect(lockedRow.preview_url).toBeNull();

    // Even doc_control can inspect/annotate locked drawing #10, BUT CANNOT convert to public defect/ECR before full signoff!
    const ctxDocMarkup = makeCtx({
      db,
      user: { id: 202 },
      body: {
        base_file_id: 10,
        drawing_kind: 'pdf_2d',
        x_ratio: 0.5,
        y_ratio: 0.5,
        title: '会签前内部批注',
      },
    });
    await actions.drawingMarkupCreate(ctxDocMarkup, async () => {});
    expect(ctxDocMarkup.status).toBe(201);
    const lockedMarkupId = ctxDocMarkup.body.data.id;

    const ctxDocConvertDefect = makeCtx({
      db,
      user: { id: 202 },
      body: { id: lockedMarkupId, expected_lock_version: 1 },
    });
    await actions.drawingMarkupConvertDefect(ctxDocConvertDefect, async () => {});
    expect(ctxDocConvertDefect.status).toBe(403);
    expect(ctxDocConvertDefect.body.code).toBe('DRAWING_SIGNOFF_REQUIRED_FOR_CONVERSION');
    expect(JSON.stringify(ctxDocConvertDefect.body)).not.toContain('PKG-UNFINISHED');

    const ctxDocConvertEcr = makeCtx({
      db,
      user: { id: 202 },
      body: { id: lockedMarkupId, expected_lock_version: 1 },
    });
    await actions.drawingMarkupConvertEcr(ctxDocConvertEcr, async () => {});
    expect(ctxDocConvertEcr.status).toBe(403);
    expect(ctxDocConvertEcr.body.code).toBe('DRAWING_SIGNOFF_REQUIRED_FOR_CONVERSION');
  });

  it('[P1-2] delegates markup-to-ECR to canonical createEcr so Where-Used affected products and safety_impact_flag are preserved', async () => {
    const { db, tables } = createMockDb({
      dialect: 'sqlite',
      files: [
        {
          id: 1,
          file_id: 'VLT-EX-1',
          file_name: 'ex-enclosure-A1.pdf',
          sap_code: '7003005690',
          doc_master_id: 'DOC-EX-1',
          version: 'A.1',
          signoff_locked: false,
        },
      ],
      parts: [
        { sap_code: '7001008635', name: 'DEMO5107 防爆测试设备', product_type: '7001' },
        { sap_code: '7003005690', name: '防爆腔体外壳', product_type: '7003' },
      ],
      bomHeaders: [{ id: 1, bom_key: 'BOM-5107', product_id: '7001008635', product_name: 'DEMO5107 防爆测试设备' }],
      bomRows: [
        {
          id: 1,
          bom_key: 'BOM-5107',
          data_source: 'sap_live',
          parent_material: '7001008635',
          child_material: '7003005690',
          qty: 1,
        },
      ],
      certs: [{ id: 1, cert_no: 'CNEx25.0088X', material: '7003005690', safety_critical: true }],
      userRoles: [{ userId: 77, roleName: 'me_engineer' }],
    });
    const actions = createDrawingDiffActions(db);

    const ctxCreate = makeCtx({
      db,
      user: { id: 77, nickname: 'Jane PersonalName' },
      body: {
        base_file_id: 1,
        drawing_kind: 'pdf_2d',
        x_ratio: 0.4,
        y_ratio: 0.6,
        severity: 'critical',
        title: '防爆结合面间隙超差',
      },
    });
    await actions.drawingMarkupCreate(ctxCreate, async () => {});
    expect(ctxCreate.status).toBe(201);
    // P2-2: runtime personal real-name nickname normalized to canonical role title!
    expect(ctxCreate.body.data.author_name).toBe('结构工程师');

    // Convert to ECR with safety_impact_flag=false in request -> canonical createEcr auto-detects safety cert & Where-Used!
    const ctxEcr = makeCtx({
      db,
      user: { id: 77, nickname: 'Jane PersonalName' },
      body: { id: ctxCreate.body.data.id, expected_lock_version: 1, safety_impact_flag: false },
    });
    await actions.drawingMarkupConvertEcr(ctxEcr, async () => {});
    expect(ctxEcr.status).toBe(200);
    expect(ctxEcr.body.data.safety_impact_flag).toBe(true);
    expect(ctxEcr.body.data.affected_products_count).toBeGreaterThanOrEqual(1);
    expect(ctxEcr.body.data.ecr_no).toMatch(/^ECR-\d{4}-\d{4}$/);

    const savedEcr = tables.get('rd_plm_ecrs')![0]!;
    expect(savedEcr.safety_impact_flag).toBe(true);
    expect(savedEcr.affected_products_json.length).toBeGreaterThanOrEqual(1);
    expect(savedEcr.applicant).toBe('结构工程师');
  });

  it('[P1-3] reads real vault DXF & multi-page PDF files and streams authorized preview bytes with no-store headers', async () => {
    const tmpVault = fs.mkdtempSync(path.join(os.tmpdir(), 'soundworkbench-diff-vault-'));
    TEMP_DIRS.push(tmpVault);
    process.env.RD_PLM_VAULT_DIR = tmpVault;

    // Create real 2-page base PDF and 3-page compare PDF via bundled pdf-lib
    const pdfA = await PDFDocument.create();
    pdfA.addPage();
    pdfA.addPage();
    fs.writeFileSync(path.join(tmpVault, 'rev-a.pdf'), await pdfA.save());

    const pdfB = await PDFDocument.create();
    pdfB.addPage();
    pdfB.addPage();
    pdfB.addPage();
    fs.writeFileSync(path.join(tmpVault, 'rev-b.pdf'), await pdfB.save());

    fs.writeFileSync(
      path.join(tmpVault, 'rev-a.dxf'),
      '0\nSECTION\n2\nENTITIES\n0\nLINE\n8\nL1\n10\n0\n20\n0\n11\n10\n21\n0\n0\nENDSEC\n0\nEOF',
    );
    fs.writeFileSync(
      path.join(tmpVault, 'rev-b.dxf'),
      '0\nSECTION\n2\nENTITIES\n0\nLINE\n8\nL1\n10\n0\n20\n0\n11\n20\n21\n0\n0\nENDSEC\n0\nEOF',
    );

    const { db } = createMockDb({
      files: [
        { id: 1, file_id: 'P1', file_name: 'sheet-A1.pdf', sap_code: '7001', doc_master_id: 'D1', version: 'A.1', major_rev: 'A', minor_iter: 1, storage_key: 'rev-a.pdf', signoff_locked: false },
        { id: 2, file_id: 'P2', file_name: 'sheet-B1.pdf', sap_code: '7001', doc_master_id: 'D1', version: 'B.1', major_rev: 'B', minor_iter: 1, storage_key: 'rev-b.pdf', signoff_locked: false },
        { id: 3, file_id: 'X1', file_name: 'part-A1.dxf', sap_code: '7003', doc_master_id: 'D2', version: 'A.1', major_rev: 'A', minor_iter: 1, storage_key: 'rev-a.dxf', signoff_locked: false },
        { id: 4, file_id: 'X2', file_name: 'part-B1.dxf', sap_code: '7003', doc_master_id: 'D2', version: 'B.1', major_rev: 'B', minor_iter: 1, storage_key: 'rev-b.dxf', signoff_locked: false },
        { id: 5, file_id: 'L1', file_name: 'locked.pdf', sap_code: '7009', version: 'A.1', storage_key: 'rev-a.pdf', signoff_locked: true },
      ],
      userRoles: [{ userId: 10, roleName: 'me_engineer' }],
    });
    const actions = createDrawingDiffActions(db);

    // 1. PDF analyze without inline content extracts REAL page counts (2 vs 3) & preview URLs
    const ctxPdf = makeCtx({
      db,
      user: { id: 10 },
      body: { base_file_id: 1, compare_file_id: 2, drawing_kind: 'pdf_2d' },
    });
    await actions.drawingDiffAnalyze(ctxPdf, async () => {});
    expect(ctxPdf.status).toBe(201);
    expect(ctxPdf.body.data.summary.analysis_source).toBe('vault_file');
    expect(ctxPdf.body.data.summary.has_visual_preview).toBe(true);
    expect(ctxPdf.body.data.summary.version_chain.base_page_count).toBe(2);
    expect(ctxPdf.body.data.summary.version_chain.compare_page_count).toBe(3);
    expect(ctxPdf.body.data.summary.version_chain.page_count_hint).toBe(3);
    expect(ctxPdf.body.data.summary.base_preview_url).toBe('/api/plmWorkbench:drawingDiffPreview?file_id=1');

    // 2. DXF analyze without inline content reads REAL vault DXF files and detects endpoint move
    const ctxDxf = makeCtx({
      db,
      user: { id: 10 },
      body: { base_file_id: 3, compare_file_id: 4, drawing_kind: 'dxf_2d' },
    });
    await actions.drawingDiffAnalyze(ctxDxf, async () => {});
    expect(ctxDxf.status).toBe(201);
    expect(ctxDxf.body.data.summary.analysis_source).toBe('vault_file');
    expect(ctxDxf.body.data.summary.dxf.added_entity_count).toBe(1);
    expect(ctxDxf.body.data.summary.dxf.removed_entity_count).toBe(1);

    // 3. Preview endpoint prefers stamped copy + verifies SHA-256 + emits CSP sandbox & X-PLM-File-SHA256
    const stampedBytes = Buffer.from('%PDF-1.4\n%STAMPED-CONTROLLED-COPY\n');
    const stampedSha = createHash('sha256').update(stampedBytes).digest('hex');
    fs.writeFileSync(path.join(tmpVault, 'stamped-a.pdf'), stampedBytes);
    fs.writeFileSync(path.join(tmpVault, 'corrupt.pdf'), Buffer.from('%PDF-1.4\n%TAMPERED\n'));
    const { db: stampedDb } = createMockDb({
      files: [
        {
          id: 10, file_id: 'ST1', file_name: 'stamped-sheet.pdf', sap_code: '7001', version: 'A.1',
          storage_key: 'rev-a.pdf', stamped_storage_path: 'stamped-a.pdf', drawing_package_id: 'PKG-ST',
          signoff_locked: false,
        },
        {
          id: 11, file_id: 'BAD1', file_name: 'corrupt.pdf', sap_code: '7001', version: 'A.1',
          storage_key: 'corrupt.pdf', sha256: 'a'.repeat(64), signoff_locked: false,
        },
      ],
      packages: [
        {
          package_code: 'PKG-ST', status: 'released', sign_before_download: true, signoff_round: 1,
          stamped_digests_json: { ST1: { stamped_sha256: stampedSha } },
        },
      ],
      signoffs: [{ package_id: 'PKG-ST', round: 1, signer_user_id: '50', decision: 'approved' }],
      userRoles: [{ userId: 10, roleName: 'me_engineer' }],
    });
    const stampedActions = createDrawingDiffActions(stampedDb);

    const ctxStamped = makeCtx({ db: stampedDb, user: { id: 10 }, query: { file_id: '10' } });
    await stampedActions.drawingDiffPreview(ctxStamped, async () => {});
    expect(ctxStamped.status).toBe(200);
    expect(ctxStamped.body.toString('utf8')).toContain('STAMPED-CONTROLLED-COPY');
    expect(ctxStamped.responseHeaders['x-plm-file-sha256']).toBe(stampedSha);
    expect(ctxStamped.responseHeaders['content-security-policy']).toBe('sandbox');
    expect(ctxStamped.responseHeaders['cache-control']).toBe('private, no-store');
    expect(ctxStamped.responseHeaders['x-content-type-options']).toBe('nosniff');

    // Tampered file fails SHA-256 verification with 500 VAULT_INTEGRITY_MISMATCH
    const ctxCorrupt = makeCtx({ db: stampedDb, user: { id: 10 }, query: { file_id: '11' } });
    await stampedActions.drawingDiffPreview(ctxCorrupt, async () => {});
    expect(ctxCorrupt.status).toBe(500);
    expect(ctxCorrupt.body.code).toBe('VAULT_INTEGRITY_MISMATCH');

    const ctxPrevLocked = makeCtx({ db, user: { id: 10 }, query: { file_id: '5' } });
    await actions.drawingDiffPreview(ctxPrevLocked, async () => {});
    expect(ctxPrevLocked.status).toBe(403);
  });

  it('[P1-5 & P2-1] enforces read-only role restrictions, markup disposal ownership, and linked_defect_table persistence', async () => {
    const { db, lockCalls } = createMockDb({
      files: [
        { id: 1, file_id: 'F1', file_name: 'a.pdf', sap_code: '7001', version: 'A.1', signoff_locked: false },
        { id: 2, file_id: 'F2', file_name: 'b.pdf', sap_code: '7001', version: 'A.2', signoff_locked: false },
      ],
      userRoles: [
        { userId: 1, roleName: 'mcp_readonly' },
        { userId: 2, roleName: 'hw_engineer' },
        { userId: 3, roleName: 'rd_engineer' },
        { userId: 4, roleName: 'pdt_manager' },
      ],
    });
    const actions = createDrawingDiffActions(db);

    // 1. Read-only role CAN read candidates & run save_session: false diff, CANNOT persist session or write markups
    const ctxRoDiff = makeCtx({
      db,
      user: { id: 1 },
      body: { base_file_id: 1, compare_file_id: 2, save_session: false },
    });
    await actions.drawingDiffAnalyze(ctxRoDiff, async () => {});
    expect(ctxRoDiff.status).toBe(200);

    const ctxRoSave = makeCtx({
      db,
      user: { id: 1 },
      body: { base_file_id: 1, compare_file_id: 2, save_session: true },
    });
    await actions.drawingDiffAnalyze(ctxRoSave, async () => {});
    expect(ctxRoSave.status).toBe(403);
    expect(ctxRoSave.body.code).toBe('FORBIDDEN_WRITE_ROLE');

    const ctxRoCreate = makeCtx({
      db,
      user: { id: 1 },
      body: { base_file_id: 1, drawing_kind: 'pdf_2d', x_ratio: 0.2, y_ratio: 0.2, title: '只读禁止写' },
    });
    await actions.drawingMarkupCreate(ctxRoCreate, async () => {});
    expect(ctxRoCreate.status).toBe(403);
    expect(ctxRoCreate.body.code).toBe('FORBIDDEN_WRITE_ROLE');

    // 2. Author (#2) creates markup; unrelated rd_engineer (#3) is blocked from resolving or converting it!
    const ctxCreate = makeCtx({
      db,
      user: { id: 2 },
      body: { base_file_id: 1, drawing_kind: 'pdf_2d', x_ratio: 0.3, y_ratio: 0.4, title: '孔位干涉' },
    });
    await actions.drawingMarkupCreate(ctxCreate, async () => {});
    expect(ctxCreate.status).toBe(201);
    const mId = ctxCreate.body.data.id;

    const ctxOtherResolve = makeCtx({
      db,
      user: { id: 3 },
      body: { id: mId, status: 'resolved', expected_lock_version: 1 },
    });
    await actions.drawingMarkupStatusUpdate(ctxOtherResolve, async () => {});
    expect(ctxOtherResolve.status).toBe(403);
    expect(ctxOtherResolve.body.code).toBe('FORBIDDEN_MARKUP_OWNER');

    // 3. pdt_manager (#4) CAN resolve and convert with FOR UPDATE + CAS, persisting linked_defect_table
    const ctxMgrResolve = makeCtx({
      db,
      user: { id: 4 },
      body: { id: mId, status: 'resolved', expected_lock_version: 1 },
    });
    await actions.drawingMarkupStatusUpdate(ctxMgrResolve, async () => {});
    expect(ctxMgrResolve.status).toBe(200);
    expect(lockCalls.some((c) => c.table === 'rd_plm_2d_markups' && c.lock === 'UPDATE')).toBe(true);

    // Reopen then convert to rd_plm_quality_issues and verify linked_defect_table
    await actions.drawingMarkupStatusUpdate(
      makeCtx({ db, user: { id: 2 }, body: { id: mId, status: 'open', expected_lock_version: 2 } }),
      async () => {},
    );
    const ctxDefect = makeCtx({
      db,
      user: { id: 2 },
      body: { id: mId, expected_lock_version: 3, target_table: 'rd_plm_quality_issues', owner_name: 'Personal RealName' },
    });
    await actions.drawingMarkupConvertDefect(ctxDefect, async () => {});
    expect(ctxDefect.status).toBe(200);
    expect(ctxDefect.body.data.markup.linked_defect_table).toBe('rd_plm_quality_issues');
    expect(ctxDefect.body.data.target_table).toBe('rd_plm_quality_issues');
  });

  it('[R3-P1-1] fails closed when stamped copy is missing or receipt/SHA-256 is absent/invalid, and requires both sides for has_visual_preview', async () => {
    const tmpVault = fs.mkdtempSync(path.join(os.tmpdir(), 'rd-diff-r3-stamped-'));
    TEMP_DIRS.push(tmpVault);
    process.env.RD_PLM_VAULT_DIR = tmpVault;

    const rawPdf = Buffer.from('%PDF-1.4\n%UNSTAMPED-RAW-DRAFT\n');
    const stampedPdf = Buffer.from('%PDF-1.4\n%STAMPED-CONTROLLED\n');
    fs.writeFileSync(path.join(tmpVault, 'raw-draft.pdf'), rawPdf);
    fs.writeFileSync(path.join(tmpVault, 'stamped-valid.pdf'), stampedPdf);
    fs.writeFileSync(path.join(tmpVault, 'part.dxf'), '0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n', 'utf8');

    const { db } = createMockDb({
      files: [
        {
          id: 201, file_id: 'ST-MISS', file_name: 'missing-stamped.pdf', sap_code: '9010', version: 'A.1',
          storage_key: 'raw-draft.pdf', stamped_storage_path: 'nonexistent-stamped.pdf',
          drawing_package_id: 'PKG-OK', signoff_locked: false,
        },
        {
          id: 202, file_id: 'ST-NOREC', file_name: 'no-receipt.pdf', sap_code: '9010', version: 'A.2',
          storage_key: 'raw-draft.pdf', stamped_storage_path: 'stamped-valid.pdf',
          drawing_package_id: 'PKG-NOREC', signoff_locked: false,
        },
        {
          id: 203, file_id: 'ST-BADHEX', file_name: 'bad-hex.pdf', sap_code: '9010', version: 'A.3',
          storage_key: 'raw-draft.pdf', stamped_storage_path: 'stamped-valid.pdf',
          drawing_package_id: 'PKG-BADHEX', signoff_locked: false,
        },
        {
          id: 204, file_id: 'ST-NOPKG', file_name: 'no-pkg.pdf', sap_code: '9010', version: 'A.4',
          storage_key: 'raw-draft.pdf', stamped_storage_path: 'stamped-valid.pdf',
          drawing_package_id: null, signoff_locked: false,
        },
        {
          id: 205, file_id: 'RAW-ONLY', file_name: 'raw-only.pdf', sap_code: '9011', version: 'A.1',
          storage_key: 'raw-draft.pdf', signoff_locked: false,
        },
        {
          id: 206, file_id: 'DXF-ONLY', file_name: 'part.dxf', sap_code: '9011', version: 'A.2',
          storage_key: 'part.dxf', cad_format: 'dxf', signoff_locked: false,
        },
      ],
      packages: [
        {
          package_code: 'PKG-OK', status: 'released', sign_before_download: true, signoff_round: 1,
          stamped_digests_json: { 'ST-MISS': { stamped_sha256: 'a'.repeat(64) } },
        },
        {
          package_code: 'PKG-NOREC', status: 'released', sign_before_download: true, signoff_round: 1,
          stamped_digests_json: {},
        },
        {
          package_code: 'PKG-BADHEX', status: 'released', sign_before_download: true, signoff_round: 1,
          stamped_digests_json: { 'ST-BADHEX': { stamped_sha256: 'not-a-64-hex-digest' } },
        },
      ],
      signoffs: [
        { package_id: 'PKG-OK', round: 1, signer_user_id: '50', decision: 'approved' },
        { package_id: 'PKG-NOREC', round: 1, signer_user_id: '50', decision: 'approved' },
        { package_id: 'PKG-BADHEX', round: 1, signer_user_id: '50', decision: 'approved' },
      ],
      userRoles: [{ userId: 10, roleName: 'me_engineer' }],
    });
    const actions = createDrawingDiffActions(db);

    // 1. Stamped path configured but missing on disk -> MUST 404 STAMPED_BLOB_MISSING (never leak unstamped raw-draft.pdf!)
    const ctxMiss = makeCtx({ db, user: { id: 10 }, query: { file_id: '201' } });
    await actions.drawingDiffPreview(ctxMiss, async () => {});
    expect(ctxMiss.status).toBe(404);
    expect(ctxMiss.body.code).toBe('STAMPED_BLOB_MISSING');

    // 2. Stamped file present but receipt missing -> MUST 500 STAMPED_RECEIPT_INVALID
    const ctxNoRec = makeCtx({ db, user: { id: 10 }, query: { file_id: '202' } });
    await actions.drawingDiffPreview(ctxNoRec, async () => {});
    expect(ctxNoRec.status).toBe(500);
    expect(ctxNoRec.body.code).toBe('STAMPED_RECEIPT_INVALID');

    // 3. Stamped file present but digest is not 64-hex -> MUST 500 STAMPED_RECEIPT_INVALID
    const ctxBadHex = makeCtx({ db, user: { id: 10 }, query: { file_id: '203' } });
    await actions.drawingDiffPreview(ctxBadHex, async () => {});
    expect(ctxBadHex.status).toBe(500);
    expect(ctxBadHex.body.code).toBe('STAMPED_RECEIPT_INVALID');

    // 4. Stamped path configured without drawing_package_id -> MUST 500 STAMPED_RECEIPT_INVALID
    const ctxNoPkg = makeCtx({ db, user: { id: 10 }, query: { file_id: '204' } });
    await actions.drawingDiffPreview(ctxNoPkg, async () => {});
    expect(ctxNoPkg.status).toBe(500);
    expect(ctxNoPkg.body.code).toBe('STAMPED_RECEIPT_INVALID');

    // 5. has_visual_preview requires BOTH sides to have previewable visual streams (PDF vs DXF => false)
    const ctxHalf = makeCtx({
      db,
      user: { id: 10 },
      body: { base_file_id: 205, compare_file_id: 206, drawing_kind: 'pdf_2d', save_session: false },
    });
    await actions.drawingDiffAnalyze(ctxHalf, async () => {});
    expect(ctxHalf.status).toBe(200);
    expect(ctxHalf.body.data.summary.base_preview_url).toBeTruthy();
    expect(ctxHalf.body.data.summary.compare_preview_url).toBeNull();
    expect(ctxHalf.body.data.summary.has_visual_preview).toBe(false);
  });

  it('[R3-P2-1] enforces SQL 3-valued logic in ck_rd_2d_mk_defect_pair so (123, NULL) and (NULL, table) are both rejected', () => {
    const createTableSql = DRAWING_DIFF_DDL_STATEMENTS[0]!;
    const match = createTableSql.match(/CONSTRAINT "ck_rd_2d_mk_defect_pair" CHECK \(([\s\S]+?)\)\s*\)\s*;?$/);
    expect(match, 'CREATE TABLE must define ck_rd_2d_mk_defect_pair CHECK').not.toBeNull();
    const checkExpr = match![1]!;
    expect(checkExpr).toContain('"linked_defect_table" IS NOT NULL');

    // Also verify idempotent ALTER TABLE DO block inspects pg_get_constraintdef and replaces outdated definitions
    const alterDefectDdl = DRAWING_DIFF_DDL_STATEMENTS.find((s) =>
      s.includes('ADD CONSTRAINT "ck_rd_2d_mk_defect_pair"'),
    );
    expect(alterDefectDdl).toContain('pg_get_constraintdef');
    expect(alterDefectDdl).toContain('DROP CONSTRAINT IF EXISTS "ck_rd_2d_mk_defect_pair"');
    expect(alterDefectDdl).toContain('LINKED_DEFECT_TABLE IS NOT NULL');
    expect(alterDefectDdl).toContain('"linked_defect_table" IS NOT NULL');

    // Execute the real extracted CHECK expression inside SQLite (identical SQL 3VL semantics)
    const sqlite = new DatabaseSync(':memory:');
    try {
      sqlite.exec(`
        CREATE TABLE rd_plm_2d_markups_check_test (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          "linked_defect_id" BIGINT,
          "linked_defect_table" VARCHAR(64),
          CONSTRAINT "ck_rd_2d_mk_defect_pair" CHECK (${checkExpr})
        );
      `);
      const ins = sqlite.prepare(
        'INSERT INTO rd_plm_2d_markups_check_test ("linked_defect_id", "linked_defect_table") VALUES (?, ?)',
      );
      // Valid combinations succeed
      expect(() => ins.run(null, null)).not.toThrow();
      expect(() => ins.run(123, 'rd_ipd_issues')).not.toThrow();
      expect(() => ins.run(456, 'rd_plm_quality_issues')).not.toThrow();
      // Invalid half-null and invalid-table combinations MUST fail CHECK!
      expect(() => ins.run(123, null)).toThrow(/CHECK constraint failed/i);
      expect(() => ins.run(null, 'rd_ipd_issues')).toThrow(/CHECK constraint failed/i);
      expect(() => ins.run(123, 'rd_plm_ecrs')).toThrow(/CHECK constraint failed/i);
    } finally {
      sqlite.close();
    }
  });

  it('[R3-P2-2] supports 2001+ candidate cursor continuation, PostgreSQL SQL pushdown, and markup cursor pagination', async () => {
    // 1. Fallback bounded cursor continuation finds row #2001+ instead of re-scanning offset 0
    const manyFiles = Array.from({ length: 2005 }, (_, idx) => {
      const id = idx + 1;
      return {
        id,
        file_id: `F-${String(id).padStart(4, '0')}`,
        file_name: id === 1 ? 'legacy-measurement-0001.pdf' : `sheet-${id}.pdf`,
        sap_code: id === 1 ? '60990001' : '60000000',
        version: 'A.1',
        signoff_locked: false,
      };
    });
    const { db, findAllOptsLog } = createMockDb({
      files: manyFiles,
      userRoles: [{ userId: 10, roleName: 'me_engineer' }],
    });
    const actions = createDrawingDiffActions(db);

    const ctxPage1 = makeCtx({
      db,
      user: { id: 10 },
      query: { q: 'legacy-measurement-0001', page: '1', pageSize: '50' },
    });
    await actions.drawingDiffCandidates(ctxPage1, async () => {});
    expect(ctxPage1.status).toBe(200);
    expect(ctxPage1.body.data.rows).toHaveLength(0);
    expect(ctxPage1.body.data.hasMore).toBe(true);
    expect(ctxPage1.body.data.nextCursor).toBe(2000);

    // Continue with cursor=2000 -> scans from offset 2000 and locates id=1!
    const ctxPage2 = makeCtx({
      db,
      user: { id: 10 },
      query: { q: 'legacy-measurement-0001', page: '2', pageSize: '50', cursor: String(ctxPage1.body.data.nextCursor) },
    });
    await actions.drawingDiffCandidates(ctxPage2, async () => {});
    expect(ctxPage2.status).toBe(200);
    expect(ctxPage2.body.data.rows.map((r: any) => r.id)).toEqual([1]);
    expect(ctxPage2.body.data.hasMore).toBe(false);
    expect(ctxPage2.body.data.nextCursor).toBeNull();
    expect(findAllOptsLog.some((e) => e.table === 'rd_plm_files' && e.opts.offset === 2000)).toBe(true);

    // 2. Markup list pagination with cursor & nextCursor
    for (let i = 1; i <= 5; i += 1) {
      const mkCtx = makeCtx({
        db,
        user: { id: 10 },
        body: { base_file_id: 1, drawing_kind: 'pdf_2d', x_ratio: 0.1 * i, y_ratio: 0.2, title: `批注 #${i}` },
      });
      await actions.drawingMarkupCreate(mkCtx, async () => {});
      expect(mkCtx.status).toBe(201);
    }
    const mkP1 = makeCtx({ db, user: { id: 10 }, query: { base_file_id: '1', page: '1', pageSize: '2' } });
    await actions.drawingMarkupsList(mkP1, async () => {});
    expect(mkP1.body.data.rows).toHaveLength(2);
    expect(mkP1.body.data.hasMore).toBe(true);
    expect(mkP1.body.data.nextCursor).toBe(2);

    const mkP2 = makeCtx({
      db,
      user: { id: 10 },
      query: { base_file_id: '1', page: '2', pageSize: '2', cursor: String(mkP1.body.data.nextCursor) },
    });
    await actions.drawingMarkupsList(mkP2, async () => {});
    expect(mkP2.body.data.rows).toHaveLength(2);
    expect(mkP2.body.data.hasMore).toBe(true);
    expect(mkP2.body.data.nextCursor).toBe(4);

    const mkP3 = makeCtx({
      db,
      user: { id: 10 },
      query: { base_file_id: '1', page: '3', pageSize: '2', cursor: String(mkP2.body.data.nextCursor) },
    });
    await actions.drawingMarkupsList(mkP3, async () => {});
    expect(mkP3.body.data.rows).toHaveLength(1);
    expect(mkP3.body.data.hasMore).toBe(false);
    expect(mkP3.body.data.nextCursor).toBeNull();

    // 3. PostgreSQL SQL pushdown emits parameterized LIKE, LIMIT/OFFSET, and non-doc-control signoff lock guard
    const pgQueries: Array<{ sql: string; bind: unknown[] }> = [];
    const { db: pgDb } = createMockDb({
      dialect: 'postgres',
      files: [{ id: 1, file_id: 'F-0001', file_name: 'legacy-measurement-0001.pdf', sap_code: '60990001', version: 'A.1', signoff_locked: false }],
      userRoles: [{ userId: 10, roleName: 'me_engineer' }],
    });
    const pgFilesCol = pgDb.getCollection('rd_plm_files') as any;
    pgFilesCol.model.getTableName = () => 'rd_plm_files';
    (pgDb.sequelize as any).query = async (sql: string, opts: any = {}) => {
      pgQueries.push({ sql, bind: opts.bind ?? [] });
      return [[{ id: 1, file_id: 'F-0001', file_name: 'legacy-measurement-0001.pdf', sap_code: '60990001', version: 'A.1', signoff_locked: false }]];
    };
    const pgActions = createDrawingDiffActions(pgDb);
    const pgCtx = makeCtx({
      db: pgDb,
      user: { id: 10 },
      query: { q: 'legacy-measurement-0001', drawing_kind: 'pdf_2d', page: '1', pageSize: '50' },
    });
    await pgActions.drawingDiffCandidates(pgCtx, async () => {});
    expect(pgCtx.status).toBe(200);
    expect(pgCtx.body.data.rows.map((r: any) => r.id)).toEqual([1]);
    expect(pgQueries).toHaveLength(1);
    expect(pgQueries[0]!.sql).toContain('LOWER(COALESCE(f.file_name, \'\')) LIKE $1 ESCAPE');
    expect(pgQueries[0]!.sql).toContain('rd_plm_drawing_packages');
    expect(pgQueries[0]!.sql).toContain('MAX(COALESCE(s_max.round, 1))');
    expect(pgQueries[0]!.sql).toContain('LIMIT $2 OFFSET $3');
    expect(pgQueries[0]!.bind).toEqual(['%legacy-measurement-0001%', 51, 0]);

    // 4. [R4-P2-2] Execute the REAL generated PostgreSQL pushdown SQL against relational tables
    //    to prove exact signoff-round parity with vault-access-guard.ts for legacy packages (signoff_round IS NULL)
    const sqlite = new DatabaseSync(':memory:');
    try {
      sqlite.exec(`
        CREATE TABLE rd_plm_files (
          id INTEGER PRIMARY KEY, file_id TEXT, file_name TEXT, sap_code TEXT,
          doc_master_id TEXT, drawing_no TEXT, version TEXT, major_rev TEXT, minor_iter INTEGER,
          lifecycle TEXT, file_category TEXT, cad_format TEXT, mime_type TEXT, size_bytes INTEGER,
          drawing_package_id TEXT, signoff_locked INTEGER, uploaded_at TEXT, createdAt TEXT
        );
        CREATE TABLE rd_plm_drawing_packages (
          package_code TEXT PRIMARY KEY, status TEXT, sign_before_download INTEGER, signoff_round INTEGER
        );
        CREATE TABLE rd_plm_package_signoffs (
          id INTEGER PRIMARY KEY AUTOINCREMENT, package_id TEXT, round INTEGER, decision TEXT
        );
      `);
      const seedFiles = [
        { id: 101, file_id: 'LEG-OK', file_name: 'legacy-round-match-101.pdf', sap_code: '9088', drawing_package_id: 'PKG-LEG-OK', signoff_locked: 1 },
        { id: 102, file_id: 'LEG-PEND', file_name: 'legacy-round-match-102.pdf', sap_code: '9088', drawing_package_id: 'PKG-LEG-PEND', signoff_locked: 1 },
        { id: 103, file_id: 'EXP-R1', file_name: 'legacy-round-match-103.pdf', sap_code: '9088', drawing_package_id: 'PKG-EXP-R1', signoff_locked: 1 },
        { id: 104, file_id: 'LEG-EMPTY', file_name: 'legacy-round-match-104.pdf', sap_code: '9088', drawing_package_id: 'PKG-EMPTY', signoff_locked: 1 },
      ];
      const insFile = sqlite.prepare(
        `INSERT INTO rd_plm_files (id, file_id, file_name, sap_code, version, drawing_package_id, signoff_locked)
         VALUES (?, ?, ?, ?, 'A.1', ?, ?)`,
      );
      for (const f of seedFiles) {
        insFile.run(f.id, f.file_id, f.file_name, f.sap_code, f.drawing_package_id, f.signoff_locked);
      }
      const insPkg = sqlite.prepare(
        `INSERT INTO rd_plm_drawing_packages (package_code, status, sign_before_download, signoff_round) VALUES (?, ?, ?, ?)`,
      );
      insPkg.run('PKG-LEG-OK', 'released', 1, null);
      insPkg.run('PKG-LEG-PEND', 'released', 1, null);
      insPkg.run('PKG-EXP-R1', 'approved', 1, 1);
      insPkg.run('PKG-EMPTY', 'released', 1, null);

      const insSign = sqlite.prepare(
        `INSERT INTO rd_plm_package_signoffs (package_id, round, decision) VALUES (?, ?, ?)`,
      );
      // PKG-LEG-OK: no saved signoff_round, round 1 rejected, round 2 approved -> ALLOWED
      insSign.run('PKG-LEG-OK', 1, 'rejected');
      insSign.run('PKG-LEG-OK', 2, 'approved');
      // PKG-LEG-PEND: no saved signoff_round, round 1 approved, round 2 pending -> DENIED
      insSign.run('PKG-LEG-PEND', 1, 'approved');
      insSign.run('PKG-LEG-PEND', 2, 'pending');
      // PKG-EXP-R1: explicit signoff_round=1 approved (even if stray round 2 exists) -> ALLOWED
      insSign.run('PKG-EXP-R1', 1, 'approved');
      insSign.run('PKG-EXP-R1', 2, 'rejected');

      const { db: parityDb } = createMockDb({
        dialect: 'postgres',
        files: seedFiles.map((f) => ({ ...f, version: 'A.1', signoff_locked: true })),
        packages: [
          { package_code: 'PKG-LEG-OK', status: 'released', sign_before_download: true, signoff_round: null },
          { package_code: 'PKG-LEG-PEND', status: 'released', sign_before_download: true, signoff_round: null },
          { package_code: 'PKG-EXP-R1', status: 'approved', sign_before_download: true, signoff_round: 1 },
          { package_code: 'PKG-EMPTY', status: 'released', sign_before_download: true, signoff_round: null },
        ],
        signoffs: [
          { package_id: 'PKG-LEG-OK', round: 1, decision: 'rejected' },
          { package_id: 'PKG-LEG-OK', round: 2, decision: 'approved' },
          { package_id: 'PKG-LEG-PEND', round: 1, decision: 'approved' },
          { package_id: 'PKG-LEG-PEND', round: 2, decision: 'pending' },
          { package_id: 'PKG-EXP-R1', round: 1, decision: 'approved' },
          { package_id: 'PKG-EXP-R1', round: 2, decision: 'rejected' },
        ],
        userRoles: [{ userId: 10, roleName: 'me_engineer' }],
      });
      (parityDb.getCollection('rd_plm_files') as any).model.getTableName = () => 'rd_plm_files';
      (parityDb.sequelize as any).query = async (sql: string, opts: any = {}) => {
        // Translate positional $N placeholders to ? for SQLite execution (supports repeated $1 in OR clauses)
        const bind = opts.bind ?? [];
        const sqliteParams: any[] = [];
        const sqliteSql = sql.replace(/\$(\d+)/g, (_, idxStr) => {
          sqliteParams.push(bind[Number(idxStr) - 1]);
          return '?';
        });
        const rows = sqlite.prepare(sqliteSql).all(...sqliteParams) as Array<Record<string, any>>;
        return [rows.map((r) => ({ ...r, signoff_locked: Boolean(r.signoff_locked) }))];
      };
      const parityActions = createDrawingDiffActions(parityDb);
      const parityCtx = makeCtx({
        db: parityDb,
        user: { id: 10 },
        query: { q: 'legacy-round-match', page: '1', pageSize: '50' },
      });
      await parityActions.drawingDiffCandidates(parityCtx, async () => {});
      expect(parityCtx.status).toBe(200);
      // Both PKG-LEG-OK (101) and PKG-EXP-R1 (103) are found; PKG-LEG-PEND (102) & PKG-EMPTY (104) are excluded!
      expect(parityCtx.body.data.rows.map((r: any) => r.id).sort((a: number, b: number) => a - b)).toEqual([101, 103]);
      expect(parityCtx.body.data.rows.every((r: any) => r.accessible === true)).toBe(true);
    } finally {
      sqlite.close();
    }
  });
});
