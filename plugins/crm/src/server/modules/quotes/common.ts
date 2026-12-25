import { rbacPolicies } from '../../../../../workbench-shell/src/shared/platform-config';
import { isReadOnlyCrmRole } from '../../../shared/roles';
import { CrmDenied, userId, type CrmActor } from '../../access';
import type { AccountStore } from '../../account-store';
import { accountScope } from '../../account-store';
import { dealScope } from '../../deal-store';
import { LeadError } from '../../lead-input';
import { Binds, hasManagementView, scopeFilter, type Row, type Tx } from '../../lead-store';

export type Store = Pick<AccountStore, 'run' | 'lock' | 'transact'>;
export type Kind = 'quote' | 'channel';
export const operations = {
  quote: ['list', 'get', 'products', 'preview', 'save', 'submit', 'revise', 'void', 'export', 'send'],
  channel: ['list', 'get', 'check', 'submit', 'approve', 'reject'],
};
export const reads = ['get', 'list'];
export function valid(value: unknown): asserts value {
  if (!value) throw new LeadError(422, 'INVALID_ARGUMENTS');
}
export function allowed(value: unknown): asserts value {
  if (!value) throw new CrmDenied();
}
export function state(value: unknown, code: 'STALE' | 'BLOCKED' | 'DUPLICATE' = 'BLOCKED'): asserts value {
  if (!value) throw new LeadError(409, code);
}
export function fields(raw: unknown, keys: string[]): Row {
  valid(raw && typeof raw === 'object' && !Array.isArray(raw) &&
    (Object.getPrototypeOf(raw) === Object.prototype || Object.getPrototypeOf(raw) === null) &&
    Object.keys(raw).every(key => keys.includes(key)));
  return raw as Row;
}
export function text(value: unknown, max = 120) {
  valid(typeof value === 'string' && value.length <= max && value.trim() && !/[\p{Cc}\p{Cf}]/u.test(value));
  return value.trim();
}
export function id(value: unknown) {
  try { return userId(value); } catch { throw new LeadError(422, 'INVALID_ARGUMENTS'); }
}
export function integer(value: unknown, max = 2147483647) {
  valid((typeof value === 'string' || typeof value === 'number') && /^[1-9]\d{0,9}$/.test(String(value)) && Number(value) <= max);
  return Number(value);
}
export function expiry(value: unknown, now: Date) {
  const raw = text(value, 40);
  valid(/^\d{4}-\d\d-\d\d(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d))?$/.test(raw));
  const day = new Date(raw.slice(0, 10));
  valid(Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === raw.slice(0, 10));
  const date = new Date(raw);
  valid(date > now);
  return date.toISOString();
}
export const iso = (value: unknown) => (value instanceof Date ? value : new Date(String(value))).toISOString();
export const masked = (actor: CrmActor) => actor.roles.includes('crm_global_viewer');

export async function permissions(store: Store, actor: CrmActor, kind: Kind, tx: Tx) {
  const [row] = await store.run("SELECT payload FROM wb_platform_configs WHERE namespace='platform' AND module='rbac_policies'",
    [], tx).catch(() => { throw new CrmDenied(); });
  const policy = rbacPolicies.safeParse(row?.payload);
  allowed(policy.success);
  const grants = new Map(policy.data.rules.filter(r => r.domain === 'crm').map(r => [r.action, r.allowedRoles]));
  const roles = actor.roles.filter(role => (!masked(actor) || role === 'crm_global_viewer') &&
    grants.get(kind + '.read')?.includes(role));
  allowed(roles.length);
  const viewer = { ...actor, roles };
  const candidates = new Map<string, CrmActor>();
  for (const action of [...operations[kind], 'approve']) {
    if (reads.includes(action)) candidates.set(action, viewer);
    else if (!actor.impersonating && !masked(actor)) {
      const permitted = roles.filter(role => !isReadOnlyCrmRole(role) && grants.get(kind + '.' + action)?.includes(role));
      if (permitted.length) candidates.set(action, { ...actor, roles: permitted });
    }
  }
  return {
    viewer, candidates,
    require(action: string) {
      const scoped = candidates.get(action);
      allowed(scoped);
      return scoped;
    },
  };
}
export type Permissions = Awaited<ReturnType<typeof permissions>>;

export function scope(kind: Kind, actor: CrmActor, b: Binds) {
  if (masked(actor)) return 'TRUE';
  if (kind === 'channel') return scopeFilter(actor, hasManagementView(actor) ? 'management' : 'personal', b);
  return `EXISTS (SELECT 1 FROM crm_deals WHERE id=q.deal_id AND product_line=q.product_line AND ${dealScope(actor, b)}
    AND EXISTS (SELECT 1 FROM crm_accounts WHERE id=crm_deals.account_id AND merged_into_id IS NULL
    AND ${accountScope(actor, 'read', b)}))`;
}

export async function log(store: Store, tx: Tx, actor: string, kind: Kind, action: string, record: Row) {
  const [saved] = await store.run(`INSERT INTO sw_governance_audit_logs
    (actor_user_id,action,target_type,target_id,status,after_json,created_at)
    VALUES ($1,$2,$3,$4,'ok',$5::json,now()) RETURNING id`,
  [actor, 'crm.' + kind + '.' + action, 'crm_' + kind, String(record.id),
    JSON.stringify({ status: record.status, version: record.version_no, lock: record.lock_version,
      instance: record.instance_id, node: record.decision_node })], tx);
  if (!saved) throw new LeadError(503, 'AUDIT_UNAVAILABLE');
}

export const table = (kind: Kind) => kind === 'quote' ? 'crm_quotes' : 'crm_channel_registrations';
export function statusOf(row: Row, now: Date) {
  return ['pending','approved','draft'].includes(String(row.status)) && new Date(iso(row.expires_at)) <= now
    ? 'expired' : String(row.status);
}
export async function locked(store: Store, kind: Kind, actor: CrmActor, key: string, tx: Tx) {
  const b = new Binds();
  const [row] = await store.run(`SELECT q.* FROM ${table(kind)} q WHERE q.id=${b.add(key)}
    AND ${scope(kind, actor, b)} FOR UPDATE`, b.values, tx);
  allowed(row);
  return row;
}
