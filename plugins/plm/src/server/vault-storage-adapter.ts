import {
  chmodSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
  type WriteStream,
} from 'node:fs';
import path from 'node:path';
import { PlmServiceError } from './plm/common';

export interface VaultStorageAdapter {
  readonly driver: 'local' | 's3';
  putObject(storageKey: string, data: Buffer): Promise<void>;
  getObject(storageKey: string): Promise<Buffer>;
  exists(storageKey: string): Promise<boolean>;
  deleteObject(storageKey: string): Promise<void>;
  /**
   * Apply physical / WORM read-only immutability lock on a released object.
   * Local filesystem applies `chmod 0o444`; S3/MinIO maps to Object Lock retention.
   */
  lockReadOnly(storageKey: string): Promise<boolean>;
  resolveLocalPath?(storageKey: string): string;
  resolveReadPath?(storageKey: string): string;
  openWriteStream?(storageKey: string): WriteStream;
}

export function getVaultRootDir(env: Record<string, string | undefined> = process.env): string {
  const configured = (env.RD_PLM_VAULT_DIR ?? '').trim();
  const root = configured
    ? path.resolve(configured)
    : path.resolve(process.cwd(), 'storage/uploads/swb-plm-vault');
  if (!existsSync(root)) {
    mkdirSync(root, { recursive: true });
  }
  return root;
}

export function getVaultFallbackReadDirs(
  env: Record<string, string | undefined> = process.env,
  rootDir?: string,
): string[] {
  const raw = (env.RD_PLM_VAULT_FALLBACK_READ_DIRS ?? '').trim();
  if (!raw) return [];
  const primaryRoot = rootDir
    ? path.resolve(rootDir)
    : (() => {
        const configured = (env.RD_PLM_VAULT_DIR ?? '').trim();
        return configured
          ? path.resolve(configured)
          : path.resolve(process.cwd(), 'storage/uploads/swb-plm-vault');
      })();
  const seen = new Set<string>([primaryRoot]);
  const dirs: string[] = [];
  for (const entry of raw.split(/[,;]/)) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const resolved = path.resolve(trimmed);
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    dirs.push(resolved);
  }
  return dirs;
}

export function resolveSafeStoragePath(vaultRoot: string, storageKey: string): string {
  const cleanKey = storageKey.trim();
  if (!cleanKey || cleanKey.includes('\0') || cleanKey.includes('..') || path.isAbsolute(cleanKey)) {
    throw new PlmServiceError('INVALID_STORAGE_KEY', 400, '非法存储路径键');
  }
  const resolvedRoot = path.resolve(vaultRoot);
  const fullPath = path.resolve(resolvedRoot, cleanKey);
  if (!fullPath.startsWith(resolvedRoot + path.sep)) {
    throw new PlmServiceError('PATH_TRAVERSAL_BLOCKED', 400, '检测到非法路径越界访问，已拦截');
  }
  return fullPath;
}

/**
 * Default local filesystem controlled-vault storage adapter.
 * Enforces root-jailed path resolution and OS-level `0444` read-only locks on released artifacts.
 */
export class LocalVaultStorageAdapter implements VaultStorageAdapter {
  readonly driver = 'local' as const;
  readonly rootDir: string;
  readonly fallbackReadDirs: readonly string[];

  constructor(env: Record<string, string | undefined> = process.env) {
    this.rootDir = getVaultRootDir(env);
    this.fallbackReadDirs = getVaultFallbackReadDirs(env, this.rootDir);
  }

  resolveLocalPath(storageKey: string): string {
    return resolveSafeStoragePath(this.rootDir, storageKey);
  }

  resolveReadPath(storageKey: string): string {
    const primaryPath = resolveSafeStoragePath(this.rootDir, storageKey);
    if (existsSync(primaryPath)) {
      return primaryPath;
    }
    for (const dir of this.fallbackReadDirs) {
      const candidate = resolveSafeStoragePath(dir, storageKey);
      if (!existsSync(candidate)) continue;
      try {
        const realDir = realpathSync(dir);
        const realCandidate = realpathSync(candidate);
        const dirPrefix = realDir.endsWith(path.sep) ? realDir : realDir + path.sep;
        if (realCandidate.startsWith(dirPrefix)) {
          return candidate;
        }
      } catch {
        continue;
      }
    }
    return primaryPath;
  }

  async putObject(storageKey: string, data: Buffer): Promise<void> {
    const fullPath = this.resolveLocalPath(storageKey);
    const parentDir = path.dirname(fullPath);
    if (!existsSync(parentDir)) {
      mkdirSync(parentDir, { recursive: true });
    }
    writeFileSync(fullPath, data);
  }

  openWriteStream(storageKey: string): WriteStream {
    const fullPath = this.resolveLocalPath(storageKey);
    const parentDir = path.dirname(fullPath);
    if (!existsSync(parentDir)) {
      mkdirSync(parentDir, { recursive: true });
    }
    return createWriteStream(fullPath);
  }

  async getObject(storageKey: string): Promise<Buffer> {
    const fullPath = this.resolveReadPath(storageKey);
    if (!existsSync(fullPath)) {
      throw new PlmServiceError(
        'VAULT_BLOB_MISSING',
        404,
        `受控文件实体缺失（存储键 ${storageKey}）`,
      );
    }
    return readFileSync(fullPath);
  }

  async exists(storageKey: string): Promise<boolean> {
    const fullPath = this.resolveReadPath(storageKey);
    return existsSync(fullPath);
  }

  async deleteObject(storageKey: string): Promise<void> {
    const fullPath = this.resolveLocalPath(storageKey);
    if (!existsSync(fullPath)) return;
    try {
      chmodSync(fullPath, 0o600);
    } catch {
      // ignore chmod errors on filesystems without POSIX mode bits
    }
    unlinkSync(fullPath);
  }

  async lockReadOnly(storageKey: string): Promise<boolean> {
    const fullPath = this.resolveLocalPath(storageKey);
    if (!existsSync(fullPath)) return false;
    try {
      chmodSync(fullPath, 0o444);
      return true;
    } catch (err) {
      console.warn(
        `[@soundworkbench/plugin-plm] Unable to chmod 0444 on ${storageKey}: ${err instanceof Error ? err.message : String(err)}`,
      );
      return false;
    }
  }
}

export interface S3VaultStorageOptions {
  endpoint?: string;
  bucket: string;
  region?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  objectLockMode?: 'GOVERNANCE' | 'COMPLIANCE';
}

/**
 * S3 / MinIO-compatible Object Storage adapter interface stub ready for future scale-out
 * (maps `lockReadOnly` to S3 Object Lock WORM retention).
 */
export class S3VaultStorageAdapter implements VaultStorageAdapter {
  readonly driver = 's3' as const;
  readonly options: S3VaultStorageOptions;

  constructor(options: S3VaultStorageOptions) {
    this.options = options;
  }

  private notConfigured(op: string): never {
    throw new PlmServiceError(
      'S3_VAULT_ADAPTER_NOT_CONFIGURED',
      501,
      `S3/MinIO 电子仓适配器尚未在当前实例启用（操作：${op}，bucket：${this.options.bucket || '未配置'}）`,
    );
  }

  async putObject(_storageKey: string, _data: Buffer): Promise<void> {
    this.notConfigured('putObject');
  }

  async getObject(_storageKey: string): Promise<Buffer> {
    this.notConfigured('getObject');
  }

  async exists(_storageKey: string): Promise<boolean> {
    this.notConfigured('exists');
  }

  async deleteObject(_storageKey: string): Promise<void> {
    this.notConfigured('deleteObject');
  }

  async lockReadOnly(_storageKey: string): Promise<boolean> {
    this.notConfigured('lockReadOnly');
  }
}

export function createVaultStorageAdapter(
  env: Record<string, string | undefined> = process.env,
): VaultStorageAdapter {
  const driver = (env.RD_PLM_VAULT_DRIVER ?? 'local').trim().toLowerCase();
  if (driver === 's3') {
    return new S3VaultStorageAdapter({
      endpoint: env.RD_PLM_VAULT_S3_ENDPOINT,
      bucket: env.RD_PLM_VAULT_S3_BUCKET ?? '',
      region: env.RD_PLM_VAULT_S3_REGION ?? 'us-east-1',
      accessKeyId: env.RD_PLM_VAULT_S3_ACCESS_KEY,
      secretAccessKey: env.RD_PLM_VAULT_S3_SECRET_KEY,
      objectLockMode:
        env.RD_PLM_VAULT_S3_OBJECT_LOCK === 'COMPLIANCE' ? 'COMPLIANCE' : 'GOVERNANCE',
    });
  }
  return new LocalVaultStorageAdapter(env);
}
