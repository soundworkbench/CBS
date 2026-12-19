import { WORKBENCH_WRITE_ALLOWED_ROLES } from '../../../shared/access-control/roles';
import { PlmApiError, requestAction } from '../../api/workbenchApi';

export type VaultSignoffParty = 'design' | 'review' | 'quality' | 'doc_control';
export type VaultDomainKey = 'structure' | 'hardware' | 'firmware' | 'process_bom';
export type VaultConfidentiality = 'public' | 'internal' | 'pending_review' | 'secret';
export type VaultBinaryDecisionValue = 'take_branch' | 'keep_main';
export type VaultMergeStatus = 'open' | 'in_review' | 'approved' | 'publishing' | 'published' | 'rejected';

export interface VaultEngineStatus {
  available: boolean;
  configured: boolean;
  gitAvailable: boolean;
  gitVersion: string | null;
  reason?: string;
}

export interface VaultBranchRecord {
  space_key: string;
  branch_name: string;
  ref_name: string;
  head_oid: string | null;
  base_branch: string;
  base_oid: string | null;
  status: string;
  is_protected: boolean;
  package_code?: string | null;
  product_code?: string | null;
  description?: string;
  created_by_user_id?: number | null;
  updated_by_user_id?: number | null;
  lock_version?: number;
  created_at?: string;
  updated_at?: string;
}

export interface VaultLockRecord {
  space_key: string;
  branch_name: string;
  file_path: string;
  lock_token: string;
  owner_user_id: number | string;
  owner_role?: string;
  reason?: string;
  status: string;
  expires_at?: string | null;
  created_at?: string;
}

export interface VaultTextDiffHunk {
  type: 'added' | 'removed' | 'context';
  lineNumber: number;
  text: string;
}

export interface VaultTextSemanticDiff {
  addedLines: number;
  removedLines: number;
  unchangedLines: number;
  hunks: VaultTextDiffHunk[];
}

export interface VaultDiffFileDetail {
  path: string;
  status: 'A' | 'M' | 'D';
  isBinary: boolean;
  oldBlobOid: string | null;
  newBlobOid: string | null;
  textDiff: VaultTextSemanticDiff | null;
  requiresBinaryDecision: boolean;
  confidentiality: string;
  redacted: boolean;
  textConflict?: boolean;
}

export interface VaultBinaryDecisionRecord {
  filePath: string;
  decision: VaultBinaryDecisionValue;
  decidedByUserId: string;
  decidedAt: string;
  note: string;
}

export interface VaultSignoffSlot {
  party: VaultSignoffParty;
  status: 'pending' | 'approved' | 'rejected';
  userId: string | null;
  roleLabel: string;
  comment: string;
  signedAt: string | null;
}

export interface VaultMergeRequestRecord {
  mr_code: string;
  space_key: string;
  source_branch: string;
  target_branch: string;
  source_head_oid?: string | null;
  target_head_oid?: string | null;
  title: string;
  description?: string;
  status: VaultMergeStatus | string;
  diff_summary_json?: {
    files?: VaultDiffFileDetail[];
    binaryFiles?: string[];
    textFiles?: string[];
    conflictedTextFiles?: string[];
  };
  binary_decisions_json?: Record<string, VaultBinaryDecisionRecord>;
  signoffs_json?: Record<VaultSignoffParty, VaultSignoffSlot>;
  baseline_tag?: string | null;
  published_commit_oid?: string | null;
  published_at?: string | null;
  lock_version?: number;
  created_at?: string;
  updated_at?: string;
}

export interface VaultBaselineTagItem {
  tagName: string;
  tagOid: string;
  commitOid: string;
  createdAt: string;
}

export interface VaultTagSnapshotEntry {
  path: string;
  oid: string;
  lfsPointer: { oid: string; size: number } | null;
}

export interface VaultSpaceOverviewResponse {
  engine: VaultEngineStatus;
  spaceKey: string | null;
  branches: VaultBranchRecord[];
  activeLocks: VaultLockRecord[];
  mergeRequests: VaultMergeRequestRecord[];
  baselineTags: VaultBaselineTagItem[];
  tagSnapshot: {
    tagName: string;
    entries: VaultTagSnapshotEntry[];
  } | null;
  summary: {
    branchCount: number;
    activeLockCount: number;
    openMergeRequestCount: number;
    publishedBaselineCount: number;
  };
}

export interface VaultBranchDiffResponse {
  spaceKey: string;
  sourceBranch?: string;
  targetBranch?: string;
  sourceHeadOid?: string;
  targetHeadOid?: string;
  tagName?: string;
  tagOid?: string;
  files?: VaultDiffFileDetail[];
  binaryFiles?: string[];
  textFiles?: string[];
  conflictedTextFiles?: string[];
  entries?: Array<{
    path: string;
    blobOid: string;
    isBinary: boolean;
    lfsPointer: { oid: string; size: number } | null;
  }>;
}

export interface VaultSecurityPostureResponse {
  engine: VaultEngineStatus;
  spaceKey: string | null;
  metrics: {
    totalIndexedOids: number;
    controlledPlainOids: number;
    legacyEncryptedOids: number;
    activeExclusiveLocks: number;
    publishedBaselines: number;
    blockedEncryptedUploads: number;
    blockedCrossPackageOids: number;
  };
}

export const VAULT_DOMAIN_META: ReadonlyArray<{ key: VaultDomainKey; label: string; hint: string }> = [
  { key: 'structure', label: '结构', hint: '三维模型、装配体与工程图' },
  { key: 'hardware', label: '硬件', hint: '原理图、版图与制板光绘' },
  { key: 'firmware', label: '固件', hint: '嵌入式源码、配置与镜像说明' },
  { key: 'process_bom', label: '工艺 BOM', hint: '物料清单、装配工艺与作业指导' },
];

export const SIGNOFF_PARTY_META: ReadonlyArray<{ party: VaultSignoffParty; label: string }> = [
  { party: 'design', label: '设计' },
  { party: 'review', label: '评审' },
  { party: 'quality', label: '质量' },
  { party: 'doc_control', label: '文控' },
];

export const DLP_ALLOWED_ROLES = new Set([
  'doc_control',
  'rd_builder',
  'plm_admin',
  'rd_admin',
  'admin',
  'root',
]);

const WRITE_ROLES = new Set([
  ...WORKBENCH_WRITE_ALLOWED_ROLES.map((r) => r.toLowerCase()),
  'rd_lead',
  'project_manager',
  'product_manager',
]);

const WORKBENCH_WRITE_ROLE_SET = new Set(
  WORKBENCH_WRITE_ALLOWED_ROLES.map((r) => r.toLowerCase()),
);

const QUALITY_SIGNOFF_ROLES = new Set([
  'root',
  'admin',
  'rd_admin',
  'rd_builder',
  'qa_lead',
  'quality_admin',
]);

const PUBLISH_ROLES = new Set([
  'root',
  'admin',
  'rd_admin',
  'rd_builder',
  'plm_admin',
  'doc_control',
]);

export function canWriteGitVault(args: {
  isAdmin?: boolean;
  canManageAccess?: boolean;
  canWriteWorkbench?: boolean;
  roles?: readonly string[] | null;
}): boolean {
  if (args.isAdmin || args.canManageAccess || args.canWriteWorkbench) return true;
  if (!Array.isArray(args.roles) || args.roles.length === 0) return false;
  return args.roles.some((role) =>
    WORKBENCH_WRITE_ROLE_SET.has(String(role ?? '').trim().toLowerCase()),
  );
}

export function canAccessDlpCenter(args: {
  canManageAccess?: boolean;
  isAdmin?: boolean;
  roles?: readonly string[] | null;
}): boolean {
  if (args.canManageAccess || args.isAdmin) return true;
  if (!Array.isArray(args.roles)) return false;
  return args.roles.some((role) => DLP_ALLOWED_ROLES.has(String(role ?? '').trim().toLowerCase()));
}

export function canSignoffParty(
  party: VaultSignoffParty,
  args: {
    isAdmin?: boolean;
    canManageAccess?: boolean;
    canManageVault?: boolean;
    canWriteWorkbench?: boolean;
    roles?: readonly string[] | null;
  },
): boolean {
  if (!canWriteGitVault(args)) return false;
  if (args.isAdmin || args.canManageAccess) return true;
  const roleSet = new Set((args.roles ?? []).map((r) => String(r ?? '').trim().toLowerCase()));
  if (party === 'doc_control') {
    return Boolean(args.canManageVault) || [...roleSet].some((r) => PUBLISH_ROLES.has(r));
  }
  if (party === 'quality') {
    return [...roleSet].some((r) => QUALITY_SIGNOFF_ROLES.has(r));
  }
  return roleSet.size === 0 ? Boolean(args.canManageVault) : [...roleSet].some((r) => WRITE_ROLES.has(r));
}

export function canPublishBaseline(args: {
  isAdmin?: boolean;
  canManageAccess?: boolean;
  canManageVault?: boolean;
  canWriteWorkbench?: boolean;
  roles?: readonly string[] | null;
}): boolean {
  if (!canWriteGitVault(args)) return false;
  if (args.isAdmin || args.canManageAccess || args.canManageVault) return true;
  return (args.roles ?? []).some((r) => PUBLISH_ROLES.has(String(r ?? '').trim().toLowerCase()));
}

export function classifyVaultDomain(filePath: string): VaultDomainKey {
  const lower = filePath.toLowerCase();
  if (
    lower.startsWith('bom/') ||
    lower.startsWith('process/') ||
    lower.includes('bom') ||
    /\.(csv|xlsx|xls)$/i.test(lower)
  ) {
    return 'process_bom';
  }
  if (
    lower.startsWith('fw/') ||
    lower.startsWith('firmware/') ||
    /\.(c|h|cpp|hpp|py|json|yaml|yml|ini|cfg|bin|hex|elf|md|txt)$/i.test(lower)
  ) {
    return 'firmware';
  }
  if (
    lower.startsWith('hw/') ||
    lower.startsWith('ecad/') ||
    lower.startsWith('pcb/') ||
    /\.(dsn|brd|pcb|schdoc|pcbdoc|gbr|gerber|drl|pho|olb)$/i.test(lower)
  ) {
    return 'hardware';
  }
  return 'structure';
}

const TEXT_VAULT_FILE_EXT_RE =
  /\.(?:txt|md|csv|tsv|json|yaml|yml|xml|ini|cfg|conf|toml|c|h|cc|cpp|hpp|py|js|ts|tsx|jsx|sh|sql|log)$/i;

export function isTextVaultFilePath(filePath: string): boolean {
  const clean = filePath.trim();
  if (!clean) return false;
  return TEXT_VAULT_FILE_EXT_RE.test(clean);
}

export function validateVaultUploadContent(input: {
  filePath: string;
  readingFile: boolean;
  contentBase64?: string;
  contentText: string;
}): { valid: boolean; reason: string | null; isBinaryTarget: boolean } {
  const cleanPath = input.filePath.trim();
  const hasRealFileBytes = Boolean(input.contentBase64 && input.contentBase64.length > 0);
  const hasRealText = input.contentText.trim().length > 0;
  const isTextTarget = isTextVaultFilePath(cleanPath);
  const isBinaryTarget = Boolean(cleanPath) && !isTextTarget;

  if (input.readingFile) {
    return {
      valid: false,
      reason: '正在读取本地文件，请等待读取完成后再提交',
      isBinaryTarget,
    };
  }
  if (isBinaryTarget) {
    if (!hasRealFileBytes) {
      return {
        valid: false,
        reason: '二进制/CAD 文件必须选择本地真实明文文件并完成读取后才可提交',
        isBinaryTarget: true,
      };
    }
    return { valid: true, reason: null, isBinaryTarget: true };
  }
  if (!hasRealFileBytes && !hasRealText) {
    return {
      valid: false,
      reason: '请先选择本地真实明文文件，或填写非空文本正文后再提交',
      isBinaryTarget: false,
    };
  }
  return { valid: true, reason: null, isBinaryTarget: false };
}

export function pickLatestBaselineTag(
  tags: readonly VaultBaselineTagItem[],
  mainHeadOid?: string | null,
): VaultBaselineTagItem | null {
  if (!tags.length) return null;
  if (mainHeadOid) {
    const exact = tags.find((t) => t.commitOid === mainHeadOid);
    if (exact) return exact;
  }
  return [...tags].sort((a, b) => {
    const ta = Date.parse(a.createdAt || '');
    const tb = Date.parse(b.createdAt || '');
    if (Number.isFinite(tb) && Number.isFinite(ta) && tb !== ta) return tb - ta;
    return b.tagName.localeCompare(a.tagName);
  })[0];
}

export function findBranchForBaselineTag(
  branches: readonly VaultBranchRecord[],
  tag: VaultBaselineTagItem,
): VaultBranchRecord | null {
  const targetOid = String(tag.commitOid ?? '').trim().toLowerCase();
  if (!targetOid) return null;
  const matched = branches.filter(
    (b) => String(b.head_oid ?? '').trim().toLowerCase() === targetOid,
  );
  if (matched.length === 0) return null;
  return matched.find((b) => b.branch_name === 'main') ?? matched[0];
}

export function formatRoleChineseLabel(role?: string | null): string {
  const key = String(role ?? '').trim().toLowerCase();
  if (!key) return '研发成员';
  const map: Record<string, string> = {
    root: '系统管理员',
    admin: '系统管理员',
    rd_admin: '研发管理员',
    plm_admin: '工程数据管理员',
    rd_builder: '研发架构师',
    doc_control: '文控专员',
    qa_lead: '质量负责人',
    quality_admin: '质量管理员',
    rd_engineer: '研发工程师',
    rd_lead: '研发负责人',
    rd_viewer: '只读访客',
    pmo: '项目管理',
  };
  return map[key] ?? '研发成员';
}

export function formatMergeStatusLabel(status: string): string {
  const map: Record<string, string> = {
    open: '待评审',
    in_review: '评审中',
    approved: '待发布基线',
    publishing: '发布中',
    published: '已冻结发布',
    rejected: '已退回',
  };
  return map[status] ?? '处理中';
}

export function formatConfidentialityLabel(level?: string): string {
  const map: Record<string, string> = {
    public: '公开',
    internal: '内部受控',
    pending_review: '待定密',
    secret: '高密受控',
  };
  return map[String(level ?? '').toLowerCase()] ?? '内部受控';
}

export function isEncryptedUploadBlockedError(err: unknown): boolean {
  if (err instanceof PlmApiError && err.code === 'ENCRYPTED_HEADER_BLOCKED') return true;
  if (err && typeof err === 'object' && 'code' in err && (err as { code?: unknown }).code === 'ENCRYPTED_HEADER_BLOCKED') {
    return true;
  }
  return false;
}

export function formatFriendlyVaultError(err: unknown, fallback: string): string {
  if (isEncryptedUploadBlockedError(err)) {
    return '检测到终端加密文件头，系统已拦截入库。请先在可信设计终端导出明文受控版后再上传。';
  }
  if (err instanceof Error && err.message.trim()) {
    return err.message
      .replace(/\bgit\+lfs\b/gi, '受控版本引擎')
      .replace(/\bgit\b/gi, '版本内核')
      .replace(/\bcommit\b/gi, '提交记录')
      .replace(/\bmerge request\b/gi, '合并评审单')
      .replace(/\blfs\b/gi, '大文件存储')
      .replace(/\bpointer\b/gi, '索引')
      .replace(/\bsha256\b/gi, '内容指纹')
      .replace(/\brebase\b/gi, '变基同步')
      .replace(/\bclone\b/gi, '检出副本');
  }
  return fallback;
}

export async function fetchPlmVaultSpaceOverview(params: {
  spaceKey?: string;
  tag?: string;
}): Promise<VaultSpaceOverviewResponse> {
  const { data } = await requestAction<VaultSpaceOverviewResponse>({
    action: 'plmVaultSpaceOverview',
    method: 'GET',
    params,
  });
  return data;
}

export async function createPlmVaultBranch(input: {
  spaceKey: string;
  branchName: string;
  baseBranch?: string;
  packageCode?: string;
  productCode?: string;
  description?: string;
}): Promise<{ branch: VaultBranchRecord }> {
  const { data } = await requestAction<{ branch: VaultBranchRecord }>({
    action: 'plmVaultBranchCreate',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function fetchPlmVaultBranchDiff(params: {
  spaceKey: string;
  sourceBranch?: string;
  targetBranch?: string;
  tag?: string;
}): Promise<VaultBranchDiffResponse> {
  const { data } = await requestAction<VaultBranchDiffResponse>({
    action: 'plmVaultBranchDiff',
    method: 'GET',
    params,
  });
  return data;
}

export async function lockPlmVaultFile(input: {
  spaceKey: string;
  branchName?: string;
  filePath: string;
  reason?: string;
  ttlMinutes?: number;
}): Promise<{ lock: VaultLockRecord }> {
  const { data } = await requestAction<{ lock: VaultLockRecord }>({
    action: 'plmVaultFileLock',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function unlockPlmVaultFile(input: {
  spaceKey?: string;
  filePath?: string;
  lockToken?: string;
  force?: boolean;
}): Promise<{ released: boolean }> {
  const { data } = await requestAction<{ released: boolean }>({
    action: 'plmVaultFileUnlock',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function commitPlmVaultFile(input: {
  spaceKey: string;
  branchName: string;
  filePath: string;
  message: string;
  packageCode?: string;
  expectedHeadOid?: string;
  confidentiality?: VaultConfidentiality;
  contentBase64?: string;
  contentText?: string;
}): Promise<{ commitOid: string; filePath: string; branchName: string }> {
  const { data } = await requestAction<{ commitOid: string; filePath: string; branchName: string }>({
    action: 'plmVaultCommitFile',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function createPlmVaultMergeRequest(input: {
  spaceKey: string;
  sourceBranch: string;
  targetBranch?: string;
  title: string;
  description?: string;
}): Promise<{ mergeRequest: VaultMergeRequestRecord }> {
  const { data } = await requestAction<{ mergeRequest: VaultMergeRequestRecord }>({
    action: 'plmVaultMergeRequestCreate',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function decidePlmVaultMergeRequest(input: {
  mrCode: string;
  filePath: string;
  decision: VaultBinaryDecisionValue;
  note?: string;
  expectedLockVersion?: number;
}): Promise<{ mergeRequest: VaultMergeRequestRecord }> {
  const { data } = await requestAction<{ mergeRequest: VaultMergeRequestRecord }>({
    action: 'plmVaultMergeRequestDecide',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function signoffPlmVaultMergeRequest(input: {
  mrCode: string;
  party: VaultSignoffParty;
  decision: 'approved' | 'rejected';
  comment?: string;
  expectedLockVersion?: number;
}): Promise<{ mergeRequest: VaultMergeRequestRecord }> {
  const { data } = await requestAction<{ mergeRequest: VaultMergeRequestRecord }>({
    action: 'plmVaultMergeRequestSignoff',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function publishPlmVaultMergeRequest(input: {
  mrCode: string;
  baselineTag: string;
  message?: string;
  expectedTargetHeadOid?: string;
  expectedLockVersion?: number;
}): Promise<{ mergeRequest: VaultMergeRequestRecord; baselineTag: string }> {
  const { data } = await requestAction<{ mergeRequest: VaultMergeRequestRecord; baselineTag: string }>({
    action: 'plmVaultMergeRequestPublish',
    method: 'POST',
    data: input,
  });
  return data;
}

export async function fetchPlmVaultSecurityPosture(params: {
  spaceKey?: string;
}): Promise<VaultSecurityPostureResponse> {
  const { data } = await requestAction<VaultSecurityPostureResponse>({
    action: 'plmVaultSecurityPosture',
    method: 'GET',
    params,
  });
  return data;
}
