import { z } from 'zod';
import { FEEDBACK_CATEGORIES, FEEDBACK_STATUSES } from '../shared/feedback';
import { userId } from '../shared/notifications';
import { hasContactData, workbenchIdPattern } from '../shared/registration';
import { page } from './admin-members';
import { redactText } from './mcp-privacy';

const sensitive = /bearer|cookie|authorization|password|passwd|secret|token|(?:api|private|access|signing)[_ -]?key|\bkey\s*[:=]|密钥/i;
const mask = '[redacted]';

function clean(value: string, limit: number) {
  if (value.length > 4096 || sensitive.test(value) || /%[a-f0-9]{2}/i.test(value)) return mask;
  const text = redactText(value);
  return hasContactData(text) || /\d{10,}/.test(text) ? mask : text.slice(0, limit);
}

function cleanError(error: Record<string, unknown>) {
  let remaining = 64;
  function visit(value: unknown, depth: number): unknown {
    if (depth > 4 || --remaining < 0) return mask;
    if (typeof value === 'string') return clean(value, 512);
    if (typeof value === 'number') return Math.abs(value) < 1e9 ? value : mask;
    if (Array.isArray(value)) return value.slice(0, 10).map(child => visit(child, depth + 1));
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).slice(0, 12)
        .filter(([key]) => /^[a-z][\w-]{0,47}$/i.test(key) && clean(key, 48) === key && key !== 'toJSON')
        .map(([key, child]) => [key, visit(child, depth + 1)]));
    }
    return typeof value === 'boolean' ? value : null;
  }
  const result = visit(error, 0) as Record<string, unknown>;
  return JSON.stringify(result).length <= 2048 ? result : mask;
}

const text = (limit: number) => z.string().transform(value => clean(value, limit));
const dimension = z.number().int().min(0).max(100000);
const context = z.object({
  path: z.string().transform(value => clean(value.split(/[?#]/, 1)[0]!, 512)).optional(),
  workbenchTitle: text(120).optional(),
  viewport: z.union([text(64), z.object({ width: dimension, height: dimension }).strict()]).optional(),
  theme: text(32).optional(),
  userAgent: text(512).optional(),
  recentErrors: z.array(z.unknown()).transform(values => z.array(
    z.union([text(512), z.record(z.unknown()).transform(cleanError)]),
  ).parse(values.slice(-10))).optional(),
}).strict();

const domainId = z.string().regex(workbenchIdPattern);
const category = z.enum(FEEDBACK_CATEGORIES);
const status = z.enum(FEEDBACK_STATUSES);
const uuid = z.string().uuid();
export const createInput = z.object({
  domainId, category, description: z.string().trim().min(1).max(4000), context: context.default({}),
  attachmentIds: z.array(uuid).max(3).refine(ids => new Set(ids).size === ids.length).default([]),
}).strict();
export const getInput = z.object({ id: uuid }).strict();
export const triageInput = getInput.extend({
  status: status.optional(), resolutionNote: z.string().trim().max(4000).nullish(),
  assigneeUserId: userId.nullish(), expectedUpdatedAt: z.string().datetime().optional(),
}).refine(input => input.status !== undefined || input.resolutionNote !== undefined || input.assigneeUserId !== undefined);
export const listInput = page.extend({
  limit: page.shape.limit.refine(value => value <= 50),
  domainId: domainId.optional(), category: category.optional(), status: status.optional(),
  q: z.string().trim().max(100).optional(),
}).strict();
