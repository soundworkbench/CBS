export const WORKBENCH_WRITE_ALLOWED_ROLES = [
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

export const VAULT_PRIVILEGED_ROLES = ['root', 'admin', 'rd_admin', 'rd_builder', 'plm_admin', 'doc_control'] as const;
export const COMPLAINT_ALL_VIEW_ROLES = ['root', 'admin', 'rd_admin', 'rd_builder', 'rd_pmo', 'qa_lead', 'quality_admin'] as const;
export const PLM_BOM_READ_ROLES = [...WORKBENCH_WRITE_ALLOWED_ROLES, 'pmo'] as const;
export const MCP_KEY_ADMIN_ROLES = ['root', 'admin', 'rd_builder'] as const;

export const ECR_PROXY_SIGNOFF_ROLES: readonly string[] = ['root', 'admin', 'rd_admin', 'rd_builder'];
