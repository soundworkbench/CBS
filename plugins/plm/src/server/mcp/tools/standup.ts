import { z } from 'zod/v4';
import { standupLines } from '../../ipd-ops/standup-data';
import {
  focusInput, getStandupBoard, markInput, markStandupItem, saveStandupFocus, standupQuery,
} from '../../ipd-ops/standup-service';
import { WRITE_INVALIDATION_NAMESPACES } from '../../read-cache';
import { McpServiceError } from '../types';
import { auditedWrite, readTool } from './domain-tool';
import type { McpToolDefinition } from './index';

function standupWrite(meta: Pick<McpToolDefinition, 'name' | 'description' | 'policyAction' | 'targetEntity' | 'invalidateNamespaces'>,
  schema: typeof focusInput | typeof markInput, run: typeof saveStandupFocus | typeof markStandupItem): McpToolDefinition {
  return {
    ...meta, actionKind: 'write', accessTier: 'write',
    inputSchema: { type: 'object', ...z.toJSONSchema(schema, { io: 'input', target: 'draft-7' }) },
    async execute(db, args, auth, signal) {
      const parsed = schema.safeParse(args);
      if (!parsed.success) throw new McpServiceError('INVALID_INPUT', 400, '早会工具参数无效');
      const input = parsed.data;
      // Optional shell tables must be probed before opening the audit transaction.
      const lines = 'lineCode' in input ? await standupLines(db) : undefined;
      const targetId = 'lineCode' in input ? input.lineCode : input.entityType + ':' + input.entityId;
      return auditedWrite(db, meta.name, meta.targetEntity, auth, signal, async transaction => ({
        data: await run(db, input, { ...auth, sourceChannel: 'mcp' }, { transaction, lines }), targetId,
      }));
    },
  };
}

export const standupTools = [
  readTool({
    name: 'plm_standup_board_get', policyAction: 'ipd.read', targetEntity: 'rd_projects',
    description: '按产品线读取当前身份可见的早会项目、阶段、异常、点名和本周重点。',
  }, standupQuery, (db, input, auth) => getStandupBoard(db, input, auth)),
  standupWrite({
    name: 'plm_standup_focus_save', policyAction: 'mcp.governance', targetEntity: 'rd_standup_line_settings',
    description: '按看板返回的 lockVersion 保存产线本周重点，最多三条，每条最多八十字。',
    invalidateNamespaces: WRITE_INVALIDATION_NAMESPACES.ipdStandupFocusSave,
  }, focusInput, saveStandupFocus),
  standupWrite({
    name: 'plm_standup_item_mark', policyAction: 'ipd.write', targetEntity: 'rd_standup_item_marks',
    description: '标记必聊或今日已过，或按产线清理已关闭必聊、重置今日已过。',
    invalidateNamespaces: WRITE_INVALIDATION_NAMESPACES.ipdStandupItemMark,
  }, markInput, markStandupItem),
];
