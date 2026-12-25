import { admitCall, isAttachmentUpload } from './rate-limit';
import { withPlmPolicy } from '../rbac-policy';
import type { Database } from '@nocobase/database';
import type {
  McpToolActor, McpToolDefinition, McpToolProvider,
} from '../../../../workbench-shell/src/shared/mcp-registry';
import { RD_SHELL_DOMAIN } from '../../shared/shell-domain';
import type { NotificationApp } from '../ipd/formal-review-materials';
import { runInMcpChannel } from '../meegle-writeback/enqueue';
import type { RdReadCache } from '../read-cache';
import { assertUserActiveIfUsersTableAvailable, computeMcpCapabilitiesFromRoles, hasMcpReadRole } from './auth-guard';
import { executeMcpTool, isToolAllowedForContext, MCP_TOOLS } from './tools';
import { McpServiceError, type McpAuthenticatedContext } from './types';

const namespacePrefixes = ['rd_', 'ipd_', 'plm_'];

function fromShellActor(actor: McpToolActor): McpAuthenticatedContext {
  // The gateway loads current grants for each request. Never reuse capabilities across calls.
  const roles = [...actor.roles];
  return { ...actor, roles, ...computeMcpCapabilitiesFromRoles(roles, true) };
}

export function createRdMcpProvider(db: Database, readCache: RdReadCache, app?: NotificationApp): McpToolProvider {
  return {
    domainId: RD_SHELL_DOMAIN.id,
    namespacePrefixes,
    canAccess: actor => hasMcpReadRole(actor.roles),
    tools: MCP_TOOLS.map((tool): McpToolDefinition => {
      const qualified = namespacePrefixes.some(prefix => tool.name.startsWith(prefix));
      return {
        name: qualified ? tool.name : 'rd_' + tool.name,
        legacyAliases: qualified ? [] : [tool.name],
        description: tool.description,
        inputSchema: tool.inputSchema,
        tier: tool.actionKind === 'read' ? 'read' : 'controlled_write',
        canAccess: actor => isToolAllowedForContext(tool, fromShellActor(actor)).allowed,
        async execute(args, { actor, signal }) {
          if (isAttachmentUpload(tool.name) && !admitCall(db, 'attachment-upload:' + actor.userId, 'write', Date.now(), { write: 20 })) {
            throw new McpServiceError('RATE_LIMITED', 429, '工具调用频率超限，请稍后重试');
          }
          await assertUserActiveIfUsersTableAvailable(db, actor.userId);
          // Shell discovery is synchronous. Re-evaluate live policy at execution, before accessing project data.
          return withPlmPolicy(db, async () => {
            const auth = fromShellActor(actor);
            try {
              const result = await runInMcpChannel(() => executeMcpTool(tool, db, args, auth, signal, readCache, app));
              return result.data;
            } catch (error) {
              // The shared gateway only forwards a fixed set of business statuses, excluding 413.
              if (tool.name === 'ipd_node_attachment_upload' && error instanceof McpServiceError && error.status === 413) {
                throw new McpServiceError(error.code, 400, error.message);
              }
              throw error;
            }
          });
        },
      };
    }),
  };
}
