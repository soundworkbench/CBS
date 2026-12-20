import { z } from 'zod';

export { serverNotifications, resolveEffectiveApprover, type NotificationAdapter, type NotificationInput,
  type NotificationMessage, type NotificationPolicy, type DeliveryReceipt } from './server-registry';

export const userId = z.union([z.number().int().positive().safe(), z.string().regex(/^[1-9]\d{0,18}$/)])
  .transform(String).refine(value => value.length < 19 || value <= '9223372036854775807');
export const domain = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
export const domains = z.union([z.tuple([z.literal('*')]), z.array(domain).min(1).max(64)])
  .refine(values => new Set(values).size === values.length);
const timestamp = z.string().datetime({ offset: true }).refine(s => Number.isFinite(Date.parse(s)))
  .transform(s => new Date(s).toISOString());
export const delegation = z.object({
  delegatorUserId: userId.optional(), delegateUserId: userId, domains,
  startsAt: timestamp, endsAt: timestamp, reason: z.string().trim().max(500).default(''),
}).strict().refine(value => value.endsAt > value.startsAt);
export const revoke = z.object({ id: z.string().uuid() }).strict();
export const approval = revoke.extend({ decision: z.enum(['approve', 'reject']) });
export const eventType = z.enum(['approval_request', 'reminder', 'mention', 'status_change']);
export const deliveryStatus = z.enum(['queued', 'sent', 'failed', 'suppressed']);
export const reminder = z.object({
  channel: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/).default('inbox'),
  domain, recipientUserId: userId, objectId: z.string().regex(/^[a-zA-Z0-9_.:-]{1,128}$/),
  dedupeKey: z.string().regex(/^[a-zA-Z0-9_.:-]{1,128}$/),
  title: z.string().trim().min(1).max(180), summary: z.string().trim().max(1000).default(''),
  actionUrl: z.string().max(512).regex(/^\/(?!\/)[^\\\s\x00-\x1f]*$/).optional(),
}).strict();
export const notification = reminder.extend({
  eventType, payload: z.record(z.unknown()).optional().refine(value => !value || JSON.stringify(value).length <= 16384),
});
