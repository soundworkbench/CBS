import type { Database } from '@nocobase/database';
import {
  resolvePilotFieldPermissions,
  type PilotField, type PilotFieldPermissions, type PilotFieldPolicy,
} from '../../shared/doc-rma-pilot/field-policy';
import { PILOT_BATCH_FIELDS, PILOT_CREATE_DEFAULTS, type PilotBatchRecord } from '../../shared/doc-rma-pilot';
import { assertDocRmaAuthenticated, DocRmaPilotError, type DocRmaPilotActor } from './errors';
import { loadPilotFieldPolicy, pilotPolicyReaders } from './field-policy';

export function assertPilotRead(actor: DocRmaPilotActor) {
  assertDocRmaAuthenticated(actor);
  if (!actor.roles.some(role => pilotPolicyReaders.includes(role))) {
    throw new DocRmaPilotError('FORBIDDEN', 403, '当前角色无权访问样机试制台账');
  }
}

export function pilotPermissions(actor: DocRmaPilotActor, policy: PilotFieldPolicy) {
  return resolvePilotFieldPermissions(actor.roles, {
    ...policy, void_batch: policy.void_batch.filter(key => key === 'supervisor' || key === 'admin'),
  });
}

export async function loadPilotAccess(db: Database, actor: DocRmaPilotActor) {
  assertPilotRead(actor);
  return pilotPermissions(actor, await loadPilotFieldPolicy(db));
}

export function requireField(access: PilotFieldPermissions, field: PilotField, label: string) {
  if (access[field]) return;
  const hint = access.readOnlyHints[field]?.replace(/^只读，/, '');
  throw new DocRmaPilotError('FORBIDDEN', 403, '当前角色无权修改' + label + '（' + hint + '）', { field });
}

export function assertPilotActive(batch: Record<string, unknown>) {
  if (batch.voided_at != null) throw new DocRmaPilotError('PILOT_BATCH_VOIDED', 409, '试制批次已作废，无法继续操作');
}

export function checkBatchChanges(access: PilotFieldPermissions, values: Record<string, unknown>,
  labels: Record<string, string>, before?: PilotBatchRecord) {
  if (!before) requireField(access, 'create_and_base', '试制批次基础信息');
  const original: Partial<PilotBatchRecord> = before ?? PILOT_CREATE_DEFAULTS;
  for (const key of Object.keys(PILOT_BATCH_FIELDS) as (keyof typeof PILOT_BATCH_FIELDS)[]) {
    if (values[key] !== undefined && values[key] !== original[key]) {
      requireField(access, PILOT_BATCH_FIELDS[key], labels[key]);
    }
  }
}
