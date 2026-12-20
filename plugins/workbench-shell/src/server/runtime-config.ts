import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

export const RUNTIME_CONFIG_FILENAME = 'runtime-config.json';
export const RUNTIME_CONFIG_SCHEMA_VERSION = '1.0.0' as const;

const safeIdentifier = z.string().trim().min(1).max(64).regex(/^[a-z0-9][a-z0-9_-]*$/i);
const domainIdSchema = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/);
const roleKeySchema = z.string().regex(/^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,79}$/);
const cssVarKeySchema = z.string().regex(/^--[a-z0-9-]+$/);

const CSS_INJECTION_PATTERN = /[;{}\r\n\0]|url\s*\(|expression\s*\(|<\/|\/\*|\*\//i;
const cssVarValueSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .refine((value) => !CSS_INJECTION_PATTERN.test(value), 'Unsafe CSS variable value');

function isSafeRelativeAssetPath(value: string): boolean {
  if (!value.startsWith('/') || value.startsWith('//')) return false;
  if (/[\r\n\0\\]/.test(value)) return false;
  if (value.includes('://')) return false;
  const segments = value.split('/');
  return !segments.some((segment) => segment === '..' || segment === '.');
}

const safeAssetPathSchema = z
  .string()
  .min(1)
  .max(512)
  .refine(isSafeRelativeAssetPath, 'Unsafe asset path');

const safeStaticBaseUrlSchema = z
  .string()
  .max(512)
  .refine((value) => value === '' || isSafeRelativeAssetPath(value), 'Unsafe static base URL');

const landingTargetSchema = z
  .string()
  .trim()
  .min(1)
  .max(256)
  .refine(
    (value) =>
      /^[a-z][a-z0-9-]{0,47}$/.test(value) ||
      (/^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(value) && !value.includes('..')),
    'Unsafe landing target',
  );

const runtimeDomainOverrideSchema = z
  .object({
    displayName: z.string().trim().min(1).max(64).optional(),
    displayTitle: z.string().trim().min(1).max(64).optional(),
    shortName: z.string().trim().min(1).max(32).optional(),
    order: z.number().int().min(0).max(999).optional(),
    icon: z.string().trim().min(1).max(48).regex(/^[a-z0-9-]+$/i).optional(),
    enabled: z.boolean().optional(),
  })
  .strict();

const assetManifestItemSchema = z
  .object({
    id: safeIdentifier,
    path: safeAssetPathSchema,
    contentType: z.string().trim().min(1).max(128).optional(),
    immutable: z.boolean().optional(),
    integrity: z.string().trim().min(1).max(256).optional(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/i).optional(),
    cacheControl: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .refine((v) => !/[\r\n\0]/.test(v), 'Unsafe cacheControl')
      .optional(),
    source: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .refine((v) => !/[\r\n\0]/.test(v), 'Unsafe source')
      .optional(),
  })
  .strict();

export const runtimeConfigInputSchema = z
  .object({
    schemaVersion: z.literal(RUNTIME_CONFIG_SCHEMA_VERSION),
    organizationId: safeIdentifier,
    oidc: z.object({ allowlistTable: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,62}$/) }).strict().optional(),
    brandName: z.string().trim().min(1).max(80),
    shortName: z.string().trim().min(1).max(32),
    locale: z.string().trim().min(2).max(16).regex(/^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/),
    versionFingerprint: z.string().regex(/^[0-9a-f]{16}$/).optional(),
    theme: z
      .object({
        preset: safeIdentifier,
        cssVars: z.record(cssVarKeySchema, cssVarValueSchema),
      })
      .strict(),
    domains: z.record(domainIdSchema, runtimeDomainOverrideSchema),
    landingByRole: z.record(roleKeySchema, landingTargetSchema),
    assets: z
      .object({
        staticBaseUrl: safeStaticBaseUrlSchema,
        manifest: z.array(assetManifestItemSchema).max(256),
        mounts: z.record(safeIdentifier, safeAssetPathSchema),
      })
      .strict(),
  })
  .strict();

export type RuntimeConfigInput = z.infer<typeof runtimeConfigInputSchema>;

export interface RuntimeConfig extends Omit<RuntimeConfigInput, 'versionFingerprint'> {
  versionFingerprint: string;
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entryValue]) => entryValue !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const sorted: Record<string, unknown> = {};
    for (const [key, entryValue] of entries) {
      sorted[key] = canonicalize(entryValue);
    }
    return sorted;
  }
  return value;
}

export function computeRuntimeConfigFingerprint(config: Omit<RuntimeConfig, 'versionFingerprint'>): string {
  const normalized = JSON.stringify(canonicalize(config));
  return createHash('sha256').update(normalized).digest('hex').slice(0, 16);
}

const DEFAULT_CONFIG_BODY: Omit<RuntimeConfig, 'versionFingerprint'> = {
  schemaVersion: RUNTIME_CONFIG_SCHEMA_VERSION,
  organizationId: 'default',
  brandName: 'Workbench',
  shortName: 'Workbench',
  locale: 'zh-CN',
  theme: {
    preset: 'default',
    cssVars: {},
  },
  domains: {},
  landingByRole: {},
  assets: {
    staticBaseUrl: '',
    manifest: [],
    mounts: {},
  },
};

export function createDefaultRuntimeConfig(): RuntimeConfig {
  return {
    ...DEFAULT_CONFIG_BODY,
    theme: {
      preset: DEFAULT_CONFIG_BODY.theme.preset,
      cssVars: {},
    },
    domains: {},
    landingByRole: {},
    assets: {
      staticBaseUrl: '',
      manifest: [],
      mounts: {},
    },
    versionFingerprint: computeRuntimeConfigFingerprint(DEFAULT_CONFIG_BODY),
  };
}

export function normalizeRuntimeConfig(raw: unknown): RuntimeConfig | null {
  const parsed = runtimeConfigInputSchema.safeParse(raw);
  if (!parsed.success) return null;
  const { versionFingerprint, ...body } = parsed.data;
  return {
    ...body,
    versionFingerprint: versionFingerprint ?? computeRuntimeConfigFingerprint(body),
  };
}

function resolveSafeConfigFile(configDir: string): string | null {
  if (!configDir || !configDir.trim() || /[\0\r\n]/.test(configDir)) return null;
  const resolvedDir = path.resolve(configDir.trim());
  const targetPath = path.join(resolvedDir, RUNTIME_CONFIG_FILENAME);
  if (path.dirname(targetPath) !== resolvedDir || path.basename(targetPath) !== RUNTIME_CONFIG_FILENAME) {
    return null;
  }
  try {
    const dirStat = lstatSync(resolvedDir);
    if (!dirStat.isDirectory()) return null;
    const fileStat = lstatSync(targetPath);
    if (!fileStat.isFile() && !fileStat.isSymbolicLink()) return null;
    const realDir = realpathSync(resolvedDir);
    const realFile = realpathSync(targetPath);
    if (path.dirname(realFile) !== realDir || path.basename(realFile) !== RUNTIME_CONFIG_FILENAME) {
      return null;
    }
    return realFile;
  } catch {
    return null;
  }
}

export function loadRuntimeConfig(env: NodeJS.ProcessEnv = process.env): RuntimeConfig {
  const dir = env.WORKBENCH_ORG_CONFIG_DIR;
  if (!dir) return createDefaultRuntimeConfig();
  const safeFile = resolveSafeConfigFile(dir);
  if (!safeFile) return createDefaultRuntimeConfig();
  try {
    const text = readFileSync(safeFile, 'utf8');
    const parsedJson: unknown = JSON.parse(text);
    return normalizeRuntimeConfig(parsedJson) ?? createDefaultRuntimeConfig();
  } catch {
    return createDefaultRuntimeConfig();
  }
}
