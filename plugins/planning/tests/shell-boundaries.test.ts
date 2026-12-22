import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { flattenBlueprintTree, evaluateLeafGateStatus } from '@soundworkbench/workbench-kit/blueprint';
import { withBenchmarkOverlay } from '../../workbench-shell/src/server/blueprint-assets';
import { workbenchRegistry as shellRegistry } from '../../workbench-shell/src/shared/browser-registry';
import { WORKBENCH_GROUPS, workbenchDomainSchema, workbenchRegistrationSchema } from '../../workbench-shell/src/shared/registration';
import {
  serverBlueprintRegistry,
  serverMcpRegistry,
  serverWorkbenchRegistry,
  type McpToolActor,
} from '../../workbench-shell/src/shared/server-registry';
import type { Query } from '../src/server/database';
import { planningBlueprintSpec } from '../src/server/blueprint';
import { createPlanningMcpProvider, MCP_DOMAIN_COVERAGE_MANIFEST } from '../src/server/mcp/provider';
import { toolDefinitions } from '../src/server/mcp/tools';
import { workbenchRegistry } from '../src/shared/shell/browser-registry';
import { planningDomain, planningRegistration, planningRoles, registerPlanning } from '../src/shared/workbench';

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
  it('shares the shell singleton and keeps validation and registry implementations out of planning', async () => {
    expect(workbenchRegistry).toBe(shellRegistry);
    expect(workbenchRegistry.supportsPrefetch).toBe(true);
    const directory = new URL('../src/shared/shell/', import.meta.url);
    for (const file of await readdir(directory)) {
      if (!file.endsWith('.ts')) continue;
      const source = await readFile(new URL(file, directory), 'utf8');
      expect(source, file).not.toMatch(/\b(?:function|const|let|var)\s+(?:isAbortSignal|hasContactData|pathWithin|shellPath|workbenchDomainSchema|workbenchRegistrationSchema|createWorkbenchRegistry|serverWorkbenchRegistry)\b/);
    }
  });

  it('registers and unloads all planning adapters through the shared shell contract', async () => {
    expect(planningDomain.group).toBe('strategy');
    expect(WORKBENCH_GROUPS).toContain(planningDomain.group);
    expect(workbenchDomainSchema.parse(planningDomain)).toEqual(planningDomain);
    const registry = serverWorkbenchRegistry({ resourceManager: {} });
    const signal = new AbortController().signal;
    const actor = { roles: ['planning_reader'] };
    const searchAdapter = vi.fn(async () => []);
    const pendingCountAdapter = vi.fn(async () => ({ count: 0, items: [] }));
    const prefetch = vi.fn(async () => {});
    const registration = planningRegistration({ searchAdapter, pendingCountAdapter, prefetch });
    const unregister = registerPlanning(registry, workbenchRegistrationSchema.parse(registration));
    const [entry] = registry.getSnapshot();
    expect(entry).toMatchObject(planningDomain);
    await expect(entry.searchAdapter!('规划', signal, actor)).resolves.toEqual([]);
    expect(searchAdapter).toHaveBeenCalledWith('规划', signal, actor);
    await expect(entry.searchAdapter!('规划', {} as AbortSignal)).rejects.toThrow();
    expect(searchAdapter).toHaveBeenCalledTimes(1);
    await expect(entry.pendingCountAdapter!(actor)).resolves.toEqual({ count: 0, items: [] });
    expect(pendingCountAdapter).toHaveBeenCalledWith(actor);
    await entry.prefetch!(planningDomain.basePath);
    expect(prefetch).toHaveBeenCalledWith(planningDomain.basePath);
    unregister();
    expect(registry.getSnapshot()).toEqual([]);
  });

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

  it('provides three text-only benchmarks with stable overlay IDs for every planning leaf', () => {
    const prefixes: Record<string, string> = {
      'annual-overview-matrix': 'annual-overview',
      'annual-chapter-review': 'annual-review',
      'targets-tier-board': 'targets-tier',
      'targets-growth-board': 'targets-growth',
      'architecture-waist-view': 'arch-waist',
      'catalog-product-tree': 'catalog-tree',
      'catalog-cbb-list': 'catalog-cbb',
      'tech-tree-explorer': 'tech-tree',
      'markets-landscape-matrix': 'markets-matrix',
      'budget-sheet-workspace': 'budget-sheet',
    };
    const leaves = flattenBlueprintTree(planningBlueprintSpec.nodes).filter(item => item.isLeaf);
    expect(leaves).toHaveLength(10);
    expect(leaves.map(({ node }) => node.id).sort()).toEqual(Object.keys(prefixes).sort());
    const ids = new Set<string>();
    for (const { node } of leaves) {
      const benchmarks = node.benchmarks ?? [];
      expect(benchmarks.map(item => item.era)).toEqual(['gen1', 'gen2', 'gen3']);
      for (const item of benchmarks) {
        expect(Object.keys(item).sort()).toEqual(['era', 'id', 'product', 'summary']);
        expect(item.id).toBe(`bm-${prefixes[node.id]}-${item.era}`);
        expect(item.product.trim()).not.toBe('');
        expect(item.summary.trim()).not.toBe('');
        expect(JSON.stringify(item)).not.toMatch(/https?:\/\//i);
        ids.add(item.id);
      }
    }
    expect(ids.size).toBe(30);
  });

  it('merges a synthetic shell asset by matchId without changing the public blueprint', async () => {
    const root = await mkdtemp(join(tmpdir(), 'planning-blueprint-'));
    try {
      const directory = join(root, 'planning');
      await mkdir(directory);
      const leafId = 'annual-overview-matrix';
      const matchId = 'bm-annual-overview-gen2';
      await writeFile(join(directory, 'benchmarks-overlay.json'), JSON.stringify({
        nodes: { [leafId]: [{ matchId, assetFile: 'sample.webp' }] },
      }));
      vi.stubEnv('WORKBENCH_BLUEPRINT_ASSETS_DIR', root);
      const merged = await withBenchmarkOverlay(planningBlueprintSpec);
      const benchmarks = (spec: typeof planningBlueprintSpec) =>
        flattenBlueprintTree(spec.nodes).find(({ node }) => node.id === leafId)!.node.benchmarks!;
      const original = benchmarks(planningBlueprintSpec);
      expect(original[1]).not.toHaveProperty('imageUrl');
      expect(benchmarks(merged)).toEqual([
        original[0],
        {
          ...original[1],
          id: matchId,
          imageUrl: '/api/workbenchShell:blueprintAsset?workbench=planning&file=sample.webp',
        },
        original[2],
      ]);
    } finally {
      vi.unstubAllEnvs();
      await rm(root, { recursive: true, force: true });
    }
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
