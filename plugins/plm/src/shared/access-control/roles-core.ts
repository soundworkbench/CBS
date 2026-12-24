/**
 * Minimal core RBAC role sets required by the initial client bundle
 * (`shared/access-control/types.ts` and `shared/shell-domain.ts`).
 * Extended / lazy-view / server-only role catalogs live in `./roles.ts`
 * so esbuild does not pull them into the initial synchronous chunk.
 */

export const hostAdminRoles = ['root', 'admin'] as const;
export const mcpKeyAdminRoles = ['root', 'admin', 'rd_builder'] as const;
export const rdGovernanceRoles = [
  'root',
  'admin',
  'rd_admin',
  'rd_builder',
  'rd_pmo',
  'pmo',
] as const;

export const standardWorkbenchRoles = [
  'rd_builder',
  'rd_pmo',
  'plm_admin',
  'doc_control',
  'rd_member',
  'rd_viewer',
] as const;

export const rdBlueprintRoles = [
  'root',
  'admin',
  'rd_builder',
  'rd_pmo',
  'plm_admin',
  'doc_control',
  'rd_member',
  'rd_viewer',
] as const;

export const rdFinancialViewRoles = [
  'root',
  'admin',
  'hub_admin',
  'hub_viewer',
  'planning_admin',
  'planning_approver',
  'planning_editor',
  'biz_exec',
  'finance_viewer',
  'product_business_viewer',
] as const;

export const workbenchWriteAllowedRoles = [
  'root',
  'admin',
  'rd_admin',
  'rd_builder',
  'rd_engineer',
  'rd_manager',
  'rd_pm',
  'rd_pmo',
  'pdt_manager',
  'plm_admin',
  'plm_engineer',
  'doc_control',
  'qa_lead',
  'quality_admin',
  'rd_member',
] as const;

export const vaultPrivilegedRoles = [
  'root',
  'admin',
  'rd_admin',
  'rd_builder',
  'plm_admin',
  'doc_control',
] as const;

export const plmBomReadRoles = [...workbenchWriteAllowedRoles, 'pmo'] as const;

export const WORKBENCH_WRITE_ALLOWED_ROLES = workbenchWriteAllowedRoles;
export const VAULT_PRIVILEGED_ROLES = vaultPrivilegedRoles;
export const PLM_BOM_READ_ROLES = plmBomReadRoles;
export const MCP_KEY_ADMIN_ROLES = mcpKeyAdminRoles;
