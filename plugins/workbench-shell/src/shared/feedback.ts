export const FEEDBACK_CATEGORIES = ['bug', 'suggestion', 'data_issue'] as const;
export const FEEDBACK_STATUSES = ['open', 'in_progress', 'resolved', 'closed'] as const;

type FeedbackStatus = typeof FEEDBACK_STATUSES[number];

export interface FeedbackContextSnapshot {
  path?: string;
  workbenchTitle?: string;
  viewport?: { width: number; height: number } | string;
  theme?: string;
  userAgent?: string;
  recentErrors?: (string | Record<string, unknown>)[];
}

export interface FeedbackCreateInput {
  domainId: string;
  category: typeof FEEDBACK_CATEGORIES[number];
  description: string;
  context?: FeedbackContextSnapshot;
  attachmentIds?: string[];
}

export interface FeedbackTriageInput {
  id: string;
  status?: FeedbackStatus;
  resolutionNote?: string | null;
  assigneeUserId?: string | null;
  expectedUpdatedAt?: string;
}

export interface FeedbackItem extends Required<FeedbackCreateInput> {
  id: string;
  code: string;
  reporterUserId: string;
  reporterRoles: string[];
  status: FeedbackStatus;
  assigneeUserId: string | null;
  resolutionNote: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type FeedbackListSummary = Record<FeedbackStatus, number>;
