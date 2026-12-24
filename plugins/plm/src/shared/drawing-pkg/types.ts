import { z } from 'zod';

// ==================== Controlled Stage Stamps & Statuses ====================

export const STAGE_STAMPS = ['sample', 'trial', 'formal'] as const;
export type StageStamp = (typeof STAGE_STAMPS)[number];
export const StageStampSchema = z.enum(STAGE_STAMPS);

export const STAMP_LEVELS = ['none', 'sample', 'trial', 'formal'] as const;
export type StampLevel = (typeof STAMP_LEVELS)[number];
export const StampLevelSchema = z.enum(STAMP_LEVELS);

export const DRAWING_PACKAGE_STATUSES = [
  'draft',
  'in_signoff',
  'approved',
  'released',
  'superseded',
] as const;
export type DrawingPackageStatus = (typeof DRAWING_PACKAGE_STATUSES)[number];
export const DrawingPackageStatusSchema = z.enum(DRAWING_PACKAGE_STATUSES);

export const SIGNOFF_DECISIONS = ['pending', 'approved', 'rejected'] as const;
export type SignoffDecision = (typeof SIGNOFF_DECISIONS)[number];
export const SignoffDecisionSchema = z.enum(SIGNOFF_DECISIONS);

const drawingPkgPolicy = {
  docControl: ['doc_control', 'plm_admin', 'root'] as const,
};

export const DOC_CONTROL_ROLES = drawingPkgPolicy.docControl;

export const STAGE_STAMP_LABELS: Record<StageStamp, string> = {
  sample: 'SAMPLE 样机受控',
  trial: 'TRIAL 试产受控',
  formal: 'FORMAL 量产受控',
};

export const STAGE_STAMP_SHORT_LABELS: Record<StageStamp, string> = {
  sample: '样机受控',
  trial: '试产受控',
  formal: '量产受控',
};

export const DRAWING_PACKAGE_STATUS_LABELS: Record<DrawingPackageStatus, string> = {
  draft: '草稿',
  in_signoff: '会签中',
  approved: '已批准',
  released: '已签发',
  superseded: '已替代',
};

export const SIGNOFF_DECISION_LABELS: Record<SignoffDecision, string> = {
  pending: '待会签',
  approved: '已批准',
  rejected: '已退回',
};

export const DEFAULT_CRAFT_FOLDERS = ['零件', '组件', '装配图'] as const;

export const HARDWARE_CRAFT_FOLDERS = [
  '原理图',
  'PCB',
  'Gerber',
  '装配与坐标',
  '制板要求',
] as const;

export const DRAWING_PACKAGE_TEMPLATES = ['structural', 'hardware'] as const;
export type DrawingPackageTemplate = (typeof DRAWING_PACKAGE_TEMPLATES)[number];

export const DRAWING_PACKAGE_TEMPLATE_LABELS: Record<DrawingPackageTemplate, string> = {
  structural: '结构图纸包（零件 / 组件 / 装配图）',
  hardware: '硬件图档包（原理图 / PCB / Gerber / 装配与坐标 / 制板要求）',
};

export const DRAWING_PACKAGE_TEMPLATE_FOLDERS: Record<
  DrawingPackageTemplate,
  readonly string[]
> = {
  structural: DEFAULT_CRAFT_FOLDERS,
  hardware: HARDWARE_CRAFT_FOLDERS,
};

export const DRAWING_DISCIPLINES = ['all', 'structural', 'hardware'] as const;
export type DrawingDiscipline = (typeof DRAWING_DISCIPLINES)[number];

export const DRAWING_DISCIPLINE_LABELS: Record<DrawingDiscipline, string> = {
  all: '全部专业',
  structural: '结构图档',
  hardware: '硬件图档',
};

export const DRAWING_PURPOSES = [
  'all',
  'ecad_sch',
  'ecad_pcb',
  'ecad_gerber',
  'ecad_assembly',
  'ecad_fab_spec',
  'structural_cad',
] as const;
export type DrawingPurpose = (typeof DRAWING_PURPOSES)[number];

export const DRAWING_PURPOSE_LABELS: Record<DrawingPurpose, string> = {
  all: '全部用途',
  ecad_sch: '原理图',
  ecad_pcb: 'PCB 版图',
  ecad_gerber: 'Gerber 制板',
  ecad_assembly: '装配与坐标',
  ecad_fab_spec: '制板要求',
  structural_cad: '结构件 / 装配图',
};

const STRUCTURAL_FOLDER_RE = /板框|机加|注塑|钣金/;
const HARDWARE_FOLDER_RE = /原理图|pcb|gerber|坐标|制板|ecad|硬件|贴片|光绘/i;

export function inferPackageDiscipline(
  pkg: Pick<DrawingPackage, 'craft_folders' | 'package_name' | 'discipline'>,
): 'structural' | 'hardware' {
  if (pkg.discipline === 'hardware' || pkg.discipline === 'structural') return pkg.discipline;
  const hardwareHint = (text: string) =>
    !STRUCTURAL_FOLDER_RE.test(text) && HARDWARE_FOLDER_RE.test(text);
  return pkg.craft_folders.some(hardwareHint) || hardwareHint(pkg.package_name)
    ? 'hardware'
    : 'structural';
}

export function matchesPackagePurpose(
  pkg: Pick<DrawingPackage, 'craft_folders' | 'package_name' | 'discipline'>,
  purpose: DrawingPurpose,
): boolean {
  if (purpose === 'all') return true;
  if (purpose === 'structural_cad') {
    return inferPackageDiscipline(pkg) === 'structural';
  }
  if (pkg.discipline === 'structural') return false;
  const haystack = [pkg.package_name, ...pkg.craft_folders]
    .filter((text) => !STRUCTURAL_FOLDER_RE.test(text)).join(' ');
  if (purpose === 'ecad_sch') return /原理图|schematic|\bsch\b/i.test(haystack);
  if (purpose === 'ecad_pcb') return /\bpcb\b|版图|layout/i.test(haystack);
  if (purpose === 'ecad_gerber') return /gerber|光绘/i.test(haystack);
  if (purpose === 'ecad_assembly') return /装配与坐标|坐标|位号|贴片|\bsmt\b/i.test(haystack);
  if (purpose === 'ecad_fab_spec') return /制板要求|工艺要求|阻抗|叠层/i.test(haystack);
  return true;
}

// ==================== Strict Path-Safe Identifier Validators ====================

export const SAFE_IDENTIFIER_RE = /^[A-Za-z0-9._-]{1,80}$/;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_RE = /[\x00-\x1f\x7f]/;

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

export function isSafeIdentifier(value: string): boolean {
  if (!SAFE_IDENTIFIER_RE.test(value)) return false;
  if (value === '.' || value === '..' || value.includes('..')) return false;
  if (value.startsWith('.') || value.endsWith('.')) return false;
  return true;
}

export function isSafeFileName(value: string): boolean {
  if (!value || value !== value.trim()) return false;
  if (value === '.' || value === '..' || value.includes('..')) return false;
  if (value.includes('/') || value.includes('\\') || CONTROL_CHARS_RE.test(value)) return false;
  if (value.startsWith('.') || value.endsWith('.')) return false;
  if (utf8ByteLength(value) > 255) return false;
  return true;
}

export function isSafeFolderSegment(value: string): boolean {
  if (!value || value !== value.trim()) return false;
  if (value === '.' || value === '..' || value.includes('..')) return false;
  if (value.includes('/') || value.includes('\\') || CONTROL_CHARS_RE.test(value)) return false;
  if (value.startsWith('.') || value.endsWith('.')) return false;
  if (utf8ByteLength(value) > 128) return false;
  return true;
}

export const SafePackageCodeSchema = z
  .string()
  .trim()
  .refine(isSafeIdentifier, {
    message: 'package_code 仅允许字母、数字、点、横杠与下划线（1-80字符），且禁止路径遍历',
  });

export const SafeFileIdSchema = z
  .string()
  .trim()
  .refine(isSafeIdentifier, {
    message: 'file_id 仅允许字母、数字、点、横杠与下划线（1-80字符），且禁止路径遍历',
  });

export const SafeFileNameSchema = z
  .string()
  .refine(isSafeFileName, {
    message: 'file_name 包含非法路径字符、控制字符或超长（>255字节）',
  });

export const SafeCraftFolderSchema = z
  .string()
  .refine(isSafeFolderSegment, {
    message: '工艺子目录名称不可包含路径分隔符、控制字符或遍历片段',
  });

// ==================== Core Domain Schemas ====================

export const ServerStampReceiptSchema = z.object({
  file_id: z.string(),
  stage_stamp: StageStampSchema,
  source_sha256: z.string(),
  stamped_sha256: z.string(),
  stamped_storage_path: z.string(),
  page_count: z.number().int().min(1),
  stamped_at: z.string(),
});

export type ServerStampReceipt = z.infer<typeof ServerStampReceiptSchema>;

export const DrawingPackageSchema = z.object({
  id: z.number().int().positive().optional(),
  package_code: SafePackageCodeSchema,
  product_code: z.string().trim().min(1).max(64),
  product_name: z.string().trim().min(1).max(160),
  package_name: z.string().trim().min(1).max(200),
  discipline: z.enum(DRAWING_PACKAGE_TEMPLATES).nullable().optional(),
  version: z.string().trim().min(1).max(32).default('V0.1'),
  stage_stamp: StageStampSchema,
  status: DrawingPackageStatusSchema.default('draft'),
  craft_folders: z.array(SafeCraftFolderSchema).default([...DEFAULT_CRAFT_FOLDERS]),
  file_count: z.number().int().min(0).default(0),
  owner_user_id: z.string().trim().max(128).default(''),
  owner_name: z.string().trim().min(1).max(128),
  created_by_user_id: z.string().trim().max(128).default(''),
  submitted_by_user_id: z.string().trim().max(128).nullable().optional(),
  signoff_round: z.number().int().min(0).default(0),
  sign_before_download: z.boolean().default(true),
  lock_version: z.number().int().min(1).default(1),
  stamped_digests: z.record(z.string(), ServerStampReceiptSchema).optional(),
  note: z.string().max(2000).nullable().optional(),
  released_at: z.string().nullable().optional(),
  created_at: z.string().optional(),
  updated_at: z.string().optional(),
});

export type DrawingPackage = z.infer<typeof DrawingPackageSchema>;

export const PackageSignoffSchema = z.object({
  id: z.number().int().positive().optional(),
  package_id: SafePackageCodeSchema,
  round: z.number().int().min(1).default(1),
  signer_role: z.string().trim().min(1).max(80),
  signer_user_id: z.string().trim().min(1).max(128),
  signer_name: z.string().trim().min(1).max(128),
  decision: SignoffDecisionSchema.default('pending'),
  comment: z.string().max(1000).nullable().default(null),
  signed_at: z.string().nullable().default(null),
  scope_keyword: z.string().max(80).nullable().optional(),
});

export type PackageSignoff = z.infer<typeof PackageSignoffSchema>;

/**
 * Exact 8 lightweight additive extension fields on `rd_plm_files`
 */
export const RdPlmFileDrawingExtSchema = z.object({
  drawing_package_id: z.string().trim().max(80).nullable().default(null),
  craft_subfolder: z.string().trim().max(80).nullable().default(null),
  drawing_no: z.string().trim().max(120).nullable().default(null),
  cad_format: z.string().trim().max(32).nullable().default(null),
  stamp_level: StampLevelSchema.default('none'),
  stamped_storage_path: z.string().max(512).nullable().default(null),
  signoff_locked: z.boolean().default(true),
  legacy_source_id: z.string().trim().max(255).nullable().default(null),
});

export type RdPlmFileDrawingExt = z.infer<typeof RdPlmFileDrawingExtSchema>;

export const DrawingPackageFileSchema = RdPlmFileDrawingExtSchema.extend({
  file_id: z.string().trim().min(1).max(128),
  file_name: z.string().trim().min(1).max(255),
  sap_code: z.string().trim().max(64).default(''),
  file_category: z.string().trim().max(64).optional(),
  mime_type: z.string().trim().max(160).optional(),
  version: z.string().trim().max(32).default('R0.1'),
  size_bytes: z.number().int().min(0).default(0),
  sha256: z.string().max(128).default(''),
  stamped_sha256: z.string().max(128).nullable().optional(),
  storage_key: z.string().max(512).default(''),
  lifecycle: z.string().max(32).default('WIP'),
  uploaded_by: z.string().max(128).default('结构工程师'),
  uploaded_at: z.string().nullable().optional(),
});

export type DrawingPackageFile = z.infer<typeof DrawingPackageFileSchema>;

// ==================== Service & API Input/Output Schemas ====================

export const CreateDrawingPackageInputSchema = z.object({
  package_code: SafePackageCodeSchema,
  product_code: z.string().trim().min(1).max(64),
  product_name: z.string().trim().min(1).max(160),
  package_name: z.string().trim().min(1).max(200),
  discipline: z.enum(DRAWING_PACKAGE_TEMPLATES).nullable().optional(),
  version: z.string().trim().min(1).max(32).default('V0.1'),
  stage_stamp: StageStampSchema.optional(),
  craft_folders: z.array(SafeCraftFolderSchema).min(1).optional(),
  sign_before_download: z.boolean().default(true),
  note: z.string().max(2000).nullable().optional(),
});

export type CreateDrawingPackageInput = z.input<typeof CreateDrawingPackageInputSchema>;

export const OrganizeCraftFoldersInputSchema = z.object({
  package_code: SafePackageCodeSchema,
  craft_folders: z.array(SafeCraftFolderSchema).min(1),
  expected_lock_version: z.number().int().positive(),
});

export type OrganizeCraftFoldersInput = z.infer<typeof OrganizeCraftFoldersInputSchema>;

/**
 * Client-supplied file attachment input.
 * Deliberately excludes `storage_key` so callers can never inject arbitrary vault paths.
 */
export const DrawingUploadTargetSchema = z.object({
  drawing_package_id: SafePackageCodeSchema,
  craft_subfolder: SafeCraftFolderSchema,
  drawing_no: z.string().trim().max(120).nullable().optional(),
  expected_lock_version: z.number().int().positive(),
}).strict();

export type DrawingUploadTarget = z.infer<typeof DrawingUploadTargetSchema>;

export const AttachDrawingFileInputSchema = z
  .object({
    file_id: SafeFileIdSchema.optional(),
    file_name: SafeFileNameSchema,
    sap_code: z.string().trim().max(64).optional(),
    version: z.string().trim().min(1).max(32).default('R0.1'),
    size_bytes: z.number().int().min(0).default(0),
    sha256: z.string().max(128).default(''),
    content_base64: z.string().max(72_000_000).optional(),
    craft_subfolder: SafeCraftFolderSchema,
    drawing_no: z.string().trim().max(120).nullable().optional(),
    cad_format: z.string().trim().max(32).nullable().optional(),
    legacy_source_id: z.string().trim().max(255).nullable().optional(),
    expected_lock_version: z.number().int().positive().optional(),
  })
  .strict();

export type AttachDrawingFileInput = z.input<typeof AttachDrawingFileInputSchema>;

export const PackageSignerAssignmentSchema = z.object({
  signer_role: z.string().trim().min(1).max(80),
  signer_user_id: z.string().trim().min(1).max(128),
  signer_name: z.string().trim().min(1).max(128),
  scope_keyword: z.string().max(80).nullable().optional(),
});

export type PackageSignerAssignment = z.infer<typeof PackageSignerAssignmentSchema>;

export const SubmitSignoffInputSchema = z
  .object({
    package_code: SafePackageCodeSchema,
    signers: z.array(PackageSignerAssignmentSchema).min(1),
    expected_lock_version: z.number().int().positive().optional(),
  })
  .superRefine((val, ctx) => {
    const seen = new Set<string>();
    val.signers.forEach((signer, idx) => {
      const uid = signer.signer_user_id.trim();
      if (seen.has(uid)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['signers', idx, 'signer_user_id'],
          message: `重复的会签人用户 ID：${uid}`,
        });
      }
      seen.add(uid);
    });
  });

export type SubmitSignoffInput = z.infer<typeof SubmitSignoffInputSchema>;

export const DecideSignoffInputSchema = z.object({
  package_code: SafePackageCodeSchema,
  decision: z.enum(['approved', 'rejected']),
  comment: z.string().max(1000).nullable().optional(),
  signoff_id: z.number().int().positive().optional(),
  expected_lock_version: z.number().int().positive().optional(),
});

export type DecideSignoffInput = z.infer<typeof DecideSignoffInputSchema>;

export interface CraftFolderNode {
  folder_name: string;
  file_count: number;
  files: DrawingPackageFile[];
}

export interface DrawingPackageSummaryCounters {
  total: number;
  draft: number;
  in_signoff: number;
  approved: number;
  released: number;
  superseded: number;
  locked_count: number;
}

export interface DrawingPackagesListResponse {
  items: DrawingPackage[];
  total: number;
  limit: number;
  offset: number;
  counters: DrawingPackageSummaryCounters;
  productCounts: Array<{ code: string; name: string; count: number }>;
  craftFolders: string[];
}

export interface DrawingPackageDetailResponse {
  package: DrawingPackage;
  signoffs: PackageSignoff[];
  signoff_history?: PackageSignoff[];
  files: DrawingPackageFile[];
  craft_tree: CraftFolderNode[];
  download_allowed: boolean;
  download_reason: string;
}

export interface StampedFileSummary {
  file_id: string;
  file_name: string;
  stamp_level: StageStamp;
  stamped_storage_path: string;
  source_sha256: string;
  stamped_sha256: string;
  sha256: string;
  page_count: number;
  already_stamped: boolean;
}

export interface ReleaseDrawingPackageResponse {
  package: DrawingPackage;
  stamped_files: StampedFileSummary[];
}

export interface DownloadAuthorizationResult {
  allowed: true;
  reason:
    | 'released_unlocked'
    | 'approved_unlocked'
    | 'wip_owner_reviewer_inspection'
    | 'lock_disabled';
}

export function inferStageStampFromVersion(version: string): StageStamp {
  const trimmed = version.trim();
  if (/^[VR]?\d+\.\d{2,}$/iu.test(trimmed)) {
    return 'sample';
  }
  const match = /^[VR]?(\d+)/iu.exec(trimmed);
  if (match && Number(match[1]) >= 1) {
    return 'formal';
  }
  return 'trial';
}
