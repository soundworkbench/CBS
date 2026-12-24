import { z } from 'zod';
import type { IpdLinkEntityType } from './links';

// Client code should import the types only, to keep the validation out of its bundle.
export const WORK_ITEM_ATTACHMENT_DOMAIN = 'rd_work_items';
export const MAX_DOC_LINKS = 20;
export const MAX_WORK_ITEM_ATTACHMENTS = 20;

export interface WorkItemDocLink {
  title: string;
  url: string;
}

/** Only plain web addresses. Script URLs and embedded credentials are rejected. */
export function isSafeDocUrl(value: string): boolean {
  if (/[\s\\\u0000-\u001f\u007f]/.test(value) || !/^https?:\/\//i.test(value)) return false;
  try {
    const { protocol, hostname, username, password } = new URL(value);
    return (protocol === 'https:' || protocol === 'http:') && !!hostname && !username && !password;
  } catch {
    return false;
  }
}

export const docLinksSchema = z.array(z.object({
  title: z.string().trim().min(1).max(120),
  url: z.string().trim().max(2048).refine(isSafeDocUrl, '文档链接仅支持不含账号信息的 http(s) 地址'),
}).strict()).max(MAX_DOC_LINKS);

export const attachmentIdsSchema = z.array(z.string().uuid()).max(MAX_WORK_ITEM_ATTACHMENTS)
  .transform(ids => [...new Set(ids)]);

export type WorkItemHistoryType = 'created' | 'status' | 'assignee' | 'content' | 'progress';

export interface WorkItemChange {
  field: string;
  label: string;
  /** Long text is shortened to a summary. */
  before: string | null;
  after: string | null;
}

export interface WorkItemHistoryEntry {
  id: number;
  type: WorkItemHistoryType;
  actorUserId: string | null;
  actorName: string;
  /** Version of the record after the change. */
  lockVersion: number;
  changes: WorkItemChange[];
  /** Full text of a progress entry. */
  progress?: string;
  docLinks: WorkItemDocLink[];
  /** Files are read through the shared attachment service, under `WORK_ITEM_ATTACHMENT_DOMAIN`. */
  attachmentIds: string[];
  createdAt: string;
}

export interface WorkItemHistoryResponse {
  entityType: IpdLinkEntityType;
  entityId: number;
  items: WorkItemHistoryEntry[];
  hasMore: boolean;
}

/** Accepted by the task update together with a non-empty `progress`. */
export interface TaskProgressExtras {
  docLinks?: WorkItemDocLink[];
  attachmentIds?: string[];
}

export interface IssueDueReminderResult {
  /** Unclosed issues due within three days, including overdue ones. */
  matched: number;
  sent: number;
  queued: number;
  suppressed: number;
  failed: number;
  /** Recipients who already got the reminder for this due date. */
  alreadyReminded: number;
  missingRecipient: number;
}
