// ==================== Embedded Firmware & HW-FW Software BOM Domain Types ====================

export const FIRMWARE_KINDS = [
  'mcu',
  'dsp',
  'fpga',
  'linux_os',
  'app_pkg',
  'bootloader',
] as const;

export type FirmwareKind = (typeof FIRMWARE_KINDS)[number];

export const FIRMWARE_KIND_LABELS: Record<FirmwareKind, string> = {
  mcu: 'MCU 固件',
  dsp: 'DSP 固件',
  fpga: 'FPGA 比特流',
  linux_os: 'Linux 系统镜像',
  app_pkg: '应用程序包',
  bootloader: 'Bootloader',
};

export const FIRMWARE_LIFECYCLE_STATES = [
  'draft',
  'testing',
  'released',
  'obsolete',
] as const;

export type FirmwareLifecycleState = (typeof FIRMWARE_LIFECYCLE_STATES)[number];

export const FIRMWARE_LIFECYCLE_LABELS: Record<FirmwareLifecycleState, string> = {
  draft: '草稿',
  testing: '测试验证中',
  released: '已发布受控',
  obsolete: '已废止',
};

export const FIRMWARE_LIFECYCLE_TRANSITIONS: Record<
  FirmwareLifecycleState,
  readonly FirmwareLifecycleState[]
> = {
  draft: ['testing'],
  testing: ['draft', 'released'],
  released: ['obsolete'],
  obsolete: [],
};

export const HW_FW_COMPAT_STATUSES = [
  'verified',
  'default_ship',
  'blocked_incompatible',
] as const;

export type HwFwCompatStatus = (typeof HW_FW_COMPAT_STATUSES)[number];

export const HW_FW_COMPAT_STATUS_LABELS: Record<HwFwCompatStatus, string> = {
  default_ship: '出厂默认',
  verified: '已验证兼容',
  blocked_incompatible: '禁止不兼容',
};

const firmwareBomPolicy = {
  releasePrivileged: ['rd_builder', 'admin', 'plm_admin'] as const,
};

/**
 * Controlled roles authorized to release or obsolete embedded firmware images.
 * Checked strictly against canonical DB roles (never client X-Role headers).
 */
export const FIRMWARE_RELEASE_PRIVILEGED_ROLES = firmwareBomPolicy.releasePrivileged;

export const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/i;

export const FIRMWARE_SEMVER_REGEX =
  /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

export function isValidSha256(value: string): boolean {
  return SHA256_HEX_REGEX.test(value.trim());
}

export function normalizeSha256(value: string): string {
  return value.trim().toLowerCase();
}

export function isValidFirmwareSemver(value: string): boolean {
  return FIRMWARE_SEMVER_REGEX.test(value.trim());
}

export function formatFileSizeBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

// ==================== Domain Entities ====================

export interface FirmwareReleaseRecord {
  id: number;
  firmware_code: string;
  version: string;
  target_mcu: string;
  firmware_kind: FirmwareKind;
  file_name: string;
  file_size_bytes: number;
  sha256: string;
  vault_file_id: number | null;
  lifecycle_state: FirmwareLifecycleState;
  release_notes: string;
  released_by_name: string | null;
  released_at: string | null;
  lock_version: number;
  created_by_name: string;
  created_at: string;
  updated_at: string;
}

export interface PlmPartSummary {
  sap_code: string;
  part_name: string;
  product_type: string | null;
  part_rev: string | null;
  part_lifecycle: string | null;
  sap_deletion_flag: boolean;
}

export interface HwFwCompatRecord {
  id: number;
  product_sap_code: string;
  hw_board_sap_code: string;
  hw_rev: string;
  firmware_release_id: number;
  firmware_kind: FirmwareKind;
  compat_status: HwFwCompatStatus;
  min_bootloader_ver: string | null;
  test_report_ref: string | null;
  notes: string;
  lock_version: number;
  created_by_name: string;
  created_at: string;
  updated_at: string;
  firmware?: FirmwareReleaseRecord | null;
}

export interface FirmwareAuditRecord {
  id: number;
  firmware_release_id: number | null;
  compat_id: number | null;
  action: string;
  actor_user_id: number | null;
  actor_name: string;
  detail_json: Record<string, unknown>;
  created_at: string;
}

// ==================== Request & Response Payloads ====================

export interface FirmwareListFilter {
  q?: string;
  firmware_code?: string;
  firmware_kind?: FirmwareKind | 'ALL';
  target_mcu?: string;
  lifecycle_state?: FirmwareLifecycleState | 'ALL';
  page?: number;
  pageSize?: number;
}

export interface FirmwareListResponse {
  rows: FirmwareReleaseRecord[];
  total: number;
  countsByState: Record<FirmwareLifecycleState, number>;
  targetMcus: string[];
}

export interface FirmwareUpsertInput {
  id?: number;
  firmware_code: string;
  version: string;
  target_mcu: string;
  firmware_kind: FirmwareKind;
  file_name: string;
  file_size_bytes: number;
  sha256: string;
  vault_file_id?: number | null;
  release_notes?: string;
  expected_lock_version?: number;
}

export interface FirmwareTransitionInput {
  id: number;
  target_state: FirmwareLifecycleState;
  reason?: string;
  expected_lock_version?: number;
}

export interface HwFwCompatListFilter {
  product_sap_code?: string;
  hw_board_sap_code?: string;
  hw_rev?: string;
  firmware_release_id?: number;
  compat_status?: HwFwCompatStatus | 'ALL';
}

export interface HwFwCompatListResponse {
  rows: HwFwCompatRecord[];
  total: number;
  productSapCodes: string[];
}

export interface HwFwCompatUpsertInput {
  id?: number;
  product_sap_code: string;
  hw_board_sap_code: string;
  hw_rev: string;
  firmware_release_id: number;
  compat_status: HwFwCompatStatus;
  min_bootloader_ver?: string | null;
  test_report_ref?: string | null;
  notes?: string;
  expected_lock_version?: number;
}

export interface HwFwCompatDeleteInput {
  id: number;
  expected_lock_version?: number;
}

export interface ProductSoftwareBomEntry {
  compat_id: number;
  product_sap_code: string;
  hw_board_sap_code: string;
  hw_rev: string;
  compat_status: HwFwCompatStatus;
  min_bootloader_ver: string | null;
  test_report_ref: string | null;
  notes: string;
  lock_version: number;
  firmware: FirmwareReleaseRecord;
}

export interface ProductSoftwareBomBoardGroup {
  hw_board_sap_code: string;
  hw_rev: string;
  board_part?: PlmPartSummary | null;
  default_ship_entries: ProductSoftwareBomEntry[];
  verified_entries: ProductSoftwareBomEntry[];
  blocked_entries: ProductSoftwareBomEntry[];
  has_blocked_warning: boolean;
}

export interface ProductSoftwareBomAlert {
  severity: 'error' | 'warning';
  code:
    | 'BLOCKED_INCOMPATIBLE_FIRMWARE'
    | 'OBSOLETE_FIRMWARE_REFERENCED'
    | 'INACTIVE_OR_DELETED_PART';
  compat_id: number;
  hw_board_sap_code: string;
  hw_rev: string;
  firmware_release_id: number;
  firmware_code: string;
  firmware_version: string;
  firmware_kind: FirmwareKind;
  message: string;
}

export interface ProductSoftwareBomResponse {
  product_sap_code: string;
  product_part?: PlmPartSummary | null;
  generated_at: string;
  summary: {
    total_boards: number;
    total_entries: number;
    default_ship_count: number;
    verified_count: number;
    blocked_count: number;
  };
  boards: ProductSoftwareBomBoardGroup[];
  alerts: ProductSoftwareBomAlert[];
}
