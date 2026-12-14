const sampleNumber = '139' + '0'.repeat(8);
const sampleOpen = 'ou_' + 'a'.repeat(20);
const sampleUnion = 'on_' + 'b'.repeat(20);
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import {
  DEMO_3D_SAMPLE_FILE_ID,
  SAMPLE_STEP_MATERIALIZED_KEY,
} from '../src/server/plm/vault-common';
import { LocalVaultStorageAdapter } from '../src/server/vault-storage-adapter';
import {
  createWave4ReadinessActions,
  ensureWave4ReadinessTables,
  registerWave4ReadinessCollections,
  SAP_LIVE_WRITE_ENABLED,
  WAVE4_READINESS_ACTION_NAMES,
  WAVE4_READINESS_COLLECTION_NAMES,
  WAVE4_READINESS_INDEX_NAMES,
  WAVE4_READINESS_RESTRICTED_REST_COLLECTION_NAMES,
} from '../src/server/wave4-readiness/index';
import { WAVE4_SAP_APPROVER_ROLES } from '../src/shared/wave4-readiness/index';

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

const DEFAULT_TABLES = [
  'rd_plm_parts',
  'rd_plm_bom_rows',
  'rd_plm_compliance_certs',
  'rd_plm_ex_guard_locks',
  'rd_plm_ecrs',
  'rd_projects',
  'rd_workflow_nodes',
  'rd_ipd_tasks',
  'rd_ipd_issues',
  'rd_ipd_timesheets',
  'rd_plm_files',
];

function createMockDb(
  options: {
    dialect?: 'postgres' | 'sqlite';
    userRoles?: Array<Record<string, any>>;
    omitCollections?: string[];
    failTables?: string[];
    noTransaction?: boolean;
    seedTables?: Record<string, Array<Record<string, any>>>;
  } = {},
) {
  const omitSet = new Set(options.omitCollections ?? []);
  const failSet = new Set(options.failTables ?? []);
  const collections = new Map<string, any>();
  const tables = new Map<string, Array<Record<string, any>>>();
  const executedSql: string[] = [];
  const txOptionsLog: Array<Record<string, unknown> | undefined> = [];
  let autoId = 1;

  for (const tbl of DEFAULT_TABLES) {
    if (!omitSet.has(tbl)) tables.set(tbl, []);
  }
  if (options.userRoles && !omitSet.has('rolesUsers')) {
    tables.set('rolesUsers', options.userRoles.map((r) => ({ ...r })));
  }
  if (options.seedTables) {
    for (const [tbl, rows] of Object.entries(options.seedTables)) {
      if (!omitSet.has(tbl)) tables.set(tbl, rows.map((r) => ({ ...r })));
    }
  }

  function makeModel(name: string) {
    const getRows = () => {
      if (!tables.has(name)) tables.set(name, []);
      return tables.get(name)!;
    };
    const wrap = (row: Record<string, any>) => ({ ...row, toJSON: () => structuredClone(row) });
    return {
      async findAll(opts: Record<string, any> = {}) {
        if (failSet.has(name)) throw new Error(`simulated db error on ${name}`);
        if (name === 'rd_plm_compliance_certs' && opts.where && 'material_code' in opts.where) {
          throw new Error('column rd_plm_compliance_certs.material_code does not exist');
        }
        let rows = getRows().filter((r) => matchesWhere(r, opts.where));
        if (Array.isArray(opts.order)) {
          rows = [...rows].sort((a, b) => {
            for (const [field, dir] of opts.order) {
              const mult = String(dir).toUpperCase() === 'DESC' ? -1 : 1;
              if (a[field] !== b[field]) return (a[field] > b[field] ? 1 : -1) * mult;
            }
            return 0;
          });
        }
        return rows.map(wrap);
      },
      async findOne(opts: Record<string, any> = {}) {
        const found = getRows().find((r) => matchesWhere(r, opts.where));
        return found ? wrap(found) : null;
      },
      async create(values: Record<string, any>) {
        const rows = getRows();
        const now = new Date('2031-12-10T05:00:00.000Z');
        const row = { id: autoId++, createdAt: now, updatedAt: now, ...structuredClone(values) };
        rows.push(row);
        return wrap(row);
      },
      async update(values: Record<string, any>, opts: Record<string, any> = {}) {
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
    };
  }

  const db: any = {
    sequelize: {
      getDialect: () => options.dialect ?? 'postgres',
      async query(sql: string) {
        executedSql.push(sql);
        return [[]];
      },
      ...(options.noTransaction
        ? {}
        : {
            async transaction(optsOrCb: any, maybeCb?: any) {
              if (typeof optsOrCb === 'function') {
                txOptionsLog.push(undefined);
                return optsOrCb({ txId: 'tx-1' });
              }
              txOptionsLog.push(optsOrCb);
              return maybeCb({ txId: 'tx-1' });
            },
          }),
    },
    collection(def: any) {
      collections.set(def.name, { ...def, model: makeModel(def.name) });
    },
    getCollection(name: string) {
      if (omitSet.has(name)) return undefined;
      if (collections.has(name)) return collections.get(name);
      if (tables.has(name)) {
        const col = { name, model: makeModel(name) };
        collections.set(name, col);
        return col;
      }
      return undefined;
    },
    getRepository() {
      return undefined;
    },
  };

  registerWave4ReadinessCollections(db);
  return { db, tables, executedSql, txOptionsLog };
}

function makeCtx(params: { db: any; user?: Record<string, any> | null; body?: Record<string, unknown> }): any {
  return {
    db: params.db,
    state: { currentUser: params.user ?? null },
    headers: {},
    request: { method: 'POST', headers: {}, query: {}, body: params.body ?? {} },
    action: { params: { values: params.body } },
    status: 200,
    body: null,
  };
}

describe('Wave 4 Lane M — Schema, RBAC & Legacy Read-Boundary Redaction (P0-2, P1-2)', () => {
  it('enforces <=60B indexes, strict rd_builder/admin roles, and full PII redaction across legacy payload/errors/diff', async () => {
    expect(WAVE4_READINESS_COLLECTION_NAMES).toEqual(['rd_sap_writeback_staging', 'rd_cad_pilot_agents']);
    expect(WAVE4_READINESS_RESTRICTED_REST_COLLECTION_NAMES).toEqual(['rd_sap_writeback_staging', 'rd_cad_pilot_agents']);
    expect(WAVE4_SAP_APPROVER_ROLES).toEqual(['rd_builder', 'admin']);
    for (const idx of WAVE4_READINESS_INDEX_NAMES) expect(Buffer.byteLength(idx, 'utf8')).toBeLessThanOrEqual(60);

    const { db } = createMockDb({
      userRoles: [
        { userId: 101, roleName: 'rd_engineer' },
        { userId: 202, roleName: 'rd_builder' },
      ],
      seedTables: {
        rd_sap_writeback_staging: [
          {
            id: 99,
            staging_code: 'SAPWB-LEGACY-01',
            operation_type: 'create_material',
            target_sap_code: 'HALB000210',
            payload_json: {
              product_type: 'HALB',
              product_group: `${sampleNumber}`,
              plant: `${sampleOpen}`,
              base_unit: `${sampleUnion}`,
              rev: [192, 168, 0, 8].join('.'),
              name: 'fixture@example.org',
              leaked_extra: 'raw',
              free_cn: '未校验自由文本',
            },
            validation_errors_json: [{ field: 'x', code: 'E', severity: 'error', message: `联系 fixture@example.org ${sampleNumber} ${sampleOpen}`, extraLeak: 'secret' }],
            dry_run_diff_json: {
              mode: 'READ_ONLY_DRYRUN',
              sapLiveWriteEnabled: false,
              sapOutboundHttpCalls: 0,
              targetSapCode: 'HALB000210',
              operationType: 'create_material',
              partExistsInLocalPlm: false,
              localPartLifecycle: null,
              fieldDiffs: [
                { field: 'name', localPlmValue: { nestedEmail: 'fixture@example.org' }, proposedSapValue: '未验证自由文本姓名', changeType: 'modify', extraKey: 'bad' },
                { field: 'product_group', localPlmValue: `${sampleNumber}`, proposedSapValue: `${sampleOpen}`, changeType: 'modify' },
                { field: 'base_unit', localPlmValue: 'PCS', proposedSapValue: [192, 168, 0, 8].join('.'), changeType: 'modify' },
                { field: 'rogue_field', localPlmValue: 'should-be-dropped', proposedSapValue: 'drop', changeType: 'add' },
              ],
              bomDiffs: [
                { childSapCode: 'ROH000188', plant: '1000', itemNo: '0010', action: 'update', localQty: 1, proposedQty: 2, unit: `${sampleNumber}`, riskFlags: ['FROZEN_PART_REF', `${sampleOpen}`, '任意自由文本'] },
              ],
              complianceSnapshot: {
                snapshotVersion: 1,
                evaluatedAt: '2031-12-10T05:00:00.000Z',
                checkedPartCodes: ['HALB000210', `${sampleNumber}`, `${sampleOpen}`, `${sampleUnion}`, [192, 168, 0, 8].join('.'), 'bad fixture@example.org'],
                partSnapshots: [
                  { sapCode: 'HALB000210', lifecycle: '已发布', sapDeletionFlag: false, leakedOwner: 'raw' },
                  { sapCode: `${sampleNumber}`, lifecycle: '已发布', sapDeletionFlag: false },
                  { sapCode: `${sampleOpen}`, lifecycle: '已发布', sapDeletionFlag: false },
                ],
                matchedLocks: [
                  { id: 1, partSapCode: 'HALB000210', parentSapCode: `${sampleOpen}`, allowSubstituteWithEcr: false, lockVersion: 1, ownerPhone: `${sampleNumber}` },
                  { id: 2, partSapCode: `${sampleNumber}`, parentSapCode: null, allowSubstituteWithEcr: false, lockVersion: 1 },
                ],
                activeCertNos: ['EX-01', `${sampleNumber}`, `${sampleOpen}`, 'fixture@example.org'],
                verifiedEcrs: [
                  { ecrNo: 'ECR-1', status: 'approved', safetyImpactFlag: true, secretNote: 'leak' },
                  { ecrNo: `${sampleOpen}`, status: 'approved', safetyImpactFlag: true },
                ],
                rogueNested: { pii: 'fixture@example.org' },
              },
              approvalComplianceSnapshot: {
                snapshotVersion: 1,
                evaluatedAt: '2031-12-10T05:01:00.000Z',
                checkedPartCodes: ['HALB000210', `${sampleNumber}`],
                partSnapshots: [],
                matchedLocks: [],
                activeCertNos: [],
                verifiedEcrs: [],
                extraApprovalLeak: 'secret-approval',
              },
              executionComplianceSnapshot: {
                snapshotVersion: 1,
                evaluatedAt: '2031-12-10T05:02:00.000Z',
                checkedPartCodes: ['HALB000210', `${sampleUnion}`],
                partSnapshots: [],
                matchedLocks: [],
                activeCertNos: [],
                verifiedEcrs: [],
                extraExecLeak: 'secret-exec',
              },
              summary: '来源 C:\\Users\\secret\\doc.pdf 未验证自由备注',
              simulatedAt: '2031-12-10T05:00:00.000Z',
            },
            status: 'validated',
            submitted_by_user_id: 101,
            submitted_by_name: 'LegacyRealName',
            approved_by_user_id: null,
            approved_by_name: null,
            lock_version: 1,
          },
        ],
      },
    });
    expect((await ensureWave4ReadinessTables(db)).executed).toBeGreaterThanOrEqual(16);
    const actions = createWave4ReadinessActions({ db });

    const engList = makeCtx({ db, user: { id: 101 } });
    await actions.sapWritebackList(engList, async () => {});
    expect(engList.body.data.permissions.canApproveSapWriteback).toBe(false);
    const legacy = engList.body.data.rows[0];
    expect(legacy.submitted_by_name).toBe('研发角色#101');
    // ASCII PII (mobile / ou_ / on_ / private IP) MUST be stripped from legacy payload fallback!
    expect(legacy.payload_json).toEqual({ product_type: 'HALB' });
    expect(legacy.validation_errors_json[0].message).not.toContain('fixture@example.org');
    expect(legacy.validation_errors_json[0].message).not.toContain(`${sampleNumber}`);
    expect(legacy.validation_errors_json[0].message).not.toContain(`${sampleOpen}`);
    expect((legacy.validation_errors_json[0] as any).extraLeak).toBeUndefined();
    expect(legacy.dry_run_diff_json.summary).not.toContain('C:\\Users\\secret');
    expect(legacy.dry_run_diff_json.summary).not.toContain('未验证自由备注');
    // Nested diff values, ASCII PII strings, and legacy free-text name MUST be suppressed; rogue_field dropped!
    expect(legacy.dry_run_diff_json.fieldDiffs).toEqual([
      { field: 'name', localPlmValue: null, proposedSapValue: null, changeType: 'modify' },
      { field: 'product_group', localPlmValue: null, proposedSapValue: null, changeType: 'modify' },
      { field: 'base_unit', localPlmValue: 'PCS', proposedSapValue: null, changeType: 'modify' },
    ]);
    expect(legacy.dry_run_diff_json.bomDiffs[0].unit).toBe('');
    expect(legacy.dry_run_diff_json.bomDiffs[0].riskFlags).toEqual(['FROZEN_PART_REF']);
    // All 3 snapshots strictly projected with zero extra/nested keys and zero ASCII PII!
    const snap = legacy.dry_run_diff_json.complianceSnapshot as any;
    expect(snap.rogueNested).toBeUndefined();
    expect(snap.checkedPartCodes).toEqual(['HALB000210']);
    expect(snap.partSnapshots).toHaveLength(1);
    expect(snap.partSnapshots[0].leakedOwner).toBeUndefined();
    expect(snap.matchedLocks).toHaveLength(1);
    expect(snap.matchedLocks[0].parentSapCode).toBeNull();
    expect(snap.matchedLocks[0].ownerPhone).toBeUndefined();
    expect(snap.activeCertNos).toEqual(['EX-01']);
    expect(snap.verifiedEcrs).toHaveLength(1);
    expect(snap.verifiedEcrs[0].secretNote).toBeUndefined();
    expect(legacy.dry_run_diff_json.approvalComplianceSnapshot.checkedPartCodes).toEqual(['HALB000210']);
    expect((legacy.dry_run_diff_json.approvalComplianceSnapshot as any).extraApprovalLeak).toBeUndefined();
    expect(legacy.dry_run_diff_json.executionComplianceSnapshot.checkedPartCodes).toEqual(['HALB000210']);
    expect((legacy.dry_run_diff_json.executionComplianceSnapshot as any).extraExecLeak).toBeUndefined();
  });

  it('preserves full 201-part approvalComplianceSnapshot in raw DB storage after dry-run while capping HTTP response at 200', async () => {
    const partCodes201 = Array.from({ length: 201 }, (_, i) => `ROH${String(i + 1).padStart(6, '0')}`);
    const partSnaps201 = partCodes201.map((sapCode) => ({ sapCode, lifecycle: '已发布', sapDeletionFlag: false }));
    const { db, tables } = createMockDb({
      userRoles: [
        { userId: 101, roleName: 'rd_engineer' },
        { userId: 202, roleName: 'rd_builder' },
      ],
      seedTables: {
        rd_plm_parts: [
          { sap_code: 'HALB000210', name: '常规主板', product_type: 'HALB', lifecycle: '已发布', compliance_tags_json: [] },
        ],
        rd_sap_writeback_staging: [
          {
            id: 501,
            staging_code: 'SAPWB-201-SNAP',
            operation_type: 'create_material',
            target_sap_code: 'HALB000210',
            payload_json: { product_type: 'HALB', name: '常规主板', base_unit: 'PCS', product_group: 'PCBA', plants: ['1000'] },
            validation_errors_json: [],
            dry_run_diff_json: {
              mode: 'READ_ONLY_DRYRUN',
              sapLiveWriteEnabled: false,
              sapOutboundHttpCalls: 0,
              targetSapCode: 'HALB000210',
              operationType: 'create_material',
              partExistsInLocalPlm: true,
              localPartLifecycle: '已发布',
              fieldDiffs: [],
              bomDiffs: [],
              approvalComplianceSnapshot: {
                snapshotVersion: 1,
                evaluatedAt: '2031-12-10T05:00:00.000Z',
                checkedPartCodes: partCodes201,
                partSnapshots: partSnaps201,
                matchedLocks: [],
                activeCertNos: [],
                verifiedEcrs: [],
              },
              executionComplianceSnapshot: null,
              summary: 'approved',
              simulatedAt: '2031-12-10T05:00:00.000Z',
            },
            status: 'approved_for_dryrun',
            submitted_by_user_id: 101,
            submitted_by_name: '研发工程师',
            approved_by_user_id: 202,
            approved_by_name: '研发构建工程师',
            lock_version: 2,
          },
        ],
      },
    });
    const actions = createWave4ReadinessActions({ db });
    const dryCtx = makeCtx({ db, user: { id: 202 }, body: { id: 501, expected_lock_version: 2 } });
    await actions.sapWritebackDryRun(dryCtx, async () => {});
    expect(dryCtx.status).toBe(200);
    expect(dryCtx.body.data.status).toBe('dryrun_passed');
    // HTTP response projection caps display list at 200:
    expect(dryCtx.body.data.dry_run_diff_json.approvalComplianceSnapshot.checkedPartCodes).toHaveLength(200);
    // Raw persisted DB evidence MUST retain ALL 201 items untruncated!
    const persisted = tables.get('rd_sap_writeback_staging')!.find((r) => r.id === 501)!;
    expect(persisted.dry_run_diff_json.approvalComplianceSnapshot.checkedPartCodes).toHaveLength(201);
    expect(persisted.dry_run_diff_json.approvalComplianceSnapshot.checkedPartCodes[200]).toBe('ROH000201');
    expect(persisted.dry_run_diff_json.approvalComplianceSnapshot.partSnapshots).toHaveLength(201);
    expect(persisted.dry_run_diff_json.executionComplianceSnapshot.evaluatedAt).toBeTruthy();
  });
});

describe('Wave 4 Lane M — 6-Level Ex-Proof Ancestor Lock (P0-1), Mandatory Substitute (P1-1) & Separate Snapshots (P1-2)', () => {
  it('traces 6-level BOM ancestors via child_material & sap_code, requires substitute on replace, and preserves both approval & exec snapshots', async () => {
    expect(SAP_LIVE_WRITE_ENABLED).toBe(false);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('SECURITY VIOLATION: outbound fetch forbidden');
    });

    const { db, txOptionsLog } = createMockDb({
      userRoles: [
        { userId: 101, roleName: 'rd_engineer' },
        { userId: 202, roleName: 'admin' },
      ],
      seedTables: {
        rd_plm_parts: [
          { sap_code: 'FERT000006', name: '防爆顶层整机L6', product_type: 'FERT', lifecycle: '已发布', compliance_tags_json: [] },
          { sap_code: 'HALB000001', name: '底层PCBA-L1', product_type: 'HALB', lifecycle: '已发布', compliance_tags_json: [] },
          { sap_code: 'FERT000777', name: '常规非防爆整机', product_type: 'FERT', lifecycle: '已发布', compliance_tags_json: [] },
          { sap_code: 'ROH000188', name: '传感器原件', product_type: 'ROH', lifecycle: '已发布', compliance_tags_json: [] },
          { sap_code: 'ROH000199', name: '传感器替代件', product_type: 'ROH', lifecycle: '已发布', compliance_tags_json: [] },
        ],
        // 6-level upward ancestor chain from HALB000001 -> ... -> FERT000006 (with sap_code compatibility at hop 3!)
        rd_plm_bom_rows: [
          { parent_material: 'HALB000001', child_material: 'ROH000188', plant: '1000', item_no: '0010', qty: 2, unit: 'PCS' },
          { parent_material: 'HALB000002', child_material: 'HALB000001', plant: '1000', item_no: '0010', qty: 1, unit: 'PCS' },
          { parent_material: 'HALB000003', child_material: 'HALB000002', plant: '1000', item_no: '0010', qty: 1, unit: 'PCS' },
          { parent_material: 'HALB000004', sap_code: 'HALB000003', plant: '1000', item_no: '0010', qty: 1, unit: 'PCS' },
          { parent_material: 'HALB000005', child_material: 'HALB000004', plant: '1000', item_no: '0010', qty: 1, unit: 'PCS' },
          { parent_material: 'FERT000006', child_material: 'HALB000005', plant: '1000', item_no: '0010', qty: 1, unit: 'PCS' },
          { parent_material: 'FERT000777', child_material: 'ROH000188', plant: '1000', item_no: '0010', qty: 4, unit: 'PCS' },
        ],
        rd_plm_compliance_certs: [],
        // Hard lock sits at 6th-level ancestor FERT000006!
        rd_plm_ex_guard_locks: [
          { id: 60, part_sap_code: 'ROH000188', parent_sap_code: 'FERT000006', allow_substitute_with_ecr: false, status: 'locked', lock_version: 1 },
        ],
        rd_plm_ecrs: [
          { ecr_no: 'ECR-EX-6', status: 'approved', safety_impact_flag: true, target_materials_json: ['ROH000188', 'ROH000199'] },
        ],
      },
    });
    const actions = createWave4ReadinessActions({ db });

    // 1. P0-1: 6-level ancestor hard lock MUST block substitution on L1 parent HALB000001!
    const deepCtx = makeCtx({
      db,
      user: { id: 101 },
      body: {
        operation_type: 'update_bom',
        target_sap_code: 'HALB000001',
        payload_json: {
          plant: '1000',
          ex_approval_ecr_no: 'ECR-EX-6',
          items: [{ child_sap_code: 'ROH000188', item_no: '0010', action: 'replace', substitute_sap_code: 'ROH000199', qty: 2, unit: 'PCS' }],
        },
      },
    });
    await actions.sapWritebackCreate(deepCtx, async () => {});
    expect(deepCtx.body.data.status).toBe('blocked');
    expect(deepCtx.body.data.validation_errors_json.map((e: any) => e.code)).toContain('EX_HARD_LOCK_FORBIDDEN');
    expect(txOptionsLog[0]).toEqual({ isolationLevel: 'REPEATABLE READ' });

    // 2. P1-1: BOM replace & ECN replace without substitute_sap_code MUST block!
    const missingSubBom = makeCtx({
      db,
      user: { id: 101 },
      body: {
        operation_type: 'update_bom',
        target_sap_code: 'FERT000777',
        payload_json: {
          plant: '1000',
          items: [{ child_sap_code: 'ROH000188', item_no: '0010', action: 'replace', qty: 4, unit: 'PCS' }],
        },
      },
    });
    await actions.sapWritebackCreate(missingSubBom, async () => {});
    expect(missingSubBom.body.data.validation_errors_json.map((e: any) => e.code)).toContain('SUBSTITUTE_SAP_CODE_REQUIRED');

    const missingSubEcn = makeCtx({
      db,
      user: { id: 101 },
      body: {
        operation_type: 'release_ecn',
        target_sap_code: 'FERT000777',
        payload_json: {
          ecn_no: 'ECN-SUB-1',
          effective_date: '2026-12-20',
          change_summary: '测试替代必填',
          affected_parts: [{ sap_code: 'ROH000188', action: 'replace' }],
        },
      },
    });
    await actions.sapWritebackCreate(missingSubEcn, async () => {});
    expect(missingSubEcn.body.data.validation_errors_json.map((e: any) => e.code)).toContain('SUBSTITUTE_SAP_CODE_REQUIRED');

    // 3. P1-1 + P1-2: Valid non-Ex replace writes substituteSapCode to diff, and preserves BOTH approval & execution snapshots!
    const validBom = makeCtx({
      db,
      user: { id: 101 },
      body: {
        operation_type: 'update_bom',
        target_sap_code: 'FERT000777',
        payload_json: {
          plant: '1000',
          items: [{ child_sap_code: 'ROH000188', item_no: '0010', action: 'replace', substitute_sap_code: 'ROH000199', qty: 4, unit: 'PCS' }],
        },
      },
    });
    await actions.sapWritebackCreate(validBom, async () => {});
    expect(validBom.body.data.status).toBe('validated');
    expect(validBom.body.data.dry_run_diff_json.bomDiffs[0].substituteSapCode).toBe('ROH000199');
    const stgId = validBom.body.data.id;

    const appCtx = makeCtx({ db, user: { id: 202 }, body: { id: stgId, expected_lock_version: 1 } });
    await actions.sapWritebackApprove(appCtx, async () => {});
    expect(appCtx.status).toBe(200);
    const approvalSnapTime = appCtx.body.data.dry_run_diff_json.approvalComplianceSnapshot.evaluatedAt;
    expect(approvalSnapTime).toBeTruthy();

    const dryCtx = makeCtx({ db, user: { id: 202 }, body: { id: stgId, expected_lock_version: 2 } });
    await actions.sapWritebackDryRun(dryCtx, async () => {});
    expect(dryCtx.status).toBe(200);
    expect(dryCtx.body.data.status).toBe('dryrun_passed');
    // Approval snapshot preserved verbatim alongside fresh execution snapshot!
    expect(dryCtx.body.data.dry_run_diff_json.approvalComplianceSnapshot.evaluatedAt).toBe(approvalSnapTime);
    expect(dryCtx.body.data.dry_run_diff_json.executionComplianceSnapshot.evaluatedAt).toBeTruthy();

    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe('Wave 4 Lane M — Real Vault Object Integrity, seed/ Exclusion & source Migration Compat (P1-3)', () => {
  it('verifies actual disk SHA-256, excludes demo & seed/ synthetic files, detects missing/tampered files, and counts migrated source drawings', async () => {
    const tmpVaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wave4-vault-test-'));
    try {
      const adapter = new LocalVaultStorageAdapter({ RD_PLM_VAULT_DIR: tmpVaultDir });
      const sourceBuf = Buffer.from('%PDF-1.7 real migrated source structural drawing');
      const sourceSha = createHash('sha256').update(sourceBuf).digest('hex');
      await adapter.putObject('drawing-packages/pkg-1/cnc/housing.pdf', sourceBuf);

      const tamperedBuf = Buffer.from('corrupted bytes');
      const wrongSha = 'f'.repeat(64);
      await adapter.putObject('vault/tampered.step', tamperedBuf);

      const { db } = createMockDb({
        userRoles: [{ userId: 101, roleName: 'rd_engineer' }],
        seedTables: {
          rd_projects: [{ work_item_id: 'IPD-1', source: 'native', status: 'open', is_test: false }],
          rd_workflow_nodes: [{ project_work_item_id: 'IPD-1', node_type: 'gate', source: 'native', status: 'done' }],
          rd_ipd_tasks: [{ task_code: 'T-1', project_id: 'IPD-1', status: 'done' }],
          rd_ipd_issues: [{ issue_code: 'I-1', project_id: 'IPD-1', status: 'closed' }],
          rd_ipd_timesheets: [{ project_id: 'IPD-1', hours: 8, total_hours: 8 }],
          rd_plm_files: [
            // Excluded: built-in demo STEP + seed/ synthetic object
            { file_id: DEMO_3D_SAMPLE_FILE_ID, sap_code: 'FERT000001', file_category: 'step_3d', lifecycle: '已发布', size_bytes: 4096, sha256: 'a'.repeat(64), storage_key: SAMPLE_STEP_MATERIALIZED_KEY },
            { file_id: 'SYN-1', sap_code: 'HALB000210', file_category: 'pdf_2d', lifecycle: '已发布', size_bytes: 1024, sha256: 'b'.repeat(64), storage_key: 'seed/synthetic-drawing.pdf' },
            // Real migrated source drawing (uploaded_by_user_id is null, real file on disk matches SHA-256) -> MUST PASS!
            { file_id: 'source-001', sap_code: 'HALB000210', file_category: 'pdf_2d', lifecycle: '已发布', size_bytes: sourceBuf.length, sha256: sourceSha, storage_key: 'drawing-packages/pkg-1/cnc/housing.pdf', uploaded_by: '迁移批量迁移', uploaded_by_user_id: null },
            // Missing disk object -> MUST FAIL verification
            { file_id: 'MISSING-001', sap_code: 'HALB000210', file_category: 'step_3d', lifecycle: '已发布', size_bytes: 2048, sha256: 'c'.repeat(64), storage_key: 'vault/does-not-exist.step' },
            // Tampered disk object (SHA-256 mismatch) -> MUST FAIL verification
            { file_id: 'TAMPER-001', sap_code: 'HALB000210', file_category: 'step_3d', lifecycle: '已发布', size_bytes: tamperedBuf.length, sha256: wrongSha, storage_key: 'vault/tampered.step' },
          ],
        },
      });
      const actions = createWave4ReadinessActions({ db }, { vaultAdapter: adapter });
      const ctx = makeCtx({ db, user: { id: 101 } });
      await actions.feishuSunsetReadiness(ctx, async () => {});
      const vaultCheck = ctx.body.data.checks.find((c: any) => c.key === 'vault_real_drawings');
      expect(vaultCheck.denominator).toBe(3); // 2 synthetic/demo excluded; 3 prod rows evaluated
      expect(vaultCheck.numerator).toBe(1); // ONLY source-001 passed actual SHA-256 disk verification!
      expect(vaultCheck.evidenceText).toContain('已剔除演示/合成件 2 份');
      expect(vaultCheck.evidenceText).toContain('实体缺失 1 / 摘要失配 1');
    } finally {
      fs.rmSync(tmpVaultDir, { recursive: true, force: true });
    }
  });

  it('blocks ready_to_sunset even when overallScore is 98.5 (9 valid + 1 missing or tampered released drawing)', async () => {
    const tmpVaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wave4-vault-985-'));
    try {
      const adapter = new LocalVaultStorageAdapter({ RD_PLM_VAULT_DIR: tmpVaultDir });
      const validFiles: Array<Record<string, any>> = [];
      for (let i = 1; i <= 9; i++) {
        const buf = Buffer.from(`%PDF-1.7 prod-drawing-${i}`);
        const sha = createHash('sha256').update(buf).digest('hex');
        const key = `drawing-packages/pkg-1/cnc/part-${i}.pdf`;
        await adapter.putObject(key, buf);
        validFiles.push({
          file_id: `PROD-${i}`,
          sap_code: 'HALB000210',
          file_category: 'pdf_2d',
          lifecycle: '已发布',
          size_bytes: buf.length,
          sha256: sha,
          storage_key: key,
        });
      }

      // 9 valid + 1 missing released drawing => vaultRate 90%, overallScore 98.5% (>=85%), MUST STILL BLOCK!
      const missingCaseDb = createMockDb({
        userRoles: [{ userId: 101, roleName: 'rd_engineer' }],
        seedTables: {
          rd_projects: [{ work_item_id: 'IPD-1', source: 'native', status: 'open', is_test: false }],
          rd_workflow_nodes: [{ project_work_item_id: 'IPD-1', node_type: 'gate', source: 'native', status: 'done' }],
          rd_ipd_tasks: [{ task_code: 'T-1', project_id: 'IPD-1', status: 'done' }],
          rd_ipd_issues: [{ issue_code: 'I-1', project_id: 'IPD-1', status: 'closed' }],
          rd_ipd_timesheets: [{ project_id: 'IPD-1', hours: 8, total_hours: 8 }],
          rd_plm_files: [
            ...validFiles,
            {
              file_id: 'PROD-MISSING-10',
              sap_code: 'HALB000210',
              file_category: 'pdf_2d',
              lifecycle: '已发布',
              size_bytes: 1024,
              sha256: 'a'.repeat(64),
              storage_key: 'drawing-packages/pkg-1/cnc/missing-10.pdf',
            },
          ],
        },
      });
      const missCtx = makeCtx({ db: missingCaseDb.db, user: { id: 101 } });
      await createWave4ReadinessActions({ db: missingCaseDb.db }, { vaultAdapter: adapter }).feishuSunsetReadiness(
        missCtx,
        async () => {},
      );
      expect(missCtx.body.data.overallScore).toBe(98.5);
      expect(missCtx.body.data.readinessLevel).toBe('parallel_transition');
      expect(missCtx.body.data.blockingReasons.some((r: string) => r.includes('实体文件缺失'))).toBe(true);

      // 9 valid + 1 tampered released drawing => score 98.5%, MUST STILL BLOCK!
      await adapter.putObject('drawing-packages/pkg-1/cnc/tampered-10.pdf', Buffer.from('corrupt'));
      const tamperDb = createMockDb({
        userRoles: [{ userId: 101, roleName: 'rd_engineer' }],
        seedTables: {
          rd_projects: [{ work_item_id: 'IPD-1', source: 'native', status: 'open', is_test: false }],
          rd_workflow_nodes: [{ project_work_item_id: 'IPD-1', node_type: 'gate', source: 'native', status: 'done' }],
          rd_ipd_tasks: [{ task_code: 'T-1', project_id: 'IPD-1', status: 'done' }],
          rd_ipd_issues: [{ issue_code: 'I-1', project_id: 'IPD-1', status: 'closed' }],
          rd_ipd_timesheets: [{ project_id: 'IPD-1', hours: 8, total_hours: 8 }],
          rd_plm_files: [
            ...validFiles,
            {
              file_id: 'PROD-TAMPER-10',
              sap_code: 'HALB000210',
              file_category: 'pdf_2d',
              lifecycle: '已发布',
              size_bytes: 7,
              sha256: 'b'.repeat(64),
              storage_key: 'drawing-packages/pkg-1/cnc/tampered-10.pdf',
            },
          ],
        },
      });
      const tamperCtx = makeCtx({ db: tamperDb.db, user: { id: 101 } });
      await createWave4ReadinessActions({ db: tamperDb.db }, { vaultAdapter: adapter }).feishuSunsetReadiness(
        tamperCtx,
        async () => {},
      );
      expect(tamperCtx.body.data.overallScore).toBe(98.5);
      expect(tamperCtx.body.data.readinessLevel).toBe('parallel_transition');
      expect(tamperCtx.body.data.blockingReasons.some((r: string) => r.includes('完整性校验失配'))).toBe(true);
    } finally {
      fs.rmSync(tmpVaultDir, { recursive: true, force: true });
    }
  });

  it('satisfies file size limits (<600L) and unique action names', () => {
    expect(WAVE4_READINESS_ACTION_NAMES).toHaveLength(12);
    const serverDir = path.resolve(__dirname, '../src/server/wave4-readiness');
    for (const file of fs.readdirSync(serverDir)) {
      if (!file.endsWith('.ts')) continue;
      expect(fs.readFileSync(path.join(serverDir, file), 'utf8').split(/\r?\n/).length).toBeLessThan(600);
    }
    // The host-specific Windows utility has its own private companion checks.
    expect(WAVE4_READINESS_ACTION_NAMES.every(name => name.length > 0)).toBe(true);
    expect(new Set(WAVE4_READINESS_ACTION_NAMES).size).toBe(12);
  });
});

import { createIpdOpsActions } from '../src/server/ipd-ops/actions';
import { csvCell, monthlyAccounting, remindMissing } from '../src/server/ipd-ops/monthly-accounting';
import { syncMeegleToDb } from '../src/server/rd-service';

describe('月度核算与退场指挥', () => {
  function setup() {
    const row = { submitted_by_user_id: '12', project_id: 'A', project_name: '=1,"A"', hours: 2,
      entry_date: '2031-12-01', onsite_type: 'onsite', onsite_allowance_eligible: true };
    const fixture = createMockDb({
      userRoles: [
        { userId: 11, roleName: 'rd_pmo' }, { userId: 12, roleName: 'rd_member' },
        { userId: 12, roleName: 'rd_member' }, { userId: 13, roleName: 'admin' },
      ],
      seedTables: {
        rd_workbox_audit_logs: [], rd_escalation_logs: [],
        users: [{ id: '11', feishuOpenId: 'route-A' }, { id: '13', feishuOpenId: 'route-B' }],
        rd_ipd_timesheets: [row, { ...row, transit_hours: 1 }, { ...row, project_id: 'B', hours: 3 },
          { ...row, submitted_by_user_id: '13', project_name: '其他项目', entry_date: '2031-12-02' },
          { ...row, project_name: '上月', entry_date: '2031-11-30' }],
        rd_projects: [{ work_item_id: 'A', source: 'native', createdAt: new Date() },
          { work_item_id: 'B', source: 'meegle', createdAt: new Date() }],
      },
    });
    const { db } = fixture;
    const actions: Record<string, any> = { ...createWave4ReadinessActions(db), ...createIpdOpsActions(db) };
    async function invoke(name: string, id?: number, body?: Record<string, unknown>) {
      const ctx = makeCtx({ db, user: id ? { id, roles: ['admin'] } : null, body });
      ctx.request.query = { month: '2031-12', submittedByUserId: '13' };
      await actions[name](ctx, async () => {});
      return ctx;
    }
    return { ...fixture, invoke };
  }

  it('rejects anonymous access and ignores client-supplied roles and account filters', async () => {
    const { invoke } = setup();
    for (const name of ['ipdTimesheetMonthly', 'ipdTimesheetExport', 'ipdTimesheetRemind',
      'feishuSunsetReadiness', 'feishuSunsetControls', 'feishuSunsetUpdate']) {
      expect((await invoke(name)).status, name).toBe(401);
    }
    for (const name of ['feishuSunsetControls', 'feishuSunsetUpdate', 'ipdTimesheetRemind']) {
      expect((await invoke(name, 12)).status, name).toBe(403);
    }
    const own = await invoke('ipdTimesheetExport', 12);
    expect(own.body).not.toContain('其他项目');
    expect(own.body).not.toContain('上月');
    expect(own.body).toContain('"4","1","5","1"');
    expect(own.body).toContain('"3","0","3","0"');
    for (const id of [11, 13]) {
      expect((await invoke('ipdTimesheetExport', id)).body).toContain('其他项目');
    }
    expect((await invoke('ipdTimesheetMonthly', 12)).body.data).toMatchObject({ scope: 'self', canRemind: false });
    expect((await invoke('feishuSunsetReadiness', 12)).body.data).toMatchObject({
      canManage: false, loginCount: 3, nativeShare: 50, projectBreakdown: { legacyFeishuOpenCount: 1 },
    });
  });

  it('neutralizes all formula prefixes and quotes embedded delimiters, quotes and line breaks', () => {
    for (const prefix of ['=', '+', '-', '@', '\t', '\r', '  =']) {
      expect(csvCell(prefix + '1,"x"')).toBe('"' + "'" + prefix + '1,""x"""');
    }
    expect(csvCell('a,b\nc')).toBe('"a,b\nc"');
  });

  it('restricts reminders to missing members, obeys preview, policy and deduplication across days', async () => {
    const { db, invoke } = setup();
    const actor = { userId: '11', name: 'PMO', roles: ['rd_pmo'], numericUserId: 11 };
    const options = { now: new Date('2031-12-02T01:00:00Z'), transport: vi.fn().mockResolvedValue({ status: 200 }),
      env: { RD_FEISHU_NOTIFY_LIVE: 'true', RD_FEISHU_NOTIFY_ALLOWLIST: 'route-A' } };
    expect(await monthlyAccounting(db, actor, options)).toMatchObject({
      coverage: 66.7, submitted: 2, expected: 3, onsiteDays: 2, missingCount: 2, live: false,
    });
    expect(await monthlyAccounting(db, actor, { ...options, now: new Date('2031-11-30T17:00:00Z') }))
      .toMatchObject({ month: '2031-12', yesterday: '2031-11-30', submitted: 1, missingCount: 2 });
    expect(await remindMissing(db, actor, { dry_run: false }, options)).toMatchObject({ sent: 0, dryRun: 2 });
    await invoke('feishuSunsetUpdate', 11, { key: 'liveCards', enabled: true, reason: '受控提醒', version: 0 });
    await remindMissing(db, actor, { dry_run: true }, options);
    await remindMissing(db, actor, { dry_run: false }, { ...options, env: {} });
    expect(options.transport).not.toHaveBeenCalled();
    expect(await remindMissing(db, actor, { dry_run: false }, options)).toMatchObject({ sent: 1, skipped: 1 });
    expect(await remindMissing(db, actor, { dry_run: false }, options)).toMatchObject({ sent: 0, skipped: 2 });
    expect(options.transport).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ recipientOpenId: 'route-A' }));
  });

  it('audits every control atomically with version conflicts and rejects empty reasons', async () => {
    const { db, invoke, tables, executedSql } = setup();
    const initial = (await invoke('feishuSunsetControls', 13)).body.data;
    expect(initial.version).toBe(0);
    let version = 0;
    for (const key of ['allLogin', 'liveCards', 'nativeOnly', 'legacySync']) {
      const before = initial.flags[key];
      const body = { key, enabled: !before, reason: '切换验证', version };
      expect((await invoke('feishuSunsetUpdate', 11, { ...body, reason: ' ' })).status).toBe(400);
      const next = (await invoke('feishuSunsetUpdate', 13, body)).body.data;
      expect(next.flags[key]).toBe(!before);
      expect(next.audit[0]).toMatchObject({ key, operator: '13', before, enabled: !before,
        reason: body.reason, time: expect.any(String), version: ++version });
      expect((await invoke('feishuSunsetUpdate', 11, body)).status).toBe(409);
    }
    expect(tables.get('rd_workbox_audit_logs')).toHaveLength(4);
    expect(executedSql.some(sql => sql.includes('pg_advisory_xact_lock'))).toBe(true);
    const full = { mode: 'full', fetchedAt: '2031-12-01T09:00:00Z', today: '2031-12-01',
      projects: [{ id: 'NEW', n: '新项目', tpl: '开发', st: '开发', fin: 0, ln: '产品线', lv: '产品线级',
        rt: 0, up: '2031-12-01', tst: 0, hasWf: 0, ws: null, rel: null, od: 0 }], roadmap: [], workflows: {} };
    const { flags } = (await invoke('feishuSunsetControls', 11)).body.data;
    await expect(syncMeegleToDb(db, full, Date.now(), flags)).rejects.toMatchObject({ code: 'SYNC_PAUSED' });
    await expect(syncMeegleToDb(db, full, Date.now(), { ...flags, legacySync: true }))
      .rejects.toMatchObject({ code: 'NATIVE_ONLY' });
    expect(tables.get('rd_projects')).toHaveLength(2);
  });
});
