import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { queryCanonicalDbRoles } from '../access-control/auth-resolver';
import { plmConstraints } from '../rbac-policy';
import { isPostgresDb } from '../sap-plm-service';
import { directoryAccounts } from './org-directory';
import { oidcSession, signoffUser } from './signoff-access';

/**
 * Bind an account that was created after its directory entry. Only an empty link on an active member
 * is ever filled, and review nodes are left alone. Ownership checks still run on the stored link,
 * so a skipped or failed attempt leaves the caller without extra access.
 */
export async function linkDirectoryAccount(ctx: ActionContext, db: Database): Promise<void> {
  if (!isPostgresDb(db) || !ctx.state?.currentUser?.id || ctx.state.isApiKey || ctx.state.authTokenRole) return;
  try {
    const { userId } = signoffUser(ctx);
    const claim = ctx.state.feishuOidcSignoff ? oidcSession.safeParse(ctx.state.feishuOidcSignoff) : null;
    if (claim && (!claim.success || String(claim.data.userId) !== userId)) return;
    const account = await queryCanonicalDbRoles(db, userId, ctx);
    if (!account.verifiedFromDb || account.dbQueryFailed ||
        !account.roles.some(role => plmConstraints.accounts.has(role))) return;

    // An inactive link also counts. The account must not move on to another member.
    const [linked] = await db.sequelize.query(
      'SELECT 1 FROM rd_org_directory_members WHERE linked_user_id=$1', { bind: [userId] });
    if (linked.length) return;

    const verifiedKey = claim?.data?.memberKey;
    await db.sequelize.transaction(async transaction => {
      let match = 'member_key=$2';
      let value = verifiedKey;
      if (!value) {
        // Read the stored nickname. The session copy may be stale.
        const users = await directoryAccounts(db, transaction);
        value = users.get(userId);
        if (!value || [...users.values()].filter(name => name === value).length !== 1) return;
        // Inactive namesakes count too, since the account may belong to a former employee.
        match = `display_name=$2 AND
          (SELECT count(*) FROM rd_org_directory_members n WHERE n.display_name=$2)=1`;
      }
      const [rows] = await db.sequelize.query(`UPDATE rd_org_directory_members SET linked_user_id=$1
        WHERE active AND linked_user_id IS NULL AND ${match} RETURNING member_key`,
      { bind: [userId, value], transaction });
      if (!rows.length) return;
      await db.getCollection('rd_workbox_audit_logs')!.model.create({
        action: 'linkOrgDirectoryAccount', actor_user_id: userId, actor_name: '系统自动关联', created_at: new Date(),
        detail_json: {
          memberKey: rows[0].member_key, matchedBy: verifiedKey ? 'verified_identity' : 'unique_name',
          before: { linkedUserId: null }, after: { linkedUserId: userId },
        },
      }, { transaction });
    });
  } catch {
    // Includes a concurrent claim rejected by the unique constraint.
    ctx.app?.logger?.warn?.('[@soundworkbench/plugin-plm] Directory account link skipped');
  }
}
