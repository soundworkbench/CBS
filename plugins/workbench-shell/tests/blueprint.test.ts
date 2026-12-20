import { describe, expect, it, vi } from 'vitest';
import type { BlueprintWorkbenchSpec } from '@soundworkbench/workbench-kit/blueprint';
import { resolveDomainBlueprintMeta, workbenchDomainSchema, workbenchRegistrationSchema,
  type WorkbenchRegistration } from '../src/shared/registration';
import { createWorkbenchRegistry } from '../src/shared/registry';
import { serverBlueprintRegistry } from '../src/shared/server-registry';

const sample: BlueprintWorkbenchSpec = {
  id: 'sample', title: 'Sample', updatedAt: '2026-01-01', nodes: [],
};

describe('blueprint mounting', () => {
  const domain: WorkbenchRegistration = {
    id: 'sample', shortName: 'Sample', basePath: '/sample', menus: [], group: 'strategy',
  };

  it('preserves legacy registrations and defers synchronous and asynchronous loaders', async () => {
    expect(resolveDomainBlueprintMeta(workbenchRegistrationSchema.parse(domain))).toBeUndefined();
    for (const loadSpec of [vi.fn(() => sample), vi.fn(async () => sample)]) {
      const registry = createWorkbenchRegistry();
      registry.register({ ...domain, systemBlueprint: { loadSpec } });
      const registered = registry.getSnapshot()[0]!;
      const meta = resolveDomainBlueprintMeta(registered);
      expect(meta).toEqual({ route: '/sample/blueprint', label: '系统蓝图' });
      expect(workbenchDomainSchema.parse({ ...domain, systemBlueprint: meta }).systemBlueprint).toEqual(meta);
      expect(workbenchDomainSchema.safeParse(registered).success).toBe(false);
      expect(loadSpec).not.toHaveBeenCalled();
      expect(await registered.systemBlueprint!.loadSpec!()).toBe(sample);
    }
  });

  it('keeps custom routes local to their owner and rejects invalid metadata', () => {
    const systemBlueprint = { route: '/sample/map', label: 'Map' };
    expect(resolveDomainBlueprintMeta(workbenchRegistrationSchema.parse({ ...domain, systemBlueprint })))
      .toEqual(systemBlueprint);
    for (const invalid of [{ route: '//outside' }, { route: '/sample2/map' }, { route: '/sample/../map' },
      { label: ' ' }, { loadSpec: 'loader' }, { extra: true }]) {
      expect(workbenchRegistrationSchema.safeParse({ ...domain, systemBlueprint: invalid }).success).toBe(false);
    }
  });
});

describe('server blueprints', () => {
  it('isolates hosts and snapshots, replaces by ID and ignores stale unloads even for the same input', () => {
    const app = { resourceManager: {} };
    const registry = serverBlueprintRegistry(app);
    const remove = registry.register(sample);
    expect(serverBlueprintRegistry(new Proxy(app, {})).get(sample.id)).toEqual(sample);
    expect(serverBlueprintRegistry({ resourceManager: {} }).get(sample.id)).toBeNull();
    expect(registry.listSummaries()[0]?.version).toBe(sample.updatedAt);
    const replacement = { ...sample, version: '2', title: 'Next' };
    const stale = registry.register(replacement);
    const current = registry.register(replacement);
    remove();
    stale();
    replacement.title = 'Changed';
    registry.get(sample.id)!.title = 'Edited';
    registry.listSummaries()[0]!.name = 'Edited';
    expect(registry.listSummaries()).toMatchObject([{ name: 'Next', version: '2', architectureBlocksCount: 0 }]);
    expect(registry.get(sample.id)?.title).toBe('Next');
    expect(() => registry.register({ ...sample, id: '../bad' })).toThrow();
    current();
    expect(registry.get(sample.id)).toBeNull();
    expect(registry.listSummaries()).toEqual([]);
  });

  it('counts only closed leaves with a complete four-part contract and evidence, and six distinct blocks', () => {
    const registry = serverBlueprintRegistry({ resourceManager: {} });
    const contract = {
      observableBehaviors: ['Saved'], userEntrypoints: ['Form'],
      preconditionsAndSteps: ['Submit'], knownPitfallsAndRedlines: ['Duplicate'],
    };
    const evidences = [{ id: 'test', title: 'Unit test' }];
    const spec: BlueprintWorkbenchSpec = {
      ...sample,
      nodes: [{ id: 'module', title: 'Module', status: 'done', children: [
        { id: 'a', title: 'A', status: 'verified', contract, evidences, viewForm: 'form' },
        { id: 'b', title: 'B', status: 'done', contract, viewForm: 'list', tabs: ['1', '2', '3', '4', '5'] },
        { id: 'c', title: 'C', status: 'verified', contract: { ...contract, userEntrypoints: [' '] }, evidences },
        { id: 'd', title: 'D', status: 'planned' },
      ] }],
      architecture: {
        layers: [{ id: 'l', name: 'Shell', responsibility: 'Navigation', components: [] }],
        stateMachines: [{ id: 's', objectName: 'Item', states: ['Open'], transitions: [], invariants: [] }],
        dataBoundaries: [{ id: 'b', objectName: 'Item', singleSourceOfTruth: 'Items', readonlyConsumers: [], contract: 'Read' }],
        permissionMatrix: { rows: [], securityGuards: ['Membership'] },
        qualityBaselines: [{ id: 'q', dimension: 'Latency', targetOrRule: 'Fast', fallbackOrRollback: 'Retry' }],
        adrs: [{ id: 'a', topic: 'Storage', decision: 'Host', rejectedAlternatives: 'Local' }], trimmed: ['Copy'],
      },
    };
    registry.register(spec);
    expect(registry.get(spec.id)).toEqual(spec);
    expect(registry.listSummaries()).toEqual([{
      id: 'sample', name: 'Sample', version: sample.updatedAt, moduleCount: 1, leafCount: 4,
      verifiedCount: 1, needsEvidenceCount: 2, contractsCount: 2, tabCompliantModules: 1, architectureBlocksCount: 6,
    }]);
    registry.register({ ...sample, architecture: {
      layers: [], permissionMatrix: { rows: [], securityGuards: [] }, adrs: [], trimmed: ['Copy'],
    } });
    expect(registry.listSummaries()[0]?.architectureBlocksCount).toBe(1);
  });
});
