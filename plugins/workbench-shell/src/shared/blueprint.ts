// Import only the kit's pure gate. The view entry also exports React components.
import { summarizeBlueprintMetrics } from '../../../../packages/workbench-kit/src/blueprint/gate';
import { workbenchIdPattern } from './registration';
import type { BlueprintRegistry, BlueprintSummary, RegisteredBlueprint } from './server-registry';

function summarize(spec: RegisteredBlueprint): BlueprintSummary {
  const metrics = summarizeBlueprintMetrics(spec.nodes);
  const a = spec.architecture;
  // Match the six non-empty sections of the kit's ArchitectureTab.
  const sections = [
    a?.layers?.length, a?.stateMachines?.length, a?.dataBoundaries?.length,
    a?.permissionMatrix?.rows.length || a?.permissionMatrix?.securityGuards.length,
    a?.qualityBaselines?.length, a?.adrs?.length || a?.trimmed?.length,
  ];
  return {
    id: spec.id, name: spec.title, version: spec.version ?? spec.updatedAt ?? null,
    moduleCount: spec.nodes.length, leafCount: metrics.totalLeaves,
    verifiedCount: metrics.closedWithEvidence, needsEvidenceCount: metrics.needsEvidence,
    contractsCount: metrics.completeContractCount, tabCompliantModules: metrics.viewAndTabsCompliantCount,
    architectureBlocksCount: sections.filter(Boolean).length,
  };
}

export function createBlueprintRegistry(): BlueprintRegistry {
  const entries = new Map<string, { spec: RegisteredBlueprint; summary: BlueprintSummary }>();
  return {
    register(input) {
      const spec = structuredClone(input);
      if (typeof spec.id !== 'string' || !workbenchIdPattern.test(spec.id) ||
          typeof spec.title !== 'string' || !spec.title.trim() || !Array.isArray(spec.nodes) ||
          (spec.version !== undefined && typeof spec.version !== 'string') ||
          (spec.updatedAt !== undefined && typeof spec.updatedAt !== 'string')) {
        throw new Error('Invalid workbench blueprint');
      }
      const entry = { spec, summary: summarize(spec) };
      entries.set(spec.id, entry);
      return () => { if (entries.get(spec.id) === entry) entries.delete(spec.id); };
    },
    listSummaries: () => Array.from(entries.values(), ({ summary }) => ({ ...summary })),
    get: id => structuredClone(entries.get(id)?.spec ?? null),
  };
}
