import { z } from 'zod';

// ==================== Domain Enums & Constants ====================

export const DRAWING_DIFF_KINDS = ['pdf_2d', 'dxf_2d', 'ecad_sch', 'ecad_pcb'] as const;
export type DrawingDiffKind = (typeof DRAWING_DIFF_KINDS)[number];
export const DrawingDiffKindSchema = z.enum(DRAWING_DIFF_KINDS);

export const DRAWING_DIFF_LAYERS = [
  'overlay',
  'base_only',
  'compare_only',
  'netlist_diff',
] as const;
export type DrawingDiffLayer = (typeof DRAWING_DIFF_LAYERS)[number];
export const DrawingDiffLayerSchema = z.enum(DRAWING_DIFF_LAYERS);

export const DRAWING_MARKUP_SEVERITIES = ['info', 'minor', 'major', 'critical'] as const;
export type DrawingMarkupSeverity = (typeof DRAWING_MARKUP_SEVERITIES)[number];
export const DrawingMarkupSeveritySchema = z.enum(DRAWING_MARKUP_SEVERITIES);

export const DRAWING_MARKUP_STATUSES = [
  'open',
  'resolved',
  'converted_defect',
  'converted_ecr',
] as const;
export type DrawingMarkupStatus = (typeof DRAWING_MARKUP_STATUSES)[number];
export const DrawingMarkupStatusSchema = z.enum(DRAWING_MARKUP_STATUSES);

export const DRAWING_VIEW_MODES = ['overlay', 'swipe', 'base_only', 'compare_only'] as const;
export type DrawingViewMode = (typeof DRAWING_VIEW_MODES)[number];

export const ECAD_DIFF_CHANGE_TYPES = [
  'added',
  'removed',
  'value_changed',
  'footprint_changed',
  'net_changed',
  'placement_changed',
] as const;
export type EcadDiffChangeType = (typeof ECAD_DIFF_CHANGE_TYPES)[number];

const drawingDiffPolicy = {
  docControl: ['doc_control', 'plm_admin', 'root'] as const,
  write: [
    'rd_engineer',
    'hw_engineer',
    'me_engineer',
    'qa_engineer',
    'rd_builder',
    'rd_member',
    'member',
    'pdt_manager',
    'doc_control',
    'plm_admin',
    'admin',
    'root',
  ] as const,
  convert: [
    'rd_engineer',
    'hw_engineer',
    'me_engineer',
    'qa_engineer',
    'pdt_manager',
    'doc_control',
    'plm_admin',
    'admin',
    'root',
  ] as const,
  manageAnyMarkup: [
    'pdt_manager',
    'qa_engineer',
    'doc_control',
    'plm_admin',
    'admin',
    'root',
  ] as const,
};

// ==================== Operation-Level RBAC Role Sets ====================

export const DRAWING_DIFF_DOC_CONTROL_ROLES = drawingDiffPolicy.docControl;

export const DRAWING_DIFF_WRITE_ROLES = drawingDiffPolicy.write;

export const DRAWING_DIFF_CONVERT_ROLES = drawingDiffPolicy.convert;

export const DRAWING_DIFF_MANAGE_ANY_MARKUP_ROLES = drawingDiffPolicy.manageAnyMarkup;

// ==================== Strict Resource & Serialization Limits ====================

export const MAX_DRAWING_DIFF_INPUT_BYTES = 5 * 1024 * 1024; // 5 MiB total request budget
export const MAX_ECAD_ITEMS = 20_000;
export const MAX_ECAD_NETS_PER_ITEM = 128;
export const MAX_ECAD_PIN_NETS_KEYS = 256;
export const MAX_ECAD_TOTAL_NET_EDGES = 100_000;
export const MAX_ECAD_DIFF_ITEMS = 500;
export const MAX_ECAD_SUMMARY_NETS_PER_ITEM = 32;
export const MAX_DIFF_SUMMARY_JSON_BYTES = 512 * 1024; // 512 KiB max serialized summary JSONB

// ==================== Chinese Display Labels ====================

export const DRAWING_DIFF_KIND_LABELS: Record<DrawingDiffKind, string> = {
  pdf_2d: 'PDF 2D 工程图',
  dxf_2d: 'DXF 2D 工程图',
  ecad_sch: 'ECAD 原理图',
  ecad_pcb: 'ECAD PCB 布局',
};

export const DRAWING_DIFF_LAYER_LABELS: Record<DrawingDiffLayer, string> = {
  overlay: '红蓝叠加层',
  base_only: '仅基准版（红）',
  compare_only: '仅新版（蓝）',
  netlist_diff: '网表/位号差异层',
};

export const DRAWING_VIEW_MODE_LABELS: Record<DrawingViewMode, string> = {
  overlay: '红蓝叠加',
  swipe: '卷帘对比',
  base_only: '仅基准版(红)',
  compare_only: '仅新版(蓝)',
};

export const DRAWING_MARKUP_SEVERITY_LABELS: Record<DrawingMarkupSeverity, string> = {
  info: '提示',
  minor: '轻微',
  major: '重要',
  critical: '严重',
};

export const DRAWING_MARKUP_STATUS_LABELS: Record<DrawingMarkupStatus, string> = {
  open: '待处理',
  resolved: '已解决',
  converted_defect: '已转缺陷',
  converted_ecr: '已转 ECR',
};

export const ECAD_CHANGE_TYPE_LABELS: Record<EcadDiffChangeType, string> = {
  added: '新增器件',
  removed: '删除器件',
  value_changed: '参数值变更',
  footprint_changed: '封装变更',
  net_changed: '网络连接变更',
  placement_changed: '布局坐标变更',
};

// ==================== Structured Diff Summary Models ====================

export interface DrawingFileSnapshotMeta {
  id: number;
  file_id: string;
  file_name: string;
  sap_code: string;
  doc_master_id: string | null;
  drawing_no: string | null;
  version: string;
  major_rev: string;
  minor_iter: number;
  lifecycle: string;
  size_bytes: number;
  sha256_short: string;
  drawing_package_id: string | null;
  signoff_locked: boolean;
}

export interface DxfLayerDiffItem {
  layer: string;
  base_count: number;
  compare_count: number;
  delta: number;
  change_type: 'added' | 'removed' | 'modified' | 'unchanged';
}

export interface DxfEntityChangeItem {
  change_type: 'added' | 'removed';
  entity_type: string;
  layer: string;
  label: string;
  x?: number;
  y?: number;
  x2?: number;
  y2?: number;
}

export interface DxfDiffSummary {
  base_entity_total: number;
  compare_entity_total: number;
  added_entity_count: number;
  removed_entity_count: number;
  unchanged_entity_count: number;
  base_layer_count: number;
  compare_layer_count: number;
  entity_type_deltas: Record<string, { base: number; compare: number; delta: number }>;
  layer_diffs: DxfLayerDiffItem[];
  changed_entities: DxfEntityChangeItem[];
  truncated: boolean;
}

export interface EcadPlacementSnapshot {
  layer: string | null;
  x: number | null;
  y: number | null;
  rotation: number | null;
}

export interface EcadComponentItem {
  refdes: string;
  value: string;
  footprint: string;
  part_no?: string;
  nets?: string[];
  pin_nets?: Record<string, string>;
  layer?: string;
  x?: number;
  y?: number;
  rotation?: number;
}

export const EcadComponentItemSchema = z.object({
  refdes: z.string().trim().min(1).max(64),
  value: z.string().trim().max(200).default(''),
  footprint: z.string().trim().max(200).default(''),
  part_no: z.string().trim().max(120).optional(),
  nets: z.array(z.string().trim().min(1).max(120)).max(MAX_ECAD_NETS_PER_ITEM).optional(),
  pin_nets: z
    .record(z.string().trim().min(1).max(64), z.string().trim().max(120))
    .refine(
      (rec) => Object.keys(rec).length <= MAX_ECAD_PIN_NETS_KEYS,
      `pin_nets 引脚数不得超过 ${MAX_ECAD_PIN_NETS_KEYS}`,
    )
    .optional(),
  layer: z.string().trim().max(64).optional(),
  x: z.number().finite().optional(),
  y: z.number().finite().optional(),
  rotation: z.number().finite().optional(),
});

export interface EcadDiffItem {
  refdes: string;
  change_type: EcadDiffChangeType;
  changed_fields: Array<'value' | 'footprint' | 'nets' | 'placement'>;
  base_value: string | null;
  compare_value: string | null;
  base_footprint: string | null;
  compare_footprint: string | null;
  base_nets: string[];
  compare_nets: string[];
  base_placement?: EcadPlacementSnapshot | null;
  compare_placement?: EcadPlacementSnapshot | null;
  summary: string;
}

export interface EcadDiffSummary {
  base_count: number;
  compare_count: number;
  added_count: number;
  removed_count: number;
  value_changed_count: number;
  footprint_changed_count: number;
  net_changed_count: number;
  placement_changed_count: number;
  unchanged_count: number;
  placement_data_present: boolean;
  analysis_scope: 'bom_netlist_only' | 'bom_netlist_and_placement';
  items: EcadDiffItem[];
  truncated: boolean;
}

export type VersionProgression = 'upgrade' | 'downgrade' | 'same' | 'cross_document';
export type DiffAnalysisSource = 'inline' | 'vault_file' | 'metadata_only';

export interface PdfMetaDiffSummary {
  same_doc_master: boolean;
  same_sap_code: boolean;
  version_progression: VersionProgression;
  size_delta_bytes: number;
  sha256_changed: boolean;
  page_count_hint: number;
  base_page_count: number | null;
  compare_page_count: number | null;
}

export interface DrawingDiffSummaryPayload {
  kind: DrawingDiffKind;
  analysis_source: DiffAnalysisSource;
  has_visual_preview: boolean;
  base_preview_url: string | null;
  compare_preview_url: string | null;
  base_preview_mime?: string | null;
  compare_preview_mime?: string | null;
  analyzed_at: string;
  base_file: DrawingFileSnapshotMeta;
  compare_file: DrawingFileSnapshotMeta;
  version_chain: PdfMetaDiffSummary;
  dxf?: DxfDiffSummary;
  ecad?: EcadDiffSummary;
  summary_truncated?: boolean;
  warnings: string[];
}

// ==================== Persistent Entity Records ====================

export type LinkedDefectTable = 'rd_ipd_issues' | 'rd_plm_quality_issues';

export interface Drawing2dMarkupRecord {
  id: number;
  base_file_id: number;
  compare_file_id: number | null;
  drawing_kind: DrawingDiffKind;
  page_number: number;
  x_ratio: number;
  y_ratio: number;
  width_ratio: number | null;
  height_ratio: number | null;
  diff_layer: DrawingDiffLayer;
  severity: DrawingMarkupSeverity;
  title: string;
  comment_text: string;
  status: DrawingMarkupStatus;
  linked_defect_id: number | null;
  linked_defect_table: LinkedDefectTable | null;
  linked_ecr_id: number | null;
  author_user_id: number;
  author_name: string;
  lock_version: number;
  created_at: string;
  updated_at: string;
}

export interface DrawingDiffSessionRecord {
  id: number;
  base_file_id: number;
  compare_file_id: number;
  drawing_kind: DrawingDiffKind;
  diff_summary_json: DrawingDiffSummaryPayload;
  created_by_user_id: number;
  created_by_name: string;
  created_at: string;
}

export interface DrawingCandidateFile {
  id: number;
  file_id: string;
  file_name: string;
  sap_code: string;
  doc_master_id: string | null;
  drawing_no: string | null;
  version: string;
  major_rev: string;
  minor_iter: number;
  lifecycle: string;
  drawing_kind: DrawingDiffKind;
  size_bytes: number;
  drawing_package_id: string | null;
  signoff_locked: boolean;
  accessible: boolean;
  uploaded_at: string | null;
  preview_url: string | null;
  preview_mime?: string | null;
}

// ==================== Input Validation Schemas ====================

export const AnalyzeDrawingDiffInputSchema = z.object({
  base_file_id: z.coerce.number().int().positive(),
  compare_file_id: z.coerce.number().int().positive(),
  drawing_kind: DrawingDiffKindSchema.optional(),
  base_content: z.string().optional(),
  compare_content: z.string().optional(),
  base_ecad_items: z.array(EcadComponentItemSchema).max(MAX_ECAD_ITEMS).optional(),
  compare_ecad_items: z.array(EcadComponentItemSchema).max(MAX_ECAD_ITEMS).optional(),
  save_session: z.boolean().optional().default(true),
});
export type AnalyzeDrawingDiffInput = z.input<typeof AnalyzeDrawingDiffInputSchema>;

export const CreateDrawingMarkupInputSchema = z.object({
  base_file_id: z.coerce.number().int().positive(),
  compare_file_id: z.coerce.number().int().positive().nullable().optional(),
  drawing_kind: DrawingDiffKindSchema,
  page_number: z.coerce.number().int().min(1).max(2000).optional().default(1),
  x_ratio: z.coerce.number().finite().min(0).max(1),
  y_ratio: z.coerce.number().finite().min(0).max(1),
  width_ratio: z.coerce.number().finite().min(0).max(1).nullable().optional(),
  height_ratio: z.coerce.number().finite().min(0).max(1).nullable().optional(),
  diff_layer: DrawingDiffLayerSchema.optional().default('overlay'),
  severity: DrawingMarkupSeveritySchema.optional().default('minor'),
  title: z.string().trim().min(1, '批注标题不能为空').max(200),
  comment_text: z.string().trim().max(4000).optional().default(''),
});
export type CreateDrawingMarkupInput = z.input<typeof CreateDrawingMarkupInputSchema>;

export const UpdateDrawingMarkupStatusInputSchema = z.object({
  id: z.coerce.number().int().positive(),
  status: z.enum(['open', 'resolved']),
  expected_lock_version: z.coerce.number().int().min(1),
  resolution_note: z.string().trim().max(2000).optional(),
});
export type UpdateDrawingMarkupStatusInput = z.input<typeof UpdateDrawingMarkupStatusInputSchema>;

export const ConvertMarkupToDefectInputSchema = z.object({
  id: z.coerce.number().int().positive(),
  expected_lock_version: z.coerce.number().int().min(1),
  target_table: z.enum(['rd_ipd_issues', 'rd_plm_quality_issues']).optional().default('rd_ipd_issues'),
  project_id: z.string().trim().max(120).optional(),
  owner_name: z.string().trim().max(120).optional(),
});
export type ConvertMarkupToDefectInput = z.input<typeof ConvertMarkupToDefectInputSchema>;

export const ConvertMarkupToEcrInputSchema = z.object({
  id: z.coerce.number().int().positive(),
  expected_lock_version: z.coerce.number().int().min(1),
  reason_type: z
    .enum(['降本', '品质整改', '供应替代', '客户定制', '工艺优化'])
    .optional()
    .default('品质整改'),
  safety_impact_flag: z.boolean().optional().default(false),
  eval_note: z.string().trim().max(600).optional(),
});
export type ConvertMarkupToEcrInput = z.input<typeof ConvertMarkupToEcrInputSchema>;

// ==================== List / Response Contracts ====================

export interface ListDrawingMarkupsFilter {
  base_file_id?: number;
  compare_file_id?: number;
  drawing_kind?: DrawingDiffKind | 'ALL';
  page_number?: number;
  diff_layer?: DrawingDiffLayer | 'ALL';
  severity?: DrawingMarkupSeverity | 'ALL';
  status?: DrawingMarkupStatus | 'ALL';
  page?: number;
  pageSize?: number;
  cursor?: number;
}

export interface DrawingMarkupListResponse {
  rows: Drawing2dMarkupRecord[];
  total: number;
  page: number;
  pageSize: number;
  hasMore?: boolean;
  nextCursor?: number | null;
  countsByStatus: Record<DrawingMarkupStatus, number>;
  countsBySeverity: Record<DrawingMarkupSeverity, number>;
}

export interface DrawingDiffSessionListResponse {
  rows: DrawingDiffSessionRecord[];
  total: number;
  page: number;
  pageSize: number;
  hasMore?: boolean;
  nextCursor?: number | null;
}

export interface DrawingCompareCandidatesResponse {
  rows: DrawingCandidateFile[];
  total: number;
  page: number;
  pageSize: number;
  hasMore?: boolean;
  nextCursor?: number | null;
}

export interface AnalyzeDrawingDiffResponse {
  session: DrawingDiffSessionRecord | null;
  summary: DrawingDiffSummaryPayload;
}

export interface ConvertMarkupToDefectResponse {
  markup: Drawing2dMarkupRecord;
  defect_id: number;
  defect_code: string;
  target_table: LinkedDefectTable;
}

export interface ConvertMarkupToEcrResponse {
  markup: Drawing2dMarkupRecord;
  ecr_id: number;
  ecr_no: string;
  safety_impact_flag: boolean;
  affected_products_count: number;
}
