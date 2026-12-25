import type { Database } from '@nocobase/database';

export const isAttachmentUpload = (name: string) =>
  name === 'ipd_node_attachment_upload' || name === 'ipd_node_attachment_upload_init';

const minute = 60_000;
type Windows = { read: number[]; write: number[] };
const usage = new WeakMap<Database, { keys: Map<string, Windows>; sweepAt: number }>();

// Admission is synchronous so overlapping calls cannot claim the same slot.
export function admitCall(db: Database, keyId: string, kind: 'read' | 'write', now: number,
  limits?: { read?: number; write?: number }): boolean {
  let state = usage.get(db);
  if (!state) {
    state = { keys: new Map(), sweepAt: now + minute };
    usage.set(db, state);
  }
  const cutoff = now - minute;
  if (now >= state.sweepAt) {
    for (const [id, windows] of state.keys) {
      if (Math.max(windows.read.at(-1) ?? -Infinity, windows.write.at(-1) ?? -Infinity) <= cutoff) {
        state.keys.delete(id);
      }
    }
    state.sweepAt = now + minute;
  }
  const windows = state.keys.get(keyId) ?? { read: [], write: [] };
  const calls = windows[kind];
  while (calls.length && calls[0] <= cutoff) calls.shift();
  if (calls.length >= (limits?.[kind] ?? (kind === 'read' ? 120 : 30))) return false;
  calls.push(now);
  state.keys.set(keyId, windows);
  return true;
}
