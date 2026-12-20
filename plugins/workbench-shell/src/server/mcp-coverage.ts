export const MCP_DOMAIN_COVERAGE_MANIFEST = {
  domains: {
    attachments: ['shell_attachments_list'],
    delegations: ['shell_delegations_list'],
    notifications: ['shell_notifications_list'],
  },
  permanentlyForbidden: ['attachmentsRegister', 'attachmentsDelete', 'attachmentsGet', 'attachmentsThumbnail',
    'delegationsCreate', 'delegationsRevoke', 'notificationsRemind', 'notificationsApproval'],
} as const;
