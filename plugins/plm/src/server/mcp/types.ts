import { z } from 'zod';
import {
  RD_BLUEPRINT_ROLES,
  RD_FINANCIAL_VIEW_ROLES,
} from '../../shared/access-control';
import { WORKBENCH_WRITE_ALLOWED_ROLES } from '../../shared/access-control/roles';
import {
  PRODUCT_WORKBENCH_READ_ROLES,
  PRODUCT_WORKBENCH_WRITE_ROLES,
} from '../../shared/product-workbench/types';
import { defaultPolicyRoles } from '../rbac-policy';

export const MCP_PROTOCOL_VERSION = '2025-03-26' as const;
export const MCP_SERVER_NAME = 'rd-workbench' as const;
export const MCP_SERVER_VERSION = '2.2.80' as const;
export const MCP_ENDPOINT_PATH = '/mcp' as const;

export const MCP_ALLOWED_TTL_DAYS = [30, 90, 180, 365] as const;
export type McpAllowedTtlDays = (typeof MCP_ALLOWED_TTL_DAYS)[number];

export const MCP_MAX_ACTIVE_KEYS_PER_USER = 10;
export const MCP_DEFAULT_TOOL_TIMEOUT_MS = 15_000;
export const MCP_MAX_TOOL_TIMEOUT_MS = 50_000;

// Defaults for the static tool catalog. Session checks use the mcp.admin policy.
export const MCP_ADMIN_GOVERNANCE_ROLES = defaultPolicyRoles('mcp.admin');

export const IPD_AGENT_ROLE = 'rd_ipd_agent';

export const MCP_READ_ALLOWED_ROLES: ReadonlySet<string> = new Set([
  ...RD_BLUEPRINT_ROLES,
  ...defaultPolicyRoles('ipd.read'),
  ...PRODUCT_WORKBENCH_READ_ROLES,
  ...RD_FINANCIAL_VIEW_ROLES,
  'pmo',
  'viewer',
  'readonly',
  'mcp_readonly',
].filter(role => role !== 'planning_reader'));

export const MCP_WRITE_ALLOWED_ROLES: ReadonlySet<string> = new Set([
  ...WORKBENCH_WRITE_ALLOWED_ROLES,
]);

export const MCP_PRODUCT_WRITE_ALLOWED_ROLES: ReadonlySet<string> = new Set([
  ...PRODUCT_WORKBENCH_WRITE_ROLES,
]);

export const MCP_ACTION_KINDS = ['read', 'write', 'protocol', 'admin_revoke'] as const;
export type McpActionKind = (typeof MCP_ACTION_KINDS)[number];

export const MCP_AUDIT_STATUSES = ['ok', 'denied', 'error'] as const;
export type McpAuditStatus = (typeof MCP_AUDIT_STATUSES)[number];

export type McpKeyStatus = 'active' | 'revoked' | 'expired';

export class McpServiceError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(
    code: string,
    status: number,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'McpServiceError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export interface McpApiKeyInternalRecord {
  id: number;
  keyId: string;
  keyPrefix: string;
  secretHash: string;
  userId: string;
  name: string;
  expiresAt: string;
  revokedAt: string | null;
  revokedBy: string | null;
  revokeReason: string;
  lastUsedAt: string | null;
  callCount: number;
  createdAt: string;
}

export interface McpApiKeyPublicRecord {
  id: number;
  keyId: string;
  keyPrefix: string;
  userId: string;
  name: string;
  status: McpKeyStatus;
  expiresAt: string;
  revokedAt: string | null;
  revokedBy: string | null;
  revokeReason: string;
  lastUsedAt: string | null;
  callCount: number;
  createdAt: string;
}

export interface McpAdminApiKeyRecord extends McpApiKeyPublicRecord {
  userDisplayName: string;
  userRoles: string[];
}

export interface McpAuditLogRecord {
  id: number;
  keyId: string;
  userId: string;
  toolName: string;
  actionKind: McpActionKind;
  targetEntity: string;
  targetId: string;
  status: McpAuditStatus;
  deniedReason: string;
  durationMs: number;
  createdAt: string;
}

export interface McpAuthenticatedContext {
  username?: unknown;
  email?: unknown;
  feishu_open_id?: unknown;
  openId?: unknown;
  keyId: string;
  keyPrefix: string;
  keyName: string;
  userId: string;
  numericUserId: number | null;
  displayName: string;
  roles: string[];
  canRead: boolean;
  canWrite: boolean;
  canWriteProduct: boolean;
  canViewFinancials: boolean;
  canManageTeam: boolean;
}

export interface McpSessionActor {
  userId: string;
  numericUserId: number | null;
  displayName: string;
  roles: string[];
  rolesVerifiedFromDb: boolean;
  canManageTeam: boolean;
  canViewFinancials: boolean;
  canWrite: boolean;
  canWriteProduct: boolean;
}

export const McpKeyCreateInputSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, '密钥名称不能为空')
      .max(80, '密钥名称不能超过 80 个字符'),
    ttlDays: z
      .number()
      .int()
      .refine(
        (v): v is McpAllowedTtlDays =>
          (MCP_ALLOWED_TTL_DAYS as readonly number[]).includes(v),
        { message: '密钥有效期仅支持 30 / 90 / 180 / 365 天' },
      ),
  })
  .strict();

export type McpKeyCreateInput = z.infer<typeof McpKeyCreateInputSchema>;

export const McpKeyRevokeInputSchema = z
  .object({
    keyId: z
      .string()
      .trim()
      .regex(/^[a-f0-9]{16}$/, '密钥标识（keyId）格式无效'),
    reason: z.string().trim().max(200, '吊销原因不能超过 200 个字符').optional().default(''),
  })
  .strict();

export type McpKeyRevokeInput = z.infer<typeof McpKeyRevokeInputSchema>;

export interface McpAuditListFilter {
  userId?: string;
  keyId?: string;
  status?: McpAuditStatus;
  toolName?: string;
  actionKind?: McpActionKind;
  limit?: number;
  offset?: number;
}

export interface McpAdminKeysListFilter {
  userId?: string;
  status?: McpKeyStatus;
  q?: string;
  limit?: number;
  offset?: number;
}
