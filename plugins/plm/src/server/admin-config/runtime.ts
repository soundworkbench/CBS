import { z } from 'zod';
import type { Database } from '@nocobase/database';
import { IPD_TASK_TYPES, IPD_TASK_TYPE_LABELS, IPD_ISSUE_SOURCE_TYPES, IPD_ISSUE_SOURCE_LABELS } from '../../shared/ipd-ops/types';
import { RD_PROJECT_CATEGORY_OPTIONS, RD_PRODUCT_LINE_OPTIONS } from '../../shared/ipd/types';
import { factoryLayout, isLedger, isPolicy, reconcileLayout, type Module, type Settings, type Dictionary, type Option } from '../../shared/adminConfig';
import { IpdOpsServiceError } from '../ipd-ops/errors';
import { TEST_CASE_TYPES } from '../test-mgmt/types';
import { defaultPolicies, readPolicy } from './policies';
import { CONFIG } from './collections';

export const optionCode = z.string().regex(/^[a-z][a-z0-9_]{0,31}$/);

function options<T extends string>(codes: readonly T[], labels?: Record<T, string>): Option[] {
  return codes.map(option_code => ({ option_code, label: labels?.[option_code] ?? option_code, enabled: true, tone: 'info' }));
}
export function defaults(): Settings {
  return {
    ...defaultPolicies(),
    product_line: options(RD_PRODUCT_LINE_OPTIONS),
    test_type: options(TEST_CASE_TYPES, {
      functional: '功能测试', regression: '软件回归', firmware_regression: '固件回归', hardware: '硬件测试',
      emc: 'EMC 认证', exproof: '防爆与安规', reliability: '环境可靠性',
    }),
    projects: factoryLayout('projects'), tasks: factoryLayout('tasks'),
    issues: factoryLayout('issues'), reviews: factoryLayout('reviews'),
    project_category: options(RD_PROJECT_CATEGORY_OPTIONS),
    task_type: options(IPD_TASK_TYPES, IPD_TASK_TYPE_LABELS),
    issue_source: options(IPD_ISSUE_SOURCE_TYPES, { ...IPD_ISSUE_SOURCE_LABELS, hardware_dvt: '研发问题' }),
    risk_type: options(['technical', 'schedule', 'resource'], { technical: '技术', schedule: '进度', resource: '资源' }),
    change_scope: options(['part', 'assembly', 'product'], { part: '物料', assembly: '组件', product: '整机' }),
  };
}

export function readConfig(settings: Settings, key: Module, payload: unknown) {
  if (isLedger(key)) return reconcileLayout(key, payload);
  if (isPolicy(key)) return readPolicy(key, payload, settings);
  return Array.isArray(payload) ? payload as Option[] : settings[key];
}

// Resolve before entering a business transaction. A missing optional table must never
// abort the transaction or wait for a second connection on a single-connection host.
export async function runtimeSettings(db: Database, transaction?: unknown): Promise<Settings> {
  const result = defaults();
  try {
    const collection = db.getCollection?.(CONFIG);
    if (!collection?.model?.findAll) return result;
    if (transaction && db.sequelize?.getDialect?.() === 'postgres' && db.sequelize.query) {
      const [check] = await db.sequelize.query(
        "SELECT count(*) = 2 AS ready FROM pg_attribute WHERE attrelid = to_regclass('rd_admin_configs') AND attname IN ('module','payload') AND NOT attisdropped", { transaction });
      if (!check[0]?.ready) return result;
    }
    const rows = await collection.model.findAll({ attributes: ['module', 'payload'], raw: true, transaction });
    for (const { module, payload } of rows) {
      if (Object.hasOwn(result, module) && payload) {
        Object.assign(result, { [module]: readConfig(result, module, payload) });
      }
    }
  } catch (error) {
    const e = error as { original?: { code?: string }; parent?: { code?: string }; code?: string; message?: string };
    if (!['42P01', '42703'].includes(e.original?.code ?? e.parent?.code ?? e.code ?? '') &&
        !/does not exist|no such (table|column)|not registered|unknown (table|collection)/i.test(e.message ?? '')) throw error;
  }
  return result;
}

export async function optionGuard(db: Database, key: Dictionary, code?: string, transaction?: unknown) {
  const valid = !code || (await runtimeSettings(db, transaction))[key].some(o => o.option_code === code && o.enabled);
  return (previous?: string) => {
    if (!valid && previous !== code) throw new IpdOpsServiceError('INVALID_OPTION', 422, '选项已停用或不存在，请重新选择');
  };
}
