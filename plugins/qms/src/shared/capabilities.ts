/** Free of the policy engine, so that client pages can import it without bundling the schemas. */
export interface QmsCapabilities {
  readonly canLookupPlm: boolean;
  readonly canLaunchCapaEcr: boolean;
  readonly canSyncPlmDocs: boolean;
  readonly canAccessWorkbench: boolean;
  readonly canViewBlueprint: boolean;
  readonly canManageSettings: boolean;
  readonly canManageNcr: boolean;
  readonly canSubmitMrb: boolean;
  readonly canApproveExConcession: boolean;
  readonly canVoidNcr: boolean;
  readonly canManageCapa: boolean;
  readonly canManageScar: boolean;
  readonly canManageTraining: boolean;
  readonly canManageInspections: boolean;
  readonly canApproveFreeze: boolean;
  readonly canPublishControlledDocs: boolean;
  readonly canReadAuditLogs: boolean;
}

export const EMPTY_QMS_CAPABILITIES: QmsCapabilities = {
  canLookupPlm: false,
  canLaunchCapaEcr: false,
  canSyncPlmDocs: false,
  canAccessWorkbench: false,
  canViewBlueprint: false,
  canManageSettings: false,
  canManageNcr: false,
  canSubmitMrb: false,
  canApproveExConcession: false,
  canVoidNcr: false,
  canManageCapa: false,
  canManageScar: false,
  canManageTraining: false,
  canManageInspections: false,
  canApproveFreeze: false,
  canPublishControlledDocs: false,
  canReadAuditLogs: false,
};

export const DEFAULT_QMS_ROLE_LABEL = '质量工作台成员';
