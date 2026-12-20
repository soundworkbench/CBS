import { z } from 'zod';
import { domain } from './notifications';

export { serverSecurityGuard, type GuardActor, type GuardResource, type GuardRequest, type GuardOptions,
  type GuardPolicyHook, type SecurityGuardService, type WatermarkPayload } from './server-registry';

export const guardAction = z.enum(['download', 'export', 'preview', 'batch_read']);
export const guardDecision = z.enum(['allow', 'deny', 'rate_limited']);
export const guardResource = z.object({
  domain,
  resourceType: z.string().regex(/^[a-zA-Z0-9_.-]{1,64}$/),
  resourceId: z.union([z.number().int().safe().positive(), z.string().regex(/^[a-zA-Z0-9_.:-]{1,128}$/)]).transform(String),
});
export const guardRequest = guardResource.extend({
  actionType: guardAction,
  requireSignedOff: z.boolean().optional(),
  signOffStatus: z.string().max(64).nullish(),
}).strict();
