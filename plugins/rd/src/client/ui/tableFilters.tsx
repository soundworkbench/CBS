import React, { useState } from 'react';
import { WorkbenchColumnToggle, WorkbenchFacetedFilter } from '@soundworkbench/workbench-kit/patterns';

export function useVisibleColumns(labels: Record<string, string>, initial: Record<string, boolean> = {}) {
  const [visibility, onChange] = useState<Record<string, boolean>>(initial);
  const columns = Object.entries(labels).map(([key, label]) => ({ key, label }));
  return {
    toggle: <WorkbenchColumnToggle columns={columns} visibility={visibility} onChange={onChange} />,
    visible: (key: string) => visibility[key] !== false,
    hiddenCount: columns.filter(c => visibility[c.key] === false).length,
  };
}

// Server-backed ledgers accept a single facet value per query.
export function SingleFacet<T extends string>({ title, value, options, onChange }: {
  title: string;
  value: T | 'ALL';
  options: { value: T; label: string; count?: number }[];
  onChange: (value: T | 'ALL') => void;
}) {
  return <WorkbenchFacetedFilter title={title} options={options} value={value === 'ALL' ? [] : [value]}
    onChange={next => onChange(options.find(o => o.value === next.at(-1))?.value ?? 'ALL')} />;
}

export function savedChoices(value: unknown, options: readonly string[]) {
  return (Array.isArray(value) ? value : [value]).filter((v): v is string =>
    typeof v === 'string' && options.includes(v));
}
