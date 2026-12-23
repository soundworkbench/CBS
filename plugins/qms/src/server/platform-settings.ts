import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { rbacPolicies, type RbacPolicies } from '../../../workbench-shell/src/shared/platform-config';
import { platformConfigRegistry } from '../../../workbench-shell/src/shared/server-registry';
import { defaultRolesForAction } from '../shared/roles';
import {
  DEFAULT_INSPECTION_RULES, DEFAULT_QMS_LINES, DEFAULT_RMA_SLA, DEFAULT_SCAR_VERIFICATION, DEFAULT_SCORECARD_RULES,
  type QmsInspectionRules, type QmsLine, type QmsRmaSla, type QmsRuntimeSettings, type QmsScarVerification,
  type QmsScorecardRules,
} from '../shared/runtimeSettings';
import { QmsAccessError } from './access-control/errors';
import { execSql } from './db';

const whole = (max: number) => z.number().int().min(1).max(max);
const weight = z.number().min(0).max(1);
const score = z.number().min(0).max(100);

const rmaSla = z.object({
  exSafetyHours: whole(2160), batchFailureHours: whole(2160), singleUnitHours: whole(2160), generalHours: whole(2160),
}).strict().refine(v => v.exSafetyHours <= v.batchFailureHours && v.batchFailureHours <= v.singleUnitHours &&
  v.singleUnitHours <= v.generalHours);

const scarVerification = z.object({ targetPassLots: whole(20) }).strict();

const supplierScorecard = z.object({
  lotPassWeight: weight, dppmWeight: weight, scarTimelyWeight: weight,
  dppmScale: z.number().positive().max(1_000_000), minSampleLots: whole(10_000),
  gradeAMin: score, gradeBMin: score, gradeCMin: score,
}).strict().refine(v => Math.abs(v.lotPassWeight + v.dppmWeight + v.scarTimelyWeight - 1) <= 1e-6 &&
  v.gradeAMin > v.gradeBMin && v.gradeBMin > v.gradeCMin);

const inspectionRules = z.object({
  tightenWindowLots: whole(1000), tightenFailThreshold: whole(1000), reduceConsecutivePassLots: whole(1000),
  minConfidenceLots: whole(1000), docReviewAlertDays: whole(3650), defaultDocReviewCycleDays: whole(36500),
}).strict().refine(v => v.tightenFailThreshold <= v.tightenWindowLots);

// The host always sets sequelize, although its declared type is optional.
const registryFor = (db: Database) => platformConfigRegistry({ sequelize: db.sequelize! });

const accepts =(schema: z.ZodTypeAny) => (value: unknown) => schema.safeParse(value).success;

/** Register all QMS settings with the shared platform configuration. Returns a function that removes them again. */
export function registerQmsPlatformSettings(db: Database): () => void {
  const registry = registryFor(db);
  const registered: (() => void)[] = [];
  const unregister = () => { for (const remove of registered.splice(0)) remove(); };
  function add(module: string, title: string, defaultValue: unknown, schema: z.ZodTypeAny) {
    registered.push(registry.register({
      namespace: 'qms', module, title, defaultValue, validate: accepts(schema),
      editableRoles: ['root', 'admin', 'qms_admin'],
      readRoles: defaultRolesForAction('workbench.access', 'inspection.read'),
    }));
  }
  try {
    add('rma_sla', '客诉 RMA 响应时限', DEFAULT_RMA_SLA, rmaSla);
    add('scar_verification', 'SCAR 连续合格批数', DEFAULT_SCAR_VERIFICATION, scarVerification);
    add('supplier_scorecard', '供应商 A-D 评分规则', DEFAULT_SCORECARD_RULES, supplierScorecard);
    add('inspection_rules', '检验动态抽样与复审预警', DEFAULT_INSPECTION_RULES, inspectionRules);
  } catch (error) {
    unregister();
    throw error;
  }
  return unregister;
}

export interface VersionedConfig<T> {
  value: T;
  configVersion: number;
}

/**
 * Never throws: a missing table, a missing row or an invalid payload yields the fallback with version 0.
 * Call this before opening a transaction. A failed query inside one would abort it in PostgreSQL.
 */
export async function readPlatformConfigWithVersion<T>(
  db: Database, namespace: string, module: string, fallback: T, validate: (value: unknown) => boolean,
): Promise<VersionedConfig<T>> {
  try {
    const [row] = await execSql(db,
      'SELECT payload, version FROM wb_platform_configs WHERE namespace=$1 AND module=$2', [namespace, module]);
    const configVersion = Number(row?.version);
    if (row && Number.isSafeInteger(configVersion) && configVersion > 0 && validate(row.payload)) {
      return { value: row.payload as T, configVersion };
    }
  } catch {
    // The shell may not be installed or migrated yet. Business actions continue with the defaults.
  }
  return { value: fallback, configVersion: 0 };
}

function isMissingTable(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { code, message, parent } = error as { code?: unknown; message?: unknown; parent?: unknown };
  return code === '42P01' || /no such table/i.test(String(message)) || isMissingTable(parent);
}

/**
 * The stored platform/rbac_policies, or null without a table, a row or a valid payload.
 * Any other failed query rejects, because the defaults could restore a permission that was revoked.
 */
export async function readRbacPolicies(db: Database): Promise<RbacPolicies | null> {
  if (typeof db?.sequelize?.query !== 'function') return null;
  try {
    const [row] = await execSql(db,
      'SELECT payload FROM wb_platform_configs WHERE namespace=$1 AND module=$2', ['platform', 'rbac_policies']);
    return rbacPolicies.safeParse(row?.payload).data ?? null;
  } catch (error) {
    if (isMissingTable(error)) return null;
    throw new QmsAccessError('POLICY_UNAVAILABLE', 503, '权限策略暂时不可用，请稍后重试');
  }
}

export const readRmaSla =(db: Database) =>
  readPlatformConfigWithVersion<QmsRmaSla>(db, 'qms', 'rma_sla', DEFAULT_RMA_SLA, accepts(rmaSla));
export const readScarVerification = (db: Database) =>
  readPlatformConfigWithVersion<QmsScarVerification>(db, 'qms', 'scar_verification', DEFAULT_SCAR_VERIFICATION,
    accepts(scarVerification));
export const readScorecardRules = (db: Database) =>
  readPlatformConfigWithVersion<QmsScorecardRules>(db, 'qms', 'supplier_scorecard', DEFAULT_SCORECARD_RULES,
    accepts(supplierScorecard));
export const readInspectionRules = (db: Database) =>
  readPlatformConfigWithVersion<QmsInspectionRules>(db, 'qms', 'inspection_rules', DEFAULT_INSPECTION_RULES,
    accepts(inspectionRules));

type CatalogItem = QmsLine & { enabled: boolean; order: number };

/** Enabled product lines of the platform catalog, or the built-in lines while none are configured. */
export async function readQmsLineCatalog(db: Database): Promise<{ lines: QmsLine[]; configVersion: number }> {
  const { value, configVersion } = await readPlatformConfigWithVersion<{ items: CatalogItem[] }>(
    db, 'platform', 'product_lines', { items: [] },
    payload => registryFor(db).get('platform', 'product_lines')?.validate(payload) === true);
  const lines = value.items.filter(item => item.enabled).sort((a, b) => a.order - b.order)
    .map(({ code, label }) => ({ code, label }));
  return lines.length ? { lines, configVersion } : { lines: DEFAULT_QMS_LINES, configVersion: 0 };
}

export async function readQmsRuntimeSettings(db: Database): Promise<QmsRuntimeSettings> {
  const [catalog, sla, scar, rules] = await Promise.all([
    readQmsLineCatalog(db), readRmaSla(db), readScarVerification(db), readInspectionRules(db),
  ]);
  return {
    productLines: catalog.lines, rmaSla: sla.value, scarVerification: scar.value, inspectionRules: rules.value,
    versions: {
      productLines: catalog.configVersion, rmaSla: sla.configVersion,
      scarVerification: scar.configVersion, inspectionRules: rules.configVersion,
    },
  };
}
