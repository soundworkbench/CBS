import { z } from 'zod';
import {
  DFMEA_CONTROLLED_OWNER_ROLES,
  DFMEA_SOD_MAX,
  DFMEA_SOD_MIN,
  DFMEA_STATUSES,
  DFMEA_SUBSYSTEMS,
  LAB_OVERALL_RESULTS,
  LAB_TEST_DOMAINS,
  type LabMetricItem,
  type LabOverallResult,
} from './types';

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;
const CN_PHONE_RE = /(?<!\d)1[3-9]\d{9}(?!\d)/;
const FEISHU_PERSONAL_ID_RE = /\b(?:ou|on)_[a-zA-Z0-9]{10,}\b/;

const PLACEHOLDER_MEASURED_VALUES = new Set([
  '-',
  '—',
  '--',
  'n/a',
  'na',
  'tbd',
  '待录',
  '待测',
  '待填',
  '未测',
]);

export function containsPersonalPii(value: string): boolean {
  return (
    EMAIL_RE.test(value) ||
    CN_PHONE_RE.test(value) ||
    FEISHU_PERSONAL_ID_RE.test(value)
  );
}

/**
 * Strictly validates positive safe BIGINT IDs (1 .. Number.MAX_SAFE_INTEGER)
 * so JavaScript Number conversions never silently lose precision.
 */
export const safePositiveBigIntIdSchema = z
  .number({ message: 'ID 必须为正整数' })
  .int('ID 必须为整数')
  .positive('ID 必须为正整数')
  .refine((n) => Number.isSafeInteger(n), {
    message: 'ID 超出安全整数范围 (Number.MAX_SAFE_INTEGER)',
  });

const optionalNullableBigIntIdSchema = z
  .union([safePositiveBigIntIdSchema, z.null()])
  .optional();

const strictSodSchema = z
  .number({ message: 'S/O/D 评分必须为 1..10 的整数' })
  .int('S/O/D 评分必须为整数')
  .min(DFMEA_SOD_MIN, `S/O/D 评分不能小于 ${DFMEA_SOD_MIN}`)
  .max(DFMEA_SOD_MAX, `S/O/D 评分不能大于 ${DFMEA_SOD_MAX}`);

const optionalNullableSodSchema = strictSodSchema.nullable().optional();

/**
 * Controlled role/job-title whitelist validator (Zero-PII runtime guardrail).
 * Rejects personal names, emails, phone numbers, and Feishu personal IDs.
 */
export const controlledOwnerRoleSchema = z.enum(DFMEA_CONTROLLED_OWNER_ROLES, {
  message: '责任人仅允许选择受控岗位/角色称谓，禁止填写真实姓名、邮箱或手机号',
});

const dateOnlyOptionalSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式必须为 YYYY-MM-DD')
  .nullable()
  .optional();

const validTestedAtSchema = z
  .string({ message: '必须明确填写试验日期 tested_at' })
  .trim()
  .min(8, '试验日期 tested_at 不能为空')
  .max(64)
  .refine((v) => !Number.isNaN(Date.parse(v)), {
    message: '试验日期 tested_at 必须为有效的日期或 ISO-8601 时间戳',
  });

export function assertOverallResultConsistent(
  overallResult: LabOverallResult,
  metrics: readonly Pick<LabMetricItem, 'passed'>[],
): string | null {
  const hasFail = metrics.some((m) => m.passed === false);
  if (hasFail && overallResult === 'pass') {
    return '存在未通过的单项试验指标，总体结论禁止设为「通过」';
  }
  return null;
}

export const DfmeaCreateSchema = z
  .object({
    dfmea_code: z.string().trim().min(2).max(120).optional(),
    project_id: optionalNullableBigIntIdSchema,
    product_sap_code: z.string().trim().min(1, '产品料号不能为空').max(80),
    subsystem: z.enum(DFMEA_SUBSYSTEMS),
    function_desc: z.string().trim().min(1, '功能要求描述不能为空').max(2000),
    failure_mode: z.string().trim().min(1, '潜在失效模式不能为空').max(2000),
    failure_effect: z.string().trim().min(1, '失效后果不能为空').max(2000),
    failure_cause: z.string().trim().min(1, '失效起因不能为空').max(2000),
    severity_s: strictSodSchema,
    occurrence_o: strictSodSchema,
    detection_d: strictSodSchema,
    recommended_action: z.string().trim().max(4000).optional().default(''),
    owner_name: controlledOwnerRoleSchema.optional().default('研发工程师'),
    post_s: optionalNullableSodSchema,
    post_o: optionalNullableSodSchema,
    post_d: optionalNullableSodSchema,
    status: z.enum(DFMEA_STATUSES).optional().default('open'),
  })
  .superRefine((val, ctx) => {
    const postVals = [val.post_s, val.post_o, val.post_d];
    const definedCount = postVals.filter((v) => v !== null && v !== undefined).length;
    if (definedCount !== 0 && definedCount !== 3) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['post_s'],
        message: '措施后评分 post_s / post_o / post_d 必须同时完整填写或同时留空',
      });
    }
  });

export const DfmeaUpdateSchema = z.object({
  id: safePositiveBigIntIdSchema,
  expected_lock_version: z.number().int().positive('必须提供有效的乐观锁版本号 expected_lock_version'),
  project_id: optionalNullableBigIntIdSchema,
  product_sap_code: z.string().trim().min(1).max(80).optional(),
  subsystem: z.enum(DFMEA_SUBSYSTEMS).optional(),
  function_desc: z.string().trim().min(1).max(2000).optional(),
  failure_mode: z.string().trim().min(1).max(2000).optional(),
  failure_effect: z.string().trim().min(1).max(2000).optional(),
  failure_cause: z.string().trim().min(1).max(2000).optional(),
  severity_s: strictSodSchema.optional(),
  occurrence_o: strictSodSchema.optional(),
  detection_d: strictSodSchema.optional(),
  recommended_action: z.string().trim().max(4000).optional(),
  owner_name: controlledOwnerRoleSchema.optional(),
  post_s: optionalNullableSodSchema,
  post_o: optionalNullableSodSchema,
  post_d: optionalNullableSodSchema,
  status: z.enum(DFMEA_STATUSES).optional(),
});

export const DfmeaDeleteSchema = z.object({
  id: safePositiveBigIntIdSchema,
  expected_lock_version: z.number().int().positive('必须提供有效的乐观锁版本号 expected_lock_version'),
});

export const DfmeaConvertToTaskSchema = z.object({
  id: safePositiveBigIntIdSchema,
  expected_lock_version: z.number().int().positive('必须提供有效的乐观锁版本号 expected_lock_version'),
  project_id: z
    .union([
      safePositiveBigIntIdSchema,
      z.string().trim().min(1, '项目标识不能为空').max(80),
    ])
    .optional(),
  phase: z.string().trim().min(1).max(60).optional(),
  priority: z.enum(['P0', 'P1', 'P2']).optional(),
  owner_role: controlledOwnerRoleSchema.optional(),
  assignee_name: controlledOwnerRoleSchema.optional(),
  planned_start: dateOnlyOptionalSchema,
  planned_end: dateOnlyOptionalSchema,
});

// ==================== Lab Test Metrics Schemas ====================

export const LabMetricItemSchema = z.object({
  key: z
    .string()
    .trim()
    .min(1, '指标 key 不能为空')
    .max(80)
    .regex(/^[a-zA-Z0-9_.-]+$/, '指标 key 仅允许字母、数字、下划线、点或短横线'),
  label: z.string().trim().min(1, '指标名称不能为空').max(120),
  targetSpec: z.string().trim().min(1, '目标规格不能为空').max(160),
  measuredValue: z
    .string({ message: '实测值不能为空' })
    .trim()
    .min(1, '实测值不能为空，请由工程师录入真实试验数据')
    .max(160)
    .refine((v) => !PLACEHOLDER_MEASURED_VALUES.has(v.toLowerCase()), {
      message: '实测值不能为占位符，请录入真实测量值',
    }),
  unit: z.string().trim().max(40).default(''),
  margin: z.string().trim().max(80).default(''),
  passed: z.boolean({ message: '单项判定 passed 必须显式填写 true 或 false' }),
});

export const LabMetricsArraySchema = z
  .array(LabMetricItemSchema)
  .min(1, '至少需要录入 1 项结构化试验指标')
  .max(60, '单份试验报告最多包含 60 项指标')
  .superRefine((items, ctx) => {
    const seen = new Set<string>();
    items.forEach((item, idx) => {
      const k = item.key.toLowerCase();
      if (seen.has(k)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [idx, 'key'],
          message: `存在重复的指标 key: ${item.key}`,
        });
      }
      seen.add(k);
    });
  });

export const LabTestMetricCreateSchema = z
  .object({
    report_code: z.string().trim().min(2).max(120).optional(),
    product_sap_code: z.string().trim().min(1, '产品料号不能为空').max(80),
    project_id: optionalNullableBigIntIdSchema,
    test_domain: z.enum(LAB_TEST_DOMAINS),
    test_standard: z.string().trim().min(1, '试验标准不能为空').max(160),
    hw_rev: z.string().trim().min(1, '硬件版本不能为空').max(64),
    fw_version: z.string().trim().max(64).optional().default(''),
    metrics_json: LabMetricsArraySchema,
    overall_result: z.enum(LAB_OVERALL_RESULTS, {
      message: '必须明确选择总体判定 (pass / conditional / fail)',
    }),
    vault_file_id: optionalNullableBigIntIdSchema,
    tested_at: validTestedAtSchema,
    lab_name: z.string().trim().max(160).optional().default(''),
  })
  .superRefine((val, ctx) => {
    const err = assertOverallResultConsistent(val.overall_result, val.metrics_json);
    if (err) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['overall_result'],
        message: err,
      });
    }
  });

export const LabTestMetricUpdateSchema = z.object({
  id: safePositiveBigIntIdSchema,
  expected_lock_version: z.number().int().positive('必须提供有效的乐观锁版本号 expected_lock_version'),
  product_sap_code: z.string().trim().min(1).max(80).optional(),
  project_id: optionalNullableBigIntIdSchema,
  test_domain: z.enum(LAB_TEST_DOMAINS).optional(),
  test_standard: z.string().trim().min(1).max(160).optional(),
  hw_rev: z.string().trim().min(1).max(64).optional(),
  fw_version: z.string().trim().max(64).optional(),
  metrics_json: LabMetricsArraySchema.optional(),
  overall_result: z.enum(LAB_OVERALL_RESULTS).optional(),
  vault_file_id: optionalNullableBigIntIdSchema,
  tested_at: validTestedAtSchema.optional(),
  lab_name: z.string().trim().max(160).optional(),
});

export const LabTestMetricDeleteSchema = z.object({
  id: safePositiveBigIntIdSchema,
  expected_lock_version: z.number().int().positive('必须提供有效的乐观锁版本号 expected_lock_version'),
});
