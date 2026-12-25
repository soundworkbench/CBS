import { FEISHU_APPROVAL_STATUS_LABELS } from '../../shared/defect-feishu/types';
import { SoundWorkbench_SAP_MATERIAL_TYPE_LABELS } from '../../shared/wave4-readiness/types';
import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  dictionaries, headings, isLedger, isPolicy, locked, modules, reconcileLayout, type Config, type Dictionary, type Module,
} from '../../shared/adminConfig';
import { AccessControlError } from '../access-control/errors';
import { scanZeroPiiStrict } from '../pii-guard';
import { CONFIG, HISTORY } from './collections';
import { parsePolicy } from './policies';
import { defaults, readConfig } from './runtime';

const references = {
  product_line: ['rd_projects', 'line_name'], test_type: ['rd_test_plans', 'test_type'],
  project_category: ['rd_projects', 'project_category'], task_type: ['rd_ipd_tasks', 'task_type'],
  issue_source: ['rd_ipd_issues', 'source_type'], risk_type: ['rd_ipd_risks', 'risk_type'],
  change_scope: ['rd_plm_ecrs', 'change_scope'],
} as const;

function invalid(message: string): never {
  throw new AccessControlError('INVALID_CONFIGURATION', 422, message);
}
const request = z.object({
  module: z.string().refine(key => Object.hasOwn(modules, key)),
  version: z.number().int().nonnegative().safe(),
});
const command = z.discriminatedUnion('action', [
  request.extend({ action: z.literal('save'), value: z.unknown() }).strict(),
  request.extend({ action: z.literal('reset') }).strict(),
  request.extend({ action: z.literal('rollback'), target: z.number().int().positive() }).strict(),
]);
const layout = z.object({
  filters: z.boolean(),
  columns: z.array(z.object({
    key: z.string(), visible: z.boolean(), width: z.enum(['compact', 'standard', 'wide']),
  }).strict()).max(40),
}).strict();
const dictionary = z.array(z.object({
  option_code: z.string().min(1).max(32),
  label: z.string().trim().min(1).max(32).regex(/^[\p{Script=Han}\w /（）()·-]+$/u).regex(/\p{Script=Han}/u),
  tone: z.enum(['quiet', 'info', 'ok', 'warn']), enabled: z.boolean(),
}).strict()).min(1).max(100);

export function validate(key: Module, value: unknown, previous: Config, restoring = false): Config {
  if (isLedger(key)) {
    const parsed = layout.safeParse(value);
    if (!parsed.success) invalid('台账格式不正确');
    const columns = parsed.data.columns;
    const keys = new Set(columns.map(c => c.key));
    if (keys.size !== columns.length || keys.size !== Object.keys(headings[key]).length ||
        columns.some(c => !Object.hasOwn(headings[key], c.key) || (!c.visible && locked[key].includes(c.key)))) {
      invalid('必须保留全部列，识别与状态列不可隐藏');
    }
    return parsed.data;
  }
  if (key === 'ipd_ai_prereview_policy' && value && typeof value === 'object' &&
      !Array.isArray(value) && 'autoCompleteNonGateNodeOnDeliverablePass' in previous) {
    // Older clients omit the switch. A snapshot from before the switch used the default.
    value = { autoCompleteNonGateNodeOnDeliverablePass: restoring || previous.autoCompleteNonGateNodeOnDeliverablePass, ...value };
  }
  if (isPolicy(key)) return parsePolicy(key, value) ?? invalid('策略字段、阈值或角色配置无效');
  if (!Object.hasOwn(dictionaries, key) || !Array.isArray(previous)) invalid('仅可修改业务字典');
  const parsed = dictionary.safeParse(value);
  if (!parsed.success || scanZeroPiiStrict(value).length) invalid('请检查字典编码、中文名称和色标');
  const options = parsed.data;
  const oldOptions = previous.filter(o => 'option_code' in o);
  const existing = new Set(oldOptions.map(o => o.option_code));
  const codes = new Set<string>();
  for (const { option_code: code } of options) {
    if (codes.has(code) || (!existing.has(code) && (!/^[a-z][a-z0-9_]{0,31}$/.test(code) ||
        Object.hasOwn(Object.prototype, code) || code === 'rd_issue'))) invalid('编码不可重复，请使用小写字母开头的稳定编码');
    codes.add(code);
  }
  for (const old of oldOptions) {
    if (codes.has(old.option_code)) continue;
    if (!restoring) invalid('不能删除或更改已有编码，请停用选项');
    options.push({ ...old, enabled: false });
  }
  if (!options.some(o => o.enabled && !(key === 'issue_source' && o.option_code === 'risk'))) invalid('请保留至少一个可用选项');
  return options;
}

function table(db: Database, name: string) {
  const collection = db.getCollection(name);
  if (!collection?.model) throw new AccessControlError('CONFIG_UNAVAILABLE', 503, '配置表尚未就绪');
  return collection.model;
}

export async function adminData(db: Database, scope?: readonly Module[]) {
  const settings = defaults();
  const keys = scope ?? Object.keys(modules) as Module[];
  const versions = Object.fromEntries(keys.map(k => [k, 0]));
  for (const row of await table(db, CONFIG).findAll({ raw: true })) {
    if (!keys.includes(row.module)) continue;
    Object.assign(settings, { [row.module]: readConfig(settings, row.module, row.payload) });
    versions[row.module] = row.version;
  }
  const history = (await table(db, HISTORY).findAll({
    attributes: ['module', 'version', 'operation', 'time', 'actor'], raw: true, order: [['id', 'DESC']],
    where: { module: keys },
  })).filter(row => keys.includes(row.module));
  const counts: Partial<Record<Dictionary, Record<string, number>>> = {};
  if (scope) {
    return { settings: Object.fromEntries(keys.map(key => [key, settings[key]])), versions, history,
      counts, protectedOptions: {} };
  }
  for (const key of Object.keys(references) as Dictionary[]) {
    const [name, field] = references[key];
    const [rows] = await db.sequelize.query(
      `SELECT "${field}" AS code, COUNT(*) AS total FROM "${name}" WHERE "${field}" IS NOT NULL GROUP BY "${field}"`);
    counts[key] = Object.fromEntries(rows.map((r: { code: string; total: string }) => [r.code, Number(r.total)]));
  }
  const protectedOptions = {
    sync_status: { synced: '已同步', local: '仅保存在本地', queued: '等待回写', awaiting_echo: '已回写，等待同步确认', failed: '回写失败' },
    approval_status: FEISHU_APPROVAL_STATUS_LABELS,
    sap_category: SoundWorkbench_SAP_MATERIAL_TYPE_LABELS,
  };
  return { settings, versions, history, counts, protectedOptions };
}

export async function changeConfig(db: Database, body: unknown, actor: string) {
  const parsed = command.safeParse(body);
  if (!parsed.success) invalid('配置操作或模块无效');
  const input = parsed.data;
  const key = input.module as Module;
  const config = table(db, CONFIG);
  const snapshots = table(db, HISTORY);
  const conflict = () => new AccessControlError('VERSION_CONFLICT', 409, '配置已更新，请刷新后重试');
  return db.sequelize.transaction(async transaction => {
    const where = { module: key };
    const current = await config.findOne({ where, raw: true, transaction, lock: true });
    if ((current?.version ?? 0) !== input.version) throw conflict();
    const factory = defaults();
    const previous = readConfig(factory, key, current?.payload);
    let value: unknown;
    if (input.action === 'rollback') {
      const snapshot = await snapshots.findOne({ where: { ...where, version: input.target }, raw: true, transaction });
      if (!snapshot) invalid('找不到对应模块快照');
      value = isLedger(key) ? reconcileLayout(key, snapshot.previous) : snapshot.previous;
    } else value = input.action === 'reset' ? factory[key] : input.value;
    const payload = validate(key, value, previous, input.action !== 'save');
    const version = input.version + 1;
    const next = { module: key, version, payload };
    if (!current) await config.create(next, { transaction });
    else {
      const [affected] = await config.update(next, { where: { ...where, version: input.version }, transaction });
      if (affected !== 1) throw conflict();
    }
    const operation = input.action === 'rollback' ? '回退至 v' + (input.target - 1) : input.action === 'save' ? '保存' : '恢复出厂默认';
    await snapshots.create({ ...next, previous, actor, time: new Date().toISOString(), operation }, { transaction });
    return { version };
  });
}
