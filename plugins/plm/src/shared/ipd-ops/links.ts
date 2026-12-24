import type { IpdIssueRecord, IpdTaskRecord } from './types';
import type { IpdRiskRecord } from './wave2a';

// Types only: the client bundle must not grow with server-side link validation.
export type IpdLinkEntityType = 'task' | 'risk' | 'issue';
export type IpdLinkRelationType = 'derived';

export interface IpdWorkItemLink {
  linkId: number;
  entityType: IpdLinkEntityType;
  entityId: number;
  code: string;
  title: string;
  status: string;
  assigneeName: string;
  stageName: string;
  isClosed: boolean;
}

export interface IpdWorkItemLinksResponse {
  entityType: IpdLinkEntityType;
  entityId: number;
  /** 关联来源（衍生自） */
  inboundLinks: IpdWorkItemLink[];
  /** 关联去向（已派生） */
  outboundLinks: IpdWorkItemLink[];
  /** Cancelled tasks are left out of both counts, as in the WBS rollup. */
  derivedTaskTotal: number;
  derivedTaskDone: number;
}

/** Also spread into the body of the 409 UNCLOSED_LINKS response of a close without `forceClose`. */
export interface IpdUnclosedLinksResult {
  hasUnclosedLinks: boolean;
  unclosedLinks: IpdWorkItemLink[];
}

export interface IpdDeriveInput {
  id: number;
  lockVersion: number;
  /** Defaults to, and must match, the project of the source record. */
  projectId?: string;
  title?: string;
  description?: string;
  stageName?: string;
  assigneeUserId?: string | null;
  assigneeName?: string;
  assigneeDepartmentName?: string;
}

export interface IpdDeriveIssueInput extends IpdDeriveInput {
  severity?: string;
  priority?: string;
  sourceType?: string;
  productCode?: string;
}

export interface IpdDeriveRiskInput extends IpdDeriveInput {
  riskLevel?: string;
  mitigationPlan?: string;
  dueDate?: string | null;
}

export interface IpdDeriveTaskInput extends IpdDeriveInput {
  sourceType: 'issue' | 'risk';
  priority?: string;
  taskType?: string;
  plannedStart?: string | null;
  plannedEnd?: string | null;
}

interface RecordByType {
  task: IpdTaskRecord;
  risk: IpdRiskRecord;
  issue: IpdIssueRecord;
}

export interface IpdDeriveResult<
  S extends IpdLinkEntityType = IpdLinkEntityType, T extends IpdLinkEntityType = IpdLinkEntityType,
> {
  linkId: number;
  relationType: IpdLinkRelationType;
  sourceType: S;
  /** The retained source with its new status and lockVersion. */
  source: RecordByType[S];
  targetType: T;
  target: RecordByType[T];
}
