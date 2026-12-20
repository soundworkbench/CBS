import { z } from 'zod';

export { serverAttachments, type AttachmentMetadata, type AttachmentScope, type AttachmentStorage,
  type AttachmentPolicy, type AttachmentUpload, type ThumbnailRenderer } from './server-registry';

export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
export const digest = z.string().regex(/^[0-9a-f]{64}$/);
export const mimeType = z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/plain',
  'application/octet-stream']);
const identifier = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
export const scope = z.object({
  domain: identifier, entityType: identifier, entityId: z.string().regex(/^[a-zA-Z0-9_:-]{1,128}$/),
}).strict();
export const upload = scope.extend({
  filename: z.string().trim().min(1).max(180).refine(name =>
    !/[\\/\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(name) && !name.includes('..') && name !== '.' &&
    !/[\ud800-\udfff]/u.test(name)),
  mimeType,
  contentBase64: z.string().min(4).max(4 * Math.ceil(MAX_ATTACHMENT_BYTES / 3)),
  sha256: digest.optional(),
  encryptedFlag: z.boolean().default(false),
  visibility: z.enum(['private', 'domain']).default('private'),
});
export const attachmentId = z.object({ id: z.string().uuid() }).strict();
export const thumbnailOptions = z.object({
  width: z.union([z.string().regex(/^\d{1,4}$/), z.number()]).pipe(z.coerce.number().int().min(1).max(1024)).default(256),
  format: z.enum(['png', 'jpeg', 'webp']).default('png'),
}).strict();
