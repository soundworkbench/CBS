export const crmRoles = {
  crm_sales: '销售成员',
  crm_team_lead: '销售组长',
  crm_manager: '部门经理',
  crm_director: '销售总监',
  crm_marketing: '市场成员',
  crm_operations: '销售运营',
  crm_approver: '业务审批人',
  crm_reader: '销售只读',
  crm_admin: '销售管理员',
} as const;

export type CrmRole = keyof typeof crmRoles;
export const entryRoles = ['root', 'admin', ...Object.keys(crmRoles)];
