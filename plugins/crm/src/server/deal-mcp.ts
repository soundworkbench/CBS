import type { McpToolActor, McpToolDefinition } from '../../../workbench-shell/src/shared/server-registry';
import { DEAL_STAGE_KEYS } from '../shared/deal-domain';
import type { ActorReader } from './access';
import type { DealService } from './deal-service';
import { LeadError, strictInput, type Input } from './lead-input';

export const id = { type: 'string', pattern: '^[1-9][0-9]{0,18}$' };
export const text = (maxLength: number) => ({ type: 'string', maxLength });
export const confirm = { type: 'boolean', description: '仅在使用者明确确认后传 true' };
export const schema = (properties: Record<string, unknown>, required: string[]) =>
  ({ type: 'object', properties, required, additionalProperties: false });

export function requireConfirm(input: Input) {
  if (input.explicit_confirm !== true) throw new LeadError(409, 'CONFIRMATION_REQUIRED');
}

// Tools take the same way as the pages: the live roles of the key owner, the shared policy, the record scope and
// the version. Their answers hold no customer, no contact and no figure.
export function dealTools(read: ActorReader, { actions, settings }: Pick<DealService, 'actions' | 'settings'>): McpToolDefinition[] {
  const actorOf = async (actor: McpToolActor, action: 'deal.mcp_read' | 'deal.mcp_write') =>
    settings.authorize(await read(actor.userId, actor.roles), action);

  return [{
    name: 'crm_deals_search', tier: 'read', description: '按名称或编号查找有权查看的商机，仅返回脱敏摘要',
    inputSchema: schema({ keyword: text(60), limit: { type: 'integer', minimum: 1, maximum: 50 } }, ['keyword']),
    execute: async (args, { actor }) => actions.searchDeals(await actorOf(actor, 'deal.mcp_read'), args),
  }, {
    name: 'crm_deals_get', tier: 'read', description: '查看一条商机的阶段、步骤与健康度，不含客户和金额',
    inputSchema: schema({ deal_id: id }, ['deal_id']),
    async execute(args, { actor }) {
      const { deal_id: dealId } = strictInput(args, ['deal_id']);
      const { deal, transitions, blockers } = await actions.getDeal(await actorOf(actor, 'deal.mcp_read'), { dealId });
      return {
        id: deal.id, dealCode: deal.dealCode, stage: deal.stage, probability: deal.probability, controlLevel: deal.controlLevel,
        priorityGrade: deal.priorityGrade, isKeyDeal: deal.isKeyDeal, expectedEndDate: deal.expectedEndDate, aiScore: deal.aiScore,
        version: deal.version, health: deal.health, transitions,
        milestones: deal.milestones.map(({ key, label, done }) => ({ key, label, done })),
        openBlockers: blockers.filter(item => item.status === 'open').map(item => ({ id: item.id, dueDate: item.dueDate, pastDue: item.pastDue })),
      };
    },
  }, {
    name: 'crm_deals_advance', tier: 'controlled_write', description: '推进商机阶段，须由使用者明确确认',
    inputSchema: schema({
      deal_id: id, version: { type: 'integer', minimum: 1 }, to_stage: { enum: DEAL_STAGE_KEYS }, explicit_confirm: confirm,
      reason: text(200), review_summary: text(2_000), review_confirmed: { type: 'boolean' },
      contract_amount: { type: ['string', 'number'] }, order_no: text(60),
    }, ['deal_id', 'version', 'to_stage']),
    async execute(args, { actor }) {
      const input = strictInput(args, ['deal_id', 'version', 'to_stage', 'explicit_confirm', 'reason', 'review_summary', 'review_confirmed',
        'contract_amount', 'order_no']);
      const member = await actorOf(actor, 'deal.mcp_write');
      requireConfirm(input);
      const { deal } = await actions.advanceDeal(member, {
        dealId: input.deal_id, version: input.version, toStage: input.to_stage, reason: input.reason, reviewSummary: input.review_summary,
        reviewConfirmed: input.review_confirmed, contractAmount: input.contract_amount, orderNo: input.order_no,
      });
      return { id: deal.id, stage: deal.stage, probability: deal.probability, version: deal.version };
    },
  }, {
    name: 'crm_deals_nudge_blocker', tier: 'controlled_write', description: '私下催办一项超期卡点，二十四小时内仅一次',
    inputSchema: schema({ blocker_id: id, explicit_confirm: confirm }, ['blocker_id']),
    async execute(args, { actor }) {
      const input = strictInput(args, ['blocker_id', 'explicit_confirm']);
      const member = await actorOf(actor, 'deal.mcp_write');
      requireConfirm(input);
      const { blocker, notice } = await actions.nudgeBlocker(member, { blockerId: input.blocker_id });
      return { id: blocker.id, nudgedAt: blocker.nudgedAt, notice };
    },
  }];
}
