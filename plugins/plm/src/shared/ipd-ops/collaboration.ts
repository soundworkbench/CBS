import { z } from 'zod';
import type { IpdLinkEntityType } from './links';

// Shell uploads use the project work item ID as entityId, before the new row has an ID.
export const workItemAttachmentDomain = 'rd_ipd_work_items';
export const workItemReferences = {
  docLinks: z.array(z.object({
    title: z.string().trim().min(1).max(180),
    url: z.string().trim().max(2048).url().regex(/^https?:\/\/[^\s\\/?#][^\s\\]*$/i)
      .refine(value => {
        try {
          const url = new URL(value);
          return !url.username && !url.password && !!url.hostname;
        } catch { return false; }
      }),
  }).strict()).max(20).optional(),
  attachmentIds: z.array(z.string().uuid()).max(20)
    .refine(ids => new Set(ids).size === ids.length).optional(),
};
export type WorkItemReferences = {
  docLinks?: { title: string; url: string }[];
  attachmentIds?: string[];
};

export interface WorkItemHistoryEntry extends WorkItemReferences {
  occurredAt: string;
  actor: { userId: string | null; name: string };
  type: 'created' | 'status' | 'assignment' | 'content' | 'progress';
  version: number;
  before: Record<string, string | null>;
  after: Record<string, string | null>;
  progress?: string;
}

export interface WorkItemHistoryResponse {
  entityType: IpdLinkEntityType;
  entityId: number;
  items: WorkItemHistoryEntry[];
}
