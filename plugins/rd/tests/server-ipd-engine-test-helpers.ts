import type { CollectionFieldOptions, CollectionOptions, Database } from '@nocobase/database';

import rdPlmBomBaselines from '../src/server/collections/rd_plm_bom_baselines';
import rdPlmComplianceCerts from '../src/server/collections/rd_plm_compliance_certs';
import rdPlmFileMarkups from '../src/server/collections/rd_plm_file_markups';
import rdPlmFiles from '../src/server/collections/rd_plm_files';
import rdPlmQualityIssues from '../src/server/collections/rd_plm_quality_issues';
import rdPlmReleasePackages from '../src/server/collections/rd_plm_release_packages';
import rdProjects from '../src/server/collections/rd_projects';
import rdWorkflowNodes from '../src/server/collections/rd_workflow_nodes';
import { FORMAL_REVIEW_COLLECTIONS, IPD_AGENT_COLLECTIONS } from '../src/server/ipd/agent-collections';
import {
  PMO_PREREVIEW_DELIVERABLES,
  bindNodeDeliverable,
  registerIpdCollections,
  togglePreReviewItem,
} from '../src/server/ipd/index';
import type { IpdActor, IpdPreReviewStage } from '../src/shared/ipd/index';

export const TEST_CARD_SECRET = 'reference-ipd-feishu-card-hmac-secret-key-2026-32bytes';

export const PDT_ACTOR: IpdActor = { userId: 'u_pdt_001', role: 'PDT经理' };
export const TR_EXPERT_ACTOR: IpdActor = { userId: 'u_tr_002', role: 'TR评审专家' };
export const PMO_APPROVER_ACTOR: IpdActor = { userId: 'u_pmo_009', role: 'PMO' };
export const HW_ACTOR: IpdActor = { userId: 'u_hw_003', role: '硬件工程师' };
export const PM_ACTOR: IpdActor = { userId: 'u_pm_004', role: '产品经理' };

const SYSTEM_COLUMNS = new Set(['id', 'createdAt', 'updatedAt']);

function matchesWhere(row: Record<string, unknown>, where?: Record<string, unknown>): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (Array.isArray(v)) {
      if (!v.includes(row[k])) return false;
      continue;
    }
    if (v && typeof v === 'object' && Symbol.for('gt') in v) {
      if (BigInt(String(row[k])) <= BigInt(String(Reflect.get(v, Symbol.for('gt'))))) return false;
      continue;
    }
    if (row[k] !== v) return false;
  }
  return true;
}

/**
 * Schema-enforcing, unique-index-enforcing, LOCK.UPDATE-tracking in-memory NocoBase mock DB.
 * - Loads real NocoBase collection schemas (rd_projects, rd_workflow_nodes, rd_plm_*)
 * - Rejects ANY read/write/where referencing undeclared columns (catches column typos!)
 * - Enforces unique indexes (throws SequelizeUniqueConstraintError)
 * - Supports real `setField` / `hasField` additive registration and records row locks
 */
export function createSchemaEnforcingMockDb(options?: {
  skipPlmCollections?: string[];
  dialect?: 'sqlite' | 'postgres';
}) {
  const collections = new Map<string, any>();
  const tables = new Map<string, Array<Record<string, unknown>>>();
  const locksAcquired: Array<{ table: string; where: Record<string, unknown> }> = [];
  const executedSqls: string[] = [];
  let autoId = 1;

  function makeCollection(rawDef: CollectionOptions) {
    const def: CollectionOptions = structuredClone(rawDef);
    const fieldMap = new Map<string, CollectionFieldOptions>();
    for (const f of def.fields ?? []) {
      fieldMap.set(f.name, f);
    }

    const assertDeclaredColumns = (obj: Record<string, unknown> | undefined, op: string) => {
      if (!obj) return;
      for (const key of Object.keys(obj)) {
        if (SYSTEM_COLUMNS.has(key)) continue;
        if (!fieldMap.has(key)) {
          throw new Error(`UNKNOWN_COLUMN: ${def.name}.${key} (op=${op})`);
        }
      }
    };

    const assertUniqueConstraints = (
      candidate: Record<string, unknown>,
      excludeIdx = -1,
    ) => {
      const rows = getRows();
      const uniqueGroups: string[][] = [];
      for (const f of fieldMap.values()) {
        if (f.unique) uniqueGroups.push([f.name]);
      }
      for (const idx of def.indexes ?? []) {
        if (idx.unique) uniqueGroups.push(idx.fields);
      }

      for (const cols of uniqueGroups) {
        const allNull = cols.every((c) => candidate[c] === null || candidate[c] === undefined);
        if (allNull) continue;
        for (let i = 0; i < rows.length; i++) {
          if (i === excludeIdx) continue;
          const existing = rows[i]!;
          if (cols.every((c) => existing[c] === candidate[c])) {
            const err: any = new Error(
              `UNIQUE_VIOLATION on ${def.name}(${cols.join(',')})`,
            );
            err.name = 'SequelizeUniqueConstraintError';
            err.code = '23505';
            throw err;
          }
        }
      }
    };

    const getRows = () => {
      if (!tables.has(def.name)) tables.set(def.name, []);
      return tables.get(def.name)!;
    };
    const wrap = (row: Record<string, unknown>) => ({
      ...row,
      toJSON: () => structuredClone(row),
    });

    const model = {
      async findAll(opts: Record<string, any> = {}) {
        assertDeclaredColumns(opts.where, 'findAll.where');
        if (opts.lock === 'UPDATE') {
          locksAcquired.push({ table: def.name, where: structuredClone(opts.where ?? {}) });
        }
        let rows = getRows().filter((r) => matchesWhere(r, opts.where));
        if (Array.isArray(opts.order)) {
          rows = [...rows].sort((a, b) => {
            for (const [field, dir] of opts.order) {
              const av = a[field] as any;
              const bv = b[field] as any;
              const mult = String(dir).toUpperCase() === 'DESC' ? -1 : 1;
              if (av === bv) continue;
              if (av instanceof Date && bv instanceof Date) {
                return (av.getTime() - bv.getTime()) * mult;
              }
              return (av > bv ? 1 : -1) * mult;
            }
            return 0;
          });
        }
        if (typeof opts.limit === 'number') {
          rows = rows.slice(0, opts.limit);
        }
        return rows.map(wrap);
      },
      async findOne(opts: Record<string, any> = {}) {
        assertDeclaredColumns(opts.where, 'findOne.where');
        if (opts.lock === 'UPDATE') {
          locksAcquired.push({ table: def.name, where: structuredClone(opts.where ?? {}) });
        }
        const found = getRows().find((r) => matchesWhere(r, opts.where));
        return found ? wrap(found) : null;
      },
      async count(opts: Record<string, any> = {}) {
        assertDeclaredColumns(opts.where, 'count.where');
        return getRows().filter((r) => matchesWhere(r, opts.where)).length;
      },
      async create(values: Record<string, unknown>) {
        assertDeclaredColumns(values, 'create');
        const defaults: Record<string, unknown> = {};
        for (const f of fieldMap.values()) {
          if (f.defaultValue !== undefined) {
            defaults[f.name] = structuredClone(f.defaultValue);
          }
        }
        const now = new Date();
        const row: Record<string, unknown> = {
          id: autoId++,
          createdAt: now,
          updatedAt: now,
          ...defaults,
          ...structuredClone(values),
        };
        assertUniqueConstraints(row);
        getRows().push(row);
        return wrap(row);
      },
      async bulkCreate(items: Array<Record<string, unknown>>) {
        const created: any[] = [];
        for (const item of items) {
          created.push(await this.create(item));
        }
        return created;
      },
      async update(values: Record<string, unknown>, opts: Record<string, any> = {}) {
        assertDeclaredColumns(values, 'update.values');
        assertDeclaredColumns(opts.where, 'update.where');
        let count = 0;
        const rows = getRows();
        for (let i = 0; i < rows.length; i++) {
          if (matchesWhere(rows[i]!, opts.where)) {
            const next = { ...rows[i]!, ...structuredClone(values), updatedAt: new Date() };
            assertUniqueConstraints(next, i);
            rows[i] = next;
            count++;
          }
        }
        return [count];
      },
      async destroy(opts: Record<string, any> = {}) {
        assertDeclaredColumns(opts.where, 'destroy.where');
        const rows = getRows();
        const kept = rows.filter((r) => !matchesWhere(r, opts.where));
        const removed = rows.length - kept.length;
        tables.set(def.name, kept);
        return removed;
      },
    };

    const col = {
      name: def.name,
      def,
      model,
      hasField(name: string) {
        return fieldMap.has(name);
      },
      setField(name: string, fieldOptions: CollectionFieldOptions) {
        const full = { ...fieldOptions, name };
        fieldMap.set(name, full);
        if (!def.fields.some((f) => f.name === name)) {
          def.fields.push(full);
        }
        return full;
      },
    };
    return col;
  }

  const db = {
    sequelize: {
      getDialect: () => options?.dialect ?? 'sqlite',
      async query(sql: string) {
        executedSqls.push(sql);
        return [[], {}];
      },
      async transaction<T>(fn: (t: any) => Promise<T>): Promise<T> {
        const snapshot = new Map<string, Array<Record<string, unknown>>>();
        for (const [k, v] of tables.entries()) {
          snapshot.set(k, structuredClone(v));
        }
        try {
          return await fn({ LOCK: { UPDATE: 'UPDATE' } });
        } catch (err) {
          tables.clear();
          for (const [k, v] of snapshot.entries()) {
            tables.set(k, v);
          }
          throw err;
        }
      },
    },
    collection(def: CollectionOptions) {
      const col = makeCollection(def);
      collections.set(def.name, col);
      if (!tables.has(def.name)) tables.set(def.name, []);
      return col;
    },
    getCollection(name: string) {
      return collections.get(name);
    },
    _tables: tables,
    _locksAcquired: locksAcquired,
    _executedSqls: executedSqls,
  };

  // Register real existing workbench & PLM collections + rolesUsers
  const skip = new Set(options?.skipPlmCollections ?? []);
  const baseCollections: CollectionOptions[] = [
    ...IPD_AGENT_COLLECTIONS,
    ...FORMAL_REVIEW_COLLECTIONS,
    rdProjects,
    rdWorkflowNodes,
    rdPlmBomBaselines,
    rdPlmFiles,
    rdPlmFileMarkups,
    rdPlmQualityIssues,
    rdPlmReleasePackages,
    rdPlmComplianceCerts,
    {
      name: 'rolesUsers',
      fields: [
        { type: 'string', name: 'userId' },
        { type: 'string', name: 'roleName' },
      ],
    },
  ];
  for (const def of baseCollections) {
    if (!skip.has(def.name)) {
      db.collection(def);
    }
  }

  // Mount the 6 native IPD collections + apply additive fields to rd_projects & rd_workflow_nodes!
  registerIpdCollections(db as unknown as Database);

  return db;
}

/**
 * Helper to bind all required deliverables and pass all manual/ai_doc checklist items
 * on a gate using a submitter actor (distinct from approver to satisfy SoD).
 */
export async function satisfyGateDeliverablesAndChecklist(params: {
  db: Database;
  projectId: string;
  nodeKey: string;
  stage: IpdPreReviewStage;
  materialCode: string;
  submitterActor: IpdActor;
  baselineNo?: string;
  fileId?: string;
  packageNo?: string;
  certNo?: string;
}): Promise<number> {
  const {
    db,
    projectId,
    nodeKey,
    stage,
    materialCode,
    submitterActor,
    baselineNo,
    fileId,
    packageNo,
    certNo,
  } = params;

  const requiredSpecs = PMO_PREREVIEW_DELIVERABLES.filter(
    (d) => d.stage === stage && d.isRequired,
  );
  let lastLockVersion = Number(
    (
      await db.getCollection('rd_workflow_nodes')!.model.findOne({
        where: { project_work_item_id: projectId, node_key: nodeKey },
      })
    )?.toJSON().lock_version ?? 1,
  );

  let usedBaseline = false;
  let usedFile = false;
  let usedPackage = false;
  let usedCert = false;

  for (const spec of requiredSpecs) {
    const artifactKind = spec.suggestedArtifactKind;
    let artifactRefId = `DOC-${spec.key}-${materialCode}`;

    if (artifactKind === 'ebom_baseline') {
      if (baselineNo && !usedBaseline) {
        artifactRefId = baselineNo;
        usedBaseline = true;
      } else {
        artifactRefId = `BL-${spec.key}-${materialCode}`;
        const col = db.getCollection('rd_plm_bom_baselines')!;
        if (!(await col.model.findOne({ where: { baseline_no: artifactRefId } }))) {
          await col.model.create({
            baseline_no: artifactRefId,
            material: materialCode,
            name: `${spec.name} 基线`,
            stage_tag: stage === 'EVT' || stage === 'DVT' || stage === 'PVT' || stage === 'MP' ? stage : 'DVT',
          });
        }
      }
    } else if (artifactKind === 'vault_file_3d' || artifactKind === 'dvt_report') {
      if (artifactKind === 'vault_file_3d' && fileId && !usedFile) {
        artifactRefId = fileId;
        usedFile = true;
      } else {
        artifactRefId = `VF-${spec.key}-${materialCode}`;
        const col = db.getCollection('rd_plm_files')!;
        if (!(await col.model.findOne({ where: { file_id: artifactRefId } }))) {
          await col.model.create({
            file_id: artifactRefId,
            sap_code: materialCode,
            file_name: `${spec.name}.pdf`,
            file_category: artifactKind === 'vault_file_3d' ? 'step_3d' : 'spec',
            lifecycle: '已发布',
          });
        }
      }
    } else if (artifactKind === 'release_package') {
      if (packageNo && !usedPackage) {
        artifactRefId = packageNo;
        usedPackage = true;
      } else {
        artifactRefId = `PKG-${spec.key}-${materialCode}`;
        const col = db.getCollection('rd_plm_release_packages')!;
        if (!(await col.model.findOne({ where: { pkg_no: artifactRefId } }))) {
          await col.model.create({
            pkg_no: artifactRefId,
            supplier_name: '战略合作供应商',
            sap_codes_json: [materialCode],
            status: 'active',
            expires_at: new Date(Date.now() + 86_400_000 * 30),
            download_count: 0,
            max_downloads: 5,
          });
        }
      }
    } else if (artifactKind === 'compliance_cert') {
      if (certNo && !usedCert) {
        artifactRefId = certNo;
        usedCert = true;
      } else {
        artifactRefId = `CERT-${spec.key}-${materialCode}`;
        const col = db.getCollection('rd_plm_compliance_certs')!;
        if (!(await col.model.findOne({ where: { cert_no: artifactRefId } }))) {
          await col.model.create({
            cert_no: artifactRefId,
            cert_type: 'CE',
            material: materialCode,
            status: 'valid',
          });
        }
      }
    }

    const res = await bindNodeDeliverable(
      db,
      {
        projectId,
        nodeKey,
        deliverableName: spec.name,
        artifactKind,
        artifactRefId,
        isRequired: true,
        autoCheckRule: spec.autoRule ?? null,
      },
      submitterActor,
    );
    lastLockVersion = res.nodeLockVersion;
  }

  const checklistRows = await db.getCollection('rd_prereview_checklists')!.model.findAll({
    where: { project_work_item_id: projectId, node_key: nodeKey },
  });
  for (const row of checklistRows) {
    const plain = row.toJSON();
    if (plain.auto_rule) continue;
    const res = await togglePreReviewItem(
      db,
      {
        projectId,
        nodeKey,
        itemKey: String(plain.item_key),
        verdict: 'pass',
        evidenceNote: '已核对提交证据通过',
      },
      submitterActor,
    );
    lastLockVersion = res.nodeLockVersion;
  }

  return lastLockVersion;
}
