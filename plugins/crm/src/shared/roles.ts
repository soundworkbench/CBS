export const ROLE_LABELS = {
  crm_admin: '销售管理员',
  crm_mgmt: '销售管理层',
  crm_dept_head: '部门负责人',
  crm_team_lead: '团队负责人',
  crm_sales: '销售成员',
  crm_marketing: '市场成员',
  crm_product_lead: '产品线负责人',
  crm_ops_channel: '渠道运营',
  crm_viewer: '只读成员',
  crm_global_viewer: '销售全量只读',
} as const;

export type CrmRole = keyof typeof ROLE_LABELS;
export const CRM_ROLES = Object.keys(ROLE_LABELS) as CrmRole[];
export const isCrmRole = (role: unknown): role is CrmRole =>
  typeof role === 'string' && Object.hasOwn(ROLE_LABELS, role);
export const isReadOnlyCrmRole = (role: unknown): boolean =>
  role === 'crm_viewer' || role === 'crm_global_viewer';
export const READONLY_CRM_ROLES: readonly CrmRole[] = CRM_ROLES.filter(isReadOnlyCrmRole);
