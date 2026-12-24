/**
 * Centralized declarative RBAC role catalog for the PLM / R&D Workbench plugin.
 * Shared across `access-control`, `shell-domain`, `ipd-ops`, `vault`, `quality`,
 * `ai-prereview`, `doc-rma-pilot`, `insight-actions`, `intel-intake`, `power-ux`,
 * `product-workbench`, and `workbox`.
 */

export const hostAdminRoles = ['root', 'admin'] as const;
export const rdBuilderAdminRoles = ['rd_builder', 'admin'] as const;
export const workboxAdminRoles = ['rd_builder', 'root'] as const;
export const mcpKeyAdminRoles = ['root', 'admin', 'rd_builder'] as const;
export const rdGovernanceBaseRoles = ['root', 'admin', 'rd_admin', 'rd_builder'] as const;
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

export const rdFinancialWriteRoles = [
  'root',
  'admin',
  'hub_admin',
  'planning_admin',
  'planning_approver',
  'planning_editor',
  'biz_exec',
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

export const complaintAllViewRoles = [
  'root',
  'admin',
  'rd_admin',
  'rd_builder',
  'rd_pmo',
  'qa_lead',
  'quality_admin',
] as const;

export const plmBomReadRoles = [...workbenchWriteAllowedRoles, 'pmo'] as const;

export const aiPrereviewRunRoles = [
  'root',
  'admin',
  'rd_admin',
  'rd_manager',
  'rd_pm',
  'rd_pmo',
  'pmo',
  'PMO',
  'pdt_manager',
  'PDT经理',
  'LPDT',
  'TR评审专家',
  'rd_engineer',
  'rd_builder',
  'rd_member',
  'plm_admin',
  'plm_engineer',
  'qa_lead',
  'quality_admin',
  'member',
  '研发工程师',
  '产品经理',
  '测试负责人',
  '硬件工程师',
  '结构工程师',
  '嵌入式工程师',
] as const;

export const aiPrereviewReadRoles = [
  ...aiPrereviewRunRoles,
  'viewer',
  'readonly',
  'rd_viewer',
  'planning_lead',
  'rd_lead',
  'procurement_admin',
  'compliance_admin',
  'avl_admin',
  'mcp_readonly',
] as const;

export const docRmaPilotWriteRoles = [
  'admin',
  'rd_admin',
  'rd_builder',
  'rd_member',
  'rd_engineer',
  'hw_engineer',
  'me_engineer',
  'sw_engineer',
  'qa_lead',
  'quality_engineer',
  'plm_engineer',
  'plm_admin',
  'pdt_manager',
  'rd_pmo',
  'pmo',
  'lpdt',
] as const;

export const docRmaPilotReadRoles = [
  ...docRmaPilotWriteRoles,
  'rd_viewer',
  'mcp_readonly',
  'readonly',
] as const;

export const insightActionsWriteRoles = ['rd_builder', 'admin', 'rd_pmo', 'plm_admin'] as const;

export const intelIntakeWriteRoles = [
  'rd_builder',
  'rd_engineer',
  'rd_member',
  'rd_admin',
  'rd_manager',
  'plm_admin',
  'plm_engineer',
  'pdt_manager',
  'rd_pm',
  'pmo',
  'product_manager',
  'member',
  'admin',
  'root',
] as const;

export const bulkEditAllowedRoles = [
  'root',
  'admin',
  'rd_admin',
  'rd_manager',
  'rd_pm',
  'rd_pmo',
  'pdt_manager',
  'rd_engineer',
  'rd_builder',
  'rd_member',
  'plm_admin',
  'plm_engineer',
  'qa_lead',
  'quality_admin',
  'member',
] as const;

export const commandSearchReadRoles = [
  ...bulkEditAllowedRoles,
  'viewer',
  'readonly',
  'rd_viewer',
  'pmo',
  'planning_lead',
  'rd_lead',
  'procurement_admin',
  'compliance_admin',
  'avl_admin',
  'mcp_readonly',
  'loggedIn',
] as const;

export const productWorkbenchReadRoles = [
  'rd_viewer',
  'rd_member',
  'rd_engineer',
  'rd_pmo',
  'plm_admin',
  'doc_control',
  'rd_builder',
  'planning_reader',
  ...rdFinancialViewRoles,
] as const;

export const productWorkbenchWriteRoles = [
  'root',
  'admin',
  'rd_builder',
  'rd_pmo',
  'plm_admin',
  'hub_admin',
  'planning_admin',
  'planning_approver',
  'planning_editor',
  'biz_exec',
] as const;

export const qualityBulkImportAllowedRoles = [
  'root',
  'admin',
  'rd_admin',
  'rd_builder',
  'rd_pmo',
  'quality_admin',
  'plm_admin',
  'qa_lead',
  'compliance_admin',
  'procurement_admin',
  'avl_admin',
] as const;

export const qualitySignoffRoles = [
  'root',
  'admin',
  'rd_admin',
  'rd_builder',
  'qa_lead',
  'quality_admin',
] as const;

export const gitVaultWriteRoles = [
  ...workbenchWriteAllowedRoles,
  'rd_lead',
  'project_manager',
  'product_manager',
] as const;

export const tasksAllDefaultRoles = [
  'root',
  'admin',
  'rd_admin',
  'rd_builder',
  'rd_pmo',
  'pmo',
  'rd_viewer',
] as const;

export const tasksMineDefaultRoles = [
  'rd_member',
  'rd_engineer',
  'plm_engineer',
  'qa_lead',
] as const;

export const productDevFlowRoleLabels = [
  'ID代表',
  '产品经理',
  '品质代表',
  '工程代表',
  '市场经理',
  '测试代表',
  '生产',
  '硬件代表',
  '系统工程师',
  '结构代表',
  '软件代表',
  '采购代表',
  '销售代表',
  '项目经理',
] as const;

export const WORKBENCH_WRITE_ALLOWED_ROLES = workbenchWriteAllowedRoles;
export const VAULT_PRIVILEGED_ROLES = vaultPrivilegedRoles;
export const COMPLAINT_ALL_VIEW_ROLES = complaintAllViewRoles;
export const PLM_BOM_READ_ROLES = plmBomReadRoles;
export const MCP_KEY_ADMIN_ROLES = mcpKeyAdminRoles;
export const ECR_PROXY_SIGNOFF_ROLES: readonly string[] = rdGovernanceBaseRoles;
