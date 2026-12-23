import { Tabs, TabsList, TabsTrigger } from '@soundworkbench/workbench-kit';
import React from 'react';
import type { CatalogFacet } from '../shared/catalog';

export function catalogParams(filters: Record<string, string[]>) {
  const params: Record<string, string> = {};
  const multiple: Record<string, string[]> = {};
  for (const [key, values] of Object.entries(filters)) {
    if (values.length === 1) params[key] = values[0];
    if (values.length > 1) multiple[key] = values;
  }
  if (Object.keys(multiple).length) params.facets = JSON.stringify(multiple);
  return params;
}

export function labeledOptions(labels: Record<string, string>, counts: CatalogFacet[] = []) {
  return Object.entries(labels).map(([code, label]) => ({
    code, label, count: counts.find(item => item.code === code)?.count ?? 0,
  }));
}

export function Initial({ value }: { value: string }) {
  const letter = Array.from(value.trim())[0]?.toLocaleUpperCase() ?? '·';
  return <span aria-hidden="true" className="cry-ins-initial">{letter}</span>;
}

export function Segments<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: { code: T; label: React.ReactNode }[]; onChange(value: T): void;
}) {
  return <Tabs value={value} onValueChange={(code) => onChange(code as T)}>
    <TabsList aria-label={label}>
      {options.map(({ code, label }) => <TabsTrigger key={code} value={code} aria-controls={undefined}
        onClick={(event) => { if (!event.detail && code !== value) onChange(code); }}>
        {label}
      </TabsTrigger>)}
    </TabsList>
  </Tabs>;
}
