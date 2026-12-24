import type { McpToolActor, McpToolDefinition } from '../../../workbench-shell/src/shared/server-registry';
import { confirm, id, schema, text } from './deal-mcp';
import { oneOf, strictInput } from './lead-input';
import type { PartnerService, PartnerSubject } from './workpartner-service';

const entityKey = { type: 'string', pattern: '^(account|deal):[1-9][0-9]{0,18}$' };
const draftId = { type: 'string', pattern: '^wpd_[a-p]{32}$' };
const draftFields = {
  text: { ...text(2_000), description: '使用者的原话，仅限纯文本' }, entity_hint: text(60), entity_key: entityKey, summary: text(2_000),
  next_action: text(200), idempotency_key: { type: 'string', pattern: '^[A-Za-z0-9._:-]{4,120}$', description: '重试时保持不变' },
  attachments: {
    type: 'array', maxItems: 10, description: '预留，目前请只发送文字',
    items: schema({ url: text(2_048), name: text(200) }, ['url']),
  },
};
const commitFields = {
  draft_id: draftId, mode: { enum: ['commit', 'followup_only', 'discard'] }, explicit_confirm: confirm, selected_entity_key: entityKey,
  overrides: schema({ selected_entity_key: entityKey }, []),
};

const subjectOf = ({ userId, roles }: McpToolActor): PartnerSubject => ({ userId, roles, clientId: 'mcp' });

// The shared catalog asks for the prefix of the domain. The short names stay callable.
export function partnerTools(service: PartnerService): McpToolDefinition[] {
  return [{
    name: 'crm_resolve_context', legacyAliases: ['resolve_context'], tier: 'read',
    description: '按文字或线索查找本人负责或获授权协作的客户与在途商机，仅返回脱敏候选',
    inputSchema: schema({ text: text(2_000), entity_hint: text(60), entity_key: entityKey }, []),
    execute: (args, { actor }) => service.resolve(subjectOf(actor), args),
  }, {
    name: 'crm_prepare_followup_draft', legacyAliases: ['prepare_followup_draft'], tier: 'controlled_write',
    description: '将客户跟进整理为二十四小时内有效的草稿，不写入时间轴，忽略闲聊与报销',
    inputSchema: schema(draftFields, ['text']),
    execute: (args, { actor }) => service.prepare(subjectOf(actor), args),
  }, {
    name: 'crm_commit_or_undo_followup', legacyAliases: ['commit_or_undo_followup'], tier: 'controlled_write',
    description: '经使用者明确确认后提交跟进草稿，或在三十分钟内撤回本人的跟进',
    inputSchema: schema({ action: { enum: ['commit', 'undo'] }, ...commitFields, followup_id: id }, ['action']),
    async execute(args, { actor }) {
      const { action, ...rest } = strictInput(args, ['action', 'followup_id', ...Object.keys(commitFields)]);
      return oneOf(action, ['commit', 'undo'] as const) === 'undo'
        ? service.undo(subjectOf(actor), rest) : service.commit(subjectOf(actor), rest);
    },
  }];
}

// What the signed bridge offers. The names are part of the contract with the clients.
export const BRIDGE_TOOLS = [{
  name: 'crm_resolve_and_draft_followup', description: '查找客户或商机并生成跟进草稿，等待使用者确认',
  inputSchema: schema(draftFields, ['text']),
}, {
  name: 'crm_commit_followup', description: '提交或忽略跟进草稿，须由使用者明确确认', inputSchema: schema(commitFields, ['draft_id']),
}, {
  name: 'crm_undo_followup', description: '三十分钟内撤回本人的跟进', inputSchema: schema({ followup_id: id }, ['followup_id']),
}];
