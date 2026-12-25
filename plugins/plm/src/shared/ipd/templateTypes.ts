import type {
  IpdAutoCheckRule, IpdDeliverableArtifactKind, IpdDeliverableStage, IpdNodeType, IpdPhaseKey,
  IpdPreReviewCriterionTemplate, IpdPreReviewStage, IpdProjectGrade, IpdSwimlaneKey,
} from './types';

export interface IpdTemplatePhase {
  key: IpdPhaseKey;
  label: string;
  order: number;
}

export interface IpdTemplateLane {
  key: IpdSwimlaneKey;
  label: string;
  order: number;
}

export type DeliveryTiming = 'pre_review_required' | 'post_review_auto_archive';

export interface ReviewInitiatorPolicy {
  allowAdmin: boolean;
  allowPmo: boolean;
  allowLineOwner: boolean;
  allowProjectOwner: boolean;
}

export interface ReviewReferenceTemplate {
  attachmentId: string;
  fileName: string;
  fileSize?: number;
  mimeType?: string;
  uploadedAt?: string;
  note?: string;
}

export interface IpdTemplateDeliverableSpec {
  referenceTemplate?: ReviewReferenceTemplate;
  allowedExtensions?: string[];
  deliveryTiming?: DeliveryTiming;
  key: string;
  stage: IpdDeliverableStage;
  sortOrder: number;
  name: string;
  isRequired: boolean;
  description?: string | null;
  suggestedArtifactKind: IpdDeliverableArtifactKind;
  autoRule?: IpdAutoCheckRule;
}

export interface IpdTemplateNode {
  nodeKey: string;
  code: string;
  name: string;
  phaseKey: IpdPhaseKey;
  phaseLabel: string;
  laneKey: IpdSwimlaneKey;
  nodeType: IpdNodeType;
  ownerRole: string;
  order: number;
  mandatoryGrades: IpdProjectGrade[];
  preReviewStage?: IpdPreReviewStage;
  autoRules?: IpdAutoCheckRule[];
  predecessors: string[];
  successors: string[];
  foolproofTip?: string;
  parentNodeKey?: string | null;
  isSummary?: boolean;
  planLevel?: string;
  wbsLevel?: number;
  wbsLinked?: boolean;
  isCritical?: boolean;
  reviewType?: 'DCP' | 'TR' | 'PEER_REVIEW' | 'PRE_REVIEW' | null;
  durationDays?: number;
  blockThreshold?: number;
  deliverables?: string[];
  deliverableFormats?: Record<string, string[]>;
}

export interface IpdDevGuardrail {
  key: string;
  sortOrder: number;
  isPinnedTop: boolean;
  applicableStages: IpdPreReviewStage[];
  category: string;
  content: string;
}

export interface IpdTemplate {
  description?: string;
  sortOrder?: number;
  reviewInitiatorPolicy?: ReviewInitiatorPolicy;
  templateKey: string;
  name: string;
  category: 'PDP' | 'TDP';
  version: string;
  isActive: boolean;
  phases: IpdTemplatePhase[];
  lanes: IpdTemplateLane[];
  nodes: IpdTemplateNode[];
  deliverables: IpdTemplateDeliverableSpec[];
  criteria: IpdPreReviewCriterionTemplate[];
  guardrails: IpdDevGuardrail[];
  maxRegularFailBeforeBlock?: number;
  lockVersion?: number;
}
