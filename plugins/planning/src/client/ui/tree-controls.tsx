import React, { useState } from 'react';
import { Button } from '@soundworkbench/workbench-kit';

const levels = [['L1', 1], ['L2', 2], ['全部展开', Infinity], ['全部收起', 0]] as const;

export function useTreeExpansion() {
  const [depth, setDepth] = useState(Infinity);
  const [overrides, setOverrides] = useState(new Map<string, boolean>());
  function expand(level = Infinity) {
    setDepth(level);
    setOverrides(new Map());
  }
  function branch(key: string, level: number) {
    const open = overrides.get(key) ?? level < depth;
    return { open, toggle: () => setOverrides(current => new Map(current).set(key, !open)) };
  }
  const controls = <div className="plan-tree-levels" role="group" aria-label="展开层级">
    {levels.map(([label, level]) => <Button key={label} size="sm" variant="ghost" type="button"
      aria-pressed={!overrides.size && level === depth} onClick={() => expand(level)}>{label}</Button>)}
  </div>;
  return { branch, expand, controls };
}
