import type { Database } from '@nocobase/database';
import { canPerformPolicyAction, productLines } from '../../../../../workbench-shell/src/shared/platform-config';
import { isReadOnlyCrmRole } from '../../../shared/roles';
import { CrmDenied, requireWritable, type ActorReader, type CrmActor } from '../../access';
import type { AccountStore } from '../../account-store';
import { dealScope } from '../../deal-store';
import { Binds, type Tx } from '../../lead-store';

export function sampleAccess(db: Database, read: ActorReader, { run }: AccountStore) {
  async function member(id: string, roles?: readonly string[]) {
    const actor = await read(id, roles);
    const usersModel = db.getCollection('users') as { model?: { rawAttributes?: object } };
    const attributes = usersModel?.model?.rawAttributes ?? {};
    const fields = ['status', 'active', 'enabled', 'disabled', 'deletedAt', 'isDeparted']
      .filter(key => Object.hasOwn(attributes, key));
    const users = await db.getRepository('users').find({ filter: { id }, raw: true, fields: ['id', ...fields] });
    const user = users[0];
    if (users.length !== 1 || String(user.id) !== id || user.disabled === true || user.enabled === false ||
        user.active === false || user.deletedAt != null || user.isDeparted === true ||
        /^(disabled|inactive|departed|resigned|suspended|locked|terminated)$/i.test(String(user.status))) throw new CrmDenied();
    return actor;
  }

  async function authorize(actor: CrmActor, write = false, tx?: Tx, mcp = false) {
    try {
      const rows = await run(`SELECT module, payload FROM wb_platform_configs WHERE namespace='platform'
        AND module IN ('rbac_policies','product_lines')`, [], tx);
      const policy = rows.filter(row => row.module === 'rbac_policies');
      if (policy.length !== 1) throw new CrmDenied();
      const actions = ['deal.read'];
      if (write) actions.push('deal.write');
      if (mcp) actions.push('mcp.deals_read');
      const roles = actor.roles.filter(role => (!write || !isReadOnlyCrmRole(role)) &&
        actions.every(action => canPerformPolicyAction([role], policy[0].payload, 'crm', action)));
      const catalog = rows.find(row => row.module === 'product_lines');
      const lines = catalog ? productLines.parse(catalog.payload).items : [];
      const allowed = actor.productLines.filter(code => !lines.length || lines.some(line => line.enabled && line.code === code));
      if (!roles.length || !allowed.length) throw new CrmDenied();
      const scoped = { ...actor, roles, productLines: allowed };
      if (write) requireWritable(scoped);
      return scoped;
    } catch { throw new CrmDenied(); }
  }

  async function deal(actor: CrmActor, id: string, tx?: Tx, lock = false) {
    const binds = new Binds();
    const [row] = await run('SELECT id, account_id, owner_id FROM crm_deals WHERE id=' + binds.add(id) +
      '::bigint AND ' + dealScope(actor, binds) + (lock ? ' FOR UPDATE' : ''), binds.values, tx);
    if (!row) throw new CrmDenied();
    return row;
  }
  return { member, authorize, deal };
}
export type Access = ReturnType<typeof sampleAccess>;
