import type { Database } from '@nocobase/database';
import {
  type CraftFolderNode,
  DEFAULT_CRAFT_FOLDERS,
  DOC_CONTROL_ROLES,
  type DownloadAuthorizationResult,
  type DrawingPackage,
  type DrawingPackageFile,
  type DrawingPackageStatus,
  isSafeFileName,
  isSafeIdentifier,
  type PackageSignoff,
  type ServerStampReceipt,
  type StageStamp,
} from '../../shared/drawing-pkg/index.js';
import type { WorkbenchActor } from '../auth-helpers.js';

export interface DrawingPkgActor extends WorkbenchActor {
  roles?: readonly string[];
}

export class DrawingPkgError extends Error {
  code: string;
  status: number;
  details?: Record<string, unknown>;

  constructor(
    code: string,
    status: number,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'DrawingPkgError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export interface AssertDownloadOptions {
  allowWipInspection?: boolean;
}

export interface DbTransactionLike {
  LOCK?: { UPDATE?: string };
}

export function isDocControlActor(actor: DrawingPkgActor): boolean {
  if (!Array.isArray(actor.roles)) return false;
  return actor.roles.some((r) => (DOC_CONTROL_ROLES as readonly string[]).includes(r));
}

export function isPackageOwnerOrCreator(
  pkg: Pick<DrawingPackage, 'owner_user_id' | 'created_by_user_id'>,
  actorUid: string,
): boolean {
  if (!actorUid) return false;
  return (
    (pkg.owner_user_id !== '' && actorUid === pkg.owner_user_id) ||
    (pkg.created_by_user_id !== '' && actorUid === pkg.created_by_user_id)
  );
}

export function assertCanManagePackage(
  pkg: Pick<DrawingPackage, 'package_code' | 'owner_user_id' | 'created_by_user_id'>,
  actor: DrawingPkgActor,
  actorUid: string,
  actionLabel: string,
): void {
  if (isPackageOwnerOrCreator(pkg, actorUid) || isDocControlActor(actor)) {
    return;
  }
  throw new DrawingPkgError(
    'FORBIDDEN_NOT_PACKAGE_OWNER',
    403,
    `无权执行「${actionLabel}」：仅图纸包创建人、负责人或文控管理员可操作 ${pkg.package_code}`,
    { package_code: pkg.package_code, actor_user_id: actorUid },
  );
}

export function toPlainRow(row: unknown): Record<string, any> {
  if (!row || typeof row !== 'object') return {};
  const maybe = row as { toJSON?: () => Record<string, any> };
  return typeof maybe.toJSON === 'function' ? maybe.toJSON() : { ...(row as Record<string, any>) };
}

export function toIsoOrNull(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Date) return val.toISOString();
  const str = String(val).trim();
  return str || null;
}

export function parseStringArray(val: unknown): string[] {
  if (Array.isArray(val)) {
    return val.map((v) => String(v).trim()).filter(Boolean);
  }
  if (typeof val === 'string' && val.trim()) {
    try {
      const parsed = JSON.parse(val);
      if (Array.isArray(parsed)) {
        return parsed.map((v) => String(v).trim()).filter(Boolean);
      }
    } catch {
      return [];
    }
  }
  return [];
}

export function parseStampedDigests(val: unknown): Record<string, ServerStampReceipt> {
  if (!val) return {};
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, ServerStampReceipt>)
        : {};
    } catch {
      return {};
    }
  }
  if (typeof val === 'object' && !Array.isArray(val)) {
    return { ...(val as Record<string, ServerStampReceipt>) };
  }
  return {};
}

export function dedupeFolders(folders: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of folders) {
    const clean = item.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

export function mapPackageRow(raw: Record<string, any>): DrawingPackage {
  const craftFolders = parseStringArray(raw.craft_folders_json ?? raw.craft_folders);
  const ownerUid = typeof raw.owner_user_id === 'string' ? raw.owner_user_id.trim() : '';
  const creatorUid =
    typeof raw.created_by_user_id === 'string' ? raw.created_by_user_id.trim() : '';
  const submitterUid =
    typeof raw.submitted_by_user_id === 'string' && raw.submitted_by_user_id.trim()
      ? raw.submitted_by_user_id.trim()
      : null;

  return {
    id: typeof raw.id === 'number' ? raw.id : undefined,
    package_code: String(raw.package_code ?? ''),
    product_code: String(raw.product_code ?? ''),
    product_name: String(raw.product_name ?? ''),
    package_name: String(raw.package_name ?? ''),
    discipline: raw.discipline === 'hardware' || raw.discipline === 'structural' ? raw.discipline : null,
    version: String(raw.version ?? 'V0.1'),
    stage_stamp: (raw.stage_stamp ?? 'trial') as StageStamp,
    status: (raw.status ?? 'draft') as DrawingPackageStatus,
    craft_folders: craftFolders.length > 0 ? craftFolders : [...DEFAULT_CRAFT_FOLDERS],
    file_count: Number(raw.file_count ?? 0),
    // Never default missing owner/creator to a matchable string like 'system'
    owner_user_id: ownerUid,
    owner_name: String(raw.owner_name ?? '结构工程师'),
    created_by_user_id: creatorUid,
    submitted_by_user_id: submitterUid,
    signoff_round: Math.max(0, Number(raw.signoff_round ?? 0)),
    sign_before_download: raw.sign_before_download !== false,
    lock_version: Math.max(1, Number(raw.lock_version ?? 1)),
    stamped_digests: parseStampedDigests(raw.stamped_digests_json ?? raw.stamped_digests),
    note: raw.note != null ? String(raw.note) : null,
    released_at: toIsoOrNull(raw.released_at),
    created_at: toIsoOrNull(raw.createdAt ?? raw.created_at) ?? undefined,
    updated_at: toIsoOrNull(raw.updatedAt ?? raw.updated_at) ?? undefined,
  };
}

export function mapSignoffRow(raw: Record<string, any>): PackageSignoff {
  return {
    id: typeof raw.id === 'number' ? raw.id : undefined,
    package_id: String(raw.package_id ?? ''),
    round: Math.max(1, Number(raw.round ?? 1)),
    signer_role: String(raw.signer_role ?? ''),
    signer_user_id: String(raw.signer_user_id ?? ''),
    signer_name: String(raw.signer_name ?? ''),
    decision: (raw.decision ?? 'pending') as PackageSignoff['decision'],
    comment: raw.comment != null ? String(raw.comment) : null,
    signed_at: toIsoOrNull(raw.signed_at),
    scope_keyword: raw.scope_keyword != null ? String(raw.scope_keyword) : null,
  };
}

export function mapDrawingFileRow(
  raw: Record<string, any>,
  stampedDigests?: Record<string, ServerStampReceipt>,
): DrawingPackageFile {
  const fileId = String(raw.file_id ?? '');
  const receipt = stampedDigests?.[fileId];
  return {
    file_id: fileId,
    file_name: String(raw.file_name ?? ''),
    sap_code: String(raw.sap_code ?? ''),
    file_category: raw.file_category != null ? String(raw.file_category) : undefined,
    mime_type: raw.mime_type != null ? String(raw.mime_type) : undefined,
    version: String(raw.version ?? 'R0.1'),
    size_bytes: Number(raw.size_bytes ?? 0),
    sha256: String(raw.sha256 ?? ''),
    stamped_sha256: receipt?.stamped_sha256 ?? null,
    storage_key: String(raw.storage_key ?? ''),
    lifecycle: String(raw.lifecycle ?? 'WIP'),
    uploaded_by: String(raw.uploaded_by ?? '结构工程师'),
    uploaded_at: toIsoOrNull(raw.uploaded_at ?? raw.createdAt),
    drawing_package_id: raw.drawing_package_id != null ? String(raw.drawing_package_id) : null,
    craft_subfolder: raw.craft_subfolder != null ? String(raw.craft_subfolder) : null,
    drawing_no: raw.drawing_no != null ? String(raw.drawing_no) : null,
    cad_format: raw.cad_format != null ? String(raw.cad_format) : null,
    stamp_level: (raw.stamp_level ?? 'none') as DrawingPackageFile['stamp_level'],
    stamped_storage_path:
      raw.stamped_storage_path != null ? String(raw.stamped_storage_path) : null,
    signoff_locked: raw.signoff_locked !== false,
    legacy_source_id: raw.legacy_source_id != null ? String(raw.legacy_source_id) : null,
  };
}

export function redactLockedFilePaths(file: DrawingPackageFile): DrawingPackageFile {
  return {
    ...file,
    storage_key: '',
    stamped_storage_path: null,
  };
}

export function buildCanonicalSourceStorageKey(
  packageCode: string,
  fileId: string,
  fileName: string,
): string {
  if (!isSafeIdentifier(packageCode) || !isSafeIdentifier(fileId) || !isSafeFileName(fileName)) {
    throw new DrawingPkgError(
      'INVALID_STORAGE_PATH',
      400,
      '图纸包编号、文件 ID 或文件名包含非法路径片段',
    );
  }
  return `drawing-packages/${packageCode}/${fileId}-${fileName}`;
}

export function buildCanonicalStampedStoragePath(
  packageCode: string,
  fileId: string,
  stageStamp: StageStamp,
): string {
  if (!isSafeIdentifier(packageCode) || !isSafeIdentifier(fileId)) {
    throw new DrawingPkgError(
      'INVALID_STORAGE_PATH',
      400,
      '图纸包编号或文件 ID 包含非法路径片段',
    );
  }
  return `stamped/${packageCode}/${fileId}-${stageStamp}.pdf`;
}

export function assertSafeRelativeStoragePath(relPath: string): string {
  const clean = relPath.trim();
  if (
    !clean ||
    clean.startsWith('/') ||
    clean.includes('\\') ||
    clean.includes('\0') ||
    clean.split('/').some((seg) => seg === '' || seg === '.' || seg === '..')
  ) {
    throw new DrawingPkgError(
      'INVALID_STORAGE_PATH',
      400,
      `受控存储路径非法或存在路径遍历风险：${relPath}`,
    );
  }
  return clean;
}

export function requireCollection(db: Database, name: string) {
  const col = db.getCollection(name);
  if (!col) {
    throw new DrawingPkgError(
      'COLLECTION_NOT_INITIALIZED',
      500,
      `集合 ${name} 尚未注册，请先同步结构图纸包集合定义`,
    );
  }
  return col;
}

export function requireActorUserId(actor: DrawingPkgActor): string {
  const uid = (actor.userId ?? '').trim();
  if (!uid) {
    throw new DrawingPkgError(
      'ACTOR_USER_ID_REQUIRED',
      401,
      '该受控操作需要已认证的用户身份（user_id）',
    );
  }
  return uid;
}

export async function withDbTransaction<T>(
  db: Database,
  work: (tx?: DbTransactionLike) => Promise<T>,
): Promise<T> {
  const seq = (db as any)?.sequelize;
  if (seq && typeof seq.transaction === 'function') {
    return seq.transaction((tx: DbTransactionLike) => work(tx));
  }
  return work(undefined);
}

export function buildLockQueryOptions(tx?: DbTransactionLike): Record<string, unknown> {
  if (!tx) return {};
  return tx.LOCK?.UPDATE ? { transaction: tx, lock: tx.LOCK.UPDATE } : { transaction: tx };
}

export function inferCadFormat(fileName: string, explicit?: string | null): string {
  if (explicit && explicit.trim()) return explicit.trim().toLowerCase();
  const ext = fileName.includes('.') ? fileName.split('.').pop()!.toLowerCase() : '';
  if (ext === 'pdf') return 'pdf';
  if (ext === 'stp' || ext === 'step') return 'step';
  if (ext === 'dxf' || ext === 'dwg') return ext;
  if (ext === 'sldprt' || ext === 'sldasm' || ext === 'prt') return ext;
  if (ext === 'xlsx' || ext === 'xls') return 'xlsx';
  if (ext === 'ai') return 'ai';
  return ext || 'other';
}

export function isPdfDrawing(file: DrawingPackageFile): boolean {
  const fmt = (file.cad_format ?? '').toLowerCase();
  return fmt === 'pdf' || file.file_name.toLowerCase().endsWith('.pdf');
}

export function buildCraftTree(
  craftFolders: readonly string[],
  files: readonly DrawingPackageFile[],
): CraftFolderNode[] {
  const buckets = new Map<string, DrawingPackageFile[]>();
  for (const folder of craftFolders) {
    buckets.set(folder, []);
  }
  for (const file of files) {
    const key = file.craft_subfolder?.trim() || '未分类';
    const list = buckets.get(key) ?? [];
    list.push(file);
    buckets.set(key, list);
  }
  return Array.from(buckets.entries()).map(([folder_name, list]) => ({
    folder_name,
    file_count: list.length,
    files: list,
  }));
}

export function filterCurrentRoundSignoffs(
  signoffs: readonly PackageSignoff[],
  signoffRound: number,
): PackageSignoff[] {
  if (signoffRound <= 0) {
    if (signoffs.length === 0) return [];
    const maxRound = Math.max(...signoffs.map((s) => s.round ?? 1));
    return signoffs.filter((s) => (s.round ?? 1) === maxRound);
  }
  return signoffs.filter((s) => (s.round ?? 1) === signoffRound);
}

/**
 * Enforces the Sign-Before-Download lock (fail-closed):
 * - When `sign_before_download` is true and package is `approved`/`released`,
 *   requires AT LEAST ONE current-round signoff AND every one `approved`.
 * - Otherwise throws 403 `SIGNOFF_REQUIRED_BEFORE_DOWNLOAD` unless actor is the
 *   package owner/creator, explicit doc-control admin, or an assigned current-round
 *   reviewer inspecting WIP.
 */
export function assertDownloadAllowed(
  pkg: Pick<
    DrawingPackage,
    | 'package_code'
    | 'status'
    | 'sign_before_download'
    | 'owner_user_id'
    | 'created_by_user_id'
  > & { signoff_round?: number },
  signoffs: readonly PackageSignoff[],
  actor: DrawingPkgActor,
  options: AssertDownloadOptions = {},
): DownloadAuthorizationResult {
  if (!pkg.sign_before_download) {
    return { allowed: true, reason: 'lock_disabled' };
  }

  const actorUid = (actor.userId ?? '').trim();
  const currentSignoffs = filterCurrentRoundSignoffs(signoffs, pkg.signoff_round ?? 0);
  const isApprovedOrReleased = pkg.status === 'approved' || pkg.status === 'released';

  if (isApprovedOrReleased) {
    const allApproved =
      currentSignoffs.length > 0 && currentSignoffs.every((s) => s.decision === 'approved');
    if (!allApproved) {
      throw new DrawingPkgError(
        'SIGNOFF_REQUIRED_BEFORE_DOWNLOAD',
        403,
        `图纸包 ${pkg.package_code} 缺少有效全员批准会签记录，已拦截下载`,
        { package_code: pkg.package_code, status: pkg.status },
      );
    }
    return {
      allowed: true,
      reason: pkg.status === 'released' ? 'released_unlocked' : 'approved_unlocked',
    };
  }

  const allowWipInspection = options.allowWipInspection !== false;
  if (allowWipInspection && actorUid) {
    const isOwner = isPackageOwnerOrCreator(pkg, actorUid) || isDocControlActor(actor);
    const isAssignedReviewer = currentSignoffs.some((s) => s.signer_user_id === actorUid);
    if (isOwner || isAssignedReviewer) {
      return { allowed: true, reason: 'wip_owner_reviewer_inspection' };
    }
  }

  throw new DrawingPkgError(
    'SIGNOFF_REQUIRED_BEFORE_DOWNLOAD',
    403,
    `图纸包 ${pkg.package_code} 启用了「会签前锁定下载」：当前状态为 ${pkg.status}，须全部会签人批准后方可下载`,
    {
      package_code: pkg.package_code,
      status: pkg.status,
      sign_before_download: true,
    },
  );
}
