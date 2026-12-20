export const QMS_RMA_CHANNELS = ['customer_complaint', 'field_failure', 'rma_return', 'after_sales'] as const;
export const QMS_RMA_SEVERITIES = ['ex_safety', 'batch_failure', 'single_unit', 'general'] as const;
export const QMS_RMA_SLA_HOURS = { ex_safety: 4, batch_failure: 24, single_unit: 72, general: 168 } as const;
export const QMS_RMA_BLAME = [
  'design_defect', 'incoming_material', 'process_mfg', 'firmware_software', 'misuse', 'pending',
] as const;
export const QMS_RMA_STATUSES = ['open', 'triage', 'teardown', 'capa_linked', 'report_ready', 'closed'] as const;
export const QMS_RMA_TARGETS = {
  status_sync: 'after_sales', escalate_capa: 'qms_capa', escalate_plm_issue: 'plm_issue', external_report_issued: 'customer',
} as const;

export interface QmsRmaEvidence {
  id: string;
  kind: 'image' | 'waveform' | 'pdf';
  title: string;
  caption?: string;
  previewDataUrl?: string;
  locked?: boolean;
  capturedAt: string;
}

export interface QmsRmaExternalReport {
  rmaCode: string;
  partName: string;
  serialNo: string;
  blameCategory: typeof QMS_RMA_BLAME[number];
  rootCauseSummary: string;
  preventiveAction: string;
  issuedAt: string;
}

export interface QmsRmaCase {
  id: number;
  rmaCode: string;
  title: string;
  sourceChannel: typeof QMS_RMA_CHANNELS[number];
  severity: typeof QMS_RMA_SEVERITIES[number];
  slaHours: number;
  slaDueAt: string;
  serialNo: string;
  partCode: string;
  partName: string;
  lotNo: string;
  affectedProductsJson: string[];
  exProof: boolean;
  plmExLocked: boolean;
  customerRef: string;
  blameCategory: typeof QMS_RMA_BLAME[number];
  status: typeof QMS_RMA_STATUSES[number];
  teardownNotes: string;
  internalMemo: string;
  evidenceMediaJson: QmsRmaEvidence[];
  linkedCapaId: number | null;
  linkedCapaCode: string | null;
  linkedPlmIssueCode: string | null;
  externalReportJson: QmsRmaExternalReport | null;
  proofId: number | null;
  proofCode: string | null;
  ownerName: string;
  createdBy: string;
  closedAt: string | null;
  rowVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface QmsRmaSyncEvent {
  id: number;
  rmaId: number;
  rmaCode: string;
  eventType: keyof typeof QMS_RMA_TARGETS;
  targetSystem: typeof QMS_RMA_TARGETS[keyof typeof QMS_RMA_TARGETS];
  summary: string;
  payloadJson: Record<string, unknown>;
  actorName: string;
  createdAt: string;
}
