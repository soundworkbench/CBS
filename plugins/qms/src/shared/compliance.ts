export const QMS_DOC_LEVELS = ['manual', 'procedure', 'sop_sip', 'form_template'] as const;
export const QMS_DOC_STATUSES = ['draft', 'reviewing', 'effective', 'obsolete'] as const;
export const QMS_AUDIT_TYPES = ['internal', 'external_surveillance', 'external_recert', 'customer_second_party'] as const;
export const QMS_STANDARD_SETS = ['iso9001', 'ex_gb3836', 'combined'] as const;
export const QMS_AUDIT_STATUSES = ['planned', 'in_progress', 'findings_open', 'closed'] as const;
export const QMS_FINDING_SEVERITIES = ['major_nc', 'minor_nc', 'observation'] as const;
export const QMS_FINDING_STATUSES = ['open', 'capa_linked', 'verified_closed'] as const;
export const QMS_CLAUSE_RESULTS = ['pending', 'conform', ...QMS_FINDING_SEVERITIES] as const;

export interface QmsControlledDoc {
  id: number;
  docCode: string;
  revision: string;
  title: string;
  docLevel: typeof QMS_DOC_LEVELS[number];
  status: typeof QMS_DOC_STATUSES[number];
  reviewCycleDays: number;
  effectiveAt: string | null;
  nextReviewAt: string | null;
  obsoletedAt: string | null;
  supersededById: number | null;
  plmFileId: string | null;
  plmDocRev: string | null;
  contentSummary: string;
  trainingTriggered: boolean;
  ownerName: string;
  approvedBy: string | null;
  rowVersion: number;
}

export interface QmsAuditClause {
  clauseCode: string;
  clauseTitle: string;
  result: typeof QMS_CLAUSE_RESULTS[number];
  note?: string;
}

export interface QmsAudit {
  id: number;
  auditCode: string;
  title: string;
  auditType: typeof QMS_AUDIT_TYPES[number];
  standardSet: typeof QMS_STANDARD_SETS[number];
  plannedDate: string;
  leadAuditor: string;
  auditScope: string;
  checklistJson: QmsAuditClause[];
  status: typeof QMS_AUDIT_STATUSES[number];
  readOnlyPackEnabled: boolean;
  packEvidenceCodesJson: string[];
  rowVersion: number;
}

export interface QmsAuditSummary extends QmsAudit {
  findingCount: number;
  closedFindingCount: number;
  closureRatePct: number;
}

export interface QmsAuditFinding {
  id: number;
  findingCode: string;
  auditId: number;
  auditCode: string;
  clauseCode: string;
  severity: typeof QMS_FINDING_SEVERITIES[number];
  description: string;
  evidenceSummary: string;
  status: typeof QMS_FINDING_STATUSES[number];
  linkedCapaId: number | null;
  linkedCapaCode: string | null;
  createdBy: string;
  rowVersion: number;
}

export type QmsDocumentMetadata = Omit<QmsControlledDoc, 'contentSummary' | 'plmFileId' | 'plmDocRev'>;

export interface QmsAuditReadOnlyPack {
  audit: Pick<QmsAudit, 'auditCode' | 'title' | 'auditType' | 'standardSet' | 'plannedDate' | 'auditScope' | 'checklistJson'>;
  findings: Pick<QmsAuditFinding, 'findingCode' | 'clauseCode' | 'severity' | 'description' | 'evidenceSummary' | 'status'>[];
  documents: Pick<QmsControlledDoc, 'docCode' | 'revision' | 'title' | 'docLevel' | 'effectiveAt' | 'contentSummary'>[];
  decisionProofs: Pick<import('./inspection').QmsDecisionProof,
    'proofCode' | 'decisionType' | 'verdict' | 'trustLevel' | 'ruleVersion' | 'canonicalSha256' | 'issuedAt'>[];
}
