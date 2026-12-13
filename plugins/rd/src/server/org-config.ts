import { existsSync, readFileSync, statSync } from 'node:fs';
import { z } from 'zod';
import { DEFAULT_PRODUCT_TYPE_LABELS } from '../shared/plm/index';

export interface DemoSeedMetadata {
  companyName: string;
  defaultSupplierPrefix: string;
  defaultProjectPrefix: string;
  enableDemoSeed: boolean;
}

export interface OrgConfig {
  brandName: string;
  brandDisplayName: string;
  brandWatermarkSuffix: string;
  defaultHostUrl: string;
  feishuProjectBaseUrl: string;
  sapMaterialTypeLabels: Record<string, string>;
  sapPriorityProductTypes: string[];
  demoSeedMeta: DemoSeedMetadata;
}

export class OrgConfigError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'OrgConfigError';
    this.code = code;
  }
}

const DemoSeedMetadataOverlaySchema = z
  .object({
    companyName: z.string().trim().min(1).max(120).optional(),
    defaultSupplierPrefix: z.string().trim().min(1).max(60).optional(),
    defaultProjectPrefix: z.string().trim().min(1).max(60).optional(),
    enableDemoSeed: z.boolean().optional(),
  })
  .strict();

const OrgConfigOverlaySchema = z
  .object({
    brandName: z.string().trim().min(1).max(80).optional(),
    brandDisplayName: z.string().trim().min(1).max(120).optional(),
    brandWatermarkSuffix: z.string().trim().min(1).max(120).optional(),
    defaultHostUrl: z.string().trim().url().max(240).optional(),
    feishuProjectBaseUrl: z.string().trim().url().max(320).optional(),
    sapMaterialTypeLabels: z.record(z.string().trim().min(1), z.string().trim().min(1)).optional(),
    sapPriorityProductTypes: z.array(z.string().trim().min(1).max(32)).max(24).optional(),
    demoSeedMeta: DemoSeedMetadataOverlaySchema.optional(),
  })
  .strict();

type OrgConfigOverlay = z.infer<typeof OrgConfigOverlaySchema>;

export const DEFAULT_ORG_CONFIG: Readonly<OrgConfig> = Object.freeze({
  brandName: 'SoundWorkbench',
  brandDisplayName: 'SoundWorkbench',
  brandWatermarkSuffix: '受控资料严禁外传',
  defaultHostUrl: 'https://workbench.example.com',
  feishuProjectBaseUrl: 'https://plan.example.com/project/detail',
  sapMaterialTypeLabels: { ...DEFAULT_PRODUCT_TYPE_LABELS },
  sapPriorityProductTypes: ['FERT', 'HALB', 'HAWA', 'ROH'],
  demoSeedMeta: {
    companyName: 'SoundWorkbench',
    defaultSupplierPrefix: 'SUP',
    defaultProjectPrefix: 'SWB',
    enableDemoSeed: true,
  },
});

function parseJsonRecordEnv(
  raw: string | undefined,
  envKey: string,
): Record<string, string> | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err: any) {
    throw new OrgConfigError(
      'INVALID_ORG_CONFIG_ENV',
      `环境变量 ${envKey} 不是合法 JSON：${err?.message ?? 'parse error'}`,
    );
  }
  const checked = z.record(z.string().trim().min(1), z.string().trim().min(1)).safeParse(parsed);
  if (!checked.success) {
    throw new OrgConfigError(
      'INVALID_ORG_CONFIG_ENV',
      `环境变量 ${envKey} 必须是字符串键值映射对象`,
    );
  }
  return checked.data;
}

function parseDemoSeedMetaEnv(
  raw: string | undefined,
): Partial<DemoSeedMetadata> | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err: any) {
    throw new OrgConfigError(
      'INVALID_ORG_CONFIG_ENV',
      `环境变量 RD_WORKBENCH_DEMO_SEED_META 不是合法 JSON：${err?.message ?? 'parse error'}`,
    );
  }
  const checked = DemoSeedMetadataOverlaySchema.safeParse(parsed);
  if (!checked.success) {
    throw new OrgConfigError(
      'INVALID_ORG_CONFIG_ENV',
      `环境变量 RD_WORKBENCH_DEMO_SEED_META 结构不合法`,
    );
  }
  return checked.data;
}

function loadOverlayFile(configPath: string): OrgConfigOverlay {
  if (!existsSync(configPath)) {
    return {};
  }
  let rawJson: unknown;
  try {
    rawJson = JSON.parse(readFileSync(configPath, 'utf8'));
  } catch (err: any) {
    throw new OrgConfigError(
      'INVALID_ORG_CONFIG_FILE',
      `组织配置文件 ${configPath} 解析失败：${err?.message ?? 'invalid JSON'}`,
    );
  }
  const checked = OrgConfigOverlaySchema.safeParse(rawJson);
  if (!checked.success) {
    throw new OrgConfigError(
      'INVALID_ORG_CONFIG_SCHEMA',
      `组织配置文件 ${configPath} 校验失败：${checked.error.issues[0]?.message ?? 'schema mismatch'}`,
    );
  }
  return checked.data;
}

function normalizeBaseUrl(url: string): string {
  let end = url.length;
  while (end > 0 && url[end - 1] === '/') end--;
  return url.slice(0, end);
}

/**
 * Pure runtime loader for organization-specific configuration.
 * Precedence: environment overrides > JSON file (`RD_WORKBENCH_ORG_CONFIG`) > built-in defaults.
 */
export function loadOrgConfig(
  env: Record<string, string | undefined> = process.env,
): OrgConfig {
  const configPath = env.RD_WORKBENCH_ORG_CONFIG?.trim();
  const fileOverlay: OrgConfigOverlay = configPath ? loadOverlayFile(configPath) : {};

  const envMaterialLabels = parseJsonRecordEnv(
    env.RD_WORKBENCH_SAP_MATERIAL_TYPE_LABELS,
    'RD_WORKBENCH_SAP_MATERIAL_TYPE_LABELS',
  );
  const envDemoSeedMeta = parseDemoSeedMetaEnv(env.RD_WORKBENCH_DEMO_SEED_META);
  const envPriorityTypes = env.RD_WORKBENCH_SAP_PRIORITY_TYPES?.trim()
    ? env.RD_WORKBENCH_SAP_PRIORITY_TYPES.split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : undefined;

  const brandName =
    env.RD_WORKBENCH_BRAND_NAME?.trim() ||
    fileOverlay.brandName ||
    DEFAULT_ORG_CONFIG.brandName;
  const brandDisplayName =
    env.RD_WORKBENCH_BRAND_DISPLAY_NAME?.trim() ||
    fileOverlay.brandDisplayName ||
    DEFAULT_ORG_CONFIG.brandDisplayName;
  const brandWatermarkSuffix =
    env.RD_WORKBENCH_WATERMARK_SUFFIX?.trim() ||
    fileOverlay.brandWatermarkSuffix ||
    DEFAULT_ORG_CONFIG.brandWatermarkSuffix;
  const defaultHostUrl = normalizeBaseUrl(
    env.RD_WORKBENCH_DEFAULT_HOST_URL?.trim() ||
      fileOverlay.defaultHostUrl ||
      DEFAULT_ORG_CONFIG.defaultHostUrl,
  );
  const feishuProjectBaseUrl = normalizeBaseUrl(
    env.RD_WORKBENCH_FEISHU_PROJECT_BASE_URL?.trim() ||
      fileOverlay.feishuProjectBaseUrl ||
      DEFAULT_ORG_CONFIG.feishuProjectBaseUrl,
  );

  const sapMaterialTypeLabels: Record<string, string> = {
    ...DEFAULT_ORG_CONFIG.sapMaterialTypeLabels,
    ...(fileOverlay.sapMaterialTypeLabels ?? {}),
    ...(envMaterialLabels ?? {}),
  };

  const sapPriorityProductTypes =
    envPriorityTypes ??
    fileOverlay.sapPriorityProductTypes ??
    [...DEFAULT_ORG_CONFIG.sapPriorityProductTypes];

  const demoSeedMeta: DemoSeedMetadata = {
    companyName:
      envDemoSeedMeta?.companyName ??
      fileOverlay.demoSeedMeta?.companyName ??
      DEFAULT_ORG_CONFIG.demoSeedMeta.companyName,
    defaultSupplierPrefix:
      envDemoSeedMeta?.defaultSupplierPrefix ??
      fileOverlay.demoSeedMeta?.defaultSupplierPrefix ??
      DEFAULT_ORG_CONFIG.demoSeedMeta.defaultSupplierPrefix,
    defaultProjectPrefix:
      envDemoSeedMeta?.defaultProjectPrefix ??
      fileOverlay.demoSeedMeta?.defaultProjectPrefix ??
      DEFAULT_ORG_CONFIG.demoSeedMeta.defaultProjectPrefix,
    enableDemoSeed:
      envDemoSeedMeta?.enableDemoSeed ??
      fileOverlay.demoSeedMeta?.enableDemoSeed ??
      DEFAULT_ORG_CONFIG.demoSeedMeta.enableDemoSeed,
  };

  return {
    brandName,
    brandDisplayName,
    brandWatermarkSuffix,
    defaultHostUrl,
    feishuProjectBaseUrl,
    sapMaterialTypeLabels,
    sapPriorityProductTypes,
    demoSeedMeta,
  };
}

let cachedKey = '';
let cachedConfig: OrgConfig | null = null;

function computeEnvCacheKey(env: Record<string, string | undefined>): string {
  const configPath = env.RD_WORKBENCH_ORG_CONFIG?.trim() || '';
  let mtime = '';
  if (configPath && existsSync(configPath)) {
    try {
      mtime = String(statSync(configPath).mtimeMs);
    } catch {
      mtime = '';
    }
  }
  return JSON.stringify([
    configPath,
    mtime,
    env.RD_WORKBENCH_BRAND_NAME ?? '',
    env.RD_WORKBENCH_BRAND_DISPLAY_NAME ?? '',
    env.RD_WORKBENCH_WATERMARK_SUFFIX ?? '',
    env.RD_WORKBENCH_DEFAULT_HOST_URL ?? '',
    env.RD_WORKBENCH_FEISHU_PROJECT_BASE_URL ?? '',
    env.RD_WORKBENCH_SAP_MATERIAL_TYPE_LABELS ?? '',
    env.RD_WORKBENCH_SAP_PRIORITY_TYPES ?? '',
    env.RD_WORKBENCH_DEMO_SEED_META ?? '',
  ]);
}

export function getOrgConfig(
  env: Record<string, string | undefined> = process.env,
): OrgConfig {
  const key = computeEnvCacheKey(env);
  if (cachedConfig && cachedKey === key) {
    return cachedConfig;
  }
  const loaded = loadOrgConfig(env);
  cachedKey = key;
  cachedConfig = loaded;
  return loaded;
}

export function resetOrgConfigCacheForTests(): void {
  cachedKey = '';
  cachedConfig = null;
}
