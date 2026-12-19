import { randomBytes } from 'node:crypto';
import { ActionError, requireRole, ROLE, type Actor } from './authorization';
import { TABLE } from './collections';
import { digest, sha256 } from './integrity';
import type { Reader, Writer } from './store';
import type { Mutation } from './validation';

const TOKEN_LIFETIME_MS = 5 * 60_000;
interface ConfirmationTarget {
  owner_id: string;
  operation: Mutation;
  target_ref: string;
  payload_hash: string;
}
interface Confirmation extends ConfirmationTarget {
  token_hash: string;
  expires_at: string | Date;
  consumed_at: string | Date | null;
  status: 'pending' | 'consumed';
}

export function bindConfirmation(
  actor: Actor, operation: Mutation, target: string, payload: unknown, ownerOverride?: { reason: string },
): ConfirmationTarget {
  if (ownerOverride) requireRole(actor, ROLE.admin);
  const payload_hash = digest(ownerOverride ? { payload, ownerOverride } : payload);
  return { owner_id: actor.id, operation, target_ref: target, payload_hash };
}

export async function issueConfirmation(tx: Writer, binding: ConfirmationTarget, now: Date) {
  const token = randomBytes(32).toString('base64url');
  const expires_at = new Date(now.getTime() + TOKEN_LIFETIME_MS).toISOString();
  await tx.insert(TABLE.confirmations, {
    token_hash: sha256(token), ...binding, expires_at, consumed_at: null, status: 'pending',
  });
  return { token, expires_at };
}

export async function checkConfirmation(tx: Reader, token: string | undefined, binding: ConfirmationTarget, now: Date) {
  const token_hash = token ? sha256(token) : '';
  const row = token ? await tx.one<Confirmation>(TABLE.confirmations, { token_hash }) : null;
  if (!row || row.status !== 'pending' || row.consumed_at !== null ||
    row.owner_id !== binding.owner_id || row.operation !== binding.operation ||
    row.target_ref !== binding.target_ref || row.payload_hash !== binding.payload_hash ||
    !(new Date(row.expires_at).getTime() > now.getTime())) {
    throw new ActionError(409, 'Confirmation is missing, expired, changed or already used');
  }
  return token_hash;
}

export async function consumeConfirmation(tx: Writer, token_hash: string, now: Date) {
  if (!await tx.update(TABLE.confirmations, { token_hash, status: 'pending', consumed_at: null }, {
    status: 'consumed', consumed_at: now.toISOString(),
  })) {
    throw new ActionError(409, 'Confirmation was already used');
  }
}
