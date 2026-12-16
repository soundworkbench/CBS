import type { CollectionFieldOptions, CollectionOptions, Database } from '@nocobase/database';
import { ensureAiPrereviewTables } from './ai-prereview/collections';
import { ensureBomRollupTables } from './bom-rollup/collections';
import { ensureBomSubstituteTables } from './bom-substitute/collections';
import { ensureCapacityBaselineTables } from './capacity-baseline/collections';
import { ensureCbbTrlScoreTables } from './cbb-trl-score/collections';
import { ensureCollabOpsTables } from './collab-ops/collections';
import { ensureCommercialLoopTables } from './commercial-loop/ddl';
import { ensureDefectFeishuTables } from './defect-feishu/collections';
import { ensureDfmeaLabTables } from './dfmea-lab/collections';
import { ensureDocRmaPilotTables } from './doc-rma-pilot/schema';
import { ensureDraftEbomSchema } from './draft-ebom/collections';
import { ensureDrawingDiffTables } from './drawing-diff/collections';
import { ensureEcnImpactTables } from './ecn-impact/collections';
import { ensureFirmwareBomTables } from './firmware-bom/schema';
import { ensureIntelIntakeTables } from './intel-intake/collections';
import { ensureIpdOpsWave2aSchema } from './ipd-ops/collections';
import { ensureTemplatesSeededIfEmpty } from './parametric-lib/parametric-service';
import { ensurePartMedia } from './plm-media/schema';
import { ensurePlmOptimization } from './plm-optimization/schema';
import { ensurePartCatalog } from './part-catalog/schema';
import { ensureParametricLibTables } from './parametric-lib/schema';
import { applyPartMasterAdditiveSchemaMigration } from './part-master/schema';
import { ensurePowerUxTables } from './power-ux/collections';
import { ensureProductWorkbenchTables } from './product-workbench/ddl';
import { ensureTechTreeTables } from './tech-tree/ddl';
import { isPostgresDb } from './sap-plm-service';
import { ensureWave4ReadinessTables } from './wave4-readiness/schema';
import { ensureWorkboxTables } from './workbox/collections';

/**
 * Legacy PostgreSQL index names (>60B or truncated at 63 bytes NAMELEN - 1 prior to v2.2.67).
 * Idempotently drops legacy index names AND immediately ensures the explicit <=60B unique
 * indexes exist on already-present production tables so hot-restart (`afterStart`) never
 * leaves existing tables without DB-level uniqueness constraints or duplicate redundant indexes.
 */
export const LEGACY_TRUNCATED_INDEX_CLEANUP_SQL = [
  'DROP INDEX IF EXISTS rd_node_deliverables_project_work_item_id_node_key_artifact_kin',
  'DROP INDEX IF EXISTS rd_prereview_checklists_project_work_item_id_node_key_item_key',
  "DO $$ BEGIN IF to_regclass('rd_node_deliverables') IS NOT NULL THEN CREATE UNIQUE INDEX IF NOT EXISTS uq_rd_node_deliv_proj_node_art ON rd_node_deliverables (project_work_item_id, node_key, artifact_kind, artifact_ref_id); END IF; END $$",
  "DO $$ BEGIN IF to_regclass('rd_prereview_checklists') IS NOT NULL THEN CREATE UNIQUE INDEX IF NOT EXISTS uq_rd_prereview_proj_node_item ON rd_prereview_checklists (project_work_item_id, node_key, item_key); END IF; END $$",
] as const;

function quoteIdent(ident: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(ident)) {
    throw new Error(`Invalid SQL identifier: ${ident}`);
  }
  return `"${ident}"`;
}

function mapFieldTypeToPgSql(field: CollectionFieldOptions): string {
  switch (field.type) {
    case 'bigInt':
      return 'BIGINT';
    case 'integer':
      return 'INTEGER';
    case 'float':
    case 'double':
    case 'decimal':
      return 'DOUBLE PRECISION';
    case 'boolean':
      return 'BOOLEAN';
    case 'date':
    case 'datetime':
      return 'TIMESTAMPTZ';
    case 'text':
      return 'TEXT';
    case 'json':
    case 'jsonb':
      return 'JSONB';
    case 'string':
    default:
      return 'VARCHAR(255)';
  }
}

function formatDefaultSql(value: unknown, pgType: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'string') {
    const escaped = value.replace(/'/g, "''");
    return `'${escaped}'`;
  }
  if (pgType === 'JSONB' && typeof value === 'object') {
    const escaped = JSON.stringify(value).replace(/'/g, "''");
    return `'${escaped}'::jsonb`;
  }
  return null;
}

/**
 * Builds deterministic, idempotent PostgreSQL DDL (`CREATE TABLE IF NOT EXISTS` +
 * `CREATE [UNIQUE] INDEX IF NOT EXISTS`) from a NocoBase declarative collection definition.
 * Used as fallback when `col.sync` / `col.model.sync` is unavailable during hot-upgrade.
 */
export function buildCreateTableIfNotExistsStatements(def: CollectionOptions): string[] {
  const tableName = quoteIdent(def.name);
  const colDefs: string[] = ['"id" BIGSERIAL PRIMARY KEY'];
  const seen = new Set<string>(['id']);

  for (const field of def.fields ?? []) {
    if (!field?.name || seen.has(field.name)) continue;
    seen.add(field.name);
    const pgType = mapFieldTypeToPgSql(field);
    const parts: string[] = [quoteIdent(field.name), pgType];
    if (field.allowNull === false) parts.push('NOT NULL');
    const defaultSql = formatDefaultSql(field.defaultValue, pgType);
    if (defaultSql !== null) parts.push(`DEFAULT ${defaultSql}`);
    if (field.unique) parts.push('UNIQUE');
    colDefs.push(parts.join(' '));
  }

  if (def.createdAt !== false && !seen.has('createdAt')) {
    colDefs.push('"createdAt" TIMESTAMPTZ DEFAULT NOW()');
  }
  if (def.updatedAt !== false && !seen.has('updatedAt')) {
    colDefs.push('"updatedAt" TIMESTAMPTZ DEFAULT NOW()');
  }
  if (def.createdBy && !seen.has('createdById')) {
    colDefs.push('"createdById" BIGINT');
  }
  if (def.updatedBy && !seen.has('updatedById')) {
    colDefs.push('"updatedById" BIGINT');
  }

  const statements: string[] = [
    `CREATE TABLE IF NOT EXISTS ${tableName} (\n  ${colDefs.join(',\n  ')}\n)`,
  ];

  // Single-column field indexes
  for (const field of def.fields ?? []) {
    if (field.index && !field.unique && field.name) {
      const idxName = quoteIdent(`idx_${def.name}_${field.name}`.slice(0, 60));
      statements.push(
        `CREATE INDEX IF NOT EXISTS ${idxName} ON ${tableName} (${quoteIdent(field.name)})`,
      );
    }
  }

  // Composite / declared indexes
  for (const idx of def.indexes ?? []) {
    if (!Array.isArray(idx.fields) || idx.fields.length === 0) continue;
    const rawName = idx.name || `idx_${def.name}_${idx.fields.join('_')}`;
    const idxName = quoteIdent(rawName.slice(0, 60));
    const colsSql = idx.fields.map((f) => quoteIdent(f)).join(', ');
    const uniqueKw = idx.unique ? 'UNIQUE ' : '';
    statements.push(`CREATE ${uniqueKw}INDEX IF NOT EXISTS ${idxName} ON ${tableName} (${colsSql})`);
  }

  return statements;
}

function extractRegclassResult(raw: unknown): boolean {
  const rows = Array.isArray(raw) ? (Array.isArray(raw[0]) ? raw[0] : raw) : [];
  const first = rows[0] as Record<string, unknown> | undefined;
  if (!first || typeof first !== 'object') return false;
  const val = first.rel ?? Object.values(first)[0];
  return Boolean(val);
}

/**
 * P0-3 Hot-Upgrade Bootstrap Guard:
 * Checks each registered plugin collection against live PostgreSQL via `to_regclass($1)`.
 * - Existing production tables are NEVER altered destructively or touched by `sync({ alter: true })`.
 * - Missing tables (e.g., 11 newly added tables when hot-upgrading from v2.2.64 -> v2.2.65)
 *   are created non-destructively via `col.sync({ force: false, alter: false })`,
 *   falling back to `col.model.sync({ force: false, alter: false })` or declarative
 *   `CREATE TABLE IF NOT EXISTS` DDL.
 * 100% idempotent across repeated container restarts, `afterEnable`, `upgrade`, and `afterStart`.
 */
export async function ensureMissingNativeTablesExist(
  db: Database,
  collections: readonly CollectionOptions[],
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ checked: number; created: string[] }> {
  if (!isPostgresDb(db)) {
    return { checked: 0, created: [] };
  }
  if (!db.sequelize || typeof db.sequelize.query !== 'function') {
    return { checked: 0, created: [] };
  }

  for (const dropSql of LEGACY_TRUNCATED_INDEX_CLEANUP_SQL) {
    try {
      await db.sequelize.query(dropSql);
    } catch (err) {
      logger?.warn?.(
        `[@soundworkbench/plugin-rd] Skipped legacy truncated index cleanup (${dropSql}): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  const created: string[] = [];
  const wave4TableSet = new Set<string>([
    'rd_doc_templates',
    'rd_doc_number_sequences',
    'rd_rma_feedbacks',
    'rd_pilot_batches',
    'rd_intel_signals',
    'rd_sap_writeback_staging',
    'rd_cad_pilot_agents',
    'rd_business_cases',
    'rd_roadmap_dependencies',
    'rd_post_launch_reviews',
    'rd_plm_2d_markups',
    'rd_plm_diff_sessions',
    'rd_ai_prereview_runs',
    'rd_plm_ecn_dispositions',
    'rd_plm_mass_replace_jobs',
    'rd_plm_part_target_costs',
    'rd_plm_bom_cost_targets',
    'rd_plm_cost_source_approvals',
    'rd_plm_param_templates',
    'rd_plm_part_params',
    'rd_dept_capacity_budgets',
    'rd_project_schedule_baselines',
    'rd_plm_dfmea_items',
    'rd_plm_lab_test_metrics',
    'rd_tech_trl_assessments',
    'rd_bom_reuse_snapshots',
    'rd_products',
    'rd_product_versions',
    'rd_product_project_links',
    'rd_product_lead_attributions',
    'rd_commercial_simulations',
    'rd_metric_gap_actions',
    'rd_data_gap_registry',
  ]);

  const syncMissingDef = async (def: CollectionOptions): Promise<void> => {
    const res = await db.sequelize.query('SELECT to_regclass($1) AS rel', {
      bind: [def.name],
    });
    if (extractRegclassResult(res)) {
      return;
    }

    const col = db.getCollection(def.name) as
      | ({
          sync?: (options?: Record<string, unknown>) => Promise<unknown>;
          model?: { sync?: (options?: Record<string, unknown>) => Promise<unknown> };
        } & Record<string, unknown>)
      | undefined;

    if (col && typeof col.sync === 'function') {
      await col.sync({ force: false, alter: false });
    } else if (col?.model && typeof col.model.sync === 'function') {
      await col.model.sync({ force: false, alter: false });
    } else {
      const statements = buildCreateTableIfNotExistsStatements(def);
      for (const sql of statements) {
        await db.sequelize.query(sql);
      }
    }

    created.push(def.name);
    logger?.info?.(
      `[@soundworkbench/plugin-rd] Hot-upgrade created missing native table: ${def.name}`,
    );
  };

  // Phase 1: Ensure core + Wave 1-3 tables exist first (e.g. rd_projects before Wave 4 FKs)
  for (const def of collections) {
    if (!wave4TableSet.has(def.name)) {
      await syncMissingDef(def);
    }
  }

  // Phase 1b: Wave 2A IPD-8 new tables + additive nullable columns on tasks/issues/timesheets
  await ensureIpdOpsWave2aSchema(db, logger);

  // Phase 2: Wave 3C + Wave 4 + Wave 4B idempotent PostgreSQL DDL + constraints + triggers + IEC 61360 seeds
  await applyWave4AdditiveSchemaBootstrap(db, logger);

  // Phase 3: Fallback check for any remaining Wave 4 definitions
  for (const def of collections) {
    if (wave4TableSet.has(def.name)) {
      await syncMissingDef(def);
    }
  }

  return { checked: collections.length, created };
}

/**
 * Wave 2 Idempotent PostgreSQL Schema Bootstrap:
 * - Drops any legacy 63-byte truncated index residue (`rd_node_deliverables_..._artifact_kin`)
 * - Applies Part Master Enrichment additive DDL (`ALTER TABLE IF EXISTS rd_plm_parts ADD COLUMN IF NOT EXISTS`
 *   for 17 new columns + `CREATE TABLE IF NOT EXISTS rd_plm_part_audit_logs` + indexes)
 * - Applies NPI Draft EBOM & CBB Tagging additive DDL (`rd_plm_draft_boms`, `rd_plm_draft_bom_rows`,
 *   `rd_plm_cbb_tag_audits` + `ALTER TABLE IF EXISTS "rd_plm_bom_rows" ADD COLUMN IF NOT EXISTS "ref_des" TEXT`)
 *
 * 100% non-destructive & idempotent across existing parts and BOM rows.
 */
export async function applyWave2AdditiveSchemaBootstrap(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ partMasterStatements: number; draftEbomStatements: number }> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return { partMasterStatements: 0, draftEbomStatements: 0 };
  }
  for (const dropSql of LEGACY_TRUNCATED_INDEX_CLEANUP_SQL) {
    try {
      await db.sequelize.query(dropSql);
    } catch (err) {
      logger?.warn?.(
        `[@soundworkbench/plugin-rd] Skipped legacy truncated index cleanup (${dropSql}): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  const partMasterStatements = await applyPartMasterAdditiveSchemaMigration(db, logger);
  const draftRes = await ensureDraftEbomSchema(db, logger);
  await ensureIpdOpsWave2aSchema(db, logger);
  return {
    partMasterStatements,
    draftEbomStatements: draftRes.executed,
  };
}

export async function applyIpdOpsWave2aSchemaBootstrap(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ executed: number; statements: string[] }> {
  return ensureIpdOpsWave2aSchema(db, logger);
}

/**
 * Wave 3 Idempotent PostgreSQL Schema Bootstrap:
 * Ensures all 13 new native tables and their <=60B indexes across the 6 Wave 3 modules:
 * - Lane A (`workbox`): `rd_approval_delegations`, `rd_workbox_audit_logs`
 * - Lane B (`power-ux`): `rd_saved_views`
 * - Lane C (`collab-ops`): `rd_comments`, `rd_escalation_logs`
 * - Lane D (`defect-feishu`): `rd_feishu_approval_cards`, `rd_defect_bridge_links`
 * - Lane E (`bom-substitute`): `rd_plm_bom_substitutes`, `rd_plm_ex_guard_locks`, `rd_plm_substitute_audits`
 * - Lane F (`firmware-bom`): `rd_plm_firmware_releases`, `rd_plm_hw_fw_compat`, `rd_plm_firmware_audits`
 *
 * 100% non-destructive & idempotent across repeated container restarts.
 */
export async function applyWave3AdditiveSchemaBootstrap(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{
  workboxStatements: number;
  powerUxStatements: number;
  collabOpsStatements: number;
  defectFeishuStatements: number;
  bomSubstituteStatements: number;
  firmwareBomStatements: number;
}> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return {
      workboxStatements: 0,
      powerUxStatements: 0,
      collabOpsStatements: 0,
      defectFeishuStatements: 0,
      bomSubstituteStatements: 0,
      firmwareBomStatements: 0,
    };
  }
  const workboxRes = await ensureWorkboxTables(db, logger);
  const powerUxRes = await ensurePowerUxTables(db, logger);
  const collabOpsRes = await ensureCollabOpsTables(db, logger);
  const defectFeishuRes = await ensureDefectFeishuTables(db, logger);
  const bomSubstituteRes = await ensureBomSubstituteTables(db, logger);
  const firmwareBomRes = await ensureFirmwareBomTables(db, logger);
  return {
    workboxStatements: workboxRes.executed,
    powerUxStatements: powerUxRes.executed,
    collabOpsStatements: collabOpsRes.executed,
    defectFeishuStatements: defectFeishuRes.executed,
    bomSubstituteStatements: bomSubstituteRes.executed,
    firmwareBomStatements: firmwareBomRes.executed,
  };
}

/**
 * Wave 3C + Wave 4 + Wave 4B Idempotent PostgreSQL Schema Bootstrap:
 * Ensures all 26 new native tables, <=60B indexes/constraints, immutability triggers,
 * and 20-category IEC 61360 parametric templates seed across all 12 modules.
 * 100% non-destructive & idempotent across repeated container restarts.
 */
export async function applyWave4AdditiveSchemaBootstrap(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{
  docRmaPilotStatements: number;
  intelIntakeStatements: number;
  wave4ReadinessStatements: number;
  commercialLoopStatements: number;
  drawingDiffStatements: number;
  aiPrereviewStatements: number;
  ecnImpactStatements: number;
  bomRollupStatements: number;
  parametricLibStatements: number;
  capacityBaselineStatements: number;
  dfmeaLabStatements: number;
  cbbTrlScoreStatements: number;
  parametricTemplatesSeeded: boolean;
}> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return {
      docRmaPilotStatements: 0,
      intelIntakeStatements: 0,
      wave4ReadinessStatements: 0,
      commercialLoopStatements: 0,
      drawingDiffStatements: 0,
      aiPrereviewStatements: 0,
      ecnImpactStatements: 0,
      bomRollupStatements: 0,
      parametricLibStatements: 0,
      capacityBaselineStatements: 0,
      dfmeaLabStatements: 0,
      cbbTrlScoreStatements: 0,
      parametricTemplatesSeeded: false,
    };
  }

  const docRmaPilotRes = await ensureDocRmaPilotTables(db, logger);
  const intelIntakeRes = await ensureIntelIntakeTables(db, logger);
  const wave4ReadinessRes = await ensureWave4ReadinessTables(db, logger);
  const commercialLoopRes = await ensureCommercialLoopTables(db, logger);
  const drawingDiffRes = await ensureDrawingDiffTables(db, logger);
  const aiPrereviewRes = await ensureAiPrereviewTables(db, logger);
  const ecnImpactRes = await ensureEcnImpactTables(db, logger);
  const bomRollupRes = await ensureBomRollupTables(db, logger);
  const parametricLibRes = await ensureParametricLibTables(db, logger);
  await ensurePartMedia(db);
  await ensurePartCatalog(db);
  await ensurePlmOptimization(db);

  let parametricTemplatesSeeded = false;
  if (db.getCollection('rd_plm_param_templates')?.model?.findAll) {
    try {
      await ensureTemplatesSeededIfEmpty(db);
      parametricTemplatesSeeded = true;
    } catch (err) {
      logger?.warn?.(
        `[@soundworkbench/plugin-rd] Skipped IEC 61360 parametric templates seed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  const capacityBaselineRes = await ensureCapacityBaselineTables(db, logger);
  const dfmeaLabRes = await ensureDfmeaLabTables(db, logger);
  const cbbTrlScoreRes = await ensureCbbTrlScoreTables(db, logger);
  await ensureProductWorkbenchTables(db, logger);
  await ensureTechTreeTables(db, logger);

  return {
    docRmaPilotStatements: docRmaPilotRes.executed,
    intelIntakeStatements: intelIntakeRes.executed,
    wave4ReadinessStatements: wave4ReadinessRes.executed,
    commercialLoopStatements: commercialLoopRes.executed,
    drawingDiffStatements: drawingDiffRes.executed,
    aiPrereviewStatements: aiPrereviewRes.executed,
    ecnImpactStatements: ecnImpactRes.executed,
    bomRollupStatements: bomRollupRes.executed,
    parametricLibStatements: parametricLibRes.executed,
    capacityBaselineStatements: capacityBaselineRes.executed,
    dfmeaLabStatements: dfmeaLabRes.executed,
    cbbTrlScoreStatements: cbbTrlScoreRes.executed,
    parametricTemplatesSeeded,
  };
}

export const RD_PMO_ROLE_SEED = {
  name: 'rd_pmo',
  title: 'PMO 治理',
  description: '研发工作台 PMO 治理与阶段评审审批角色',
  default: false,
  hidden: false,
  allowConfigure: false,
  allowNewMenu: false,
} as const;

function isDuplicateRoleError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as Record<string, any>;
  if (e.name === 'SequelizeUniqueConstraintError') return true;
  if (e.original?.code === '23505' || e.parent?.code === '23505' || e.code === '23505') return true;
  return typeof e.message === 'string' && /unique constraint|duplicate key/i.test(e.message);
}

/**
 * Idempotently ensures the `rd_pmo` role record exists in NocoBase's `roles` table.
 * If `rd_pmo` already exists, performs ZERO modifications.
 */
export async function ensureRdPmoRoleExists(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ ensured: boolean; created: boolean }> {
  const rolesCol = db?.getCollection?.('roles');
  if (rolesCol?.model && typeof rolesCol.model.findOne === 'function') {
    const findRole = () => rolesCol.model.findOne({ where: { name: RD_PMO_ROLE_SEED.name } });
    const existing = await findRole();
    if (existing) {
      return { ensured: true, created: false };
    }
    if (typeof rolesCol.model.create === 'function') {
      try {
        await rolesCol.model.create({ ...RD_PMO_ROLE_SEED });
        logger?.info?.('[@soundworkbench/plugin-rd] Idempotently created missing role: rd_pmo');
        return { ensured: true, created: true };
      } catch (err) {
        if (isDuplicateRoleError(err) && await findRole()) {
          return { ensured: true, created: false };
        }
        throw err;
      }
    }
  }

  if (typeof db?.getRepository === 'function') {
    try {
      const repo = db.getRepository('roles');
      if (repo && typeof repo.findOne === 'function') {
        const findRole = () => repo.findOne({ filter: { name: RD_PMO_ROLE_SEED.name } });
        const existing = await findRole();
        if (existing) {
          return { ensured: true, created: false };
        }
        if (typeof repo.create === 'function') {
          try {
            await repo.create({ values: { ...RD_PMO_ROLE_SEED } });
            logger?.info?.('[@soundworkbench/plugin-rd] Idempotently created missing role: rd_pmo');
            return { ensured: true, created: true };
          } catch (err) {
            if (isDuplicateRoleError(err) && await findRole()) {
              return { ensured: true, created: false };
            }
            throw err;
          }
        }
      }
    } catch (err) {
      logger?.warn?.(
        `[@soundworkbench/plugin-rd] Skipped rd_pmo role repo bootstrap: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  if (isPostgresDb(db) && db.sequelize && typeof db.sequelize.query === 'function') {
    const regRes = await db.sequelize.query('SELECT to_regclass($1) AS rel', { bind: ['roles'] });
    if (!extractRegclassResult(regRes)) {
      return { ensured: false, created: false };
    }
    await db.sequelize.query(
      `INSERT INTO "roles" ("name", "title", "description", "default", "hidden", "allowConfigure", "allowNewMenu", "createdAt", "updatedAt")
       VALUES ('rd_pmo', 'PMO 治理', '研发工作台 PMO 治理与阶段评审审批角色', FALSE, FALSE, FALSE, FALSE, NOW(), NOW())
       ON CONFLICT ("name") DO NOTHING`,
    );
    return { ensured: true, created: false };
  }

  return { ensured: false, created: false };
}
