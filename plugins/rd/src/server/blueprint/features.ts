import type { BlueprintBenchmarkEvidence, BlueprintFeatureNode } from '@soundworkbench/workbench-kit/blueprint';

type TestFile = `${string}.test.ts` | `${string}.test.tsx`;
type Evidence = TestFile | [TestFile, ...TestFile[]] | 'planned';

export function compare(traditional: string, cloudA: string, cloudB: string) {
  return (legacy: string, first: string, second: string) => [
    { product: traditional, era: 'gen1', summary: legacy },
    { product: cloudA, era: 'gen3', summary: first },
    { product: cloudB, era: 'gen3', summary: second },
  ] as const;
}

export const portfolio = compare('Planisware Enterprise', 'Aha! Roadmaps', 'Productboard');

export function leaf(
  key: string, title: string, evidence: Evidence,
  behavior: string, steps: string, redline: string,
  comparisons: ReturnType<typeof portfolio>,
) {
  return { key, title, evidence, behavior, steps, redline, comparisons };
}

export function feature(
  id: string, title: string, viewForm: string, tabs: string[], ...items: ReturnType<typeof leaf>[]
): BlueprintFeatureNode {
  return {
    id, title, viewForm, tabs,
    children: items.map(({ key, title: action, evidence, behavior, steps, redline, comparisons }): BlueprintFeatureNode => {
      const leafId = `${id}-${key}`;
      const tests = evidence === 'planned' ? [] : Array.isArray(evidence) ? evidence : [evidence];
      return {
        id: leafId, title: action, viewForm, tabs: [...tabs],
        status: evidence === 'planned' ? 'planned' : 'done',
        contract: {
          observableBehaviors: [behavior],
          userEntrypoints: [title],
          preconditionsAndSteps: [steps],
          knownPitfallsAndRedlines: [redline],
        },
        evidences: tests.map((artifactRef, index) => ({
          id: `${leafId}-unit-${index}`, kind: 'unit', title: action + '单测', summary: behavior, artifactRef,
        })),
        benchmarks: comparisons.map((item, index): BlueprintBenchmarkEvidence => ({
          ...item, id: `${leafId}-benchmark-${index}`, caption: `${item.product} · ${action}`,
        })),
      };
    }),
  };
}
