export const MCP_DOMAIN_COVERAGE_MANIFEST = {
  domains: {
    attachments: ['shell_attachments_list'],
    delegations: ['shell_delegations_list'],
    notifications: ['shell_notifications_list'],
    securityGuard: ['shell_security_guard_summary'],
    blueprints: ['shell_blueprints_summary'],
    feedback: ['shell_feedback_list', 'shell_feedback_get', 'shell_feedback_create', 'shell_feedback_triage'],
  },
  permanentlyForbidden: ['attachmentsRegister', 'attachmentsDelete', 'attachmentsGet', 'attachmentsThumbnail',
    'delegationsCreate', 'delegationsRevoke', 'notificationsRemind', 'notificationsDispatchDue', 'notificationsApproval',
    'securityGuardEventsList'],
} as const;
