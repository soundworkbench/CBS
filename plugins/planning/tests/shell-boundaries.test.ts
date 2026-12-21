import { describe, expect, it } from 'vitest';
import { flattenBlueprintTree, evaluateLeafGateStatus } from '@soundworkbench/workbench-kit/blueprint';
import {
  serverBlueprintRegistry,
  serverMcpRegistry,
  type McpToolActor,
} from '../../workbench-shell/src/shared/server-registry';
import type { Query } from '../src/server/database';
import { planningBlueprintSpec } from '../src/server/blueprint';
import { createPlanningMcpProvider, MCP_DOMAIN_COVERAGE_MANIFEST } from '../src/server/mcp/provider';
import { toolDefinitions } from '../src/server/mcp/tools';
import { planningDomain, planningRoles } from '../src/shared/workbench';

function makeActor(roles: readonly string[]): McpToolActor {
  return {
    userId: 'user-1',
    numericUserId: 1,
    displayName: 'Test User',
    roles,
    keyId: 'key-1',
    keyPrefix: 'swmcp_',
    keyName: 'unit-test',
  };
}

describe('planning shell boundaries', () => {
  it('removes legacy mcp-credentials setting from planningDomain', () => {
    expect('settings' in planningDomain).toBe(false);
  });

  it('registers planning reads and controlled writes with canonical names, aliases, role checks and clean unload', async () => {
    const app = { resourceManager: {} };
    const registry = serverMcpRegistry(app);
    const query = (async (sql: string) => {
      if (sql.includes('FROM planning.planning_lines')) {
        return [{
          line_id: 'P1',
          record_id: 'P1-2027',
          planning_years: [2027, 2028, 2029],
          mcp_index: { line_id: 'P1', name: '甲线', type: 'product_line' },
          owner_ids: ['owner-1'],
        }];
      }
      return [];
    }) as Query;

    const unregister = registry.register(createPlanningMcpProvider({ query, transaction: run => run(query) }));
    expect(registry.countTools()).toBe(toolDefinitions.length);
    expect(toolDefinitions).toHaveLength(16);
    expect(toolDefinitions.filter(def => def.annotations.readOnlyHint)).toHaveLength(14);
    const writes = ['plan_write_cells', 'plan_submit_draft'];
    expect(MCP_DOMAIN_COVERAGE_MANIFEST.domains.annual).toEqual(writes);
    for (const action of ['write_architecture', 'write_catalog'] as const) {
      expect(MCP_DOMAIN_COVERAGE_MANIFEST.permanentlyForbidden[action]).toBe('MOVED_TO_PRODUCT_WORKBENCH_SSOT');
      for (const prefix of ['', 'plan_', 'planning_']) {
        expect(registry.resolveTool(prefix + action, makeActor(['root']))).toEqual({ status: 'not_found' });
      }
    }

    for (const role of planningRoles) {
      const actor = makeActor([role]);
      const tools = registry.listToolsForActor(actor);
      expect(tools).toHaveLength(role === 'planning_reader' ? 14 : toolDefinitions.length);
      expect(tools.filter(tool => tool.tier === 'controlled_write').map(tool => tool.name))
        .toEqual(role === 'planning_reader' ? [] : writes);
      for (const def of toolDefinitions) {
        const canonical = def.name.replace(/^planning_/, 'plan_');
        const byCanonical = registry.resolveTool(canonical, actor);
        const byLegacy = registry.resolveTool(def.name, actor);
        const write = writes.includes(canonical);
        if (write && role === 'planning_reader') {
          expect(byCanonical).toMatchObject({ status: 'denied', name: canonical, tier: 'controlled_write' });
          expect(byLegacy).toEqual(byCanonical);
          continue;
        }
        expect(byCanonical.status).toBe('ok');
        expect(byLegacy.status).toBe('ok');
        if (byCanonical.status === 'ok' && byLegacy.status === 'ok') {
          expect(byCanonical.tool.name).toBe(canonical);
          expect(byCanonical.tool.tier).toBe(write ? 'controlled_write' : 'read');
          expect(byCanonical.tool.legacyAliases).toEqual([def.name]);
          expect(byLegacy.tool.name).toBe(canonical);
          expect(byLegacy.tool).toBe(byCanonical.tool);
        }
      }
    }

    for (const deniedRoles of [[], ['member'], ['qms_reader'], ['rd_viewer']]) {
      const actor = makeActor(deniedRoles);
      expect(registry.listToolsForActor(actor)).toEqual([]);
      expect(registry.resolveTool('plan_list_lines', actor)).toMatchObject({ status: 'denied', domainId: 'planning' });
      expect(registry.resolveTool('planning_list_lines', actor)).toMatchObject({ status: 'denied', domainId: 'planning' });
      for (const { name } of toolDefinitions) {
        expect(registry.resolveTool(name, actor).status).toBe('denied');
        expect(registry.resolveTool(name.replace(/^planning_/, 'plan_'), actor).status).toBe('denied');
      }
    }

    const resolved = registry.resolveTool('plan_list_lines', makeActor(['planning_reader']));
    expect(resolved.status).toBe('ok');
    if (resolved.status === 'ok') {
      const result = await resolved.tool.execute({}, {
        actor: makeActor(['planning_reader']),
        signal: new AbortController().signal,
      });
      expect(result).toEqual([expect.objectContaining({ line_id: 'P1', name: '甲线', ownerIds: ['owner-1'] })]);
    }

    unregister();
    expect(registry.countTools()).toBe(0);
    expect(registry.resolveTool('plan_list_lines', makeActor(['root']))).toEqual({ status: 'not_found' });
  });

  it('registers planning system blueprint with 7 L1 modules, atomic L4 leaves, 6 architecture blocks and clean unload', () => {
    const app = { resourceManager: {} };
    const registry = serverBlueprintRegistry(app);
    const unregister = registry.register(planningBlueprintSpec);

    const summaries = registry.listSummaries();
    expect(summaries).toHaveLength(1);
    const [summary] = summaries;
    expect(summary).toMatchObject({
      id: 'planning',
      name: '规划工作台',
      moduleCount: 7,
      architectureBlocksCount: 6,
      verifiedCount: 0,
    });
    expect(summary.leafCount).toBeGreaterThanOrEqual(7);
    expect(summary.contractsCount).toBe(summary.leafCount);
    expect(summary.tabCompliantModules).toBe(summary.leafCount);
    expect(summary.needsEvidenceCount).toBe(summary.leafCount);

    const spec = registry.get('planning');
    expect(spec).not.toBeNull();
    expect(spec!.nodes.map((node) => node.title)).toEqual([
      '年度计划', '三年规划', '细腰架构', '产品树', '技术树', '市场总览', '预算编制',
    ]);

    const flattened = flattenBlueprintTree(spec!.nodes);
    for (const item of flattened) {
      expect(item.node.title).not.toMatch(/^(?:\d+\.|[一二三四五六七八九十]+、|L[1-4]\b)/);
      if (item.isLeaf) {
        expect(item.depth).toBe(3);
        const gate = evaluateLeafGateStatus(item.node);
        expect(gate.hasCompleteContract).toBe(true);
        expect(gate.viewAndTabsCompliant).toBe(true);
        expect(gate.hasEvidence).toBe(false);
        expect(gate.effectiveStatus).toBe('needs_evidence');
      }
    }

    unregister();
    expect(registry.get('planning')).toBeNull();
    expect(registry.listSummaries()).toEqual([]);
  });
});
