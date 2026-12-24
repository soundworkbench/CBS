import type { McpToolActor, McpToolDefinition } from '../../../workbench-shell/src/shared/server-registry';
import { RETURN_REASONS } from '../shared/pool-domain';
import type { ActorReader } from './access';
import { confirm, id, requireConfirm, schema, text } from './deal-mcp';
import { strictInput } from './lead-input';
import type { PoolService } from './pool-service';

const version = { type: 'integer', minimum: 1 };

// The same actions as the pages with the same masking. A claim made here answers without any contact data, which
// stays on the page of the customer.
export function poolTools(read: ActorReader, { actions, authorize }: Pick<PoolService, 'actions' | 'authorize'>): McpToolDefinition[] {
  async function actorOf(actor: McpToolActor, action: 'pool.mcp_read' | 'pool.mcp_write') {
    const member = await read(actor.userId, actor.roles);
    await authorize(member, action);
    return member;
  }

  return [{
    name: 'crm_pool_search', tier: 'read', description: '按名称或编号查找公海客户，仅返回脱敏画像，不支持联系方式',
    inputSchema: schema({ keyword: text(60), limit: { type: 'integer', minimum: 1, maximum: 50 } }, []),
    async execute(args, { actor }) {
      const { keyword, limit } = strictInput(args, ['keyword', 'limit']);
      const { total, items } = await actions.listPool(await actorOf(actor, 'pool.mcp_read'), { keyword, pageSize: limit });
      return { total, items };
    },
  }, {
    name: 'crm_pool_get', tier: 'read', description: '查看一个公海客户的脱敏画像与流转记录',
    inputSchema: schema({ account_id: id }, ['account_id']),
    async execute(args, { actor }) {
      const { account_id: accountId } = strictInput(args, ['account_id']);
      return actions.getPoolAccount(await actorOf(actor, 'pool.mcp_read'), { accountId });
    },
  }, {
    name: 'crm_pool_claim', tier: 'controlled_write', description: '为本人认领一个公海客户，须由使用者明确确认',
    inputSchema: schema({ account_id: id, version, explicit_confirm: confirm }, ['account_id', 'version']),
    async execute(args, { actor }) {
      const input = strictInput(args, ['account_id', 'version', 'explicit_confirm']);
      const member = await actorOf(actor, 'pool.mcp_write');
      requireConfirm(input);
      const { account, quota } = await actions.claimPoolAccount(member, { accountId: input.account_id, version: input.version });
      return { accountId: account.id, accountVersion: account.version, quota };
    },
  }, {
    name: 'crm_pool_return', tier: 'controlled_write', description: '将本人负责的客户退回公海，须选择原因并由使用者明确确认',
    inputSchema: schema({ account_id: id, version, reason: { enum: Object.keys(RETURN_REASONS) }, explicit_confirm: confirm },
      ['account_id', 'version', 'reason']),
    async execute(args, { actor }) {
      const input = strictInput(args, ['account_id', 'version', 'reason', 'explicit_confirm']);
      const member = await actorOf(actor, 'pool.mcp_write');
      requireConfirm(input);
      return actions.returnToPool(member, { accountId: input.account_id, version: input.version, reason: input.reason });
    },
  }];
}
